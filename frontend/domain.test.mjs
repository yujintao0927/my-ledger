import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAmount,money,validDate,validMonth,daysInMonth,shiftMonth,makeEntry,validateMonthly,localDate} from './domain.mjs';
test('exact yuan parsing and upper limit',()=>{
  assert.equal(parseAmount('25.50'),2550); assert.equal(parseAmount('0.29'),29);
  assert.equal(parseAmount('9999999.99'),999999999); assert.equal(parseAmount('1.1'),110);
  for(const v of ['', '0','-1','1.001','1e3','Infinity','NaN',' 2','2 ','10000000','0.00','.5','1.']) assert.throws(()=>parseAmount(v),undefined,v);
});
test('safe integer formatting including negative balances',()=>{
  assert.equal(money(97450),'974.50');assert.equal(money(-2550),'−25.50');
  assert.equal(money(Number.MAX_SAFE_INTEGER),'90,071,992,547,409.91');
  assert.throws(()=>money(Number.MAX_SAFE_INTEGER+1));
});
test('strict calendar and leap year boundaries',()=>{
  for(const date of ['0001-01-01','9999-12-31','2024-02-29','2000-02-29']) assert.ok(validDate(date));
  for(const date of ['0000-01-01','10000-01-01','2026-02-29','1900-02-29','2026-04-31','2026-1-01','2026-01-00','2026-13-01','2026-01-01Z']) assert.equal(validDate(date),false,date);
  assert.equal(daysInMonth('2024-02'),29);assert.equal(daysInMonth('2027-02'),28);
  assert.equal(validMonth('2026-1'),false);assert.equal(validMonth('0000-01'),false);
});
test('month navigation crosses year and stops at contract bounds',()=>{
  assert.equal(shiftMonth('2026-12',1),'2027-01');assert.equal(shiftMonth('2026-01',-1),'2025-12');
  assert.equal(shiftMonth('0001-01',-1),'0001-01');assert.equal(shiftMonth('9999-12',1),'9999-12');
});
test('local defaults do not use UTC date',()=>{assert.equal(localDate(new Date(2026,11,7,0,1)),'2026-12-07');});
test('payload has only contract fields and counts Unicode code points',()=>{
  assert.deepEqual(makeEntry('expense','25.50','2026-12-07',' 午餐 '),{type:'expense',amountFen:2550,occurredOn:'2026-12-07',note:'午餐'});
  assert.equal([...makeEntry('income','1','0001-01-01','😀'.repeat(200)).note].length,200);
  assert.throws(()=>makeEntry('income','1','2026-12-07','😀'.repeat(201)),{field:'note'});
  assert.throws(()=>makeEntry('other','1','2026-12-07',''),{field:'type'});
  assert.throws(()=>makeEntry('income','1.001','2026-12-07',''),{field:'amountFen'});
  assert.throws(()=>makeEntry('income','1','2026-02-29',''),{field:'occurredOn'});
});
function fixture(month='2024-02') {
  return {month,incomeFen:0,expenseFen:0,balanceFen:0,entryCount:0,daily:Array.from({length:daysInMonth(month)},(_,i)=>({date:month+'-'+String(i+1).padStart(2,'0'),incomeFen:0,expenseFen:0}))};
}
test('whole empty month and daily sums verified',()=>{
  const month='2024-02',entries={month,items:[]},summary=fixture(month);
  assert.equal(validateMonthly(entries,summary,month).summary.daily.length,29);
  summary.daily.pop();assert.throws(()=>validateMonthly(entries,summary,month));
  const mismatch=fixture(month);mismatch.incomeFen=100;mismatch.balanceFen=100;
  assert.throws(()=>validateMonthly(entries,mismatch,month));
});
test('unsafe and wrong-month data rejected rather than shown as zero',()=>{
  const month='2024-02',entries={month,items:[]},summary=fixture(month);
  assert.throws(()=>validateMonthly({...entries,month:'2024-03'},summary,month));
  summary.incomeFen=Number.MAX_SAFE_INTEGER+1;assert.throws(()=>validateMonthly(entries,summary,month));
});
