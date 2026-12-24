import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../recorder/store.mjs';
import {profiles} from '../delivery/profile.mjs';
import {current} from '../delivery/markers.mjs';
import {priorProfile,collect,freeze,finish,validate} from './review.mjs';
import {stats,chart,labels} from './report.mjs';

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'review fixture '));
  const store=new Store(path.join(dir,'records.sqlite3')),db=store.db;
  const h=new DatabaseSync(':memory:');
  t.after(()=>{store.close();h.close();fs.rmSync(dir,{recursive:true,force:true});});
  const now=new Date('2026-11-09T15:00:00Z'),at=new Date(+now-60000).toISOString();
  h.exec('CREATE TABLE thread_items(thread_id,turn_id,item_type,item_json,rollout_ordinal,created_at_ms,completed_at_ms)');
  const user=text=>JSON.stringify({type:'userMessage',content:[{type:'text',text}]});
  const answer=text=>JSON.stringify({type:'agentMessage',phase:'final_answer',text});
  for(const [i,item] of [user('Consider options'),answer('Two choices'),answer('Future answer')].entries())
    h.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?,?)').run('chat','source',JSON.parse(item).type,item,i,+now-90000+i*30000,null);
  const p=profiles()['04'];
  for(const id of ['ok','automated','ambiguous','empty','foreign','noSource','missing','late']){
    const text=id==='empty'?'No useful next message suggested.':'Consider costs';
    db.prepare('INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,1)').run(id,id,'local','chat',id==='noSource'?'other':'source',text,
      JSON.stringify({text,predictionProfileHash:id==='foreign'?'x':p.formattedHash}),at,at);
    db.prepare('INSERT INTO comparison_state(prediction_id,status,thread_id,turn_id,item_id,kind,checked_at) VALUES(?,?,?,?,?,?,?)')
      .run(id,id==='ambiguous'?'ambiguous':'paired','chat',id,'selected','native',at);
    db.prepare('INSERT INTO pairs VALUES(?,?,?,?)').run(id,'chat',id,'native');
    for(const item of ['wrong','selected']){
      if(id==='missing'&&item==='selected')continue;
      const text=id==='automated'?'<send_user_message_question_reply>':item;
      db.prepare('INSERT INTO submissions VALUES(?,?,?,?,?,?,?)').run('chat',id,item,text,user(text),+now-(id==='late'?80000:10000),1);
    }
  }
  return {db,h,dir,now};
}
test('only exact eligible targets with prior context enter a review',t=>{
  const {db,h,now}=fixture(t);
  db.exec('PRAGMA query_only=ON');
  const b=collect(db,h,7,now);
  assert.equal(b.originals,8);
  assert.deepEqual(b.cases.map(c=>c.id),['ok']);
  assert.equal(b.cases[0].actual,'selected');
  assert.deepEqual(b.cases[0].answers,['Two choices']);
  assert.equal(Object.values(b.excluded).reduce((a,b)=>a+b),7);
  assert.equal(collect(db,null,7,now).cases.length,0);
  assert.equal(collect(db,h,1,new Date(+now+172800000)).originals,0);
  assert.throws(()=>collect(db,h,0,now));
});
test('review keeps marker context and separates earlier installation profiles',t=>{
  const {db,h,now}=fixture(t);
  const body='Consider costs', formatting={...current,body};
  const text='\n'+current.open+' '+body+'\n\n'+current.close+'\n\n';
  const update=predictionProfileHash=>db.prepare("UPDATE predictions SET text=?,raw_json=? WHERE id='ok'")
    .run(text,JSON.stringify({text,formatting,predictionProfileHash}));
  update(profiles()['04'].formattedHash);
  db.prepare("UPDATE submissions SET text=? WHERE turn_id='ok' AND item_id='selected'").run('before'+text+'after');
  assert.deepEqual(collect(db,h,7,now).cases[0].spans,{status:'intact',inside:body,before:'before\n',after:'\n\nafter'});
  update(priorProfile);
  assert.equal(collect(db,h,7,now).cases.length,0);
  assert.equal(collect(db,h,7,now,priorProfile).cases.length,1);
  const custom=profiles('Mention tradeoffs.')['04'].formattedHash;
  update(custom);
  assert.equal(collect(db,h,7,now).cases.length,0);
  assert.equal(collect(db,h,7,now,custom).cases.length,1);
});
test('pivots and unknowns outside close fit, Monday boundaries',()=>{
  const s=stats([...labels,'Unassessed'].map(outcome=>({outcome})));
  assert.equal(s.rate,'50%');assert.equal(s.n,5);
  assert.equal(stats([{outcome:'User Pivot'}]).rate,'N/A');
  assert.match(chart([{day:'2026-11-08',outcome:'One Shot'}],true),/2026-11-02/);
});
test('immutable snapshots, safe notes and overlap handled once',t=>{
  const {dir,db,h,now}=fixture(t);
  for(const i of [0,1]){
    const b=collect(db,h,7,new Date(+now+i*1000));
    const {folder}=freeze(b,dir),id=path.basename(folder),file=path.join(folder,'ratings.json');
    const form=JSON.parse(fs.readFileSync(file,'utf8'));
    assert.throws(()=>finish(id,dir));
    Object.assign(form.ratings[0],{outcome:i?'Mostly Wrong':'One Shot',reason:'<script>bad</script>'});
    assert.throws(()=>validate(b,form),/summary/);
    Object.assign(form.summary,{finding:'<script>unsafe</script>',cases:[2],limits:'One case',nextTest:'Compare like tasks'});
    assert.throws(()=>validate(b,form),/summary/);
    form.summary.cases=[1];
    assert.throws(()=>validate({...b,zone:'elsewhere'},form));
    fs.writeFileSync(file,JSON.stringify(form));
    const html=fs.readFileSync(finish(id,dir),'utf8');
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('Compare like tasks')&&html.includes('Cases 1'));
    assert.equal(html.split('Personal trends')[1].match(/100%<\/b>/g).length,2);
    form.ratings[0].reason='new';
    fs.writeFileSync(file,JSON.stringify(form));
    assert.throws(()=>finish(id,dir),/frozen/);
  }
});
test('empty review remains unscored',t=>{
  const {dir,db,h,now}=fixture(t);
  const b=collect(db,h,1,new Date(+now+172800000));
  const {folder}=freeze(b,dir);
  assert.match(fs.readFileSync(finish(path.basename(folder),dir),'utf8'),/No assessed originals/);
});
