// The engine reports scores for the side to move. Keep this sign for ranking,
// including when Black is moving. Only display text uses White's point of view.
export const grades={
  best:{label:'Best',color:'#21c474',symbol:'★'},
  excellent:{label:'Excellent',color:'#70da79',symbol:'+'},
  good:{label:'Good',color:'#a8ec85',symbol:'✓'},
  inaccuracy:{label:'Inaccuracy',color:'#ff973c',symbol:'?!'},
  mistake:{label:'Mistake',color:'#ff9b9f',symbol:'?'},
  blunder:{label:'Blunder',color:'#f33f50',symbol:'??'}
};
export function accuracy(best,row){
  if(!Number.isFinite(best?.score)||!Number.isFinite(row?.score))return null;
  if((row.u&&row.u===best.u)||row.score>=best.score)return 'best';
  if(best.mate>0){
    if(row.mate>0)return 'good';
    return row.score>=300?'inaccuracy':row.score>=150?'mistake':'blunder';
  }
  if(row.mate<0)return best.mate<0?'good':'blunder';
  const loss=best.score-row.score;
  if(loss<=20)return 'best';
  if(loss<=35)return 'excellent';
  // In winning endings, a large material delta can still leave a clear win
  // (e.g. rook versus queen promotion with only a bare enemy king).
  if(loss<=60||row.score>=400)return 'good';
  if(loss<=120||best.score>=400&&row.score>=300)return 'inaccuracy';
  if(loss<=250||best.score>=400&&row.score>=150)return 'mistake';
  return 'blunder';
}
// Interpolate continuously within and between the accuracy bands. Losses
// are relative to the mover, compared only with their own engine pass.
const heatStops=[
  [0,[39,200,117]], [20,[105,215,106]], [60,[202,224,94]],
  [90,[255,207,80]], [120,[255,159,68]], [200,[255,108,79]],
  [250,[248,76,82]], [420,[220,42,63]]
];
export function squareColor(loss){
  if(!Number.isFinite(loss))return '';
  const x=Math.max(0,Math.min(loss,heatStops.at(-1)[0]));
  for(let i=1;i<heatStops.length;i++){
    const [to,b]=heatStops[i];
    if(x>to)continue;
    const [from,a]=heatStops[i-1],t=(x-from)/(to-from);
    return 'rgb('+a.map((v,j)=>Math.round(v+(b[j]-v)*t)).join(' ')+')';
  }
}
function visualLoss(best,row,grade){
  // Keep forced mates and still-winning endings consistent with accuracy().
  if(grade==='best'&&row.u===best.u)return 0;
  if(best.mate>0&&!(row.mate>0))return {inaccuracy:95,mistake:185,blunder:420}[grade];
  const loss=Math.max(0,best.score-row.score);
  if(grade==='good')return Math.min(60,Math.max(21,loss));
  if(grade==='inaccuracy')return Math.min(120,loss);
  if(grade==='mistake')return Math.min(250,loss);
  return loss;
}
// Each move has one quality, followed by optional independent motifs.
export function sound(grade){
  return ['best','excellent','good','great','brilliant'].includes(grade);
}
export function accepted(row,grade){
  return sound(grade)&&grade!=='brilliant'&&row.kind!=='brilliant'&&
    !row.extra&&!row.limited&&row.offer?.loss>0&&!!row.offer.take&&
    ['best','brilliant'].includes(row.offer.takeGrade);
}
export const giftColor='#dc143c';
export const tagKeys=new Set([...Object.keys(grades),'brilliant','great','dubious','gift','miss','missedWin',
  'sacrifice','tricky','forced','zugzwang','book','waiting']);

// Assign a relative worst move only from one finished, unrestricted analysis
// of EVERY legal move. Never rank the bottom of a MultiPV shortlist as last.
export function worstError(rows,legalCount){
  if(!Number.isInteger(legalCount)||legalCount<2||rows.length!==legalCount||!(rows[0]?.depth>=8))return;
  const seen=new Set();
  let best,worst,tied=false;
  for(const row of rows){
    if(!row.analyzed||row.depth!==rows[0].depth||row.limited||row.extra||
       !row.u||seen.has(row.u)||!Number.isFinite(row.score))return;
    seen.add(row.u);
    if(!best||row.score>best.score)best=row;
    if(!worst||row.score<worst.score){worst=row;tied=false}
    else if(row.score===worst.score)tied=true;
  }
  if(!tied&&!sound(accuracy(best,worst)))return worst.u;
}

