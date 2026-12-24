export const labels=['One Shot','Small Tweak','Partial Hit','User Pivot','Mostly Wrong'];
const colors=['#12695d','#69b9a1','#f1b547','#a29bc6','#cf5e43'];
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function stats(rows){
  const counts=labels.map(l=>rows.filter(r=>r.outcome===l).length);
  const n=counts.reduce((a,b)=>a+b,0),eligible=n-counts[3],close=counts[0]+counts[1];
  return {counts,n,eligible,close,rate:eligible?Math.round(100*close/eligible)+'%':'N/A'};
}
function monday(day){
  const d=new Date(day+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
  return d.toISOString().slice(0,10);
}
export function chart(rows,weekly){
  const keys=Object.groupBy(rows,r=>weekly?monday(r.day):r.day);
  const lines=Object.keys(keys).sort().reverse().map(date=>{
    const {counts,n,eligible,close,rate}=stats(keys[date]);
    const bars=counts.map((v,i)=>v?'<i style="background:'+colors[i]+';width:'+100*v/n+'%" title="'+labels[i]+' · '+v+'"></i>':'').join('');
    return '<tr><td>'+esc(date)+'</td><td><div class="bar">'+bars+'</div><small>'+counts.join(' &nbsp; / &nbsp; ')+'</small></td><td>'+n+'</td><td><b>'+rate+'</b><br><small>'+close+' of '+eligible+'</small></td></tr>';
  });
  if(!lines.length)return '<p>No assessed originals in this view.</p>';
  return '<table><thead><tr><th>'+(weekly?'Week of':'Date')+'</th><th>Outcome mix</th><th>Rated</th><th>Close fit</th></tr></thead><tbody>'+lines.join('')+'</tbody></table>';
}
export function report(b,rows,history,summary){
  const rated=stats(rows);
  const legend=labels.map((v,i)=>'<span><i style="background:'+colors[i]+'"></i>'+v+'</span>').join('');
  const tile=(value,label)=>'<section><strong>'+value+'</strong>'+label+'</section>';
  const takeaway=!summary?.finding?'':`<article><small>REVIEW FINDING · Cases ${summary.cases.map(esc).join(', ')}</small>
<h2>${esc(summary.finding)}</h2>
${summary.counterexample?'<p><b>Counterexample</b> · '+esc(summary.counterexample)+'</p>':''}
${summary.nextTest?'<p><b>Next test</b> · '+esc(summary.nextTest)+'</p>':''}
<p><b>Limits</b> · ${esc(summary.limits)}</p></article>`;
  const exclusions=Object.entries(b.excluded).map(([k,v])=>esc(k)+' ('+v+')').join(', ')||'none';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Prompt Predictor · Local review</title>
<style>
*{box-sizing:border-box}body{background:#f4f5f1;color:#163532;font:16px/1.52 system-ui;margin:auto;max-width:1080px;padding:4vw}
h1,h2{letter-spacing:-.035em;line-height:1.1}h1{font-size:clamp(32px,5vw,56px);margin:14px 0}h2{margin-top:34px}
header{border-top:5px solid #12695d;padding-top:19px}small,p{color:#475f5b}small{font-size:13px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px}
section,article,details{background:white;padding:18px;border-radius:12px;margin:8px 0}strong{display:block;font-size:32px}
span{display:inline-flex;align-items:center;font-size:14px;margin:4px 16px 4px 0}i{display:block;height:14px;width:14px}span i{margin-right:6px;border-radius:4px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{text-align:left;border-bottom:1px solid #dae1dd;padding:10px 4px}td:nth-child(2){width:53%}.bar{display:flex;border-radius:6px;overflow:hidden}
summary{font-weight:650;cursor:pointer}details{overflow-wrap:anywhere}article{overflow:auto}
@media(max-width:560px){td,th{font-size:13px}article{padding:9px}small{font-size:11px}}
</style>
<header><b>PROMPT PREDICTOR &nbsp; / &nbsp; 04</b> &nbsp; Local review
<h1>How much of the draft carried through?</h1>
<p>${esc(b.from)} – ${esc(b.through)} · ${esc(b.zone)} · Immediate messages only · Cutoff ${esc(b.cutoff)}</p></header>
<div class="grid">${tile(b.originals,'Local originals')}${tile(rows.length,'Reviewable')}${tile(rated.n,'Assessed')}${tile(rated.rate,'Close fit · '+rated.close+' of '+rated.eligible)}</div>
<p>Close fit counts One Shot and Small Tweak among assessed cases excluding User Pivot. A small sample can move sharply. Acceptance, fit and usefulness answer different questions.</p>
<p>${new Set(rows.map(r=>JSON.stringify(r.target))).size} distinct sends · ${rows.filter(r=>r.shown).length} with a shown event · ${rows.filter(r=>r.accepted).length} with an acceptance event · ${rows.length-rated.n} unassessed. Missing events do not establish rejection. Exclusions: ${exclusions}.</p>
${takeaway}
<h2>This review</h2>${legend}<article>${chart(rows.filter(r=>r.outcome!=='Unassessed'),false)}</article>
<h2>Personal trends</h2><p>First assessed result per original across matching reviews through this cutoff. Only observed periods appear. Weeks start Monday and can be partial. Counts follow the legend order.</p>
${legend}<article><h3>Weekly</h3>${chart(history,true)}</article><article><h3>Daily</h3>${chart(history,false)}</article>
<h2>Case notes</h2>${rows.map((r,i)=>'<details><summary>'+esc(r.day)+' · '+(i+1)+' · '+esc(r.outcome)+'</summary><p>'+esc(r.reason)+'</p>Usefulness · '+esc(r.usefulness)+(r.improvement?'<p>Try · '+esc(r.improvement)+'</p>':'')+'</details>').join('')}
</html>`;
}
