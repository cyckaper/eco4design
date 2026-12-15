// 棲共生 · Claude API 代理（Netlify Edge Function / Deno）
// 目的：金鑰只存在伺服器端環境變數，瀏覽器完全看不到。
// 為什麼用 Edge Function：標準 serverless function 免費版約 10 秒逾時，
// 本分析需 3–8 分鐘。Edge Function 只要 40 秒內回傳 headers 就能持續串流，
// 且等待上游回應不計入 CPU 時間。Deno 執行環境不需 build/npm install，
// 因此可直接用拖拉方式部署。

import { getCatalog, parseModelId, supportsEffort } from '../shared/model-catalog.js';
import { relay } from '../shared/sse-relay.js';
// 模型工具、token 上限、推理強度、提示快取：與背景工作路徑（functions/analyze-bg.mjs）共用同一份設定
import { ANTHROPIC_URL, MAX_PROMPT_CHARS, MAX_TOKENS, EFFORT, PROMPT_CACHE, webTools, analyzeMaxTokens, thinksByDefault } from '../shared/analyze-config.js';
import { checkPasscode, PASSCODE_ERROR_ZH } from '../shared/passcode.js';

// 可用模型不寫死：只允許模型目錄（../shared/model-catalog.js）中各系列最新一版，
// 避免有人改前端送出昂貴或未預期的模型；未指定或不在目錄中 → 用建議模型

// MAX_PROMPT_CHARS、MAX_TOKENS、EFFORT、webTools 見 ../shared/analyze-config.js
// 提示快取（2026-11-05 開）：只開在會上網的分析（mode 'analyze'）。
// 伺服器端的搜尋迴圈每搜尋一次、每讀一個網頁，就把前面全部的內容（提示詞＋搜尋結果＋網頁全文）重讀一遍，
// 一份報告的輸入 token 因此是最後內容長度的好幾倍——2026-11-04 之前 7 天 Sonnet 5.5 共 8,500 萬個輸入 token，快取命中 0%。
// 請求裡只要有一個 cache_control，API 就會在每一次搜尋／讀網頁的結果後面自動設快取點，下一輪重讀前面的內容改按快取價
// （Sonnet 5.5／Opus 5.5 是輸入單價的 0.05 倍、其他模型 0.1 倍；寫入快取 1.25 倍，存 5 分鐘、每讀一次重新計時）。
// revise／support 不開：各只送一次、沒有重讀的前段，開了只會多付寫入快取的那 1.25 倍。
// https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-use-with-prompt-caching
// （PROMPT_CACHE 定義在 analyze-config.js）

// mode: 'revise'（排除未通過查證的內容）：輸入是整份報告 <article> 加上排除清單，因此另有較高的長度上限；
// 不提供任何工具（不做網路搜尋）——改寫只能刪除與更正，不得引入未經查證的新資料。
// 防濫用（revise 不搜尋、回應較快，又接受較長的輸入）：
//   - 長度上限依實際報告量測（文章 ≤ 約 35,000 字元＋清單與指示），超過時前端改以自動規則過濾
//   - 只用目錄中最新的 Sonnet／Haiku（Opus 或其他一律改用 Sonnet）；max_tokens 依輸入長度縮小（輸出只會比原報告短）
//   - 提示詞必須恰好含一個 <<<REPORT … REPORT>>> 區塊，且區塊內恰好一份 <article>…</article>
//   - 每個來源 IP 每 10 分鐘最多 40 次（單一執行個體內的記憶體計數）；未設定通行碼時不提供
const MAX_REVISE_PROMPT_CHARS = 80000;
const REVISE_MIN_TOKENS = 4096;
const REVISE_RATE_WINDOW_MS = 10 * 60 * 1000, REVISE_RATE_MAX = 40;
// mode: 'support'（引用句與來源摘要比對）：輸入是來源摘要與引用它們的句子，輸出 JSON 判定；不提供任何工具，
// 只能依提示詞中的摘要判斷。提示詞必須恰好含一個位於末尾的 <<<SOURCES … SOURCES>>> 區塊；與 revise 共用頻率限制
const MAX_SUPPORT_PROMPT_CHARS = 100000;
const SUPPORT_MAX_TOKENS = 16000;
const MODES = new Set(['analyze', 'revise', 'support']);
function supportBlockOk(prompt) {
  if (prompt.split('<<<SOURCES').length !== 2 || prompt.split('SOURCES>>>').length !== 2) return false;
  const a = prompt.indexOf('<<<SOURCES'), b = prompt.indexOf('SOURCES>>>');
  return b > a && !prompt.slice(b + 10).trim();
}
const reviseHits = new Map();
function reviseRateLimited(ip) {
  const now = Date.now();
  const arr = (reviseHits.get(ip) || []).filter(t => now - t < REVISE_RATE_WINDOW_MS);
  arr.push(now);
  reviseHits.set(ip, arr.slice(-REVISE_RATE_MAX - 1));
  if (reviseHits.size > 5000) reviseHits.clear();   // 記憶體上限：極端情況下整批重置
  return arr.length > REVISE_RATE_MAX;
}
// 報告區塊：<<<REPORT 與 REPORT>>> 各恰好一次、區塊位於提示詞末尾，且區塊內恰好一份 <article>…</article>
function reviseBlockOk(prompt) {
  const open = prompt.split('<<<REPORT').length - 1, close = prompt.split('REPORT>>>').length - 1;
  if (open !== 1 || close !== 1) return false;
  const a = prompt.indexOf('<<<REPORT'), b = prompt.indexOf('REPORT>>>');
  if (b < a || prompt.slice(b + 9).trim()) return false;
  const block = prompt.slice(a + 9, b);
  return (block.match(/<article\b/gi) || []).length === 1 && (block.match(/<\/article\s*>/gi) || []).length === 1 &&
    /^\s*<article\b/i.test(block) && /<\/article\s*>\s*$/i.test(block);
}

