import {analyze,scan,threats} from './search.mjs?v=871512f38854';
let active;
self.onmessage=async({data:job})=>{
  if(job.priority){if(active)active.selected=job.priority;return}
  active=job;
  let worker;
  try{
    // A cached worker response can lose its URL fragment. Pass the local
    // module handle through the worker name so it never goes to the server.
    const url=new URL(job.full?'./engine/full-worker.js':'./engine/stockfish-19-lite-single.js',import.meta.url);
    worker=new Worker(url,job.full?{name:job.wasmURL}:{});
    await (job.threats?threats:job.quick?scan:analyze)(worker,job,r=>self.postMessage(r));
  }catch(err){self.postMessage({error:err.message||'Engine unavailable'})}
  finally{worker?.terminate()}
};
