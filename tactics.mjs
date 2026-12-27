import {Chess} from './lib/chess.mjs';

import {accuracy,accepted,recommendable,sound} from './hints.mjs';

export const names={p:'pawn',n:'knight',b:'bishop',r:'rook',q:'queen',k:'king'};
export const side=c=>c==='w'?'White':'Black';
export const values={p:1,n:3,b:3,r:5,q:9,k:100};
const other=c=>c==='w'?'b':'w';
const cap=s=>s[0].toUpperCase()+s.slice(1);
const desc=p=>names[p.type]+' on '+p.square;
const gain=m=>(values[m.captured]||0)+(m.promotion?values[m.promotion]-1:0);

export function value(row){
  return row.mate!=null?(row.mate>0?100000-row.mate*10:-100000+Math.abs(row.mate)*10):row.cp;
}
export function evaluation(row,turn){
  if(!row)return '0.00';
  const sign=turn==='w'?1:-1;
  if(row.mate!=null)return (sign*row.mate<0?'−':'')+'M'+Math.abs(row.mate);
  const v=sign*row.cp;
  return (v>0?'+':v<0?'−':'')+(Math.abs(v)/100).toFixed(2);
}
// A legal capture tree on the offered square. Either player may decline the next exchange.
function exchange(fen,square,left=5){
  if(!left)return 0;
  const g=new Chess(fen), victim=g.get(square);
  if(!victim||!g.isAttacked(square,g.turn()))return 0;
  const captures=g.moves({verbose:true}).filter(m=>m.to===square&&m.captured);
  let best=0;
  for(const m of captures){
    best=Math.max(best,gain(m)-exchange(m.after,square,left-1));
    if(best>=values[victim.type])break;
  }
  return best;
}
export function facts(before,m,full,existingMates){
  const after=new Chess(m.after),us=m.color,them=other(us),targets=[],newTargets=[];
  const check=after.isCheck(),mate=m.san.endsWith('#');
  const pieces=after.board().flat().filter(Boolean);
  for(const p of pieces){
    if(p.color!==them)continue;
    const attacks=after.attackers(p.square,us);
    if(attacks.includes(m.to)){
      targets.push(p);
      if(!before.attackers(p.square,us).includes(m.from))newTargets.push(p);
    }
  }
  targets.sort((a,b)=>values[b.type]-values[a.type]);
  const serious=targets.filter(p=>p.type!=='p'&&(values[p.type]>values[m.promotion||m.piece]||!after.isAttacked(p.square,them)));
  // Count a new double attack, not a piece keeping two existing threats.
  const fork=serious.length>=2&&serious.some(p=>newTargets.includes(p))?serious.slice(0,2):null;
  const offers=[];
  let offer=null;
  if(!mate){
    const replies=after.moves({verbose:true});
    for(const take of replies){
      if(!take.captured||take.promotion)continue;
      const direct=take.to===m.to||take.isEnPassant()&&m.isBigPawn();
      if(!direct&&(take.captured==='p'||before.isAttacked(take.to,them)))continue;
      const raw=values[take.captured]-gain(m);
      if(raw<=0)continue;
      const loss=raw-exchange(take.after,take.to);
      if(loss<=0)continue;
      const candidate={loss,take:take.lan,san:take.san,piece:take.captured,at:direct?m.to:take.to,direct};
      offers.push(candidate);
      if(!offer||offer.loss<loss)offer=candidate;
    }
  }
  // Test the threat if the defender were to pass. This position is never sent to the engine.
  let threat=null;
  if(!check&&(full||m.piece!=='p')){
    const f=after.fen().split(' ');f[1]=us;f[3]='-';
    const pass=new Chess(f.join(' '));
    const finish=pass.moves().find(s=>s.endsWith('#')&&!(existingMates||before.moves()).includes(s));
    if(finish)threat=finish;
  }
  const discovered=check&&!targets.some(t=>t.type==='k');
  const doubleCheck=check&&after.attackers(pieces.find(p=>p.type==='k'&&p.color===them).square,us).length>1;
  const forcing=check&&!mate&&after.moves().length<=2;
  const targetsHeavy=newTargets.find(p=>p.type==='q'&&m.piece!=='q');
  // A special move is not a tactic on its own. En passant and
  // underpromotions still qualify when they create a concrete threat.
  const tricky=!!(threat||fork||discovered||doubleCheck||forcing||targetsHeavy);
  // Test only reversible, nonforcing moves against the pass evaluation.
  const home=us==='w'?'1':'8';
  const quiet=!tricky&&!check&&!offer&&!targets.length&&!m.captured&&m.piece!=='p'&&
    !before.isCheck()&&!before.isAttacked(m.from,them)&&!after.isAttacked(m.to,them)&&
    !('bn'.includes(m.piece)&&m.from[1]===home)&&!['d4','d5','e4','e5'].includes(m.to)&&
    before.fen().split(' ')[2]===m.after.split(' ')[2]&&!after.isStalemate();
  return {m,targets,newTargets,offer,offers,fork,check,mate,threat,discovered,doubleCheck,forcing,tricky,quiet};
}
export function inspect(fen,previous=''){
  const g=new Chess(fen);
  const moves=g.moves({verbose:true});
  const map=new Map();
  const existingMates=moves.filter(m=>m.san.endsWith('#')).map(m=>m.san);
  for(const m of moves){
    const f=facts(g,m,true,existingMates);
    f.immediateTake=!!m.captured&&previous.slice(2,4)===m.to;
    map.set(m.lan,f);
  }
  return map;
}
export function variation(fen,pv){
  const g=new Chess(fen),line=[];
  for(const u of pv){
    const number=g.moveNumber();
    try{
      const m=g.move(u);
      line.push({number,san:m.san,from:m.from,to:m.to,piece:m.piece,captured:m.captured,color:m.color,uci:m.lan,fen:g.fen()});
    }catch{break}
  }
  return line;
}
// A missed win needs a real change of outcome. A missed tactic needs
// evidence that one concrete resource would have won a clear advantage.
// These are facts for the review of a played move, never accuracy grades.
function opportunity(row,first,second,topFacts,grade){
  if(!grade||sound(grade)||!topFacts||!(first.depth>=9)||row.depth!==first.depth)return;
  const score=value(row),best=value(first);
  if((first.mate>0||best>=300)&&score<=50)return 'missedWin';
  if(first.mate||row.mate||best<125||best>=300||Math.abs(score)>50||
     !second||second.depth!==first.depth||value(second)>50||best-value(second)<120)return;
  if(topFacts.tricky||topFacts.check||topFacts.m.captured||topFacts.m.promotion)return 'miss';
}
// Use the same evidence for candidate cards, history, stamps and arrows.
export function classify(row,f,first,passScore,second,legalCount,topFacts){
  const u=row.pv[0],reply=row.pv[1],score=value(row),best=value(first);
  const base={u,reply,score,cp:row.cp,mate:row.mate,depth:row.depth,rank:row.index,analyzed:!!f};
  if(!f)return {...base,kind:'best'};
  const grade=accuracy({u:first.pv[0],score:best,mate:first.mate},base);
  const forced=legalCount===1;
  const comparable=row.depth===first.depth&&best-score<=32&&score>=-30&&(!first.mate||row.mate===first.mate);
  // Taking the offered piece must be a real engine line. A merely legal
  // capture of an unrelated hanging piece cannot earn a brilliancy.
  const selected=f.offers?.find(o=>o.take===reply);
  const offer=[selected,f.verified].find(o=>o&&o.piece!=='p'&&(o.loss>=2||row.mate>0));
  const brilliant=!!(!forced&&!f.mate&&row.depth>=9&&comparable&&offer&&
    (f.check||f.fork||f.threat||score>=45||row.mate>0));
  const tricky=!!(f.tricky&&!f.mate&&!forced);
  const sacrifice=!forced&&!brilliant&&best-score<=60&&accepted({...base,offer:f.verified},grade);
  const gap=second?best-value(second):0;
  const standout=!!(!forced&&second&&first.depth>=9&&second.depth===first.depth&&
    u===first.pv[0]&&second.pv[0]!==u&&
    !sound(accuracy(base,{u:second.pv[0],score:value(second),mate:second.mate})));
  const great=standout&&!brilliant&&!f.mate&&!f.immediateTake&&best>=-50&&value(second)<150&&gap>=120;
  const dubious=grade==='inaccuracy'&&!!(f.offer||tricky||f.check);
  const zugzwang=!!f.zugzwang&&sound(grade);
  const waiting=!!(!forced&&!standout&&!zugzwang&&f.quiet&&grade==='best'&&!row.mate&&!first.mate&&
    Number.isFinite(passScore)&&Math.abs(score-passScore)<=20);
  const kind=brilliant?'brilliant':tricky?'tricky':sacrifice?'sacrifice':'best';
  return {...base,kind,tricky,waiting,forced,great,dubious,zugzwang,
    opportunity:opportunity(row,first,second,topFacts,grade),
    offer:brilliant?offer:sacrifice?f.verified:null};
}
export function candidates(fen,map,rows,count=4,passScore){
  const main=rows.filter(r=>!r.extra&&!r.limited&&map.has(r.pv[0])&&Number.isFinite(value(r)))
    .sort((a,b)=>value(b)-value(a)||a.index-b.index);
  const first=main[0],seen=new Set(),out=[];
  const limit=Math.max(0,Math.min(5,Math.trunc(count)));
  for(const row of main){
    if(out.length>=limit)break;
    const u=row.pv[0],f=map.get(u);
    if(row.depth!==first.depth||seen.has(u))continue;
    const pick=classify(row,f,first,passScore,main[1],map.size,map.get(first.pv[0]));
    if(!recommendable({u:first.pv[0],score:value(first),mate:first.mate},pick))continue;
    seen.add(u);
    const line=variation(fen,row.pv.slice(0,20));
    if(!line.length)continue;
    const explanation=explain({...pick,f:{...f,offer:pick.offer}},line);
    out.push({...pick,line,explanation});
  }
  return out;
}
function explain(p,line){
  const f=p.f,{m,offer,fork,targets,newTargets}=f;
  const [,reply,next]=line;
  const who=side(m.color),they=side(other(m.color));
  const pc=names[m.promotion||m.piece],piece='The '+pc;
  const moveName=cap(pc)+' to '+m.to;
  const text=[];
  if(f.mate){
    const captures=m.captured?' takes the '+names[m.captured]+' on ':' moves to ';
    return piece+captures+m.to+' with checkmate. '+they+' cannot capture the checking piece, block the check or move the king to safety.';
  }
  if(p.forced)text.push(m.san+' is the only legal move.');
  else if(p.great)text.push(m.san+' is the only strong move here. Every alternative gives the opponent a much better position.');
  if(p.zugzwang){
    text.push(they+' would be better off passing. Every legal reply weakens the position at this depth.');
    if(reply&&next)text.push('After '+reply.san+', '+next.san+' '+effect(next,reply)+'.');
  }else if(p.waiting){
    text.push(m.san+' keeps the evaluation close to what it would be if '+who+' passed, leaving '+they+' to commit first.');
    if(reply&&next)text.push('After '+reply.san+', '+next.san+' '+effect(next,reply)+'.');
  }else if(offer){
    const cost=names[offer.piece];
    const taking=reply?.uci===offer.take;
    if(fork&&taking&&reply.piece==='k'){
      text.push('The '+cost+' forks the '+desc(fork[0])+' and '+desc(fork[1])+'.');
      text.push('After '+reply.san+', '+(next?.san.endsWith('+')?next.san+' checks the exposed king.':'the king is exposed on '+reply.to+'.'));
    }else if(taking&&p.mate>0&&next?.san.endsWith('#')){
      text.push('The '+cost+' sacrifice draws the '+names[reply.piece]+' to '+reply.to+', clearing the way for '+next.san+'.');
    }else if(taking){
      text.push(who+' gives up '+(cost==='pawn'?'a pawn':'the '+cost)+' on '+offer.at+(m.captured?' for a '+names[m.captured]:'')+'.');
      if(next)text.push('After '+reply.san+', '+next.san+' '+effect(next,reply)+'.');
    }else{
      text.push((offer.direct?'The '+cost+' on '+offer.at+' is offered':'This leaves the '+cost+' on '+offer.at+' exposed')+' to '+offer.san+'.');
      if(offer.takeGrade)text.push('Stockfish also rates that capture '+(offer.takeGrade==='best'?'Best':'Brilliant')+'.');
      if(f.threat)text.push('The threat is '+f.threat+'.');
      if(reply)text.push('Stockfish prefers '+reply.san+(next?', when '+next.san+' '+effect(next,reply):'')+'.');
    }
  }else if(f.threat){
    text.push(m.san+' threatens '+f.threat+' if '+they+' ignores it.');
    if(reply)text.push(reply.san+' meets the threat'+(next?' and '+next.san+' '+effect(next,reply):'')+'.');
  }else{
    if(f.doubleCheck)text.push('Double check forces the king to move.');
    else if(f.discovered)text.push('Moving the '+pc+' uncovers a check on the '+they.toLowerCase()+' king.');
    else if(fork)text.push(piece+' forks the '+desc(fork[0])+' and '+desc(fork[1])+'.');
    else if(m.promotion)text.push('The pawn promotes to a '+pc+' on '+m.to+(f.check?' with check.':'.'));
    else if(m.isEnPassant())text.push('En passant removes the pawn beside yours and opens the '+m.from[0]+'-file.');
    else if(m.isKingsideCastle()||m.isQueensideCastle())text.push('Castling moves the king to '+m.to+' and brings the rook to '+(m.isKingsideCastle()?'f':'d')+m.to[1]+'.');
    else if(f.check)text.push(moveName+' gives check'+(f.forcing?', leaving very few legal replies.':'.'));
    else if(m.captured)text.push(piece+' takes the '+names[m.captured]+' on '+m.to+(newTargets.find(t=>t.type!=='p')?' and attacks the '+desc(newTargets.find(t=>t.type!=='p')):'')+'.');
    else if(newTargets.find(t=>t.type!=='p'))text.push(moveName+' attacks the '+desc(newTargets.find(t=>t.type!=='p'))+'.');
    else text.push(positional(m,targets));
    if(reply&&next)text.push('After '+reply.san+', '+next.san+' '+effect(next,reply)+'.');
    else if(reply)text.push(they+' can answer with '+reply.san+'.');
  }
  if(offer?.takeGrade&&reply?.uci===offer.take)text.push('Stockfish rates '+offer.san+' '+(offer.takeGrade==='best'?'Best':'Brilliant')+' for '+they+'.');
  if(p.mate>0&&!text.join('').includes('#'))text.push('Stockfish finds mate in '+p.mate+'.');
  if(p.mate<0)text.push(they+' has a forced mate in '+Math.abs(p.mate)+'.');
  return text.join(' ');
}
function positional(m,targets){
  const g=new Chess(m.after);
  const pc=names[m.piece],subject=cap(pc)+' to '+m.to;
  const centers=['d4','e4','d5','e5'].filter(s=>g.attackers(s,m.color).includes(m.to));
  const development=['n','b'].includes(m.piece)&&m.from[1]===(m.color==='w'?'1':'8');
  const center=['d4','e4','e5','d5'].includes(m.to);
  const opening=m.piece==='p'&&['d','e'].includes(m.from[0])&&m.from[1]===(m.color==='w'?'2':'7');
  const bishop=(m.from[0]==='d'?'c':'f')+(m.color==='w'?'1':'8');
  if(opening&&g.get(bishop)?.type==='b'&&g.get(bishop)?.color===m.color)
    return m.san+(center?' takes space in the center and opens':' opens')+' the diagonal for the bishop on '+bishop+'.';
  if(centers.length)return subject+(development?' develops a piece and covers ':' covers ')+centers.join(' and ')+'.';
  if(targets.length)return subject+' puts pressure on the '+desc(targets[0])+'.';
  if(center)return subject+' occupies a central square.';
  const friends=g.board().flat().filter(p=>p?.color===m.color&&p.type!=='k'&&g.attackers(p.square,m.color).includes(m.to));
  if(friends.length)return subject+' supports the '+desc(friends[0])+'.';
  if(development)return subject+' brings a piece off the back rank.';
  if(m.piece==='p')return m.san+' gains space on the '+(m.to[0]<'e'?'queenside':'kingside')+'.';
  if(m.piece==='r')return subject+' places the rook on the '+m.to[0]+'-file.';
  return subject+' is Stockfish’s choice in this line.';
}
function effect(next,reply){
  if(next.san.endsWith('#'))return 'delivers checkmate';
  if(next.san.endsWith('+'))return next.captured?'takes the '+names[next.captured]+' with check':'gives check';
  if(next.captured)return (next.to===reply.to&&reply.captured?'recaptures':'takes the '+names[next.captured])+' on '+next.to;
  if(next.san.startsWith('O-O'))return 'brings the king to '+next.to;
  const g=new Chess(next.fen);
  const target=g.board().flat().filter(p=>p&&p.color!==next.color&&g.attackers(p.square,next.color).includes(next.to)).sort((a,b)=>values[b.type]-values[a.type])[0];
  if(target)return 'attacks the '+desc(target);
  if(['n','b'].includes(next.piece)&&next.from[1]===(next.color==='w'?'1':'8'))return 'develops the '+names[next.piece];
  const central=['e4','d4','e5','d5'].filter(s=>g.attackers(s,next.color).includes(next.to));
  if(central.length)return 'covers '+central.join(' and ');
  if(next.piece==='p')return 'advances the '+next.to[0]+'-pawn';
  return 'repositions the '+names[next.piece]+' on '+next.to;
}

