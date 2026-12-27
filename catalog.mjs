// Opening recognition uses the complete EPD and the nearest named ancestor.
// The compact path index is just a shortlist for finding continuations.
import {Chess,DEFAULT_POSITION} from './lib/chess.mjs';
import data,{hashes,revision} from './eco-data.mjs';
import {names,side,values} from './tactics.mjs?v=344f613ab807';
import {Study} from './study.mjs?v=e48ded05d0f9';
export const source='https://github.com/lichess-org/chess-openings/tree/'+revision;
const key=fen=>fen.split(' ').slice(0,4).join(' ');
const home=key(DEFAULT_POSITION),byId=new Map(),byPosition=new Map();
const positionIds=new Map(hashes.map((h,i)=>[h,i]));
const normalize=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g,'')
  .replace(/ø/g,'o').replace(/ł/g,'l').replace(/ß/g,'ss').replace(/æ/g,'ae')
  .replace(/\d+\.+/g,' ').replace(/[^\p{L}\d]+/gu,' ').trim();
export const catalog=data.map(([id,eco,name,san,epd,path])=>{
  const entry={id,eco,name,san,epd,path,search:normalize(eco+' '+name+' '+san)};
  byId.set(id,entry);byPosition.set(epd,entry);
  return entry;
});
const alphabetical=(a,b)=>a.path.length-b.path.length||a.name.localeCompare(b.name);
export function recognize(node,preview=[]){
  let back=0;
  for(let i=preview.length-1;i>=0;i--,back++){
    const entry=byPosition.get(key(preview[i].fen));
    if(entry)return {entry,back};
  }
  for(let n=node;n;n=n.parent,back++){
    const entry=byPosition.get(key(n.fen));
    if(entry)return {entry,back};
  }
  return null;
}
function positionId(fen){
  if(!fen||key(fen)===home)return -1;
  return positionIds.get(new Chess(fen).hash())??-2;
}
// Compile only the selected repertoire. The position index also recognizes
// transpositions, including unnamed steps between named openings.
export function moveIndex(entries){
  const continuations=new Map(),cache=new Map();
  for(const {san,path} of entries){
    const moves=san.split(' ');
    for(let i=0;i<path.length;i++){
      const id=i?path[i-1]:-1;
      if(!continuations.has(id))continuations.set(id,new Set());
      continuations.get(id).add(moves[i]);
    }
  }
  return fen=>{
    const k=key(fen);
    if(cache.has(k))return cache.get(k);
    const sans=continuations.size&&continuations.get(positionId(fen));
    const result=new Set();
    if(sans)for(const m of new Chess(fen).moves({verbose:true}))if(sans.has(m.san))result.add(m.lan);
    if(cache.size>=128)cache.delete(cache.keys().next().value);
    cache.set(k,result);
    return result;
  };
}
export function searchOpenings(query='',fen=''){
  const terms=normalize(query).split(/\s+/).filter(Boolean);
  const pos=positionId(fen);
  const results=catalog.filter(e=>(pos===-1||(pos>=0&&e.path.includes(pos)&&e.path.at(-1)!==pos))&&terms.every(t=>e.search.includes(t)));
  if(terms.length||fen)results.sort(alphabetical);
  return results;
}
export function lookup(routeKey=''){
  const [,color,id]=routeKey.match(/^eco-([wb])-([a-f0-9]{12})$/)||[];
  const entry=byId.get(id);
  return entry?{entry,color}:null;
}
export const routeKey=(entry,color)=>'eco-'+color+'-'+entry.id;
export function createStudy(id,fromStart=true){
  const {entry}=lookup(id),study=new Study(undefined,entry.name);
  study.bookPath=id;study.guided=true;
  for(const token of entry.san.split(' '))study.add(token);
  if(fromStart)study.go(study.root);
  return study;
}
const built=new Map();
export function getRoute(id){
  if(built.has(id))return built.get(id);
  const info=lookup(id);
  if(!info)return null;
  const {entry,color}=info,game=new Chess();
  const book={id:'eco',side:color,at:entry.path.length-1,name:entry.name,eco:entry.eco};
  const route={key:id,book,steps:[],label:entry.eco,plan:''};
  for(const san of entry.san.split(' ')){
    const fen=game.fen(),m=game.move(san);
    route.steps.push({fen,uci:m.lan,san});
  }
  if(built.size>=45)built.delete(built.keys().next().value);
  built.set(id,route);
  return route;
}
// The dataset contains names and moves, not annotations. Describe what
// actually changed, then identify the reply from this specific study.
function explainBookMove(game,m,next){
  const who=side(m.color),piece=names[m.piece];
  let main='';
  const home=m.from[1]===(m.color==='w'?'1':'8');
  if(m.isKingsideCastle()||m.isQueensideCastle()){
    const file=m.isKingsideCastle()?'f':'d';
    main=who+' castles '+(m.isKingsideCastle()?'kingside':'queenside')+' and brings the rook to '+file+m.from[1];
  }else if(m.captured){
    main=who+' takes the '+names[m.captured]+(m.isEnPassant()?' en passant':' on '+m.to)+' with the '+piece;
  }else if(home&&'nb'.includes(m.piece)){
    main=who+' develops the '+piece+' to '+m.to;
  }else if(m.piece==='p'&&['e4','d4','e5','d5'].includes(m.to)){
    main=who+' claims space in the center with '+m.san.replace(/[+#]/g,'');
  }else if(m.piece==='p'){
    main=who+' advances the '+m.from[0]+'-pawn to '+m.to;
  }else main=who+' moves the '+piece+' from '+m.from+' to '+m.to;
  if(m.promotion)main+=' and promotes to a '+names[m.promotion];
  if(m.san.endsWith('#'))return main+' for checkmate.';
  if(m.san.endsWith('+'))main+=', giving check';
  else{
    const attacks=sq=>game.attackers(sq,m.color).includes(m.to);
    const targets=game.board().flat().filter(p=>p&&p.color!==m.color&&p.type!=='k'&&attacks(p.square))
      .sort((a,b)=>values[b.type]-values[a.type]);
    const centers=['d4','e4','d5','e5'].filter(attacks);
    if(targets.length)main+=', attacking the '+names[targets[0].type]+' on '+targets[0].square;
    else if(centers.length)main+=', covering '+centers.slice(0,2).join(' and ');
    else if(m.piece==='p'&&m.from[0]==='e'&&m.from[1]===(m.color==='w'?'2':'7')&&game.get('f'+(m.color==='w'?'1':'8'))?.type==='b')main+=', opening a diagonal for the bishop';
  }
  return main+'. '+(next?side(game.turn())+' replies with '+next.san+' in this line.':'This reaches the named position.');
}
export function matchCatalog(fen,id){
  const route=getRoute(id);
  if(!route)return null;
  const ply=route.steps.findIndex(step=>key(step.fen)===key(fen));
  if(ply<0)return null;
  const game=new Chess(fen),turn=game.turn();
  const line=route.steps.slice(ply).map((step,i)=>{
    const number=game.moveNumber(),m=game.move(step.uci);
    const note=explainBookMove(game,m,route.steps[ply+i+1]);
    return {number,san:m.san,uci:m.lan,fen:game.fen(),color:m.color,from:m.from,to:m.to,piece:m.piece,note};
  });
  const pick={route,ply,uci:line[0].uci,san:line[0].san};
  return {...pick,turn,line,opts:[pick],matches:[pick]};
}
