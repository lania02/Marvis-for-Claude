import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyProbeFailure } from '../server/providers/failures.mjs';
import { subscriptionEnv, summarizeEvents, redact, runProbe } from '../experiment/live-handoff/probe.mjs';

test('subscription probe removes API/provider overrides without mutating parent env', () => {
  const before = { PATH:'bin', CODEX_HOME:'auth-root', ANTHROPIC_API_KEY:'synthetic',
    CODEX_API_KEY:'synthetic', OPENAI_BASE_URL:'synthetic', CLAUDE_CODE_USE_BEDROCK:'1', CLAUDECODE:'1' };
  const child = subscriptionEnv(before);
  assert.equal(child.PATH,'bin'); assert.equal(child.CODEX_HOME,'auth-root');
  for (const key of ['ANTHROPIC_API_KEY','CODEX_API_KEY','OPENAI_BASE_URL','CLAUDE_CODE_USE_BEDROCK','CLAUDECODE']) assert.ok(!(key in child));
  assert.equal(before.ANTHROPIC_API_KEY,'synthetic');
});
test('Claude result subtype success does not override is_error or promote an expired login to quota', () => {
  const result = summarizeEvents('claude', [
    {type:'system',subtype:'init',session_id:'synthetic-native-id',tools:[],model:'synthetic'},
    {type:'result',subtype:'success',is_error:true,result:'API Error: 401 OAuth access token has expired. Re-authenticate to continue.'},
  ]);
  assert.equal(result.success,false);
  assert.deepEqual(classifyProbeFailure({...result,exitCode:1}),{kind:'auth_required',action:'user_reauthenticate'});
  assert.equal(result.protocol[1].isError,true);
});
test('probe failure classification never invents weekly caps and protocol errors fail closed', () => {
  assert.equal(classifyProbeFailure({exitCode:1,finalText:'HTTP 429'}).kind,'rate_limited');
  assert.equal(classifyProbeFailure({exitCode:1,finalText:'401 expired token; quota endpoint'}).kind,'auth_required');
  assert.equal(classifyProbeFailure({exitCode:0,success:true,parseErrors:1}).kind,'protocol_error');
  assert.equal(classifyProbeFailure({exitCode:0,success:true,timedOut:true}).kind,'timeout');
  assert.equal(classifyProbeFailure({exitCode:0,success:true}),null);
  assert.equal(classifyProbeFailure({exitCode:0,success:true,finalText:'Documentation explains HTTP 401 and 429'}),null);
});
test('Codex protocol normalization keeps native ID and final answer without reasoning payloads', () => {
  const r=summarizeEvents('codex',[
    {type:'thread.started',thread_id:'thread/opaque'},
    {type:'item.completed',item:{type:'reasoning',text:'DO NOT PERSIST'}},
    {type:'item.completed',item:{type:'agent_message',text:'OK'}},
    {type:'turn.completed',usage:{input_tokens:1,output_tokens:1}},
  ]);
  assert.equal(r.nativeId,'thread/opaque');assert.equal(r.finalText,'OK');assert.equal(r.success,true);
  assert.ok(!JSON.stringify(r).includes('DO NOT PERSIST'));
});
test('probe requires explicit live opt-in before any filesystem or subprocess action', async () => {
  await assert.rejects(runProbe({provider:'claude'}),/confirm-live/);
});
test('probe diagnostic redaction removes common credentials and email fields', () => {
  const s=redact('Bearer synthetic-secret a@example.invalid sk-abcdefghijklmnopqrstuv');
  assert.ok(!s.includes('synthetic-secret'));assert.ok(!s.includes('a@example.invalid'));assert.ok(!s.includes('abcdefghijklmnopqrstuv'));
});
