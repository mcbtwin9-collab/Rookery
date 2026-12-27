import {analyze,scan,threats} from './search.mjs';
self.onmessage=async({data:job})=>{
  let worker;
  try{
    const url=new URL(job.full?'./engine/stockfish-19-single.js':'./engine/stockfish-19-lite-single.js',import.meta.url);
    if(job.full)url.hash=encodeURIComponent(job.wasmURL);
    worker=new Worker(url);
    await (job.threats?threats:job.quick?scan:analyze)(worker,job,r=>self.postMessage(r));
  }catch(err){self.postMessage({error:err.message||'Engine unavailable'})}
  finally{worker?.terminate()}
};
