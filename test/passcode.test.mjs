// 通行碼驗證（shared/passcode.js）：主通行碼＋有期限的來賓通行碼
//   node test/passcode.test.mjs
import { checkPasscode, parseGuestPasscodes, expiryEndMs, GUEST_MIN_LENGTH } from '../netlify/shared/passcode.js';

const results = [];
let failed = 0;
const check = (name, pass, got) => { results.push(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : `\n        got: ${JSON.stringify(got)}`}`); if (!pass) failed++; };
const MAIN = 'course-main-pass';
const T = iso => Date.parse(iso);

// ── 到期日：當天臺灣時間結束 ──
check('expiryEndMs：2027-07-31 → 臺灣時間 8/1 00:00', expiryEndMs('2027-07-31') === T('2027-07-31T16:00:00Z'), expiryEndMs('2027-07-31'));
check('expiryEndMs：月底跨月', expiryEndMs('2027-12-31') === T('2027-12-31T16:00:00Z'), expiryEndMs('2027-12-31'));
check('expiryEndMs：不存在的日期 → null', expiryEndMs('2027-02-30') === null, expiryEndMs('2027-02-30'));
check('expiryEndMs：閏年 2028-02-29 存在', expiryEndMs('2028-02-29') === T('2028-02-29T16:00:00Z'), expiryEndMs('2028-02-29'));
for (const bad of ['', '2027-7-31', '20270731', '2027/07/31', 'never', null, undefined, '2027-13-01', '2027-00-10'])
  check(`expiryEndMs：格式不對（${String(bad)}）→ null`, expiryEndMs(bad) === null, expiryEndMs(bad));

// ── 解析 ──
let g = parseGuestPasscodes('review-2027-abcd@2027-07-31, workshop-0312@2027-03-12;\n third-code-xyz@2028-01-15', MAIN);
check('解析：逗號、分號、換行都可分隔', g.length === 3 && g[0].code === 'review-2027-abcd' && g[2].expires === '2028-01-15', g);
g = parseGuestPasscodes('a@b-code-long@2027-07-31', MAIN);
check('解析：通行碼本身含 @ 時，以最後一個 @ 分開', g.length === 1 && g[0].code === 'a@b-code-long', g);
check('解析：沒有 @日期 的項目忽略', parseGuestPasscodes('just-a-code-without-date', MAIN).length === 0);
check('解析：日期不存在的項目忽略', parseGuestPasscodes('review-2027-abcd@2027-02-30', MAIN).length === 0);
check(`解析：短於 ${GUEST_MIN_LENGTH} 個字的項目忽略`, parseGuestPasscodes('short@2027-07-31', MAIN).length === 0);
check('解析：與主通行碼相同的項目忽略（主通行碼不會因此過期）', parseGuestPasscodes(MAIN + '@2020-01-01', MAIN).length === 0);
check('解析：重複的通行碼以第一筆為準', (g = parseGuestPasscodes('review-2027-abcd@2027-07-31,review-2027-abcd@2030-01-01', MAIN)).length === 1 && g[0].expires === '2027-07-31', g);
for (const empty of [undefined, null, '', '   ', 42, {}])
  check(`解析：沒設或不是字串（${JSON.stringify(empty)}）→ 空`, parseGuestPasscodes(empty, MAIN).length === 0);

// ── 驗證 ──
const GUEST = 'review-2027-abcd@2027-07-31';
const at = iso => T(iso);
let r = checkPasscode(MAIN, MAIN, GUEST, at('2030-01-01T00:00:00Z'));
check('主通行碼：永遠有效', r.ok && r.kind === 'main', r);
r = checkPasscode('  ' + MAIN + ' ', MAIN, GUEST, at('2027-01-01T00:00:00Z'));
check('主通行碼：前後空白會去掉', r.ok && r.kind === 'main', r);
for (const none of [undefined, null, '', '   ', 123, {}, ['x']]) {
  r = checkPasscode(none, MAIN, GUEST, at('2027-01-01T00:00:00Z'));
  check(`未提供（${JSON.stringify(none)}）→ PASSCODE_REQUIRED`, !r.ok && r.code === 'PASSCODE_REQUIRED', r);
}
r = checkPasscode('review-2027-abcd', MAIN, GUEST, at('2026-12-31T00:00:00Z'));
check('來賓通行碼：期限內 → ok（guest，附到期日）', r.ok && r.kind === 'guest' && r.expires === '2027-07-31', r);
r = checkPasscode('review-2027-abcd', MAIN, GUEST, at('2027-07-31T15:59:59.999Z'));
check('來賓通行碼：到期日最後一毫秒仍有效', r.ok, r);
r = checkPasscode('review-2027-abcd', MAIN, GUEST, at('2027-07-31T16:00:00Z'));
check('來賓通行碼：臺灣時間隔日 00:00 起 → PASSCODE_EXPIRED', !r.ok && r.code === 'PASSCODE_EXPIRED' && r.expires === '2027-07-31', r);
r = checkPasscode('review-2027-abcD', MAIN, GUEST, at('2027-01-01T00:00:00Z'));
check('來賓通行碼：大小寫不同 → PASSCODE_INVALID', !r.ok && r.code === 'PASSCODE_INVALID', r);
r = checkPasscode('wrong-code-0000', MAIN, GUEST, at('2027-01-01T00:00:00Z'));
check('沒設過的字串 → PASSCODE_INVALID（不洩漏有沒有來賓通行碼）', !r.ok && r.code === 'PASSCODE_INVALID' && !('expires' in r), r);
r = checkPasscode('review-2027-abcd', MAIN, undefined, at('2027-01-01T00:00:00Z'));
check('沒設 QI_GUEST_PASSCODES：來賓通行碼不存在 → PASSCODE_INVALID', !r.ok && r.code === 'PASSCODE_INVALID', r);
r = checkPasscode('review-2027-abcd@2027-07-31', MAIN, GUEST, at('2027-01-01T00:00:00Z'));
check('把「通行碼@日期」整串貼上 → PASSCODE_INVALID', !r.ok && r.code === 'PASSCODE_INVALID', r);
r = checkPasscode('short', MAIN, 'short@2099-01-01', at('2027-01-01T00:00:00Z'));
check('寫錯的設定不放行（過短）', !r.ok && r.code === 'PASSCODE_INVALID', r);
r = checkPasscode('review-2027-abcd', MAIN, 'review-2027-abcd', at('2027-01-01T00:00:00Z'));
check('寫錯的設定不放行（沒有到期日，不會變成永久通行碼）', !r.ok && r.code === 'PASSCODE_INVALID', r);

console.log(results.join('\n'));
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
