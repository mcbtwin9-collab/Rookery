import {catalog,moveIndex,matchCatalog,lookup,createStudy,getRoute,routeKey,searchOpenings} from './catalog.mjs?v=d96ed71f49d7';
import {Chess,DEFAULT_POSITION} from './lib/chess.mjs';
import {Study} from './study.mjs?v=e48ded05d0f9';

export const positionKey=fen=>fen.split(' ').slice(0,4).join(' ');
export const routeInfo=getRoute;
export const studyRoute=createStudy;
export const matchBook=matchCatalog;

// A star belongs to a line. A bookmark also records the side being studied.
export function collection(raw={}){
  const valid=ids=>new Set((Array.isArray(ids)?ids:[]).filter(id=>typeof id==='string'&&lookup('eco-w-'+id)));
  return {stars:valid(raw?.stars),w:valid(raw?.w),b:valid(raw?.b)};
}
export function serializeLibrary(items){
  return {stars:[...items.stars],w:[...items.w],b:[...items.b]};
}
export function toggle(items,kind,id){
  const bucket=items[kind];
  if(!(bucket instanceof Set)||!lookup('eco-w-'+id))return false;
  if(bucket.has(id)){bucket.delete(id);return false}
  bucket.add(id);return true;
}
export function browse(items,color,tab,query,fen){
  const results=searchOpenings(query,tab==='here'?fen:'');
  const group=tab==='stars'?items.stars:tab==='saved'?items[color]:null;
  if(!group)return results;
  const order=new Map([...group].map((v,i)=>[v,i]));
  return results.filter(e=>group.has(e.id)).sort((a,b)=>order.get(b.id)-order.get(a.id));
}
export function freshBoard(){return new Study()}
export function isFresh(t){
  return t.nodes.size===1&&!t.title&&t.root.fen===DEFAULT_POSITION;
}
export function resumable(saved){
  return !!(saved?.tree?.length&&(saved.tree.length>1||saved.fen!==DEFAULT_POSITION));
}
export function remember(t,previous){
  return isFresh(t)?previous:t.serialize();
}
// Practice overrides bookmarks. Allow just the chosen route until its
// endpoint, then follow only suffixes that actually pass through that point.
// Keep each suffix separate so an unrelated transposition cannot add moves.
export function personalBook(items,color,practice=''){
  const active=lookup(practice)?.entry;
  if(!active){
    const saved=Array.from(items[color],id=>lookup('eco-'+color+'-'+id)?.entry).filter(Boolean);
    const moves=moveIndex(saved);
    return node=>moves(node.fen);
  }
  const steps=getRoute(practice).steps;
  const end=active.path.at(-1),branches=new Map(),empty=new Set();
  let longest=0;
  for(const entry of catalog){
    const at=entry.path.indexOf(end);
    if(at<0||at===entry.path.length-1)continue;
    const suffix=entry.san.split(' ').slice(at+1);
    longest=Math.max(longest,suffix.length);
    let branch=branches;
    for(const san of suffix){
      if(!branch.has(san))branch.set(san,new Map());
      branch=branch.get(san);
    }
  }
  const cache=new WeakMap();
  return node=>{
    const path=[];
    let n=node;
    while(n.parent){
      if(path.length>=longest+steps.length)return empty;
      path.push(n);n=n.parent;
    }
    path.reverse();
    const start=steps.findIndex(s=>positionKey(s.fen)===positionKey(n.fen));
    if(start<0&&positionKey(n.fen)!==active.epd)return empty;
    let i=start<0?steps.length:start;
    let branch=branches;
    for(const move of path){
      if(i<steps.length){
        if(steps[i++].uci!==move.uci)return empty;
      }else if(!(branch=branch.get(move.san)))return empty;
    }
    if(i<steps.length)return new Set([steps[i].uci]);
    if(!branch?.size)return empty;
    if(!cache.has(branch)){
      const moves=new Chess(node.fen).moves({verbose:true});
      cache.set(branch,new Set(moves.filter(m=>branch.has(m.san)).map(m=>m.lan)));
    }
    return cache.get(branch);
  };
}
// Book status belongs to this view. Old saved games may have persisted
// catalog-wide Book labels, so always re-evaluate them against the parent.
export function visibleTags(node,moves){
  const tags=node.tags||[];
  const inBook=node.parent&&moves(node.parent).has(node.uci);
  if(!inBook)return tags.includes('book')?tags.filter(t=>t!=='book'):tags;
  const visible=tags.filter(t=>t!=='book');
  const at=visible.findIndex(t=>t==='waiting'||t.startsWith('missed'));
  visible.splice(at<0?visible.length:at,0,'book');
  return visible;
}
export function guideFor(t,items,color){
  const fen=t.current.fen;
  if(lookup(t.bookPath))return matchCatalog(fen,t.bookPath);
  if(!items[color].size||positionKey(fen)===positionKey(DEFAULT_POSITION))return null;
  const options=[],seen=new Set();
  let choice;
  for(const e of browse(items,color,'saved','',fen)){
    // Prefer a line already on the board, then the newest matching bookmark.
    const id=routeKey(e,color);
    if(e.epd===positionKey(fen))continue;
    const route=getRoute(id);
    const ply=route.steps.findIndex(step=>positionKey(step.fen)===positionKey(fen));
    if(ply<0)continue;
    const {uci,san}=route.steps[ply];
    if(seen.has(uci))continue;
    seen.add(uci);
    const next={route,ply,uci,san};
    if(uci===t.forward?.uci)options.unshift(next);
    else options.push(next);
  }
  if(!options.length)return null;
  choice=matchCatalog(fen,options[0].route.key);
  return {...choice,opts:options};
}
export function selectRoute(t,key){
  const match=matchCatalog(t.current.fen,key);
  if(!match)return false;
  t.bookPath=key;
  let here=t.current;
  for(const move of match.line){
    let child=here.children.find(c=>c.uci===move.uci);
    if(!child&&t.guided)child=t.add(move.uci,here,false);
    if(!child)break;
    here.next=child;here=child;
  }
  return true;
}
