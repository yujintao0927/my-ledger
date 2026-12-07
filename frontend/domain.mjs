export function localDate(now = new Date()) {
  return [String(now.getFullYear()).padStart(4, '0'), String(now.getMonth()+1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}
export function validMonth(value) { return /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value); }
export function daysInMonth(month) {
  if (!validMonth(month)) throw new Error('请选择有效月份。');
  const [year, m] = month.split('-').map(Number);
  return [31, year%4===0 && (year%100!==0 || year%400===0) ? 29 : 28,31,30,31,30,31,31,30,31,30,31][m-1];
}
export function validDate(value) {
  return typeof value === 'string' && /^(?!0000)\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value) && Number(value.slice(8))<=daysInMonth(value.slice(0,7));
}
export function shiftMonth(month, delta) {
  const [year,m] = month.split('-').map(Number);
  const index = (year-1)*12+m-1+delta;
  if (index<0 || index>=9999*12) return month;
  return String(Math.floor(index/12)+1).padStart(4,'0')+'-'+String(index%12+1).padStart(2,'0');
}
export function parseAmount(value) {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('请输入大于 0、最多两位小数的金额。');
  const [yuan, decimal=''] = value.split('.');
  const fen = BigInt(yuan)*100n+BigInt(decimal.padEnd(2,'0'));
  if (fen<1n || fen>999999999n) throw new Error('金额范围为 0.01 至 9,999,999.99 元。');
  return Number(fen);
}
export function money(fen) {
  if (!Number.isSafeInteger(fen)) throw new Error('接口返回了无效金额。');
  const raw = BigInt(fen);
  const absolute = raw<0n ? -raw : raw;
  return (raw<0n ? '−' : '')+(absolute/100n).toLocaleString('zh-CN')+'.'+String(absolute%100n).padStart(2,'0');
}
export function makeEntry(type, amount, occurredOn, note) {
  if (!['income','expense'].includes(type)) throw Object.assign(new Error('请选择收入或支出。'),{field:'type'});
  let amountFen;
  try { amountFen=parseAmount(amount); } catch(error) { error.field='amountFen'; throw error; }
  if (!validDate(occurredOn)) throw Object.assign(new Error('请选择有效日期，年份范围为 0001 至 9999。'),{field:'occurredOn'});
  note=note.trim();
  if ([...note].length>200) throw Object.assign(new Error('备注最多 200 个字符。'),{field:'note'});
  return {type,amountFen,occurredOn,note};
}
export function isEntry(e) {
  return e && typeof e.id==='string' && e.id.length>0 && ['income','expense'].includes(e.type) &&
    Number.isSafeInteger(e.amountFen) && e.amountFen>=1 && e.amountFen<=999999999 &&
    validDate(e.occurredOn) && typeof e.note==='string' && [...e.note].length<=200 &&
    typeof e.createdAt==='string' && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(e.createdAt) && Number.isFinite(Date.parse(e.createdAt));
}
export function validateMonthly(entries, summary, month) {
  const safe = x => Number.isSafeInteger(x) && x>=0;
  const fail=()=>{throw new Error('服务返回的数据不符合账本约定，请刷新或检查本地服务。');};
  if (!entries || entries.month!==month || !Array.isArray(entries.items) ||
      !entries.items.every(e=>isEntry(e) && e.occurredOn.startsWith(month+'-')) ||
      new Set(entries.items.map(e=>e.id)).size!==entries.items.length) fail();
  if (!summary || summary.month!==month || !['incomeFen','expenseFen','entryCount'].every(k=>safe(summary[k])) ||
      !Number.isSafeInteger(summary.balanceFen) || BigInt(summary.incomeFen)-BigInt(summary.expenseFen)!==BigInt(summary.balanceFen) ||
      !Array.isArray(summary.daily) || summary.daily.length!==daysInMonth(month)) fail();
  let income=0n, expense=0n;
  summary.daily.forEach((d,i)=>{
    if (!d || d.date!==month+'-'+String(i+1).padStart(2,'0') || !safe(d.incomeFen) || !safe(d.expenseFen)) fail();
    income+=BigInt(d.incomeFen); expense+=BigInt(d.expenseFen);
  });
  if (income!==BigInt(summary.incomeFen) || expense!==BigInt(summary.expenseFen)) fail();
  // The two GETs may reflect different snapshots; do not reject a legitimate concurrent write.
  return {items:entries.items,summary};
}
