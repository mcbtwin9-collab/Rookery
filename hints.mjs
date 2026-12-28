import {S,grade,decide} from './rules.mjs?v=6949cc7ca381';
export const grades={
  best:{label:'Best',color:'#22c579',symbol:'★'},
  excellent:{label:'Excellent',color:'#70da79',symbol:'+'},
  good:{label:'Good',color:'#aae681',symbol:'✓'},
  inaccuracy:{label:'Inaccuracy',color:'#ffa447',symbol:'?!'},
  mistake:{label:'Mistake',color:'#ff8989',symbol:'?'},
  blunder:{label:'Blunder',color:'#f33f50',symbol:'??'}
};
export const giftColor='#dc143c';
export const reviewKeys=['missedWin','missedSave','missedMate','missedTactic'];
export const tagKeys=new Set([...Object.keys(grades),'brilliant','great','gift','sacrifice','tricky',
  'forced','prevention','zugzwang','book','waiting',...reviewKeys]);
export function sound(g){return ['best','excellent','good','great','brilliant'].includes(g)}
export function accuracy(best,row){return best&&row?grade(best,row):null}
export function points(row){
  if(row.result)return {W:100,D:50,L:0}[row.result];
  if(row.mate)return row.mate>0?100:0;
  return Number.isInteger(row.cp)?S(row.cp):NaN;
}
export function lossOf(best,row){
  if(best.result&&row.result&&best.result!==row.result)return points(best)-points(row);
  if([best.cp,row.cp].every(Number.isInteger))return S(best.cp)-S(row.cp);
  return points(best)-points(row);
}
const stops=[[0,[34,197,121]],[2,[112,218,121]],[5,[170,230,129]],
 [10,[255,164,71]],[20,[255,137,137]],[30,[243,63,80]]];
export function squareColor(loss){
  if(!Number.isFinite(loss))return '';
  const x=Math.max(0,Math.min(loss,30));
  for(let i=1;i<stops.length;i++){
    const [to,b]=stops[i];
    if(x>to)continue;
    const [from,a]=stops[i-1],t=(x-from)/(to-from);
    return 'rgb('+a.map((v,j)=>Math.round(v+(b[j]-v)*t)).join(' ')+')';
  }
}
export function recommendable(best,row){
  if(!best||!row||row.extra||row.limited||row.unsupported||row.depth!==best.depth)return false;
  if(row.forced)return true;
  if(!sound(row.grade??accuracy(best,row)))return false;
  if(best.mate||row.mate)return best.mate*row.mate>0;
  return best.cp-row.cp<=60;
}
// Keep the history diagnosis separate from all unplayed views.
export function assess(row,best,legal,samples,evidence={},proof=false){
  const e={...evidence,supported:recommendable(best,row),hopeless:best.result==='L'||best.mate<0};
  const v=decide({legal,samples,proof,e,played:true});
  const loss=lossOf(best,row),forced=v.state==='forced';
  const tint=v.stamp==='gift'?giftColor:forced?'#b7c0cd':v.title==='brilliant'?'#20d9ce':v.stamp==='great'?'#549bff':
    best.mate||row.mate||best.result&&row.result||!Number.isFinite(loss)?grades[v.grade]?.color:squareColor(loss);
  return {...row,grade:v.grade,title:v.title,sub:v.tags,opportunity:v.review,arrow:v.arrow,
    kind:v.arrow||'best',state:v.state,loss,tint,forced,great:v.title==='great',
    tricky:v.tags.includes('tricky'),gift:v.tags.includes('gift'),waiting:v.tags.includes('waiting'),
    zugzwang:v.tags.includes('zugzwang'),prevention:v.tags.includes('prevention')};
}
export function moveTags(row,g=row?.grade){
  if(!row)return [];
  const tags=[row.title||g,...(row.sub||[])].filter(Boolean);
  if(row.book){
    const i=tags.indexOf('waiting');
    tags.splice(i<0?tags.length:i,0,'book');
  }
  return tags;
}
export function reviewTags(row){
  const tags=moveTags({...row,book:false});
  if(reviewKeys.includes(row?.opportunity))tags.push(row.opportunity);
  return tags;
}
export function stampKey(tags){
  return ['forced','gift','blunder','mistake','inaccuracy','brilliant','tricky','sacrifice',
    'great','zugzwang','prevention','book','waiting','best','excellent','good'].find(k=>tags.includes(k));
}
export function moveGrades(quick,result,books=new Set()){
  const map=new Map();
  for(const field of [quick,result?.ranked]){
    const rows=(field||[]).filter(r=>!r.extra&&!r.limited&&Number.isFinite(r.score));
    for(const r of rows){
      if(map.get(r.u)?.depth>r.depth)continue;
      const row=r.state?r:assess(r,rows[0],r.legalCount||Math.max(2,rows.length),[accuracy(rows[0],r)]);
      const entry={...row,book:books.has(r.u)};
      entry.tags=moveTags(entry);
      if(entry.title)map.set(r.u,entry);
    }
  }
  return map;
}
export function bestDestination(moves,ratings){
  let top;
  for(const move of moves){
    const entry=ratings.get(move.lan);
    if(entry&&(!top||entry.score>top.entry.score))top={entry,move};
  }
  return top;
}
export function arrowRows(ranked,limit,muted=[]){
  const n=Math.max(0,Math.min(5,Math.trunc(limit)));
  const pool=ranked.filter(r=>!r.extra&&!r.limited&&Number.isFinite(r.score))
    .sort((a,b)=>b.score-a.score||a.rank-b.rank);
  const seen=new Set(),arrows=[];
  let green=0;
  for(const row of pool){
    if(row.forced||seen.has(row.u)||!recommendable(pool[0],row))continue;
    const kind=row.state?row.arrow:'best';
    if(!kind||muted.includes(kind))continue;
    if(kind==='best'&&++green>n)continue;
    seen.add(row.u);
    arrows.push({...row,kind,arrowRank:kind==='best'?row.rank||green:undefined});
  }
  return arrows;
}

// Count each decision once by its visible title. Keep the underlying grade
// for comparison points, retries and accuracy calculations.
export function reviewSummary(line){
  const counts=Object.fromEntries(['brilliant','great',...Object.keys(grades)].map(k=>[k,0]));
  const confirmed=[],highlights=[];
  let pending=0,approximate=0,forced=0,failed=0;
  for(const n of line){
    const r=n.review;
    if(n.reviewFailed){failed++;continue}
    if(n.pendingReview||!r){pending++;continue}
    if(r.state==='forced'){forced++;continue}
    if(r.state!=='confirmed'||!Object.hasOwn(grades,r.grade)){approximate++;continue}
    const t=r.title||n.tags?.[0],key=r.grade==='best'&&['brilliant','great'].includes(t)?t:r.grade;
    counts[key]++;confirmed.push(n);
    const mark=['brilliant','great','tricky','sacrifice','zugzwang','prevention'].find(k=>k===key||n.tags?.includes(k));
    if(mark&&sound(r.grade))highlights.push({node:n,mark});
  }
  return {counts,confirmed,highlights,pending,approximate,forced,failed};
}
