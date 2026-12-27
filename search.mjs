import {Chess} from './lib/chess.mjs';
import {passPosition} from './study.mjs';
import {accuracy,sound} from './hints.mjs';
import {inspect, facts, classify, candidates, value, variation} from './tactics.mjs';

export function parseInfo(text) {
  const m=text.match(/^info depth (\d+).*? multipv (\d+) score (cp|mate) (-?\d+)(.*?) pv ([a-h][1-8][a-h][1-8][qrbn]?(?: [a-h][1-8][a-h][1-8][qrbn]?)*)/);
  if(!m||/bound/.test(m[5]))return null;
  return {depth:+m[1],index:+m[2],[m[3]]:+m[4],pv:m[6].split(' ')};
}
export class Search {
  constructor(worker,startupMs=22000){
    this.worker=worker;
    this.ready=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Engine load timed out')),startupMs);
      worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message||'Engine error'));this.fail?.(Error('The engine stopped.'))};
      worker.onmessage=({data})=>{
        if(typeof data!=='string')return;
        if(data==='uciok'){this.send('isready');return}
        if(data==='readyok'){clearTimeout(timer);resolve();return}
        this.handle?.(data);
      };
      this.send('uci');
    });
  }
  send(s){this.worker.postMessage(s)}
  async run(position,n,depth,limit,moves=[],progress){
    await this.ready;
    return new Promise((resolve,reject)=>{
      let rows=[],complete=[],highest=0;
      const timer=setTimeout(()=>reject(Error('Analysis timed out')),limit+20000);
      this.fail=e=>{clearTimeout(timer);reject(e)};
      this.handle=(line)=>{
        if(line.startsWith('bestmove')){
          clearTimeout(timer);
          this.handle=null;
          if(!complete.length)complete=rows.filter(Boolean);
          if(!complete.length)return reject(Error('No legal variation was returned.'));
          resolve(complete);return;
        }
        if(!line.startsWith('info depth'))return;
        const row=parseInfo(line);
        if(!row)return;
        if(row.depth!==highest){rows=[];highest=row.depth}
        rows[row.index-1]=row;
        if(row.index===n&&rows.filter(Boolean).length===n){
          complete=rows.slice();
          progress?.(complete);
        }
      };
      this.send('setoption name MultiPV value '+n);
      this.send(position);
      this.send('go depth '+depth+' movetime '+limit+(moves.length?' searchmoves '+moves.join(' '):''));
    });
  }
}
function ranking(rows,map,passScore,final=false){
  const topFacts=map?.get(rows[0].pv[0]);
  const legalCount=map?.size;
  const completeField=final&&rows.length===legalCount&&rows.every(r=>map.has(r.pv[0]));
  return rows.map(r=>({
    ...classify(r,map?.get(r.pv[0]),rows[0],passScore,rows[1],legalCount,topFacts),
    completeField,legalCount:completeField?legalCount:undefined
  }));
}
async function waitingReference(engine,fen,rows,map){
  const best=rows[0];
  if(!best||best.depth<8||best.mate||!rows.some(r=>value(best)-value(r)<=20&&map.get(r.pv[0])?.quiet))return;
  const pass=passPosition(new Chess(fen));
  if(!pass)return;
  try{
    // Reversing the turn also reverses the sign of a UCI evaluation.
    const [row]=await engine.run('position fen '+pass,1,Math.min(best.depth,11),550);
    if(row&&!row.mate&&row.depth===Math.min(best.depth,11))return -value(row);
  }catch{} // A missing optional reference must not erase the main analysis.
}
// Verify the opponent's choice in a fresh, unrestricted MultiPV search.
// Scores stay in the defender's perspective here, even when Black captures.
export function bestCapture(f,replies){
  const rows=replies.filter(r=>!r.extra&&!r.limited&&Number.isFinite(value(r)))
    .sort((a,b)=>value(b)-value(a)||a.index-b.index);
  const best=rows[0];
  if(!best||best.depth<8)return null;
  const g=new Chess(f.m.after);
  for(const row of rows){
    if(row.depth!==best.depth)continue;
    const offer=f.offers.find(o=>o.take===row.pv[0]);
    if(!offer)continue;
    const m=g.moves({verbose:true}).find(m=>m.lan===offer.take);
    if(!m?.captured)continue;
    const capture=classify(row,facts(g,m,true),best);
    const grade=capture.kind==='brilliant'?'brilliant':accuracy({u:best.pv[0],score:value(best),mate:best.mate},capture);
    if(grade==='best'||grade==='brilliant')return {...offer,takeGrade:grade,takeDepth:row.depth};
  }
  return null;
}
async function verifyOffers(engine,position,rows,map){
  const ref=rows[0],best={u:ref.pv[0],score:value(ref),mate:ref.mate};
  for(const row of rows){
    const f=map.get(row.pv[0]);
    if(map.size===1||!f?.offers.length||row.depth!==ref.depth||value(ref)-value(row)>60)continue;
    const pick=classify(row,f,ref);
    if(pick.kind==='brilliant'||!sound(accuracy(best,pick)))continue;
    const next=position+(position.includes(' moves ')?' ':' moves ')+pick.u;
    const n=Math.min(5,new Chess(f.m.after).moves().length);
    try{
      const replies=await engine.run(next,n,Math.min(14,Math.max(10,ref.depth)),ref.depth>10?1300:550);
      f.verified=bestCapture(f,replies);
    }catch{f.verified=null}
  }
}
// A quiet ending can put the other player in zugzwang. Check that having
// to move actually hurts them by comparing two searches at equal depth.
async function checkZugzwang(engine,rows,map){
  const first=rows[0];
  if(!first||first.depth<8||map.size<2)return;
  for(const r of rows){
    if(value(first)-value(r)>60)break;
    const f=map.get(r.pv[0]);
    if(!f||f.check||f.tricky||f.offer||f.m.captured||f.m.promotion||f.targets.length)continue;
    const after=new Chess(f.m.after);
    if(after.board().flat().filter(Boolean).length>7)return;
    const pass=passPosition(after);
    if(!pass||after.moves().length<2)continue;
    try{
      const depth=Math.min(12,first.depth);
      const [reply]=await engine.run('position fen '+after.fen(),1,depth,300);
      const [skip]=await engine.run('position fen '+pass,1,depth,300);
      if(reply.depth!==depth||skip.depth!==depth)continue;
      // A forced win in both cases is not evidence of zugzwang.
      const actual=-value(reply),passed=value(skip);
      f.zugzwang=actual-passed>=100&&actual>-150&&passed<150;
    }catch{f.zugzwang=false}
  }
}
// A short full-width pass runs on a separate Lite worker. The principal
// analysis retains its normal depth, network, time budget and tactical probes.
export async function scan(worker,job,emit){
  const {fen,root,moves}=job;
  const legal=new Set(new Chess(fen).moves({verbose:true}).map(m=>m.lan));
  if(!legal.size){emit({quick:[],done:true});return}
  const position='position fen '+root+(moves.length?' moves '+moves.join(' '):'');
  const engine=new Search(worker);
  const publish=(rows,map,done=false,passScore)=>{
    if(new Set(rows.map(r=>r.pv[0])).size===legal.size&&rows.every(r=>legal.has(r.pv[0])))
      emit({quick:ranking(rows,map,passScore,done),done});
  };
  const all=await engine.run(position,legal.size,9,2000,[],rows=>{
    if(rows[0].depth===3||rows[0].depth===6||rows[0].depth===8)publish(rows);
  });
  const scores=new Map(all.filter(r=>legal.has(r.pv[0])).map(r=>[r.pv[0],r]));
  const missing=[...legal].filter(u=>!scores.has(u));
  if(missing.length){
    const fallback=await engine.run(position,missing.length,6,1400,missing);
    for(const row of fallback)if(legal.has(row.pv[0]))scores.set(row.pv[0],row);
  }
  if(scores.size!==legal.size)throw Error('Incomplete square analysis');
  const ordered=[...scores.values()].sort((a,b)=>value(b)-value(a));
  publish(ordered);
  const map=inspect(fen,moves.at(-1));
  await verifyOffers(engine,position,ordered,map);
  await checkZugzwang(engine,ordered,map);
  publish(ordered,map,true,await waitingReference(engine,fen,ordered,map));
}
// Analyze the opponent's best plan if the player to move did nothing.
// Add close forcing alternatives only, without drawing every attacked square.
export async function threats(worker,{fen},emit){
  const moves=new Map(new Chess(fen).moves({verbose:true}).map(m=>[m.lan,m]));
  if(!moves.size){emit({threats:[],done:true});return}
  const engine=new Search(worker);
  const rows=await engine.run('position fen '+fen,Math.min(5,moves.size),12,1800);
  const best=rows[0],out=[],seen=new Set();
  for(const row of rows){
    const u=row.pv[0],m=moves.get(u),path=u.slice(0,4);
    if(!m||seen.has(path))continue;
    if(row!==best){
      if(best.mate>0?row.mate!==best.mate:
        value(best)-value(row)>35||!(m.captured||m.promotion||/[+#]$/.test(m.san)))continue;
    }
    out.push({u,kind:'threat',san:m.san,mate:row.mate,depth:row.depth});
    seen.add(path);
    if(out.length===3)break;
  }
  emit({threats:out,done:true});
}
export async function analyze(worker,job,emit){
  const {fen,root,moves,count,depth,creative}=job;
  const engine=new Search(worker,job.full?45000:22000);
  const map=inspect(fen,moves.at(-1));
  const position='position fen '+root+(moves.length?' moves '+moves.join(' '):'');
  for(const u of job.bookMoves||[])if(map.has(u))map.get(u).quiet=false;
  if(!map.size){emit({ranked:[],rows:[],done:true});return}
  const multi=Math.min(map.size,creative?8:Math.max(Math.min(count??5,5),job.arrowPool?5:1));
  const limit=depth<=10?2300:depth<=14?10500:depth<=18?35000:90000;
  let last=0,bookEval=null;
  // A repertoire choice can rank below every MultiPV line. Search it independently
  // without changing the unrestricted ordering or the evaluation bar.
  const bookLine=rows=>{
    if(!job.bookMove)return null;
    const found=rows.find(r=>r.pv[0]===job.bookMove)||bookEval;
    if(!found)return null;
    return {u:job.bookMove,depth:found.depth,cp:found.cp,mate:found.mate,score:value(found),
      line:variation(fen,found.pv.slice(0,20)),limited:found===bookEval};
  };
  const sort=data=>data.slice().sort((a,b)=>value(b)-value(a)||a.index-b.index);
  const snapshot=(data,passScore,final=false)=>({
    ranked:ranking(data,map,passScore,final),rows:candidates(fen,map,data,count,passScore),
    depth:data[0].depth,book:bookLine(data)
  });
  const write=data=>{
    const partial=snapshot(data);
    for(const r of [...partial.ranked,...partial.rows])r.analyzed=false;
    emit({...partial,done:false});
  };
  const main=sort(await engine.run(position,multi,depth,limit,[],data=>{
    const d=data[0].depth;
    if(d<6||d===depth)return;
    if(!last||performance.now()-last>380){last=performance.now();write(sort(data))}
  }));
  if(job.bookMove&&map.has(job.bookMove)&&!main.some(r=>r.pv[0]===job.bookMove)){
    write(main);
    const [row]=await engine.run(position,1,depth,Math.min(6500,limit),[job.bookMove]);
    if(row?.pv[0]===job.bookMove)bookEval=row;
  }
  write(main);
  await verifyOffers(engine,position,main,map);
  await checkZugzwang(engine,main,map);
  const final=snapshot(main,await waitingReference(engine,fen,main,map),true);
  if(!creative){emit({...final,done:true});return}
  const {rows}=final;
  emit({...final,done:false});
  const after=uci=>position+(moves.length?' ':' moves ')+uci;
  const alternate=(row,answer)=>{
    const line=variation(fen,[row.u,...answer.pv].slice(0,16));
    if(line.length<3)return;
    row.accept={line,cp:answer.cp==null?undefined:-answer.cp,mate:answer.mate==null?undefined:-answer.mate,
      depth:answer.depth,delta:-value(answer)-row.score,type:'defense'};
  };
  // Compare the top two defenses to identify lines where a plausible alternative
  // would be costly. Only show the comparison when the main reply is confirmed.
  const probes=rows.filter(r=>!r.offer&&!r.zugzwang&&!r.forced&&!r.mate&&r.score>-120&&r.score<240&&r.line.length>=3)
    .sort((a,b)=>Number(b.kind==='tricky')-Number(a.kind==='tricky')).slice(0,2);
  for(const row of probes){
    const g=new Chess(row.line[0].fen);
    if(g.moves().length<2)continue;
    const [a,b]=await engine.run(after(row.u),2,Math.min(depth,12),depth<=10?300:650);
    if(!b||b.depth!==a.depth||a.depth<9||a.pv[0]!==row.line[1].uci||a.mate!=null||Math.abs(-value(a)-row.score)>70)continue;
    if(value(a)-value(b)<110||-value(b)-row.score<100)continue;
    alternate(row,b);
    if(row.accept&&row.kind==='best'&&!row.line[0].captured&&!row.line[0].san.includes('+')){
      const change={kind:'tricky',tricky:true,waiting:false};
      if(row.waiting)row.explanation=candidates(fen,map,main,count).find(r=>r.u===row.u).explanation;
      Object.assign(row,change);
      Object.assign(final.ranked.find(r=>r.u===row.u),change);
      row.explanation+=' The next defense, '+row.accept.line[1].san+', scores much worse at depth '+b.depth+'.';
    }
  }
  emit({...final,done:true});
}