export function moveTags(row,grade=row?.grade){
  if(!row||(!Object.hasOwn(grades,grade)&&grade!=='brilliant'))return [];
  const quality=row.kind==='brilliant'&&sound(grade)?'brilliant':
    row.great&&grade==='best'?'great':row.dubious&&grade==='inaccuracy'?'dubious':grade;
  const tags=[quality];
  if(row.gift&&!sound(quality)&&!row.forced)tags.push('gift');
  if(accepted(row,quality))tags.push('sacrifice');
  if(row.kind==='tricky'||row.tricky)tags.push('tricky');
  if(row.forced)tags.push('forced');
  if(row.zugzwang&&sound(quality))tags.push('zugzwang');
  if(row.book)tags.push('book');
  if(row.waiting&&tags.length===1&&quality==='best')tags.push('waiting');
  return tags;
}
// A missed opportunity describes the decision that was actually made.
// Never put a cross or minus on every alternative before the player moves.
export function reviewTags(row,grade=row?.grade){
  if(!row)return [];
  const tags=moveTags({...row,book:false},grade);
  if(tags.length&&!sound(grade)&&!row.forced&&['miss','missedWin'].includes(row.opportunity))
    tags.push(row.opportunity);
  return tags;
}
export function stampKey(tags){
  if(tags.includes('gift'))return 'gift';
  const error=tags.find(k=>['blunder','mistake','dubious','inaccuracy'].includes(k));
  if(error)return error;
  return ['brilliant','forced','tricky','sacrifice','zugzwang','great','book','waiting'].find(t=>tags.includes(t))||tags[0];
}
export function recommendable(best,row){
  // A still-winning move can be graded Good despite dropping material.
  // Avoid recommending it when a substantially better continuation exists.
  return sound(accuracy(best,row))&&(best.score-row.score<=60||best.mate>0&&row.mate>0);
}
export function moveGrades(quick,result,books=new Set()){
  const map=new Map();
  const valid=r=>r&&!r.extra&&!r.limited&&Number.isFinite(r.score);
  const top=(result?.ranked||[]).filter(valid).sort((a,b)=>b.score-a.score),best=top[0];
  const all=(quick||[]).filter(valid).sort((a,b)=>b.score-a.score);
  function add(row,reference){
    const grade=accuracy(reference,row);
    map.set(row.u,{...row,grade,loss:visualLoss(reference,row,grade),book:books.has(row.u)});
  }
  for(const row of all)add(row,all[0]);
  if(best&&(!all.length||best.depth>=all[0].depth)){
    for(const row of top){
      const prior=map.get(row.u);
      // A streaming shortlist has scores but its tactical probes are not
      // finished. Avoid erasing a confirmed result at the same depth.
      if(prior?.analyzed&&row.analyzed===false&&prior.depth===row.depth)continue;
      add(row,best);
    }
    // An omitted move cannot tie for first if even the last ranked move
    // from a deeper search is outside the top band.
    const end=top.at(-1),covered=new Set(top.map(r=>r.u));
    if(end&&end.score<best.score-20){
      for(const row of map.values())if(!covered.has(row.u)&&row.grade==='best'){
        row.grade=best.score-end.score<=35?'excellent':'good';
        row.loss=Math.max(row.loss,Math.min(60,best.score-end.score));
      }
    }
  }
  // Reuse the completed all-moves ranking when a deeper shortlist overlaps
  // it. A shortlist can disprove a verdict, but cannot nominate a new Gift.
  const field=best?.completeField&&(!all.length||best.depth>=all[0].depth)?top:all;
  const gift=worstError(field,field[0]?.legalCount);
  for(const row of map.values()){
    const promoted=best&&best.depth>=row.depth&&top.length<field.length&&top.some(r=>r.u===row.u);
    row.compared=!!field[0]?.completeField;
    row.gift=!!gift&&row.u===gift&&!sound(row.grade)&&!promoted;
    row.tags=moveTags(row);
    row.tint=row.gift?giftColor:squareColor(row.loss);
  }
  return map;
}
export function bestDestination(moves,gradesByMove){
  let top;
  for(const move of moves){
    const entry=gradesByMove.get(move.lan);
    if(entry&&(!top||entry.score>top.entry.score))top={entry,move};
  }
  return top;
}
// The panel count never affects arrow selection. Classifications come from
// the same unrestricted search as the evaluation bar, never from a guide.
export function arrowRows(ranked,limit,muted=[]){
  const n=Math.max(0,Math.min(5,Math.trunc(limit)));
  const pool=ranked.filter(r=>!r.extra&&!r.limited&&Number.isFinite(r.score))
    .sort((a,b)=>b.score-a.score||a.rank-b.rank);
  const first=pool.find(r=>r.rank===1)||pool[0];
  const seen=new Set(),arrows=[];
  let green=0;
  for(const row of pool){
    if(row.depth!==first.depth||seen.has(row.u)||!recommendable(first,row))continue;
    seen.add(row.u);
    const tags=moveTags(row,accuracy(first,row));
    const kind=['brilliant','tricky','sacrifice'].find(k=>tags.includes(k))||'best';
    if(muted.includes(kind))continue;
    if(kind==='best'&&++green>n)continue;
    arrows.push({...row,kind,arrowRank:kind==='best'?green:undefined});
  }
  return arrows;
}
