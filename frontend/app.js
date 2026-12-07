import {localDate,validMonth,shiftMonth,makeEntry,money,isEntry,validateMonthly} from './domain.mjs';
const $ = id=>document.getElementById(id);
const monthInput=$('month'), form=$('entry-form'), fields=$('entry-fields');
const state={month:localDate().slice(0,7),generation:0,controller:null,saving:false};
monthInput.value=state.month;
$('date').value=localDate();
function message(text, kind='') {
  $('form-message').textContent=text; $('form-message').className='form-message '+kind;
}
class ApiError extends Error {
  constructor(message,code,field){super(message);this.code=code;this.field=field;}
}
async function request(path, options={}, expected=200) {
  const controller=new AbortController();
  const relay=()=>controller.abort();
  options.signal?.addEventListener('abort',relay,{once:true});
  const timer=setTimeout(()=>controller.abort(),15000);
  try {
    const response=await fetch(path,{...options,signal:controller.signal,cache:'no-store',headers:{Accept:'application/json',...options.headers}});
    let data;
    try {data=await response.json();} catch {throw new ApiError('服务返回了无法识别的响应。','INVALID_RESPONSE');}
    if (response.status!==expected) {
      throw new ApiError(data?.error?.message || '本地服务暂时无法完成请求。',data?.error?.code || 'HTTP_ERROR',data?.error?.field);
    }
    return data;
  } catch(error) {
    if (options.signal?.aborted) throw error;
    if (error instanceof ApiError) throw error;
    throw new ApiError('无法连接本地服务，或请求已超时。','NETWORK_ERROR');
  } finally { clearTimeout(timer); options.signal?.removeEventListener('abort',relay); }
}
function renderTotals(summary) {
  const container=$('totals');container.replaceChildren();
  [['本月收入','incomeFen','income','收入合计'],['本月支出','expenseFen','expense','支出合计'],['本月结余','balanceFen','','收入 − 支出']].forEach(([label,key,cls,hint])=>{
    const dl=document.createElement('dl');dl.className='metric';
    const dt=document.createElement('dt');dt.textContent=label;
    const dd=document.createElement('dd');dd.className=cls;dd.textContent=summary ? money(summary[key]) : '—';
    const small=document.createElement('small');small.textContent=hint;
    dl.append(dt,dd,small);container.append(dl);
  });
}
function renderState(text,error=false) {
  for (const id of ['chart','entries']) {
    const box=document.createElement('p');box.className='state-box'+(error?' error':'');box.textContent=text;$(id).replaceChildren(box);
  }
}
const ns='http://www.w3.org/2000/svg';
function svgNode(tag,attrs={},text) {
  const el=document.createElementNS(ns,tag);
  Object.entries(attrs).forEach(([k,v])=>el.setAttribute(k,String(v)));
  if(text!==undefined)el.textContent=text;
  return el;
}
function renderChart(summary) {
  const wrap=document.createElement('div');wrap.className='chart-scroll';
  const svg=svgNode('svg',{viewBox:'0 0 820 275',role:'group','aria-label':state.month+'每日收入与支出柱状图，单位元'});
  const max=Math.max(100,...summary.daily.flatMap(d=>[d.incomeFen,d.expenseFen]));
  // BigInt keeps tick amounts exact even at the safe-integer boundary.
  const top=max;
  for(let i=0;i<=4;i++){
    const y=22+i*49;
    svg.append(svgNode('line',{x1:80,y1:y,x2:807,y2:y,stroke:'#e5ecec','stroke-dasharray':i===4?'0':'3 4'}));
    svg.append(svgNode('text',{x:70,y:y+4,'text-anchor':'end'},money(Number(BigInt(top)*(4n-BigInt(i))/4n))));
  }
  const readout=document.createElement('p');readout.className='chart-readout';
  readout.textContent=summary.entryCount===0 ? '本月还没有记账。每天的零收支也保留在图中。' : '悬停或用 Tab 键查看每日金额；横轴为日期，纵轴为金额（元）。';
  const step=724/summary.daily.length;
  summary.daily.forEach((day,index)=>{
    const x=82+index*step;
    const description=day.date+'：收入 '+money(day.incomeFen)+' 元，支出 '+money(day.expenseFen)+' 元';
    const group=svgNode('g',{class:'day',tabindex:0,role:'img','aria-label':description});
    group.append(svgNode('title',{},description),svgNode('rect',{class:'hit',x,y:18,width:step,height:207,fill:'transparent'}));
    [day.incomeFen,day.expenseFen].forEach((value,i)=>{
      const height=value/top*196;
      group.append(svgNode('rect',{x:x+3+i*(step/2-2),y:218-height,width:Math.max(3,step/2-4),height,rx:2,fill:i===0?'#15766c':'#b45641','pointer-events':'none'}));
    });
    group.append(svgNode('text',{x:x+step/2,y:242,'text-anchor':'middle','pointer-events':'none'},String(index+1).padStart(2,'0')));
    group.addEventListener('mouseenter',()=>{readout.textContent=description;});
    group.addEventListener('focus',()=>{readout.textContent=description;});
    svg.append(group);
  });
  svg.append(svgNode('text',{x:807,y:267,'text-anchor':'end'},'日期（日）'));
  wrap.append(svg);$('chart').replaceChildren(readout,wrap);
}
function renderEntries(items) {
  $('entry-count').textContent=items.length+' 笔记录';
  if(!items.length){
    const box=document.createElement('div');box.className='state-box';
    const title=document.createElement('strong');title.textContent='本月还没有记账';
    box.append(title,document.createTextNode('从记下第一笔收支开始。'));$('entries').replaceChildren(box);return;
  }
  const wrap=document.createElement('div');wrap.className='table-scroll';
  const table=document.createElement('table');
  const caption=document.createElement('caption');caption.className='sr-only';caption.textContent=state.month+'全部收支明细';table.append(caption);
  const head=document.createElement('thead'),tr=document.createElement('tr');
  ['日期','类型','备注','金额（元）'].forEach(text=>{const th=document.createElement('th');th.scope='col';th.textContent=text;tr.append(th);});head.append(tr);table.append(head);
  const body=document.createElement('tbody');
  // Preserve the stable ordering supplied by the API.
  items.forEach(entry=>{
    const row=document.createElement('tr');
    [entry.occurredOn,entry.type==='income'?'收入':'支出',entry.note||'—',(entry.type==='income'?'+':'−')+money(entry.amountFen)].forEach((text,i)=>{
      const td=document.createElement('td');td.textContent=text;
      if(i===1 || i===3)td.className=entry.type;
      row.append(td);
    });body.append(row);
  });table.append(body);wrap.append(table);$('entries').replaceChildren(wrap);
}
async function loadMonth() {
  state.controller?.abort();state.controller=new AbortController();
  const generation=++state.generation,month=state.month;
  renderTotals(null);renderState('正在读取这个月的账本…');$('entry-count').textContent='';
  $('load-status').textContent='正在加载 '+month+'…';$('load-status').className='load-status';
  $('previous').disabled=month==='0001-01';$('next').disabled=month==='9999-12';
  try {
    const query='?month='+encodeURIComponent(month), options={signal:state.controller.signal};
    const [entries,summary]=await Promise.all([request('/api/entries'+query,options),request('/api/monthly-summary'+query,options)]);
    if(generation!==state.generation)return;
    const data=validateMonthly(entries,summary,month);
    renderTotals(data.summary);renderChart(data.summary);renderEntries(data.items);
    $('load-status').textContent=month+' · 共 '+summary.entryCount+' 笔收支';
  } catch(error) {
    if(generation!==state.generation)return;
    state.controller.abort();
    renderTotals(null);renderState('账本读取失败，请点击“刷新数据”重试。',true);
    $('load-status').textContent=error.message;$('load-status').className='load-status error';
  }
}
function selectMonth(value) {
  if(!validMonth(value)){monthInput.value=state.month;return;}
  state.month=value;monthInput.value=value;loadMonth();
}
monthInput.addEventListener('change',()=>selectMonth(monthInput.value));
$('previous').addEventListener('click',()=>selectMonth(shiftMonth(state.month,-1)));
$('next').addEventListener('click',()=>selectMonth(shiftMonth(state.month,1)));
$('current').addEventListener('click',()=>selectMonth(localDate().slice(0,7)));
$('refresh').addEventListener('click',loadMonth);
$('note').addEventListener('input',()=>{$('note-count').textContent=[...$('note').value.trim()].length+' / 200';});
form.addEventListener('input',event=>event.target.removeAttribute('aria-invalid'));
form.addEventListener('submit',async event=>{
  event.preventDefault();if(state.saving)return;
  form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
  let entry;
  try {entry=makeEntry(form.elements.type.value,$('amount').value,$('date').value,$('note').value);}
  catch(error){message(error.message,'error');focusField(error.field);return;}
  state.saving=true;fields.disabled=true;$('save').textContent='正在保存…';message('正在保存，请稍候。');
  try {
    const result=await request('/api/entries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(entry)},201);
    if(!isEntry(result) || ['type','amountFen','occurredOn','note'].some(k=>result[k]!==entry[k])) throw new ApiError('保存响应异常。','INVALID_RESPONSE');
    $('amount').value='';$('note').value='';$('note-count').textContent='0 / 200';
    const savedMonth=entry.occurredOn.slice(0,7);
    message(savedMonth===state.month?'已保存这笔账。':'已保存到 '+savedMonth+'，当前查看月份保持不变。','success');
    await loadMonth();
  } catch(error) {
    const uncertain=['NETWORK_ERROR','INVALID_RESPONSE','INTERNAL_ERROR','HTTP_ERROR'].includes(error.code);
    message(uncertain?'未能确认保存结果。请先查看 '+entry.occurredOn+' 的明细，确认没有记录后再决定是否重试。':error.message,'error');
    if(error.code==='VALIDATION_ERROR'){fields.disabled=false;focusField(error.field);}
  } finally {state.saving=false;fields.disabled=false;$('save').textContent='保存这笔账';}
});
function focusField(field) {
  const input={amountFen:$('amount'),occurredOn:$('date'),note:$('note'),type:form.querySelector('[name=type]')}[field];
  if(input){input.setAttribute('aria-invalid','true');input.focus();}
}
loadMonth();
