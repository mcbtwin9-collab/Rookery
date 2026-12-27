// The unmodified Stockfish 19 full module is split for static delivery.
// Keep one same-origin object URL for the lifetime of the selected engine.
let ready=null,objectURL='',abort=null;
export async function networkURL(){
  if(objectURL)return objectURL;
  if(ready)return ready;
  const controller=new AbortController();
  abort=controller;
  const timeout=setTimeout(()=>controller.abort(),180000);
  ready=(async()=>{
    const blobs=await Promise.all(Array.from({length:19},async (_,i)=>{
      const r=await fetch(new URL('./engine/full-'+String(i).padStart(2,'0')+'.bin',import.meta.url),{signal:controller.signal,cache:'force-cache'});
      if(!r.ok)throw Error('Network part unavailable');
      return r.blob();
    }));
    const compressed=new Blob(blobs);
    const wasm=await new Response(compressed.stream().pipeThrough(new DecompressionStream('gzip'))).blob();
    if(wasm.size!==99169054||controller.signal.aborted)throw Error('Network unavailable');
    objectURL=URL.createObjectURL(new Blob([wasm],{type:'application/wasm'}));
    return objectURL;
  })();
  try{return await ready}
  finally{clearTimeout(timeout);if(abort===controller){abort=null;ready=null}}
}
export function releaseFull(){
  abort?.abort();abort=null;ready=null;
  if(objectURL)URL.revokeObjectURL(objectURL);
  objectURL='';
}
export const isReady=()=>!!objectURL;
