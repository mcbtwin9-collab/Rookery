import {Chess} from './lib/chess.mjs';

import {accuracy,assess,lossOf,points,recommendable,sound} from './hints.mjs?v=d0bea2583046';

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
      if(!take.captured)continue;
      const direct=take.to===m.to||take.isEnPassant()&&m.isBigPawn();
      if(!direct&&take.captured==='p'&&before.isAttacked(take.to,them)&&!before.isAttacked(take.to,us))continue;
      const raw=gain(take)-gain(m);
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
  const tactical=!!(threat||fork||discovered||doubleCheck||forcing||targetsHeavy);
  // Test only reversible, nonforcing moves against the pass evaluation.
  const home=us==='w'?'1':'8';
  const quiet=!tactical&&!check&&!offer&&!targets.length&&!m.captured&&m.piece!=='p'&&
    !before.isCheck()&&!before.isAttacked(m.from,them)&&!after.isAttacked(m.to,them)&&
    !('bn'.includes(m.piece)&&m.from[1]===home)&&!['d4','d5','e4','e5'].includes(m.to)&&
    before.fen().split(' ')[2]===m.after.split(' ')[2]&&!after.isStalemate();
  return {m,targets,newTargets,offer,offers,fork,check,mate,threat,discovered,doubleCheck,forcing,tactical,quiet};
}
export function inspect(fen,previous){
  const g=new Chess(fen);
  const moves=g.moves({verbose:true});
  const map=new Map();
  const existingMates=moves.filter(m=>m.san.endsWith('#')).map(m=>m.san);
  for(const m of moves){
    const f=facts(g,m,true,existingMates);
    f.develops=['n','b'].includes(m.piece)&&m.from[1]===(m.color==='w'?'1':'8');
    // A piece that just advanced onto this square was not necessarily
    // capturing anything. UCI coordinates alone cannot tell the two apart.
    f.immediateTake=!!(m.captured&&previous?.captured&&previous.to===m.to);
    f.freePiece=!!(m.captured&&gain(m)>=3&&!f.offer&&!new Chess(m.after).isAttacked(m.to,other(m.color)));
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
      line.push({number,san:m.san,from:m.from,to:m.to,piece:m.piece,promotion:m.promotion,captured:m.captured,color:m.color,uci:m.lan,fen:g.fen()});
    }catch{break}
  }
  return line;
}
export function agrees(r,check){
  return r.samples?.length===3&&r.samples.every(s=>check(s.move,s.best,s.grade,s.second));
}
export function stableSound(r){
  return r.proof?sound(r.grade):agrees(r,(_,b,g)=>sound(g));
}
export function material(line){
  return line.reduce((sum,m,i)=>sum+(i%2?-1:1)*gain(m),0);
}
// Include off-square recoveries and intermediate checks. Stop only at
// a settled exchange, a terminal result, or two quiet plies.
export function settle(line){
  if(line.length<2)return;
  let stop=2,quiet=0;
  for(let i=2;i<Math.min(line.length,15);i++){
    const m=line[i];
    if(m.captured||m.promotion||/[+#]$/.test(m.san)){quiet=0;stop=i+1}
    else if(++quiet===2)break;
  }
  const last=new Chess(line[stop-1].fen);
  if(quiet<2&&!last.isCheckmate()&&!last.isDraw())return;
  return -material(line.slice(0,stop));
}
const short=line=>line.slice(0,6).map(m=>m.san).join(' ');
export function tempting(m,prev){
  if(!m)return '';
  if(m.captured&&m.to===prev?.to&&prev.captured)return 'recaptures on '+m.to;
  if(m.promotion==='q')return 'promotes to a queen';
  if(m.captured&&values[m.captured]>=values[m.piece])return 'appears to win the '+names[m.captured];
  const develops='bn'.includes(m.piece)&&m.from[1]===(m.color==='w'?'1':'8');
  if(m.san.endsWith('+'))return develops?'develops with check':'gives check';
  if(m.captured)return 'takes the '+names[m.captured]+' on '+m.to;
  if(develops)return 'develops the '+names[m.piece];
  if(m.san.startsWith('O-O'))return 'castles';
  if(m.piece==='p'&&'de'.includes(m.to[0])&&'45'.includes(m.to[1]))return 'claims space in the center';
  return '';
}
function shortGain(r){
  const line=r.line.slice(0,7);
  let end=0;
  for(let i=0;i<line.length;i++)if(line[i].captured||line[i].promotion)end=i+1;
  if(!end||end===line.length&&!line.at(-1).san.endsWith('#'))return 0;
  return material(line.slice(0,end));
}
function saves(best,other){
  return best.result==='D'&&other.result==='L'||
    points(best)>=45&&points(best)<=55&&points(other)<=25;
}
function missed(best,r,tf){
  if(!agrees(r,(_,b,g)=>g&&!sound(g)&&b.pv[0]===best.u))return {};
  const attack=best.mate>0||tf.tactical||tf.check||tf.m.captured||tf.m.promotion;
  const won=shortGain(best);
  return {
    lostWin:agrees(r,(m,b)=>b.result==='W'&&m.result&&m.result!=='W'||
      points(b)>=75&&points(m)<=55&&(attack||won>=2||b.result==='W'||b.cp>=400)),
    lostSave:!!best.e.rescue&&agrees(r,(m,b)=>saves(b,m)),
    lostMate:agrees(r,(m,b)=>b.mate>0&&b.mate<=5&&!m.mate&&points(m)>=75),
    lostTactic:!best.mate&&attack&&won>=2&&won-shortGain(r)>=2&&
      (tf.tactical||tf.check||tf.m.promotion||best.line.slice(0,6).filter(m=>m.captured).length>=2)&&
      agrees(r,(m,b)=>lossOf(b,m)>5&&points(b)>=55&&points(m)<75)
  };
}
export function baseEvidence(rows,ctx){
  const {map}=ctx,first=rows[0],next=rows[1],tf=map.get(first.u),e=first.e;
  if(map.size<2)return;
  for(const r of rows){
    const f=map.get(r.u),m=f.m;
    r.e.piece=m.piece;
    const queen=m.promotion&&m.promotion!=='q'&&rows.find(t=>t.u===r.u.slice(0,4)+'q');
    if(queen&&agrees(queen,(a,b)=>points(b)>=75&&points(a)<=55)){
      Object.assign(r.e,{paradox:true,payoff:true,difficult:true,routine:false,basedOnOffer:false});
      r.reason=m.san+' keeps the win. Promoting to a queen allows '+short(queen.line.slice(1))+
        (queen.line.some(x=>new Chess(x.fen).isStalemate())?' and stalemate.':' and gives up the win.');
      r.comparison=short(queen.line);
    }
    if(r!==first&&f.offers.length&&first.cp>=400&&first.cp-r.cp>60)r.unsupported=true;
  }
  if(!next)return;
  const plausible=rows.slice(1).filter(r=>tempting(r.line[0])||r.line[0].piece==='k'||r.rank<=3);
  // Measure the runner-up at *each* depth. The identities of the second
  // and third moves can swap while the leader and its advantage stay clear.
  const unique=agrees(first,(m,b,g,s)=>m.u===b.u&&g==='best'&&s&&
    (lossOf(b,s)>5&&!sound(accuracy(b,s))||b.result&&s.result&&points(b)>points(s)));
  const gap=unique&&agrees(first,(m,b,g,s)=>lossOf(b,s)>=10||b.result&&s.result&&points(b)>points(s));
  const alt=plausible.find(r=>agrees(r,(m,b)=>saves(b,m))&&
    (ctx.inCheck||ctx.ending||r.mate<0||r.line.slice(1,6).some(x=>x.captured||x.promotion||x.san.endsWith('+'))));
  if(gap&&alt&&(!tf.immediateTake||tf.check||tf.threat)&&
    (!tf.m.captured||tf.check||tf.m.piece==='k')&&(ctx.ending||ctx.inCheck||alt.mate<0||tf.check||tf.quiet)){
    e.rescue=true;
    first.defense='This holds the position. '+short(alt.line)+' would leave '+side(tf.m.color)+' losing.';
    first.comparison=short(alt.line);
  }
  const follow=first.line.slice(2,7).filter(m=>m.color===tf.m.color);
  const followCheck=follow.some(m=>/[+#]$/.test(m.san));
  const combination=tf.check&&followCheck&&first.line.length>=3;
  const recapture=tf.immediateTake&&!tf.offer&&!tf.discovered&&!tf.fork;
  const routine=tf.mate||recapture||tf.freePiece||
    tf.m.captured&&!tf.offer&&gain(tf.m)>=values[tf.m.piece]&&!combination&&!tf.discovered||
    tf.m.promotion==='q'&&!tf.offer;
  const quietMate=first.mate>=2&&first.mate<=5&&!tf.check&&!tf.m.captured&&!tf.m.promotion&&
    first.line.at(-1)?.san.endsWith('#')&&agrees(first,(m,b,g,s)=>b.mate>1&&s&&!s.mate&&points(s)<=55)&&!ctx.inCheck;
  if(quietMate&&plausible.length){
    Object.assign(e,{paradox:true,payoff:true,difficult:true,routine:false,basedOnOffer:false});
    first.reason=tf.m.san+' forces mate without giving check. '+short(next.line)+' lets the defender escape.';
    first.comparison=short(next.line);
  }
  if(!unique||!plausible.length||first.claim)return;
  e.unique=true;e.gap=Math.min(...first.samples.map(s=>lossOf(s.best,s.second)));
  e.resultGap=!!(first.result&&next.result&&points(first)>points(next));
  e.routine??=!!routine;
  // A meaningful only-good-move can matter before reaching a 10 point
  // swing. Require a demonstrated threat or forcing idea in this band.
  const loses=next.mate<0||next.line.slice(1,6).some(m=>m.color!==tf.m.color&&
    (/[+#]$/.test(m.san)||m.promotion||values[m.captured]>=3));
  const escape=ctx.inCheck&&(!tf.m.captured||tf.offer)&&
    (loses||next.score<=-150||tf.m.piece==='k'&&'3456'.includes(tf.m.to[1]));
  const tactic=!!(tf.discovered||tf.doubleCheck||tf.threat||tf.fork||quietMate||combination||
    tf.offer||tf.targets.some(t=>t.type==='q'&&tf.m.piece!=='q')&&followCheck);
  const defense=!!(e.rescue||escape||loses&&!tf.check&&!tf.m.captured&&
    (next.mate<0||material(next.line.slice(0,4))<=-2));
  const crucial=tactic||defense||tf.check&&tf.forcing&&follow.some(m=>m.captured||m.promotion);
  e.critical=!!(crucial&&(tf.offer||combination||defense||tf.discovered||tf.threat||tf.fork));
  e.difficult||=!!(crucial||gap&&(tf.check||followCheck||tf.quiet&&loses||
    follow.some(m=>m.promotion)||tf.m.piece==='k'&&ctx.inCheck));
  if(!e.routine&&e.difficult&&(gap||e.critical)){
    const word=next.mate<0?'allows mate in '+Math.abs(next.mate):
      first.mate>0?'misses the forced mate':
      defense?'lets the opponent break through':'gives up the advantage';
    first.criticalText=next.line[0].san+' '+(next.mate<0||first.mate>0?word:
      'costs '+lossOf(first,next).toFixed(1)+' comparison points')+'.';
  }
  first.comparison||=short(next.line);
}
export function classify(r,first,map,final){
  const f=map.get(r.u),e={...r.e};
  if(final&&map.size>1)Object.assign(e,missed(first,r,map.get(first.u)));
  const verdict=assess(r,first,map.size,r.samples.map(s=>s.grade),e,r.proof);
  const {samples,pv,...pick}=verdict;
  pick.analyzed=final;
  pick.samples=samples.map(s=>[s.move.depth,s.best.mate?'M'+s.best.mate:s.best.cp,s.move.mate?'M'+s.move.mate:s.move.cp,s.grade]);
  pick.bestLine=short(first.line);
  const offer=pick.sub.includes('sacrifice')||pick.title==='brilliant'?r.offer:null;
  pick.offer=offer;
  let explanation=pick.reason||explain({...pick,f:{...f,offer}},r.line);
  if(pick.opportunity==='missedWin'&&r.line.some(m=>new Chess(m.fen).isStalemate())){
    explanation=short(r.line)+' leaves the opponent with no legal move and no check. Stalemate turns a win into a draw.';
  }
  if(pick.prevention)explanation+=' '+pick.defense;
  if(pick.tricky)explanation+=' '+pick.trapText;
  if(r.poison&&!offer)explanation+=' '+r.poison;
  if(!sound(pick.grade)&&pick.grade&&first.line[0].piece==='k'&&!f.check&&f.m.piece==='p'&&
     first.line[0].san[0]==='K'&&new Chess(f.m.before).isCheck()&&
     /[KQkq]/.test(f.m.after.split(' ')[2].replace(f.m.color==='w'?/[kq]/g:/[KQ]/g,''))){
    explanation+=' Blocking the check keeps castling rights, but moving the king is stronger here.';
  }
  if(pick.gift){
    const m=f.m,take=pick.captureLine.split(' ')[1];
    explanation=take+' takes the '+names[m.piece]+' on '+m.to+'. '+side(m.color)+' loses '+e.netLoss+
      (e.netLoss===1?' point':' points')+' of material after exchanges.';
  }
  if(pick.great&&!pick.prevention&&pick.comparison){
    if(r.criticalText)explanation+=' '+r.criticalText;
    explanation+=' Compare '+pick.comparison+'.';
  }
  if(pick.waiting&&pick.option)explanation+=' '+pick.option;
  if(pick.unsupported)explanation+=' This line gives up material without a verified return.';
  if(!sound(pick.grade)&&!pick.forced&&pick.grade){
    if(r.claim)explanation+=' You can claim a draw before playing.';
    else if(r.u!==first.u){
      if(pick.opportunity==='missedSave')explanation+=' '+first.line[0].san+' holds the draw.';
      if(pick.opportunity==='missedMate'||pick.opportunity==='missedWin'&&first.mate>0)explanation+=' There was mate in '+first.mate+'.';
      explanation+=' Try '+pick.bestLine+' instead.';
    }
  }
  if(pick.grade==='excellent'&&r.mate>first.mate&&first.mate>0)explanation+=' '+first.line[0].san+' mates faster, in '+first.mate+'.';
  pick.explanation=explanation;
  return pick;
}
export function candidates(ranked,count=5){
  return ranked.filter(r=>recommendable(ranked[0],r)).slice(0,Math.max(0,Math.min(5,count)));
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
  else if(p.great)text.push(m.san+' is the only move rated Good or better.');
  if(p.zugzwang){
    text.push(they+' would be better off passing. Every legal reply concedes a worse result.');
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
  if(offer&&(m.isKingsideCastle()||m.isQueensideCastle())){
    const rook=(m.isKingsideCastle()?'f':'d')+m.to[1];
    text.push('Castling brings the rook to '+rook+' and puts the king out of the center.');
  }
  if(offer?.takeGrade&&!offer.forced&&reply?.uci===offer.take)text.push('Stockfish rates '+offer.san+' '+(offer.takeGrade==='best'?'Best':'Brilliant')+' for '+they+'.');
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
  return cap(pc)+' moves from '+m.from+' to '+m.to+'.';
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

