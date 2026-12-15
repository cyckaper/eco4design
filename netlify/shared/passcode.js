// 通行碼驗證（analyze／jobs／verify／pdf-text 四個端點共用同一套規則）
//
// QI_PASSCODE          主通行碼（課程用，不過期）。沒設時各端點維持原本的行為，本模組不會被呼叫。
// QI_GUEST_PASSCODES   選填：有期限的來賓通行碼（例如給計畫審查委員、工作坊學員）。
//                      以逗號、分號或換行分隔，每筆寫成「通行碼@YYYY-MM-DD」，到期日當天（臺灣時間 23:59:59）以前有效，
//                      過期回 PASSCODE_EXPIRED。例：QI_GUEST_PASSCODES=review-2027-abcd@2027-07-31,workshop-0312@2027-03-12
//
// 安全上的取捨：
// - 來賓通行碼只在設了 QI_PASSCODE 時才有作用（沒有主通行碼的站台不會因為多設一個變數而改變行為）。
// - 格式不對的項目一律忽略、不放行：沒有「@日期」、日期不存在（如 2027-02-30）、通行碼短於 8 個字、
//   或與主通行碼相同（那會讓主通行碼跟著過期）。寧可擋掉寫錯的設定，也不要放行一組沒有期限的通行碼。
// - 過期才回 PASSCODE_EXPIRED，讓使用者知道該向誰要新的；沒設過的字串一律回 PASSCODE_INVALID。

const TAIPEI_OFFSET_H = 8;
export const GUEST_MIN_LENGTH = 8;

// 'YYYY-MM-DD' → 該日臺灣時間結束的 UTC 毫秒（隔日 00:00 +08:00）；日期不存在回 null
export function expiryEndMs(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return Date.UTC(y, mo - 1, d + 1) - TAIPEI_OFFSET_H * 3600 * 1000;
}

// 解析 QI_GUEST_PASSCODES → [{ code, expires: 'YYYY-MM-DD', endMs }]；寫錯的項目不會出現在結果裡
export function parseGuestPasscodes(raw, mainPasscode) {
  const out = [];
  if (typeof raw !== 'string' || !raw.trim()) return out;
  const main = typeof mainPasscode === 'string' ? mainPasscode.trim() : '';
  for (const item of raw.split(/[,;\n]/)) {
    const s = item.trim();
    const at = s.lastIndexOf('@');
    if (at <= 0) continue;
    const code = s.slice(0, at).trim(), expires = s.slice(at + 1).trim();
    const endMs = expiryEndMs(expires);
    if (endMs == null || code.length < GUEST_MIN_LENGTH || code === main) continue;
    if (out.some(g => g.code === code)) continue;   // 同一組重複設定時以第一筆為準
    out.push({ code, expires, endMs });
  }
  return out;
}

// given：請求帶來的通行碼（非字串一律視為未提供）；回傳
//   { ok: true, kind: 'main' | 'guest', expires? }
//   { ok: false, code: 'PASSCODE_REQUIRED' | 'PASSCODE_INVALID' | 'PASSCODE_EXPIRED', expires? }
export function checkPasscode(given, mainPasscode, guestRaw, nowMs = Date.now()) {
  const g = typeof given === 'string' ? given.trim() : '';
  if (!g) return { ok: false, code: 'PASSCODE_REQUIRED' };
  if (g === mainPasscode) return { ok: true, kind: 'main' };
  const guest = parseGuestPasscodes(guestRaw, mainPasscode).find(x => x.code === g);
  if (!guest) return { ok: false, code: 'PASSCODE_INVALID' };
  if (nowMs >= guest.endMs) return { ok: false, code: 'PASSCODE_EXPIRED', expires: guest.expires };
  return { ok: true, kind: 'guest', expires: guest.expires };
}

export const PASSCODE_ERROR_ZH = {
  PASSCODE_REQUIRED: '需要通行碼',
  PASSCODE_INVALID: '通行碼不正確',
  PASSCODE_EXPIRED: '通行碼已過期',
};