function json(status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export default async (request, context) => {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      },
    });
  }

  if (request.method !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  const API_KEY = Deno.env.get('ANTHROPIC_API_KEY');
  const PASSCODE = Deno.env.get('QI_PASSCODE');

  if (!API_KEY) {
    return json(500, {
      error: '伺服器尚未設定 ANTHROPIC_API_KEY 環境變數',
      hint: 'Netlify Dashboard → Site configuration → Environment variables',
    });
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json(400, { error: '請求格式錯誤（非合法 JSON）' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json(400, { error: '請求格式錯誤（應為 JSON 物件）' });
  }

  // ── 通行碼驗證（唯一能區分「授權使用者」與「路過機器人」的機制）──
  //    主通行碼之外，QI_GUEST_PASSCODES 可另設有期限的來賓通行碼（shared/passcode.js）；非字串一律視為未提供
  if (PASSCODE) {
    const pc = checkPasscode(body.passcode, PASSCODE, Deno.env.get('QI_GUEST_PASSCODES'));
    if (!pc.ok) {
      return json(401, { error: PASSCODE_ERROR_ZH[pc.code], code: pc.code, ...(pc.expires ? { expires: pc.expires } : {}) });
    }
  }

  // 未提供 mode → 原本的分析（含網路搜尋）；其他值一律拒絕，不默默改用預設
  const mode = body.mode == null ? 'analyze' : body.mode;
  if (!MODES.has(mode)) {
    return json(400, { error: '不支援的 mode', code: 'BAD_MODE' });
  }
  const revise = mode === 'revise', support = mode === 'support';
  const maxChars = revise ? MAX_REVISE_PROMPT_CHARS : support ? MAX_SUPPORT_PROMPT_CHARS : MAX_PROMPT_CHARS;
  // revise／support 只供本工具的查證流程使用：未設定通行碼的站台不提供（查證服務同樣不開放）
  if ((revise || support) && !PASSCODE) {
    return json(503, { error: '本站尚未設定 QI_PASSCODE，不提供改寫服務', code: 'NOT_CONFIGURED' });
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt : '';
  if (!prompt.trim()) {
    return json(400, { error: '提示詞為空' });
  }
  if (prompt.length > maxChars) {
    return json(413, { error: `提示詞過長（${prompt.length} 字元，上限 ${maxChars}）`, code: 'PROMPT_TOO_LONG' });
  }
  if (revise && !reviseBlockOk(prompt)) {
    return json(400, { error: '改寫請求格式不符（須恰好一份 <<<REPORT <article>…</article> REPORT>>> 區塊）', code: 'BAD_REVISE_PROMPT' });
  }
  if (support && !supportBlockOk(prompt)) {
    return json(400, { error: '摘要比對請求格式不符（須恰好一個位於末尾的 <<<SOURCES … SOURCES>>> 區塊）', code: 'BAD_SUPPORT_PROMPT' });
  }
  if (revise || support) {
    const ip = (context && typeof context.ip === 'string' && context.ip) ||
      request.headers.get('x-nf-client-connection-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
    if (reviseRateLimited(ip)) return new Response(JSON.stringify({ error: '改寫請求過於頻繁，請稍後再試', code: 'RATE_LIMITED' }),
      { status: 429, headers: { 'content-type': 'application/json; charset=utf-8', 'retry-after': '120' } });
  }

  const catalog = await getCatalog(API_KEY);
  const inCatalog = id => typeof id === 'string' && catalog.models.some(m => m.id === id);
  const familyLatest = f => (catalog.models.find(m => m.family === f) || {}).id;
  let model;
  if (support) {
    // 摘要比對：判斷正確性優先，一律用最新的 Sonnet
    model = familyLatest('sonnet') || catalog.recommended;
  } else if (revise) {
    // 改寫：產生報告用 Haiku 時沿用 Haiku，其餘一律用最新的 Sonnet（不需要較貴的模型）
    const fam = inCatalog(body.model) && (parseModelId(body.model) || {}).family;
    model = (fam === 'haiku' ? body.model : familyLatest('sonnet')) || catalog.recommended;
  } else {
    model = inCatalog(body.model) ? body.model : catalog.recommended;
  }
  // revise 的輸出（修訂後的報告）只會比輸入短：上限依輸入長度縮小（預設會思考的模型多留思考空間）
  const maxTokens = support
    ? SUPPORT_MAX_TOKENS + (thinksByDefault(model) ? 16000 : 0)
    : revise
    ? Math.min(MAX_TOKENS, Math.max(REVISE_MIN_TOKENS, Math.ceil(prompt.length * 1.2)) + (thinksByDefault(model) ? 16000 : 0))
    : analyzeMaxTokens(model);

  // 提示快取（見檔案開頭 PROMPT_CACHE）：提示詞本身標一個快取點，確定「請求裡有 cache_control」，搜尋迴圈才會自動設快取點
  let cache = !(revise || support);
  const userMessages = () => [{ role: 'user', content: cache ? [{ type: 'text', text: prompt, cache_control: PROMPT_CACHE }] : prompt }];
  const callUpstream = msgs => fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      stream: true,                     // 串流是關鍵：讓連線持續有資料流動，避開逾時
      ...(supportsEffort(model) ? { output_config: { effort: EFFORT[mode] || EFFORT.analyze } } : {}),
      // 頂層的 cache_control＝自動快取：快取點放在最後一個可快取的區塊。pause_turn 接續時那是前一輪最後的內容，
      // 接續請求因此讀得到前一輪寫進快取的搜尋結果，不必整段重算
      ...(cache ? { cache_control: PROMPT_CACHE } : {}),
      messages: msgs,
      // revise／support：不帶 tools，模型無法搜尋或取得新資料
      ...(revise || support ? {} : { tools: webTools(model) }),
    }),
  });
  let upstream;
  try {
    upstream = await callUpstream(userMessages());
    // 萬一 API 不接受快取參數（400，錯誤訊息提到 cache_control）：拿掉快取重送一次。
    // 只是沒省到錢，總比整份分析失敗好；接續請求也跟著不帶快取（callUpstream 讀的是同一個 cache）
    if (cache && upstream.status === 400) {
      const detail = await upstream.clone().text().catch(() => '');
      if (/cache_control/i.test(detail)) {
        cache = false;
        try { await upstream.body?.cancel(); } catch (_) { /* 已讀完或已關閉 */ }
        upstream = await callUpstream(userMessages());
      }
    }
  } catch (e) {
    return json(502, { error: '無法連線至 Anthropic API：' + (e?.message || String(e)) });
  }

  // 上游錯誤：在開始串流前攔截，才能回傳正確的 HTTP 狀態碼給前端判斷
  if (!upstream.ok) {
    let detail = '';
    try { detail = await upstream.text(); } catch (_) { /* 讀不到錯誤內容：沿用預設訊息 */ }
    let message = `Anthropic API 錯誤（HTTP ${upstream.status}）`;
    try {
      const parsed = JSON.parse(detail);
      if (parsed?.error?.message) message = parsed.error.message;
    } catch (_) {
      if (detail) message = detail.slice(0, 300);
    }
    return json(upstream.status, { error: message, upstreamStatus: upstream.status });
  }

  // 把 SSE 串流轉送給瀏覽器（搜尋迴圈暫停時自動接續、閒置時送 keepalive、網頁全文不轉送）；x-model：實際使用的模型，供前端記錄
  const outBody = revise || support ? upstream.body : relay(upstream, { userMessages: userMessages(), next: callUpstream });
  return new Response(outBody, {
    status: 200,
    headers: {
      'x-model': model,
      'access-control-expose-headers': 'x-model',
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
      'access-control-allow-origin': '*',
    },
  });
};

export const config = { path: '/api/analyze' };
