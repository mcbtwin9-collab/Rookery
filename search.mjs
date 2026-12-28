import {Chess} from './lib/chess.mjs';
import {passPosition} from './study.mjs?v=cc345f4ed1ce';
import {exact,invert} from './endings.mjs?v=625cd2197527';
import {S,narrow} from './rules.mjs?v=6949cc7ca381';
import {accuracy,sound,points,lossOf,recommendable} from './hints.mjs?v=d0bea2583046';
import {inspect, baseEvidence, classify, candidates, value, variation, agrees, stableSound, settle, tempting, names, values, material} from './tactics.mjs?v=ff80b8fff1da';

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

          if(!complete.length)return reject(Error('No legal variation was returned.'));
          resolve(complete);return;
        }
        if(!line.startsWith('info depth'))return;
        const row=parseInfo(line);
        if(!row)return;
        if(row.depth!==highest){rows=[];highest=row.depth}
        rows[row.index-1]=row;
        if(row.index===n&&rows.filter(Boolean).length===n&&new Set(rows.map(r=>r.pv[0])).size===n){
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
const follow=(position,u)=>position+(position.includes(' moves ')?' ':' moves ')+u;
const notation=line=>line.slice(0,6).map(m=>m.san).join(' ');
const id=fen=>fen.split(' ').slice(0,4).join(' ');
const legal=g=>new Map(g.moves({verbose:true}).map(m=>[m.lan,m]));
const size=g=>g.board().flat().filter(Boolean).length;
const stableBest=r=>r.proof?r.grade==='best':agrees(r,(_,b,g)=>g==='best');
const belowBest=r=>agrees(r,(_,b,g)=>g==='excellent'||g==='good');
function passable(g,repeated=false){
  const f=g.fen().split(' ');
  return !repeated&&f[3]==='-'&&+f[4]<80&&passPosition(g);
}
function context(job){
  const g=new Chess(job.fen);
  let previous;
  const position='position fen '+job.root+(job.moves.length?' moves '+job.moves.join(' '):'');
  const game=new Chess(job.root),seen=new Map([[id(game.fen()),1]]);
  for(const u of job.moves){
    const m=game.move(u);previous=m;
    if(m.piece==='p'||m.captured)seen.clear();
    const key=id(m.after);
    seen.set(key,1+(seen.get(key)||0));
  }
  const map=inspect(job.fen,previous);
  return {g,map,position,seen,repeated:[...seen.values()].some(n=>n>1),inCheck:g.isCheck(),ending:size(g)<=7,job};
}
// Keep complete, comparable depth checkpoints. Reject missing or illegal PVs.
async function search(engine,position,g,n,depth,ms,progress,seen=new Map(),restrict=[]){
  const moves=legal(g),windows=[],proofs=new Map(),count=size(g);
  const claim=seen.get(id(g.fen()))>=3||g.isDrawByFiftyMoves();
  for(const [u,m] of moves){
    if(m.san.endsWith('#'))proofs.set(u,'W');
    else if((seen.get(id(m.after))||0)>=4||+m.after.split(' ')[4]>=150)proofs.set(u,'D');
    else if(count<=4||count<=5&&m.captured)proofs.set(u,invert(exact(new Chess(m.after))));
  }
  let field;
  function collect(){
    const out=[];
    for(const r of field||[]){
      const samples=windows.map(({best,second,by})=>{
        const move=by.get(r.u);
        return {move,best,second,grade:accuracy(best,move)};
      });
      const last=samples.at(-1);
      const proof=!!(r.result&&last.best.result&&r.result!==last.best.result||r.mate===1&&moves.get(r.u).san.endsWith('#'));
      const ready=windows.length===3&&windows[0].d>=11;
      const line=variation(g.fen(),r.pv.slice(0,20));
      if(!line.length)continue;
      const valid=line.length===Math.min(20,r.pv.length);
      out.push({...r,grade:last.grade,line,rank:out.length+1,e:{},proof,
        samples:ready&&valid&&samples.every(s=>s.move&&s.grade)?samples:[last],
        legalCount:moves.size,completeField:moves.size===n,claim:!!last.best.claim});
    }
    return out;
  }
  const read=rs=>{
    const d=rs[0].depth;
    if(rs.length!==n||rs.some(r=>r.depth!==d||!moves.has(r.pv[0])||r.mate===0))return;
    const list=rs.map(r=>{
      const u=r.pv[0],m=moves.get(u),repetition=(seen.get(id(m.after))||0)>=2;
      let result=proofs.get(u);
      if((repetition||+m.after.split(' ')[4]>=100)&&result!=='W')result='D';
      return {...r,u,result,score:result==='D'?0:value(r),...(result==='D'?{cp:0,mate:undefined}:{})};
    }).sort((a,b)=>b.score-a.score||a.index-b.index);
    if(windows.at(-1)?.d!==d-1)windows.length=0;
    const best=claim&&list[0].score<0?{cp:0,score:0,result:'D',claim:true,depth:d,pv:[]}:list[0];
    windows.push({d,best,second:list[1],by:new Map(list.map(x=>[x.u,x]))});
    if(windows.length>3)windows.shift();
    field=list;
    if(progress&&[3,6,9,11,12,13,14,16,18,20,22].includes(d))progress(collect());
  };
  await engine.run(position,n,depth,ms,restrict,read);
  if(!field)throw Error('No complete legal search');
  return collect();
}
function snapshot(rows,map,done,job,other=[]){
  const ranked=rows.map(r=>classify(r,rows[0],map,done));
  const full=ranked.concat(other);
  const book=job.bookMove&&full.find(r=>r.u===job.bookMove);
  return {ranked,quick:full,book:book||null,rows:candidates(ranked,job.count??5),depth:ranked[0].depth,done};
}
function holdingOption(f,r,game){
  const move=r.line[1];
  if(!move)return;
  const next=new Chess(move.fen);
  if(!next.moves({verbose:true}).some(m=>m.from===f.m.to&&m.to===f.m.from))return;
  const men=game.board().flat().filter(Boolean);
  if(f.m.piece==='k'&&men.length<=6&&['a1','a8','h1','h8'].includes(f.m.from)&&
    men.some(p=>p.type==='p'&&p.color!==f.m.color&&p.square[0]===f.m.from[0]))
    return 'The king can return to '+f.m.from+' to cover the promotion square.';
  const breaks=g=>g.moves({verbose:true}).filter(m=>m.piece==='p'&&
    (m.captured||'cdef'.includes(m.from[0])&&'45'.includes(m.to[1])&&
      g.isAttacked(m.to,move.color))).map(m=>m.lan);
  const options=breaks(next),push=breaks(game).find(u=>options.includes(u));
  if(push&&men.length<=24)return 'The pawn on '+push.slice(0,2)+' can still play to '+push.slice(2,4)+' after '+move.san+'.';
}
async function quietChecks(engine,ctx,rows){
  const {g,map,repeated}=ctx;
  const pass=passable(g,repeated);
  const eligible=rows.filter(r=>stableSound(r)&&recommendable(rows[0],r));
  for(const r of eligible){
    const f=map.get(r.u);
    if(!ctx.ending||f.check||repeated)continue;
    const child=new Chess(f.m.after),skip=passable(child);
    if(!skip||!child.moves().length)continue;
    const now=exact(child),later=invert(exact(new Chess(skip)));
    if(now&&later&&points({result:now})<points({result:later}))r.e.zugProof=true;
  }
  if(!pass)return;
  const waiting=eligible.filter(r=>map.get(r.u).quiet&&agrees(r,(_,b,v)=>['best','excellent'].includes(v))&&!r.e.zugProof);
  if(!waiting.length)return;
  const reference=new Chess(pass);
  const passResult=invert(exact(reference));
  const candidates=waiting.filter(r=>r.option=holdingOption(map.get(r.u),r,g));
  if(!candidates.length)return;
  const [base]=await search(engine,'position fen '+pass,reference,1,rows[0].depth,1900);
  for(const r of candidates){
    const same=passResult&&passResult===exact(g)&&points(r)>=35&&points(r)<=65;
    r.e.hold=!!same||base?.depth===r.depth&&agrees(r,(m,b,v)=>{
      const ref=base.samples.find(s=>s.move.depth===m.depth)?.move;
      return Number.isFinite(ref?.cp)&&Number.isFinite(m.cp)&&Math.abs(m.cp+ref.cp)<=20&&Math.abs(S(m.cp)-S(-ref.cp))<=2;
    });
  }
}
function canSave(f,o,map,rows,mating=false){
  return rows.some(r=>{
    if(r.u===f.m.lan||r.mate<0&&!mating)return false;
    const alt=map.get(r.u);
    const at=alt.m.from===f.m.from&&o.direct||alt.m.from===o.at?alt.m.to:o.direct?f.m.from:o.at;
    return alt.mate||!alt.offers.some(x=>x.at===at||x.piece===o.piece&&x.loss>=o.loss);
  });
}
function alternate(row,answer,type){
  if(answer.line.length<2)return;
  row.accept={type,line:[row.line[0],...answer.line],depth:answer.depth,
    cp:answer.cp==null?undefined:-answer.cp,mate:answer.mate==null?undefined:-answer.mate};
}
async function verifyOffer(engine,ctx,rows,r){
  const f=ctx.map.get(r.u),m=f.m,first=rows[0];
  const gift='qr'.includes(m.piece)&&agrees(r,(_,b,g)=>g==='blunder');
  const paid=stableSound(r)&&recommendable(first,r);
  if(!gift&&!paid||!f.offers.length||ctx.map.size===1)return;
  // An alternative which saves the queen but suffers mate does not turn
  // a voluntary queen deflection *giving* mate into a routine capture.
  const mating=!gift&&r.mate>1&&r.line.at(-1)?.san.endsWith('#')&&
    agrees(r,x=>x.mate>1&&x.pv[1]===r.pv[1]);
  const offers=f.offers.filter(o=>(!gift||o.direct)&&canSave(f,o,ctx.map,rows,mating));
  if(!offers.length)return;
  const g=new Chess(m.after),n=g.moves().length;
  const replies=await search(engine,follow(ctx.position,r.u),g,Math.min(n,6),14,4200);
  // A refused queen can illustrate a trap without making a Best move
  // Tricky or granting a sacrifice for an unsound acceptance.
  const poison=offers.find(o=>!o.direct&&o.piece==='q'&&o.take!==replies[0].u);
  if(poison&&stableBest(r)&&!r.mate){
    const after=new Chess(g.fen()),take=after.move(poison.take);
    if(!after.isGameOver()){
      const [answer]=await search(engine,follow(follow(ctx.position,r.u),poison.take),after,1,14,1300);
      if(answer.mate>0&&answer.mate<=3&&answer.line.at(-1)?.san.endsWith('#')&&
          agrees(answer,x=>x.mate>0&&x.mate<=3)){
        const pv=variation(g.fen(),[take.lan,...answer.pv]);
        r.poison='Taking the queen with '+take.san+' loses to '+notation(pv.slice(1))+'.';
        alternate(r,{line:pv,depth:answer.depth,mate:-answer.mate},'defense');
      }
    }
  }
  for(const reply of replies){
    const o=offers.find(x=>x.take===reply.u);
    if(!o||n!==1&&!stableSound(reply))continue;
    if(!gift&&n!==1&&!stableBest(reply))continue;
    const line=[r.line[0],...reply.line];
    const balance=settle(line),loss=Math.min(o.loss,balance);
    // A forcing zwischenzug can win the material back. It is a combination,
    // never a net sacrifice. Require a verified acceptance, an intermediate
    // non-recapture check, and a settled gain on another square.
    if(!gift&&stableBest(r)&&o.loss>=2&&o.piece!=='p'&&balance<=-2&&
       line.length>=5&&!line[2].captured&&line[2].san.endsWith('+')&&
       r.pv[1]===reply.u&&r.pv[2]===line[2].uci&&
       line.slice(4,9).some(x=>x.color===m.color&&x.to!==o.at&&values[x.captured]>=3)&&
       agrees(r,x=>x.pv[1]===reply.u&&x.pv[2]===line[2].uci)&&
       (n===1||agrees(reply,x=>x.pv[1]===line[2].uci))&&points(r)>=50&&points(reply)<=50){
      Object.assign(r.e,{paradox:true,difficult:true,payoff:true,routine:false,basedOnOffer:false});
      r.reason='After '+reply.line[0].san+', '+line[2].san+' gives check before recovering material. '+
        notation(line)+' wins material on a different square.';
      r.comparison=notation(line);
      return;
    }
    if(!(loss>=1))continue;
    if(gift){
      const decisive=agrees(reply,a=>r.samples.every(s=>{
        const back={cp:a.cp==null?undefined:-a.cp,mate:a.mate?-a.mate:undefined,result:invert(a.result)};
        return accuracy(s.best,back)==='blunder';
      }));
      if(!decisive)continue;
      Object.assign(r.e,{direct:true,avoidable:true,netLoss:loss,captureSound:true,captureDecisive:true,captureDepth:reply.depth});
      r.captureLine=notation(line);
      return;
    }
    const pay=line.slice(2,9).filter(x=>x.color===m.color);
    const checks=pay.filter(x=>/[+#]$/.test(x.san)).length;
    const exposed=reply.line[0].piece==='k'&&('3456'.includes(reply.line[0].to[1])||!['g','c'].includes(reply.line[0].to[0]));
    const mates=r.mate>0&&reply.mate<0&&line.some(x=>x.san.endsWith('#'));
    const draws=reply.line.some(x=>new Chess(x.fen).isStalemate())||!!r.e.rescue;
    const active=pay.some(x=>x.captured||x.promotion||'nb'.includes(x.piece)&&'18'.includes(x.from[1]));
    const initiative=(checks||active||exposed||m.isKingsideCastle()||m.isQueensideCastle())&&points(r)>=35&&points(reply)<=65;
    if(!(mates||draws||initiative)||reply.mate>0||reply.cp>=300)continue;
    // A real exchange or piece sacrifice need not deliver two checks.
    // Look for the next forcing move or an accurately preserved resource.
    const byPiece=values[o.piece]>=3&&loss>=2;
    const follows=pay.slice(0,2).some(a=>{
      if(a.promotion||/[+#]$/.test(a.san)||values[a.captured]>=3)return true;
      const board=new Chess(a.fen);
      return board.board().flat().some(p=>p&&p.color!==m.color&&
        (p.type==='q'||p.type==='r')&&board.attackers(p.square,m.color).includes(a.to));
    });
    const otherWin=rows.some(t=>t!==r&&t.rank<=2&&agrees(t,x=>points(x)>=80));
    const activeOffer=byPiece&&follows&&(checks||f.threat||f.fork||f.discovered||
      exposed||r.e.unique||o.piece==='q')&&!otherWin&&points(r)>=46&&points(reply)<=54;
    const exceptional=(mates||draws&&byPiece||activeOffer)&&
      (!f.immediateTake||mates||loss>=2&&checks)&&!r.claim;
    r.offer={...o,loss,forced:n===1,takeGrade:'best',takeDepth:reply.depth};
    Object.assign(r.e,{voluntary:true,netLoss:loss,topCapture:true,compensation:true});
    r.captureLine=notation(line);
    if(exceptional){
      Object.assign(r.e,{paradox:true,difficult:true,payoff:true,routine:false,basedOnOffer:true});
      if(mates&&r.pv[1]===reply.u&&line.length>3){
        r.reason=m.san+' gives up the '+names[o.piece]+'. After '+reply.line[0].san+', '+
          line[2].san+' starts a forced mating sequence. '+line.slice(2).map(x=>x.san).join(' ')+'.';
      }
    }
    if(r.u&&r.pv[1]!==reply.u)alternate(r,reply,'capture');
    return;
  }
}

// Combine promotions into one defensive choice. Treat uncertainty as safe.
export function replyBounds(replies){
  if(!replies.length||replies.length!==replies[0].legalCount||!replies.every(r=>r.completeField))return;
  const options=new Map();
  for(const r of replies){
    const key=r.u.slice(0,4);
    const status=stableSound(r)?2:agrees(r,(_,b,g)=>!sound(g))?0:1;
    options.set(key,Math.max(options.get(key)||0,status));
  }
  const safe=[...options.values()];
  return {legal:options.size,safe:safe.filter(Boolean).length,confirmed:safe.filter(v=>v===2).length};
}
function refutation(r){
  const first=r.line[0],reply=r.line[1];
  if(!reply)return;
  const attacked=new Chess(reply.fen).attackers(first.to,reply.color).includes(reply.to);
  const failed=reply.captured||reply.promotion||/[+#]$/.test(reply.san)||attacked||
    r.line.slice(2,6).some(m=>m.color===reply.color&&(m.captured||m.promotion||/[+#]$/.test(m.san)));
  if(!failed)return;
  if(first.san.endsWith('+')&&attacked&&!reply.captured)return reply.san+' answers the check and attacks the '+names[first.piece]+'.';
  if(attacked)return reply.san+' gains time against the '+names[first.piece]+' on '+first.to+'.';
  if(reply.san.endsWith('#'))return reply.san+' is checkmate.';
  if(reply.captured)return reply.san+' takes the '+names[reply.captured]+' on '+reply.to+'.';
  return 'The tactical reply is '+notation(r.line.slice(1))+'.';
}
async function brilliantReply(engine,ctx,setup,bait){
  const t=bait.line[1];
  if(!t||!(t.promotion||t.san.endsWith('+')||bait.mate<0))return false;
  const job={...ctx.job,moves:ctx.job.moves.concat(setup.u,bait.u),fen:bait.line[0].fen};
  const c=context(job);
  if(c.map.size<2)return false;
  const rows=await search(engine,c.position,c.g,Math.min(c.map.size,8),14,3200,null,c.seen);
  const best=rows[0];
  if(best.u!==t.uci||!stableBest(best))return false;
  baseEvidence(rows,c);
  await verifyOffer(engine,c,rows,best);
  return classify(best,best,c.map,true).title==='brilliant';
}
async function trickyCheck(engine,ctx,r){
  const f=ctx.map.get(r.u),m=f.m;
  if(!belowBest(r)||r.mate||r.claim||!ctx.job.creative)return;
  const g=new Chess(m.after),count=g.moves().length;
  if(count<2||g.isDraw())return;
  const p=follow(ctx.position,r.u);
  if(count>=12&&!f.tactical&&!r.offer){
    const screen=await search(engine,p,g,4,13,1900);
    if(new Set(screen.filter(stableSound).map(x=>x.u.slice(0,4))).size>=4)return;
  }
  const answers=await search(engine,p,g,count,14,ctx.job.focus===r.u?17000:11000);
  const bound=replyBounds(answers);
  if(!bound?.confirmed||bound.safe>3||bound.legal<2||(bound.legal>=4&&4*bound.safe>bound.legal))return;
  const safe=answers.filter(stableSound);
  if(!safe.length||answers[0].mate>0||Math.abs(answers[0].score+r.score)>85)return;
  if(safe.some(a=>{
    const d=a.line[0];
    return d.san.endsWith('#')||d.captured&&d.to===m.to&&m.captured&&values[d.captured]>=values[d.piece]||
      d.captured&&values[d.captured]>values[d.piece]&&!new Chess(d.fen).isAttacked(d.to,m.color);
  }))return;
  const wrong=answers.filter(a=>tempting(a.line[0],m)&&refutation(a)&&agrees(a,(x,b,gr)=>!sound(gr)));
  const appeal=a=>Number(a.line[0].san.endsWith('+'))*4+Number(!!a.line[0].captured)*2+Number('nb'.includes(a.line[0].piece));
  wrong.sort((a,b)=>appeal(b)-appeal(a)||b.score-a.score);
  let retried=false;
  for(let bait of wrong){
    const d=bait.line[0],answer=bait.line[1],benefit=tempting(d,m);
    const newIdea=d.to===m.to||answer.from===m.to||answer.to===m.from||
      new Chess(answer.fen).attackers(answer.to,m.color).includes(m.to)||
      f.tactical||r.offer||m.piece==='p'&&'cdef'.includes(m.to[0])&&'45'.includes(m.to[1])&&d.san.endsWith('+');
    if(!newIdea)continue;
    // A full field was already searched. Recheck a borderline punishment
    // against that leader. This paired result can never certify narrowness.
    const strong=s=>lossOf(s.best,s.move)>=10&&100-points(s.move)>=60;
    const hits=bait.samples.filter(strong).length;
    if(hits===2&&!retried&&answers[0].depth>=13&&bait.samples.every(s=>lossOf(s.best,s.move)>5)){
      retried=true;
      for(const extra of [2,4]){
        const pair=await search(engine,p,g,2,answers[0].depth+extra,3800,null,new Map(),[answers[0].u,bait.u]);
        if(pair[0].u!==answers[0].u||pair[1]?.u!==bait.u||pair[1].depth<=bait.depth)break;
        if(agrees(pair[1],(m,b)=>m.pv[1]===answer.uci&&strong({best:b,move:m}))&&refutation(pair[1])){
          bait=pair[1];break;
        }
        if(pair[1].samples.filter(strong).length<2)break;
      }
    }
    const drop=Math.min(...bait.samples.map(s=>lossOf(s.best,s.move)));
    const attackerScore=Math.min(...bait.samples.map(s=>100-points(s.move)));
    const hiddenDefense=safe.every(a=>!a.line[0].captured&&!a.line[0].san.endsWith('+')&&a.line[0].piece!=='k');
    const trap={...bound,complete:true,tempting:true,caused:true,difficult:true,drop,attackerScore,hiddenDefense};
    if(!narrow(trap)&&drop>5)trap.nextBrilliant=await brilliantReply(engine,ctx,r,bait);
    if(!narrow(trap))continue;
    r.e.trap=trap;
    r.trapText='Defend with '+safe.map(s=>s.line[0].san).join(' or ')+'. '+d.san+' looks tempting because it '+benefit+', but '+refutation(bait);
    r.comparison=notation(bait.line);
    alternate(r,bait,'defense');
    return;
  }
}
async function prevent(engine,ctx,rows,r){
  const f=ctx.map.get(r.u),m=f.m;
  if(f.mate||f.check||m.captured||ctx.inCheck||r.e.rescue||r.mate||f.immediateTake)return;
  const child=new Chess(m.after),replies=legal(child);
  const tested=new Set();
  for(const a of rows){
    if(a===r||a.line.length<2||a.line[0].captured||a.line[0].san.endsWith('+'))continue;
    const plan=a.line[1],target=plan.to;
    const protectedNow=child.attackers(target,m.color).includes(m.to)&&!ctx.g.attackers(target,m.color).includes(m.from);
    const severe=a.mate<0||plan.san.endsWith('#')||plan.promotion||
      plan.captured&&values[plan.captured]>=3&&material(a.line.slice(0,5))<=-2;
    const after=new Chess(plan.fen);
    const pawnPlan=plan.piece==='p'&&!plan.captured&&
      after.board().flat().some(x=>x?.type==='p'&&x.color===plan.color&&
        after.attackers(x.square,plan.color).includes(target)&&'3456'.includes(x.square[1]));
    if(!severe&&!pawnPlan||!protectedNow&&replies.has(plan.uci))continue;
    if(!tempting(a.line[0])&&!ctx.map.get(a.u).develops&&a.rank>3)continue;
    if(!agrees(a,(x,b)=>x.pv[1]===plan.uci||severe&&x.mate<0))continue;
    if(!replies.has(plan.uci)){
      if(!severe||!protectedNow||!(a.mate<0)||r.line[1]?.san.endsWith('+'))continue;
      r.defense=m.san+' stops the mating threat on '+target+'. Compare '+notation(a.line)+'.';
    }else{
      if(tested.has(plan.uci))continue;
      tested.add(plan.uci);
      // One concrete better response suffices to refute this plan.
      // Comparing just these two moves avoids spending the verification
      // budget on every unrelated reply. Never use it to rank suggestions.
      const alternative=r.line[1]?.uci;
      if(!alternative||alternative===plan.uci||!replies.has(alternative))continue;
      const pair=await search(engine,follow(ctx.position,r.u),child,2,14,4200,null,new Map(),[alternative,plan.uci]);
      const bad=pair.find(t=>t.u===plan.uci);
      if(!bad||!agrees(bad,(x,b)=>lossOf(b,x)>=5)||!bad.line[1]?.captured||
        bad.line[1].to!==target||bad.line[1].from!==m.to)continue;
      r.defense='After '+a.line[0].san+', '+plan.san+(pawnPlan?' supports an advanced pawn.':' creates a concrete threat.')+
        ' Here '+notation(bad.line)+' turns that plan against the opponent.';
      alternate(r,bad,'defense');
    }
    r.e.stopsPlan=true;r.comparison=notation(a.line);return;
  }
}
async function investigate(engine,ctx,rows,update){
  if(rows.length<2||rows[0].depth<13)return;
  const focus=ctx.job.focus;
  const queue=rows.filter(r=>!focus||r.u===focus||r===rows[0]);
  const interested=r=>stableSound(r)&&recommendable(rows[0],r)&&!r.claim;
  const run=async(fn,subset)=>{
    const todo=queue.filter(subset);
    while(todo.length){
      const i=todo.findIndex(r=>r.u.startsWith(ctx.job.selected||''));
      const [r]=todo.splice(Math.max(0,i),1);
      await fn(r);
      if(r.e.topCapture||r.e.captureDecisive||r.e.trap||r.e.stopsPlan)update();
    }
  };
  await run(r=>verifyOffer(engine,ctx,rows,r),r=>ctx.map.get(r.u).offers.length>0);
  await quietChecks(engine,ctx,rows);
  update();
  await run(r=>prevent(engine,ctx,rows,r),r=>interested(r)&&!r.e.zugProof);
  if(ctx.job.creative)await run(r=>trickyCheck(engine,ctx,r),r=>{
    const f=ctx.map.get(r.u);
    return interested(r)&&belowBest(r)&&(f.tactical||f.check||f.offers.length||f.newTargets.length||
      r.line.slice(1,5).some(m=>m.captured||m.san.endsWith('+'))||focus===r.u);
  });
}
export async function analyze(worker,job,emit){
  const ctx=context(job),{g,map,seen,position}=ctx;
  if(!map.size||g.isInsufficientMaterial()||seen.get(id(g.fen()))>=5||+g.fen().split(' ')[4]>=150){
    emit({quick:[],ranked:[],rows:[],done:true});return;
  }
  const engine=new Search(worker,job.full?45000:22000);
  const target=Math.max(13,job.depth||14);
  const focus=job.focus,limit=Math.min(map.size,8);
  const budget=target>18?90000:target>14?35000:target===13?6000:8800;
  const stream=rows=>emit(snapshot(rows,map,false,job));
  // Getting every legal move to depth 14 can eat the entire time budget
  // on a phone. First paint every square, then reserve a separate budget
  // for the unrestricted leaders. A played move gets the same first pass.
  let early=[],other=[],provisional=[];
  const rest=(all,top)=>all.filter(r=>!top.some(t=>t.u===r.u));
  if(map.size>limit){
    early=await search(engine,position,g,map.size,7,1700,stream,seen);
    provisional=early.map(r=>classify(r,early[0],map,false));
    engine.send('ucinewgame');
  }
  const paint=field=>{
    if(early.length&&field[0].depth<=early[0].depth)return;
    emit(snapshot(field,map,false,job,rest(provisional,field)));
  };
  let rows=await search(engine,position,g,limit,target,budget,paint,seen);
  // On a busy device a wide search can still stop before the third sample.
  // Narrowing MultiPV leaves Stockfish free to choose any root move.
  if(rows[0].depth<13&&limit>3&&rows[0].mate!==1){
    const retry=await search(engine,position,g,3,13,4400,null,seen);
    if(retry[0].depth>rows[0].depth){
      provisional=rows.map(r=>classify(r,rows[0],map,false)).concat(rest(provisional,rows));rows=retry;
    }
  }
  other=rest(provisional,rows);
  const update=()=>emit(snapshot(rows,map,false,job,other));
  baseEvidence(rows,ctx);
  update();
  await investigate(engine,ctx,rows,update);
  // Check an off-list played move alongside the unrestricted leader. The
  // paired search cannot establish rank, uniqueness or a new recommendation.
  // If it challenges the leader, resolve the conflict with a full field.
  let paired=false;
  if(focus&&map.has(focus)&&!rows.some(r=>r.u===focus)){
    const pair=await search(engine,position,g,2,Math.min(rows[0].depth,18),4900,null,seen,[rows[0].u,focus]);
    const [base,move]=pair;
    if(base.u===rows[0].u&&move?.u===focus&&!sound(move.grade)&&
       agrees(move,(m,b)=>b.u===base.u&&m.u===focus)){
      base.e=rows[0].e;move.e.piece=map.get(focus).m.piece;
      if(map.get(focus).offers.length)await verifyOffer(engine,ctx,[base,move,...rows.slice(1)],move);
      const checked=classify(move,base,map,true);
      other=other.map(x=>x.u===focus?checked:x);
      paired=true;
    }
  }
  // A history review has no need to finish unrelated arrows. On the
  // interactive board, continue scoring every other destination as well.
  if(other.length&&(!focus||!paired&&other.some(x=>x.u===focus))){
    if(!focus)emit({...snapshot(rows,map,true,job,other),done:false,checkingSquares:true});
    const field=await search(engine,position,g,map.size,Math.min(target,14),target===13?9000:14000,null,seen);
    const extra=rest(field,rows);
    baseEvidence(field,ctx);
    if(field[0].depth>=rows[0].depth&&!rows.some(t=>t.u===field[0].u)){
      rows=field;other=[];
      await investigate(engine,ctx,rows,update);
    }else{
      extra.sort((a,b)=>Number(b.u.startsWith(job.selected||""))-Number(a.u.startsWith(job.selected||"")));
      for(const r of extra){
        if(focus&&focus!==r.u)continue;
        if(map.get(r.u).offers.length)await verifyOffer(engine,ctx,field,r);
        if(stableSound(r)&&recommendable(field[0],r)){
          await prevent(engine,ctx,field,r);
          if(job.creative&&belowBest(r)&&map.get(r.u).tactical)await trickyCheck(engine,ctx,r);
        }
      }
      other=extra.map(r=>classify(r,field[0],map,true));
    }
  }
  emit(snapshot(rows,map,true,job,other));
}
export async function scan(worker,job,emit){
  return analyze(worker,job,r=>emit({quick:r.quick,done:r.done}));
}
export async function threats(worker,{fen},emit){
  const g=new Chess(fen),moves=legal(g);
  if(!moves.size){emit({threats:[],done:true});return}
  const engine=new Search(worker);
  const rows=await engine.run('position fen '+fen,Math.min(5,moves.size),12,2000);
  const best=rows[0],out=[],seen=new Set();
  for(const row of rows){
    const u=row.pv[0],m=moves.get(u),path=u.slice(0,4);
    if(!m||seen.has(path)||!sound(accuracy(best,row)))continue;
    const line=variation(fen,row.pv.slice(0,6));
    if(!m.san.endsWith('#')&&!m.promotion&&!(row.mate>0)&&
       !(m.san.endsWith('+')&&points(row)>=55)&&
       !(line.length>=2&&material(line.slice(0,4))>=1&&(m.captured||line[2]?.captured)))continue;
    out.push({u,kind:'threat',san:m.san,mate:row.mate,depth:row.depth});
    seen.add(path);
    if(out.length===3)break;
  }
  emit({threats:out,done:true});
}
