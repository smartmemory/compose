import { spawnSync } from 'node:child_process';

// A port that refuses connections, for as long as the test run lasts. It is chosen at runtime, because a fixed number in
// the shared test range (19000-19999) is not dead: 19997 answered with MongoDB's HTTP banner during the pre-push gate of
// 953051f5 (COMP-TEST-ISOLATION-FU-1). It lies below the range the system hands out to `listen(0)` (Linux from 32768,
// macOS from 49152): a number from that range was free when it was read, but another test could be given it later in the
// run, and its server then answered (BUG-COMPOSE-ROADMAP-FILE-OUT-OF-STEP-1). The child tries numbers until one refuses.
// Synchronous because several callers set COMPOSE_PORT at module top level.
const FIRST = 20000;
const LAST = 32767;
const PROBE = `const net=require('node:net');const refuses=(port,host)=>new Promise(done=>{`
  + `const s=net.connect({port,host});s.on('connect',()=>{s.destroy();done(false)});s.on('error',e=>done(host==='::1'||e.code==='ECONNREFUSED'));});`
  + `(async()=>{for(let i=0;i<50;i++){const p=${FIRST}+Math.floor(Math.random()*${LAST - FIRST + 1});`
  + `if(await refuses(p,'127.0.0.1')&&await refuses(p,'::1')){console.log(p);return;}}process.exit(1);})();`;

export function deadPortSync() {
  const r = spawnSync(process.execPath, ['-e', PROBE], { encoding: 'utf8' });
  const port = Number.parseInt(r.stdout, 10);
  if (r.status !== 0 || !Number.isInteger(port)) {
    throw new Error(`could not pick a refusing port: ${r.stderr || r.stdout}`);
  }
  return String(port);
}
