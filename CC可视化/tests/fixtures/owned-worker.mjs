// Harmless, bounded fixture. No network or credentials; all evidence stays in its supplied test directory.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const [mode, directory, ...extra] = process.argv.slice(2);
if (!['idle','orphan','child','grandchild','exit','arguments'].includes(mode) || !path.isAbsolute(directory)) throw new Error('Bad fixture arguments');
fs.writeFileSync(path.join(directory,`${mode}.json`),JSON.stringify({pid:process.pid,mode,extra}));
if (mode === 'exit' || mode === 'arguments') process.exit(0);
if (mode === 'orphan' || mode === 'child') {
  const c=spawn(process.execPath,[fileURLToPath(import.meta.url),mode==='orphan'?'child':'grandchild',directory],{detached:true,windowsHide:true,stdio:'ignore'});
  c.unref();
  if(mode==='orphan') process.exit(0);
}
const timer=setInterval(()=>fs.writeFileSync(path.join(directory,`${mode}.heartbeat`),String(Date.now())),50);
setTimeout(()=>{clearInterval(timer);process.exit(0);},20000); // even a broken test cannot run forever
