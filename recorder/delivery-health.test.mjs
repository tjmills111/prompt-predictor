import test from 'node:test';
import assert from 'node:assert/strict';
import {DeliveryHealth} from './delivery-health.mjs';
import {profiles} from '../delivery/profile.mjs';

function setup(){
  const alerts=[],now=Date.now();
  const h=new DeliveryHealth(r=>alerts.push(r),()=>now);
  const at=new Date(now).toISOString();
  h.profiles=profiles();
  h.selected=id=>id==='trial'?'04':'baseline';
  const target={hostId:'local',threadId:'original',generationTrigger:'live',latestTurnId:'t'};
  const {formattedHash,originalHash,model,effort,promptVersion}=h.profiles.baseline;
  const receipt={requestedAt:at,sourceTurnId:'t',responseId:'resp',generationSource:'personal_thread_sample',
    personalDraft:{mode:'baseline',formattedHash,originalHash,model,requestedEffort:effort,promptVersion},model,
    predictionProfileHash:formattedHash,configuredReasoningEffort:effort,promptVersion};
  return {alerts,h,at,target,receipt};
}
test('capture can stay healthy while delivery needs review',()=>{
  const {h,alerts}=setup();
  h.attached({state:'changed_binding',binding:'TL6G'});
  assert.deepEqual(alerts,['changed_binding_TL6G']);
  h.attached({state:'active'});
  assert.equal(h.problem,null);
});
test('quiet use, sampling decisions, old results, disabled delivery and unloaded catch-up are quiet',()=>{
  const {h,alerts,at,target}=setup();
  h.attached({state:'active'});
  h.onEvent({kind:'skipped_by_rate',at});
  h.receipt(target,{requestedAt:'2020-01-01'});
  h.onEvent({kind:'native_unloaded',at,threadId:target.threadId,sourceTurnId:'t'});
  h.receipt(target,{requestedAt:at,responseId:'native'});
  h.receipt({...target,generationTrigger:'catch_up'},{requestedAt:at,responseId:'native'});
  h.onEvent({kind:'selection',state:'native',at});
  h.receipt(target,{requestedAt:at,responseId:'native'});
  assert.deepEqual(alerts,[]);
});
test('unexpected default, mismatched profile and repeated errors surface independently',()=>{
  const {h,alerts,at,target,receipt}=setup();
  h.attached({state:'active'});
  h.receipt(target,{requestedAt:at,responseId:'native'});
  h.receipt(target,{...receipt,model:'unexpected'});
  h.receipt(target,receipt);
  assert.equal(h.problem,null);
  h.onEvent({kind:'error',at});h.onEvent({kind:'completed',at});h.onEvent({kind:'error',at});
  assert.equal(h.problem,null);
  h.onEvent({kind:'error',at});
  assert.deepEqual(alerts,['unexpected_native_draft','invalid_receipt','repeated_request_failure']);
});
test('self-consistent drift, wrong chat, and recovery followed by a new incident',()=>{
  const {h,alerts,at,target,receipt}=setup();
  h.attached({state:'active'});
  for(const delta of [{formattedHash:'other'},{originalHash:'other'},{model:'other'},{requestedEffort:'low'},{promptVersion:'other'}]){
    const proof={...receipt.personalDraft,...delta};
    h.receipt(target,{...receipt,personalDraft:proof,model:proof.model,promptVersion:proof.promptVersion,
      predictionProfileHash:proof.formattedHash,configuredReasoningEffort:proof.requestedEffort});
    assert.equal(h.problem,'invalid_receipt');
    assert.equal(h.lastReceipt,undefined);
  }
  assert.deepEqual(alerts,['invalid_receipt']);
  h.receipt(target,{...receipt,text:null,reasoningEffort:null,parentReasoningEffort:'high'});
  assert.equal(h.problem,null);
  h.receipt({...target,threadId:'trial'},receipt);
  h.onEvent({kind:'prompt_hash_mismatch',at});
  assert.deepEqual(alerts,['invalid_receipt','invalid_receipt','prompt_hash_mismatch']);
});
test('fallback exemption is scoped to the same turn and chat, even on catch-up',()=>{
  const {h,alerts,at,target}=setup();
  h.attached({state:'active'});
  h.onEvent({kind:'native_fallback',at,threadId:target.threadId,sourceTurnId:'t'});
  h.receipt(target,{requestedAt:at,responseId:'native'});
  assert.deepEqual(alerts,[]);
  h.receipt({...target,generationTrigger:'catch_up',latestTurnId:'other'},{requestedAt:at,responseId:'native'});
  assert.deepEqual(alerts,['unexpected_native_draft']);
});
test('cached live result replayed on catch-up after switching to 04 is inconclusive',()=>{
  const {h,alerts,at,target,receipt}=setup();
  h.attached({state:'active'});
  const later=new Date(Date.parse(at)+1000).toISOString();
  h.onEvent({kind:'selection',state:'active',revision:'trial',at:later});
  const t={...target,threadId:'trial',generationTrigger:'catch_up'};
  h.receipt(t,receipt);
  assert.equal(h.lastReceipt,undefined);
  const p=h.profiles['04'];
  h.receipt(t,{...receipt,requestedAt:later,promptVersion:p.promptVersion,predictionProfileHash:p.formattedHash,
    personalDraft:{...receipt.personalDraft,mode:'04',promptVersion:p.promptVersion,formattedHash:p.formattedHash,originalHash:p.originalHash}});
  assert.equal(h.lastReceipt.version,p.promptVersion);
  assert.deepEqual(alerts,[]);
});
test('a cached result or same-revision attach cannot clear a later warning',()=>{
  const {h,at,target,receipt}=setup();
  h.attached({state:'active',revision:'r'});
  h.receipt(target,receipt);
  h.now=()=>Date.parse(at)+1000;
  h.issue('mismatch');
  h.attached({state:'active',revision:'r'});
  h.receipt({...target,generationTrigger:'catch_up'},receipt);
  assert.equal(h.problem,'mismatch');
  assert.equal(h.lastReceipt.at,at);
  h.receipt(target,{...receipt,requestedAt:new Date(h.now()+1000).toISOString()});
  assert.equal(h.problem,null);
});
