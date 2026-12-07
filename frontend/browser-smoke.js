(async()=>{
const q=id=>document.getElementById(id), checks=[];
const check=(name,value)=>{if(!value)throw new Error(name);checks.push(name);};
const until=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw new Error('UI did not settle');};
check('unconfigured API shows failure without zero totals',q('load-status').textContent.includes('尚未连接')&&q('totals').textContent.includes('—'));
const {daysInMonth}=await import('/domain.mjs');
const originalFetch=window.fetch;window.__originalFetch=originalFetch;
const entries=[],calls=[];let mode='ok',postDelay=0;
window.fetch=async(path,options={})=>{
 calls.push({path,method:options.method||'GET',body:options.body});
 if(mode==='offline')throw new TypeError('offline');
 const url=new URL(path,location.href),month=url.searchParams.get('month');
 if(options.method==='POST'){
  if(postDelay)await new Promise(r=>setTimeout(r,postDelay));
  if(mode==='validation')return new Response(JSON.stringify({error:{code:'VALIDATION_ERROR',message:'日期无效',field:'occurredOn'}}),{status:400});
  const entry={...JSON.parse(options.body),id:'test_'+entries.length,createdAt:'2026-12-07T02:30:00Z'};
  entries.unshift(entry);return new Response(JSON.stringify(entry),{status:201});
 }
 const items=entries.filter(e=>e.occurredOn.startsWith(month+'-'));
 if(url.pathname==='/api/entries'){
  if(month==='2025-01')await new Promise(r=>setTimeout(r,150));
  return new Response(JSON.stringify({month,items}));
 }
 const daily=Array.from({length:daysInMonth(month)},(_,i)=>({date:month+'-'+String(i+1).padStart(2,'0'),incomeFen:0,expenseFen:0}));
 let incomeFen=0,expenseFen=0;
 for(const e of items){daily[Number(e.occurredOn.slice(8))-1][e.type+'Fen']+=e.amountFen;if(e.type==='income')incomeFen+=e.amountFen;else expenseFen+=e.amountFen;}
 return new Response(JSON.stringify({month,incomeFen,expenseFen,balanceFen:incomeFen-expenseFen,entryCount:items.length,daily}));
};
const month=value=>{q('month').value=value;q('month').dispatchEvent(new Event('change'));};
const submit=()=>q('entry-form').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));
month('2024-02');await until(()=>q('chart').querySelectorAll('.day').length===29);
check('leap month has 29 paired days and empty state',q('entries').textContent.includes('本月还没有记账')&&q('chart').querySelectorAll('.day rect:not(.hit)').length===58);
q('date').value='2024-02-29';q('amount').value='1.001';submit();
check('invalid decimal never posts',calls.every(c=>c.method!=='POST')&&q('amount').getAttribute('aria-invalid')==='true');
q('amount').value='1000.00';q('note').value='工资';document.querySelector('[name=type][value=income]').checked=true;submit();
await until(()=>!q('entry-fields').disabled);
check('income saved using exact contract',calls.find(c=>c.method==='POST').body===JSON.stringify({type:'income',amountFen:100000,occurredOn:'2024-02-29',note:'工资'}));
check('success clears only amount and note',q('amount').value===''&&q('note').value===''&&q('date').value==='2024-02-29'&&document.querySelector('[name=type]:checked').value==='income');
q('amount').value='25.50';q('note').value='<img src=x onerror=alert(1)>';document.querySelector('[name=type][value=expense]').checked=true;postDelay=100;
submit();submit();check('saving disables form',q('entry-fields').disabled);
await until(()=>!q('entry-fields').disabled);postDelay=0;
check('duplicate submit blocked',calls.filter(c=>c.method==='POST').length===2);
check('example totals and literal notes',q('totals').textContent.includes('1,000.00')&&q('totals').textContent.includes('25.50')&&q('totals').textContent.includes('974.50')&&!q('entries').querySelector('img'));
month('2024-03');await until(()=>q('load-status').textContent.includes('2024-03 ·'));
q('amount').value='1';q('note').value='跨月';submit();await until(()=>!q('entry-fields').disabled);
check('cross-month save preserves viewed month and announces destination',q('month').value==='2024-03'&&q('form-message').textContent.includes('2024-02'));
mode='validation';q('amount').value='3.50';q('note').value='保留';submit();await until(()=>!q('entry-fields').disabled);
check('server field error preserves form and focuses date',q('amount').value==='3.50'&&q('note').value==='保留'&&document.activeElement===q('date'));
mode='offline';submit();await until(()=>!q('entry-fields').disabled);
check('ambiguous save asks to check details without automatic retry',q('form-message').textContent.includes('先查看')&&q('amount').value==='3.50');
q('refresh').click();await until(()=>q('load-status').classList.contains('error'));
check('failed GET clears totals and is distinct from empty',q('totals').textContent.includes('—')&&q('entries').textContent.includes('读取失败'));
mode='ok';month('2025-01');month('2024-02');await until(()=>q('chart').querySelectorAll('.day').length===29);
await new Promise(r=>setTimeout(r,200));
check('stale month response ignored',q('month').value==='2024-02'&&q('load-status').textContent.includes('2024-02 ·'));
q('amount').value='';q('note').value='';q('form-message').textContent='';
q('entry-fields').querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
return {passed:checks.length,checks};
})()
