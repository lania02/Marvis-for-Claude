// Deliberate controller exit: no dispose(), stop(), or crash recovery pretending to own old handles.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { uuid } from '../../server/hub/schema.mjs';
import { launchOwnedProcess } from '../../server/runtime/owned-process.mjs';
const directory=process.argv[2];
if(!path.isAbsolute(directory))throw new Error('Absolute fixture path required');
const owner=await launchOwnedProcess({executable:process.execPath,
  args:[fileURLToPath(new URL('./owned-worker.mjs',import.meta.url)),'orphan',directory],cwd:directory,
  binding:{workspaceId:uuid(),runId:uuid(),instanceId:uuid(),leaseEpoch:0},confirmLaunch:true});
const start=Date.now();
while(!await fs.stat(path.join(directory,'grandchild.heartbeat')).then(()=>true).catch(()=>false)) {
  if(Date.now()-start>6000)throw new Error('Fixture descendant did not start');await delay(50);
}
await fs.writeFile(path.join(directory,'controller-last-observation.json'),JSON.stringify(await owner.observe()));
process.exit(77);
