import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createStore} from '../server/state.mjs';
test('legacy office reducer retains multi-session tool attribution',()=>{
  const store=createStore();
  for(const [sid,cwd] of [['a','C:/test/a'],['b','C:/test/b']]) store.ingest({hook_event_name:'SessionStart',session_id:sid,cwd});
  store.ingest({hook_event_name:'PreToolUse',session_id:'a',agent_id:'worker',tool_name:'Read',tool_use_id:'t1',tool_input:{file_path:'src/a.js'}});
  store.ingest({hook_event_name:'PreToolUse',session_id:'b',tool_name:'Bash',tool_use_id:'t2',tool_input:{command:'echo fixture'}});
  assert.equal(store.snapshot('a').tools[0].agentKey,'worker');
  assert.equal(store.snapshot('b').tools.length,1);
  assert.equal(store.index().length,2);
});
