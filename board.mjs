import {Chess} from './lib/chess.mjs';
import {names,side,evaluation} from './tactics.mjs?v=ff80b8fff1da';
import {grades,bestDestination,stampKey,giftColor} from './hints.mjs?v=d0bea2583046';

export const kinds={
  best:{label:'Best',icon:'star',color:'#26c884'},
  brilliant:{label:'Brilliant',icon:'gem',color:'#13d7ed'},
  sacrifice:{label:'Sacrifice',icon:'flame',color:'#ffb521'},
  tricky:{label:'Tricky',icon:'wand-sparkles',color:'#a55bfa'},
  book:{label:'Book',icon:'book-open',color:'#BD8D58'}
};
export const arrowTypes={...kinds,threat:{label:'Threat',color:'#f74256'}};
const $=id=>document.getElementById(id);
const files='abcdefgh';
const art=(key)=>'pieces/'+key+'.svg';
const at=(s,flipped)=>{
  const x=files.indexOf(s[0]),y=8-Number(s[1]);
  return flipped?[7-x,7-y]:[x,y];
};
const idAt=(x,y,flipped)=>files[flipped?7-x:x]+(flipped?y+1:8-y);
const pt=(s,flipped)=>at(s,flipped).map(x=>100*x+50);
const pos=(s,f)=>'translate('+at(s,f).map(v=>v*100+'%').join(',')+')';
// The guide owns its route while enabled. Do not draw two arrows for
// the same move, or change the engine's ranking when the guide is hidden.
export function guidedArrows(rows,uci){
  if(!uci)return rows;
  return [{u:uci,kind:'book'},...rows.filter(r=>r.u.slice(0,4)!==uci.slice(0,4))];
}
const tipClearance=27.5;
const fmt=x=>Number(x.toFixed(2));
const xy=([x,y])=>fmt(x)+' '+fmt(y);
const diff=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const add=(a,b,t=1)=>[a[0]+t*b[0],a[1]+t*b[1]];
const mix=(a,b,t)=>add(a,diff(b,a),t);
const length=v=>Math.hypot(...v);
const unit=v=>add([0,0],v,1/(length(v)||1));
function smooth(x){
  const t=Math.max(0,Math.min(1,x));
  return t*t*(3-2*t);
}

// The common component travels on a diagonal. Split the remaining run
// between the stem and the approach. Near any of the eight compass rays,
// ease both corners back onto the direct line, including the head tangent.
export function routeCorners(p,q,targets=[]){
  const [x,y]=diff(q,p),ax=Math.abs(x),ay=Math.abs(y);
  const minor=Math.min(ax,ay),excess=Math.abs(ax-ay);
  const stem=[Math.sign(x)*(ax-minor)/2,Math.sign(y)*(ay-minor)/2];
  const tolerance=Math.min(90,23+Math.max(ax,ay)*.16);
  const bend=smooth(minor/tolerance)*smooth(excess/(1.4*tolerance));
  const direct=[mix(p,q,1/3),mix(p,q,2/3)];
  const corners=[mix(direct[0],add(p,stem),bend),mix(direct[1],add(q,stem,-1),bend)];
  if(targets.length<2)return corners;

  // Moves on a common file or rank peel off one shared trunk. Its
  // influence fades continuously as the piece returns to the target line.
  const spread=[0,1].map(i=>{
    const values=targets.map(t=>t[i]);
    return Math.max(...values)-Math.min(...values);
  });
  const axis=spread[0]<spread[1]?0:1,side=1-axis;
  const alignment=smooth(1-spread[axis]/52)*smooth((spread[side]-spread[axis])/80);
  if(!alignment)return corners;
  const along=q[axis]-p[axis],span=Math.abs(along);
  const offsets=targets.map(t=>t[side]-p[side]);
  const radius=spread[side]/2;
  // When the targets are far to one side, fade the lateral fork out
  // rather than forcing a long sideways detour with a tiny final turn.
  const beyond=Math.max(0,Math.min(...offsets),-Math.max(...offsets));
  const facing=1-smooth((beyond-span*.5)/Math.max(100,span*.85));
  const weight=alignment*facing*smooth((span-24)/90)*smooth((span-radius*.6)/68);
  const trunk=Math.max(span*.25,(span-radius)/2);
  const entry=Math.min(Math.abs(q[side]-p[side]),span-trunk-span*.23);
  const left=[...p],right=[...q];
  left[axis]+=Math.sign(along)*trunk;
  right[axis]=left[axis]+Math.sign(along)*entry;
  return [mix(corners[0],left,weight),mix(corners[1],right,weight)];
}

// Dampen only the bend offsets. The piece and the destination always
// follow the actual pointer and board, even when a frame is skipped.
export function interpolateCorners(p,q,corners,prior,dt){
  const line=[mix(p,q,1/3),mix(p,q,2/3)];
  const limit=Math.min(78,length(diff(p,q))*.20);
  const offsets=corners.map((corner,i)=>{
    const wanted=diff(corner,line[i]);
    if(!prior)return wanted;
    const delta=diff(prior[i],wanted),error=length(delta);
    const remaining=Math.min(limit,error*Math.exp(-dt/62));
    return remaining<.12?wanted:add(wanted,delta,remaining/error);
  });
  return {offsets,points:line.map((v,i)=>add(v,offsets[i])),
    moving:offsets.some((v,i)=>length(diff(v,diff(corners[i],line[i])))>.1)};
}

// Convex envelopes of both colors of each bundled piece, in board units
// relative to its center. Bridge gaps such as the knight's jaw and chest.
const contours={
  p:[[-25,26],[-9,-26],[-7,-30],[-2,-32],[1,-32],[4,-31],[8,-29],[9,-26],[25,25],[26,36],[-26,36]],
  n:[[-37,5],[-21,-35],[-19,-36],[-3,-37],[18,-24],[25,-16],[29,-10],[33,2],[34,11],[35,22],[35,34],[34,35],[-16,35],[-36,13],[-36,11]],
  b:[[-37,31],[-19,-14],[-6,-37],[-2,-39],[1,-40],[4,-39],[5,-38],[19,-14],[37,32],[36,34],[33,35],[-33,35],[-36,33]],
  r:[[-31,27],[-26,-31],[-25,-32],[25,-32],[26,-31],[31,27],[31,34],[29,35],[-29,35],[-31,34]],
  q:[[-41,-25],[-41,-27],[-39,-29],[-20,-38],[1,-40],[20,-36],[39,-29],[41,-27],[41,-24],[27,32],[25,34],[15,37],[4,38],[-4,38],[-15,37],[-27,33],[-28,31]],
  k:[[-37,-5],[-36,-8],[-34,-12],[0,-39],[33,-13],[36,-9],[37,-4],[36,2],[23,31],[17,33],[10,36],[2,37],[-4,37],[-12,36],[-21,33],[-25,31],[-37,0]],
};
// Adapted from the supplied chess-arrows.js, in a 100-unit square.
// Preserve the wider, flat-backed head at every rank.
export function arrowStyle(index){
  const step=index?Math.min(5,Math.max(1,index))-1:0;
  const size=1-step*.075;
  return {width:16.4*size,tail:13*size,head:36*size,wing:24.5*size,opacity:.85-step*.095};
}
const normal=([x,y])=>[-y,x];
const distance=(a,b)=>length(diff(a,b));

// At rest use the reference's long-leg-first knight elbow. As the
// endpoints move, blend into the board's free, branching drag routes.
function moveCorners(p,q,targets,start,end){
  const travel=Math.max(distance(start,p),distance(end,q));
  const free=routeCorners(p,q,targets);
  if(travel>=155)return free;
  const dx=Math.abs(end[0]-start[0]),dy=Math.abs(end[1]-start[1]);
  const elbow=dx>dy?[q[0],p[1]]:[p[0],q[1]];
  const rest=dx*dy===20000?[mix(p,elbow,.5),elbow]:[mix(p,q,1/3),mix(p,q,2/3)];
  const blend=smooth(travel/155);
  return rest.map((v,i)=>mix(v,free[i],blend));
}

// A common centerline keeps the two sides concentric through each turn.
function centerline(p,a,b,base){
  const points=[p];
  function line(to){
    if(distance(points.at(-1),to)>.01)points.push(to);
  }
  function corner(before,at,after){
    const r=Math.min(20,distance(at,before)*.45,distance(at,after)*.45);
    const start=add(at,unit(diff(before,at)),r),end=add(at,unit(diff(after,at)),r);
    if(r<.01||Math.abs(distance(start,end)-2*r)<.0001)return;
    line(start);
    // Rational quadratic. A right angle gives a circular quarter-turn.
    const weight=Math.max(.25,distance(start,end)/(2*r||1));
    for(let i=1;i<=10;i++){
      const t=i/10,u=1-t,w=2*t*u*weight;
      line(start.map((v,k)=>(u*u*v+w*at[k]+t*t*end[k])/(u*u+w+t*t)));
    }
  }
  if(distance(p,a)>50)line(add(p,unit(diff(a,p)),30));
  corner(p,a,b);
  corner(a,b,base);
  line(base);
  return points;
}

// Use a separate bend on each side of the line joining a move and its
// counter-capture. Reversing the endpoints also reverses the normal.
const onRim=(start,end)=>[0,1].some(i=>start[i]===end[i]&&(start[i]===50||start[i]===750));
function opposingCorners(p,q,start,end){
  const axis=unit(diff(q,p)),side=normal(axis);
  const edge=onRim(start,end);
  const leg=Math.min(distance(p,q)/2,edge?65:86);
  // Keep the far shoulder inside an edge file or rank, even with a rim.
  const offset=edge?leg*.43:Math.min(leg,72);
  return [add(add(p,axis,leg),side,offset),add(add(q,axis,-leg),side,offset)];
}
function curvedLine(p,a,b,base){
  // Sample one continuous bend, even when the two guides meet at a
  // single elbow (adjacent pawn captures). Finish tangent to the head.
  const points=[p],c=mix(p,a,.82);
  for(let i=1;i<=28;i++){
    const t=i/28;
    const left=mix(mix(p,c,t),mix(c,b,t),t);
    const right=mix(mix(c,b,t),mix(b,base,t),t);
    points.push(mix(left,right,t));
  }
  return points;
}

// Carry the small diagonal hatch strokes along the actual shaft, so they
// turn with knights and never run lengthwise through a diagonal move.
function shaftHatching(centers,runs,width,disks){
  let d='',i=1;
  for(let s=5;s+6<runs.at(-1);s+=11){
    while(runs[i]<s)i++;
    const a=centers[i-1],b=centers[i];
    const point=mix(a,b,(s-runs[i-1])/(runs[i]-runs[i-1]));
    if(!disks.some(c=>distance(point,c)<35))continue;
    const dir=unit(diff(b,a)),arm=add(add([0,0],normal(dir),(width(s)-5)/2),dir,3);
    d+='M'+xy(add(point,arm,-1))+'L'+xy(add(point,arm));
  }
  return d;
}

export function arrowPath(p,q,corners,style,outline,scale=1,{setback=0,opposed=false,curved=false,disks=[]}={}){
  const total=distance(p,q),h=style.head+setback;
  const empty={path:'',hatch:'',visibility:0,start:p};
  if(total<h+6)return empty;
  // Reserve a full-size head. Fade on approach without shrinking the
  // shoulders or making adjacent, stamped moves disappear.
  const bend=opposed?1:smooth((total-76)/62)*smooth((distance(q,corners[1])-h-2)/34);
  // Give the stem its own easing so short final legs do not pull
  // two same-color branches away from their shared starting direction.
  const stem=opposed?1:smooth((total-115)/75)*smooth((distance(q,corners[0])-h-10)/42);
  const a=mix(mix(p,q,.22),corners[0],stem);
  const b=mix(mix(p,q,.55),corners[1],bend);
  const dir=unit(diff(q,b)),side=normal(dir);
  const tip=add(q,dir,-setback),base=add(q,dir,-h),axis=unit(diff(q,p));
  const edge=outline?scale*Math.max(...outline.map(v=>v[0]*axis[0]+v[1]*axis[1])):32;
  // Close moves can tuck the neck inside the source mask. Keep a
  // complete head and a gradual fade even for a king moving one square.
  const limit=opposed?78:Math.min(90,edge+h+1);
  const visibility=fmt(smooth((total-limit)/Math.min(13,Math.max(3,100-limit))));
  if(!visibility)return empty;
  const first=unit(diff(a,p));
  const start=add(p,first,30);
  const centers=opposed||curved?curvedLine(p,a,b,base):centerline(p,a,b,base);
  if(centers.length===2&&distance(p,base)>36)centers.splice(1,0,start);
  const runs=[0];
  for(let i=1;i<centers.length;i++)runs.push(runs[i-1]+distance(centers[i-1],centers[i]));
  const left=[],right=[];
  const neck=style.width/2;
  const widthAt=s=>style.tail+(style.width-style.tail)*Math.max(0,(s-30)/Math.max(1,runs.at(-1)-30));
  for(const [i,v] of centers.entries()){
    const tangent=i===0?first:i===centers.length-1?dir:
      unit(add(unit(diff(v,centers[i-1])),unit(diff(centers[i+1],v))));
    const width=widthAt(runs[i]);
    const offset=normal(tangent);
    left.push(add(v,offset,width/2));
    right.push(add(v,offset,-width/2));
  }
  const l=add(base,side,style.wing),r=add(base,side,-style.wing);
  const radius=style.head/36;
  const toward=(v,w,d)=>xy(add(v,unit(diff(w,v)),Math.min(d*radius,distance(v,w)*.48)));
  const turn=(prev,v,next,d)=>'L'+toward(v,prev,d)+'Q'+xy(v)+' '+toward(v,next,d);
  const ln=add(base,side,neck),rn=add(base,side,-neck);
  left.pop();right.pop();
  const path='M'+left.map(xy).join('L')+
    turn(left.at(-1),ln,l,3)+turn(ln,l,tip,6.5)+turn(l,tip,r,7)+turn(tip,r,rn,6.5)+
    turn(r,rn,right.at(-1),3)+'L'+right.reverse().map(xy).join('L')+'Z';
  const hatch=disks.length?shaftHatching(centers,runs,widthAt,disks):'';
  return {path,hatch,visibility,start};
}
// Assign separate exits only where different colors would share a stem.
// Choose sides from the original destinations, independent of engine rank.
// Dampen the separation as the directions diverge during a drag.
function splitExit(a,group){
  const {p,q,corners}=a;
  if(a.opposed){
    const side=normal(unit(diff(q,p)));
    return {origin:add(p,side,7),points:corners};
  }
  if(group.length<2)return {origin:p,points:corners};
  const heading=unit(diff(corners[0],p)),across=normal(heading);
  const ordered=new Map();
  let curved=false;
  for(const other of group){
    if(other.row.kind===a.row.kind)continue;
    const v=diff(a.end,a.home),w=diff(other.end,a.home);
    const turn=v[0]*w[1]-w[0]*v[1];
    if(other.opposed||(!turn&&v[0]*w[0]+v[1]*w[1]>0))curved=true;
    const parallel=distance(heading,unit(diff(other.corners[0],p)));
    const weight=smooth(1-parallel/1.06);
    if(!weight)continue;
    const side=turn?-Math.sign(turn):a.row.kind<other.row.kind?-1:1;
    if(Math.abs(ordered.get(other.row.kind)||0)<weight)ordered.set(other.row.kind,side*weight);
  }
  const lane=[...ordered.values()].reduce((n,v)=>n+v,0);
  if(!lane)return {origin:p,points:corners,curved};
  const spread=[...ordered.values()].reduce((n,v)=>n+Math.abs(v),0);
  const shift=lane/Math.max(1,spread*.62);
  const origin=add(p,across,shift*11);
  // For collinear destinations keep the farther shaft wide of the
  // nearer shoulders. Angle the last segment back toward its square.
  const dir=unit(diff(q,p)),span=distance(p,q);
  const direct=smooth(1-distance(dir,heading)/.45)*Math.min(1,Math.abs(shift));
  const approach=Math.min(86,span*.70);
  const guides=[add(add(p,dir,Math.min(40,span*.25)),across,shift*23),
    add(add(q,dir,-approach),across,shift*approach*.456)];
  const points=corners.map((c,i)=>mix(add(c,across,shift*(i?21:20)),guides[i],direct));
  return {origin,points,curved};
}
function arrowGeometry(rows,flipped,drag,motion,pieceAt,stamps,selected){
  const location=sq=>drag?.square===sq?drag.point:pt(sq,flipped);
  const arrows=[],groups=new Map(),moving=new Set();
  const disks=[...stamps.keys()].map(sq=>pt(sq,flipped));
  let green=0;
  for(const row of rows){
    const from=row.u.slice(0,2),to=row.u.slice(2,4);
    if(drag&&(from===drag.square||to===drag.square))moving.add(from);
    if(row.kind==='best')green++;
    const rank=row.kind==='best'?(row.arrowRank??green):0;
    const arrow={row,from,to,p:location(from),q:location(to),home:pt(from,flipped),end:pt(to,flipped),
      style:arrowStyle(rank),outline:contours[pieceAt(from)?.type]};
    if(!groups.has(from))groups.set(from,[]);
    groups.get(from).push(arrow);
    arrows.push(arrow);
  }
  for(const a of arrows){
    a.opposed=!!groups.get(a.to)?.some(b=>b.to===a.from&&(a.row.kind==='threat')!==(b.row.kind==='threat'));
  }
  for(const a of arrows){
    const {row,from,p,q,home,end}=a;
    const peers=groups.get(from).filter(b=>b.row.kind===row.kind&&!b.opposed);
    const route=(start,target,field)=>a.opposed?opposingCorners(start,target,home,end):
      moveCorners(start,target,peers.map(b=>b[field]),home,end);
    let corners=route(p,q,'q');
    if(motion&&moving.has(from)){
      const previous=motion.routes.get(row.u)??interpolateCorners(home,end,route(home,end,'end')).offsets;
      const frame=interpolateCorners(p,q,corners,previous,motion.dt);
      motion.routes.set(row.u,frame.offsets);
      motion.moving||=frame.moving;
      corners=frame.points;
    }
    a.corners=corners;
  }
  for(const a of arrows){
    const {origin,points,curved}=splitExit(a,groups.get(a.from));
    // Two opposing heads plus their borders must fit on a single edge file.
    if(a.opposed&&onRim(a.home,a.end))a.style.wing*=.92;
    // Only shafts attached to the piece in hand can cross its stamps.
    // The mask still clears every other arrow, including threats.
    a.canHatch=disks.length>0&&a.from===selected;
    Object.assign(a,arrowPath(origin,a.q,points,a.style,a.outline,drag?.square===a.from?1.12:1,
      {setback:tipClearance,opposed:a.opposed,curved,disks:a.canHatch?disks:[]}));
  }
  // Multi-target routes share one radial field anchored at their source.
  // The same board coordinate always gets exactly the same alpha, even
  // when the routes bend, change lengths, or branch during a drag.
  arrows.reverse();
  const fades=new Map();
  for(const [i,a] of arrows.entries()){
    if(!fades.has(a.from))fades.set(a.from,{id:i,r:31,shared:groups.get(a.from).length>1});
    a.fade=fades.get(a.from);
    a.fade.r=Math.max(a.fade.r,distance(a.p,a.q));
  }
  return arrows;
}
function borderPaint(dynamic,tints,flipped){
  const base='<rect width="800" height="800" fill="';
  if(!dynamic)return base+'#fffcf5"/>';
  // Board-space paint stays aligned to the squares through flips and drags.
  let paint=base+'url(#rimSquares)"/>';
  for(const [sq,tint] of tints){
    const [x,y]=at(sq,flipped);
    paint+='<rect x="'+x*100+'" y="'+y*100+'" width="100" height="100" fill="color-mix(in srgb,white 88%,'+tint+')"/>';
  }
  return paint;
}
// Each origin cuts its own silhouette out of its own routes. A different
// move can still cross that piece or point directly at it.
function sourceTransform(p,dragged){
  return 'translate('+xy(p)+') scale('+(dragged?1.12:1)+')';
}
function renderArrows(arrows,focus,drag,dynamic,tints,flipped,border=0,stamps=new Map()){
  if(!arrows.length)return '';
  let shapes='',silhouette='',inks='',strength='',hatches='';
  const sources=new Map(),opacityBySource=new Map();
  for(const {from,style} of arrows){
    opacityBySource.set(from,Math.max(opacityBySource.get(from)||0,style.opacity));
  }
  for(const [i,{row,from,p,q,start,path,hatch,canHatch,visibility,outline,fade}] of arrows.entries()){
    const color=arrowTypes[row.kind].color;
    const focused=focus&&focus.startsWith(from);
    const opacity=focused ? .96 : focus&&row.kind!=='threat' ? .26 : opacityBySource.get(from);
    if(!sources.has(from)){
      let mask='';
      if(outline){
        const id='origin'+sources.size;
        mask=' mask="url(#'+id+')"';
        shapes+='<mask id="'+id+'" maskUnits="userSpaceOnUse" x="0" y="0" width="800" height="800" style="mask-type:luminance">'+
          '<rect width="800" height="800" fill="white"/><polygon data-source="'+from+'" points="'+outline.join(' ')+
          '" transform="'+sourceTransform(p,drag?.square===from)+'" fill="black" stroke="black" stroke-width="1.6" stroke-linejoin="round"/></mask>';
      }
      sources.set(from,mask);
    }
    const gray=k=>{
      const value=Math.round(255*k*opacity);
      return 'rgb('+value+' '+value+' '+value+')';
    };
    shapes+='<path id="route'+i+'" opacity="'+visibility+'" d="'+path+'"/>';
    if(fade.id===i){
      const type=fade.shared?'radialGradient':'linearGradient';
      const coords=fade.shared?'cx="'+fmt(p[0])+'" cy="'+fmt(p[1])+'" fr="30" r="'+fmt(fade.r)+'"':
        'x1="'+fmt(start[0])+'" y1="'+fmt(start[1])+'" x2="'+fmt(q[0])+'" y2="'+fmt(q[1])+'"';
      shapes+='<'+type+' id="fade'+i+'" gradientUnits="userSpaceOnUse" '+coords+'>'+
        '<stop offset="0" stop-color="'+gray(.8)+'"/><stop offset=".65" stop-color="'+gray(1)+'"/></'+type+'>';
    }
    const layer=(ink,w)=>'<g'+sources.get(from)+'><use href="#route'+i+'" fill="'+ink+'" stroke="'+ink+'" stroke-width="'+w+'"/></g>';
    if(border)silhouette+=layer('white',border);
    strength+=layer('url(#fade'+fade.id+')',border+1);
    inks+=layer(color,0);
    if(canHatch){
      // A deeper shade keeps green strokes visible over a green stamp.
      const shade='color-mix(in srgb,'+color+' 68%,#0a1019)';
      hatches+='<g'+sources.get(from)+'><path id="hatch'+i+'" opacity="'+visibility+'" d="'+hatch+'" stroke="'+shade+'"/></g>';
    }
  }
  // Apply rank and tail fade to the finished union. Painting the strongest
  // move last avoids dark bands where multiple arrows share one shaft.
  const round=' stroke-linejoin="round"';
  const pattern=border&&dynamic?'<pattern id="rimSquares" patternUnits="userSpaceOnUse" width="200" height="200">'+
    '<rect width="200" height="200" fill="#fffcf5"/>'+
    '<g fill="#b4acba"><rect width="100" height="100"/><rect x="100" y="100" width="100" height="100"/></g></pattern>':'';
  const mask=(id,type,content)=>'<mask id="'+id+'" maskUnits="userSpaceOnUse" x="0" y="0" width="800" height="800" style="mask-type:'+type+'"><g'+round+'>'+content+'</g></mask>';
  const rim=border?'<g mask="url(#arrowUnion)" shape-rendering="crispEdges">'+borderPaint(dynamic,tints,flipped)+'</g>':'';
  let ink=rim+'<g'+round+'>'+inks+'</g>';
  if(stamps.size){
    // Trim the complete outline and fill together, leaving a narrow gap
    // beyond the stamp's visible radius (52 * 17 / 36 board units).
    let clear='<rect width="800" height="800" fill="white"/>',windows='';
    for(const [sq,key] of stamps){
      const [x,y]=pt(sq,flipped);
      clear+='<circle cx="'+x+'" cy="'+y+'" r="'+tipClearance+'" fill="black"/>';
      // Keep the symbol legible when the shaft matches the stamp color.
      windows+='<g transform="translate('+x+' '+y+')"><circle r="24" fill="white"/>'+
        '<g transform="scale('+(52/36)+') translate(-12 -12)" color="#787878" fill="#787878">'+glyphs[key]+'</g></g>';
    }
    shapes+=mask('stampClear','luminance',clear);
    if(hatches)shapes+=mask('stampDiscs','luminance',windows);
    ink='<g mask="url(#stampClear)">'+ink+'</g>';
    if(hatches)ink+='<g mask="url(#stampDiscs)" fill="none" stroke-width="5" stroke-linecap="round">'+hatches+'</g>';
  }
  return '<defs>'+shapes+pattern+(border?mask('arrowUnion','alpha',silhouette):'')+mask('arrowStrength','luminance',strength)+'</defs>'+
    '<g mask="url(#arrowStrength)">'+ink+'</g>';
}
export function arrowsSVG(rows,flipped,focus='',drag=null,pieceAt=()=>null,dynamic=true,tints=[],border=0,stamps=new Map(),selected=drag?.square){
  return renderArrows(arrowGeometry(rows,flipped,drag,null,pieceAt,stamps,selected),focus,drag,dynamic,tints,flipped,border,stamps);
}
const tagInfo={...grades,
  brilliant:{label:'Brilliant',color:'#20d9ce'},great:{label:'Great',color:'#549bff'},
  tricky:{label:'Tricky',color:'#ad72fa'},sacrifice:{label:'Sacrifice',color:'#f4bd43'},
  missedWin:{label:'Missed Win',color:'#ff785a'},gift:{label:'Gift',color:giftColor},
  missedMate:{label:'Missed Mate',color:'#ffa14e'},missedSave:{label:'Missed Save',color:'#ea868b'},
  missedTactic:{label:'Missed Tactic',color:'#ffab62'},prevention:{label:'Prevention',color:'#72bbc1'},
  forced:{label:'Forced',color:'#b7c0cd'},zugzwang:{label:'Zugzwang',color:'#ed89cb'},
  book:{label:'Book',color:'#c7b2f5'},waiting:{label:'Waiting',color:'#a4dfff'}};
// Stamps and last-move squares always agree, even on a missed trap.
export const lastKind=stampKey;
export function pieceImage(key){return art(key)}
export function tagName(key){return tagInfo[key].label}
export function tagColor(key){return tagInfo[key].color}
// One set of vector glyphs at every size. The same paths punch the holes
// in destination stamps and draw solid icons in history and recommendations.
const line=(d,w=3.1)=>'<path d="'+d+'" stroke="currentColor" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round" fill="none"/>';
const dot=x=>'<circle cx="'+x+'" cy="20.1" r="1.95"/>';
const question=x=>line('M'+(x-3.65)+' 7.3c.25-5.45 7.65-5.4 7.45-.1-.13 3.6-3.8 3.65-3.8 7.05v.5',3.2)+dot(x);
const bang=x=>line('M'+x+' 4v10.5',3.9)+dot(x);
const questionBang=question(8)+bang(18);
const glyphs={
  best:'<path d="M12 1 15.36 8.1 23 9.2 17.45 14.6 18.8 22.3 12 18.67 5.2 22.3 6.55 14.6 1 9.2 8.64 8.1Z" stroke="currentColor" stroke-width=".8" stroke-linejoin="round"/>',
  great:bang(12),
  excellent:line('M4.5 12H19.5M12 4.5V19.5',3.8),
  missedTactic:line('M5 5 19 19M19 5 5 19',4.3),
  missedWin:line('M4.5 12H19.5',4),
  forced:line('M3 12H21M14 5 21 12 14 19',3.3),
  gift:'<path fill-rule="evenodd" d="M12 5C9-1 2 1 4.5 7H2Q1 7 1 8V11H10.6V7H13.4V11H23V8Q23 7 22 7H19.5C22 1 15-1 12 5ZM9.9 6.8C6 7 5 1.2 9.9 6.8ZM14.1 6.8C19 1.2 18 7 14.1 6.8ZM3 13H10.6V22H4Q3 22 3 21ZM13.4 13H21V21Q21 22 20 22H13.4Z"/>',
  prevention:line('M12 2 21 5V10C21 16 17 20 12 22C7 20 3 16 3 10V5Z',2.7)+line('M8 11 11 14 16 9',2.6),
  missedSave:line('M9 3 3 5V11Q3 16 9 20L12 14 9 11 14 2 21 5V10Q21 18 13 22',2.8),
  missedMate:line('M12 2V8M9 4H15M5 10Q3 12 7 18H17L20 11Q20 7 12 10M7 22H17M3 3 22 21',2.6),
  zugzwang:'<circle cx="12" cy="12" r="9.3" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="12" cy="12" r="3.5"/>',
  good:line('M3.2 12.2 9.3 18.2 21 5.8',4.3),
  inaccuracy:questionBang,mistake:question(12),blunder:question(6.1)+question(17.9),brilliant:bang(8)+bang(16),
  tricky:'<path d="M12 0C12 6.6 17.4 12 24 12C17.4 12 12 17.4 12 24C12 17.4 6.6 12 0 12C6.6 12 12 6.6 12 0Z"/>',
  sacrifice:'<path d="M10 .7C11.4 6.6 5 9.2 6.3 13.2Q4 12 4 8.9C-.2 17.4 5.6 22.8 10.6 23 6 19 12 16.7 12.3 12.7 15.1 15 18.2 19.7 13.2 23 21.6 22 23.2 12.2 17.9 6.3Q18 9.6 15.9 11.1C17.1 5.5 12.6 1.8 10 .7Z"/>',
  book:'<path d="M1 4Q6 2 10.8 5V21Q6 18 1 20ZM23 4Q18 2 13.2 5V21Q18 18 23 20Z"/>',
  waiting:line('M2.6 6.7 12 2 21.4 6.7V17.4L12 22 2.6 17.4ZM2.6 6.7 12 11.4 21.4 6.7M12 11.4V22M6.3 11.9V15',2.4)
};
export function tagGlyph(key){
  return '<svg class="tagGlyph" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'+glyphs[key]+'</svg>';
}
export function tagMarks(tags){
  return tags.map(key=>'<span class="tagMark" data-kind="'+key+'" style="--ink:'+tagColor(key)+'" aria-hidden="true">'+tagGlyph(key)+'</span>').join('');
}
export function stampSVG(entry,id){
  const key=stampKey(entry.tags),tint=key==='gift'?giftColor:entry.tint;
  if(!key||!glyphs[key])return ''; // History-only annotations never get board stamps.
  return '<svg class="stamp" data-kind="'+key+'" viewBox="0 0 36 36" aria-hidden="true">'+
    '<defs><mask id="stamp-'+id+'" maskUnits="userSpaceOnUse" x="0" y="0" width="36" height="36" style="mask-type:luminance">'+
    '<rect width="36" height="36" fill="white"/><g color="black" fill="black" transform="translate(6 6)">'+glyphs[key]+'</g></mask></defs>'+
    '<circle cx="18" cy="18" r="17" fill="'+tint+'" mask="url(#stamp-'+id+')"/></svg>';
}
export class Board{
  constructor(onMove,onSelect){
    this.onSelect=onSelect;this.grades=new Map();this.stampKinds=new Map();
    this.el=$('board');this.onMove=onMove;this.options={};
    this.el.addEventListener('pointerdown',e=>this.down(e));
    this.el.addEventListener('pointermove',e=>this.move(e));
    this.el.addEventListener('pointerup',e=>this.up(e));
    this.el.addEventListener('pointercancel',()=>this.clear());
    this.el.addEventListener('lostpointercapture',e=>{if(this.drag?.id===e.pointerId)this.clear()});
    this.el.addEventListener('contextmenu',e=>{e.preventDefault();this.clear()});
    this.el.addEventListener('keydown',e=>{
      const sq=e.target.dataset.square;
      if(!sq)return;
      if(e.key==='Enter'||e.key===' '){
        e.stopPropagation();e.preventDefault();this.downSquare(sq);return;
      }
      const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
      if(!d)return;
      e.stopPropagation();e.preventDefault();
      const [x,y]=at(sq,this.options.flip);
      const target=this.squares[idAt((x+d[0]+8)%8,(y+d[1]+8)%8,this.options.flip)];
      e.target.tabIndex=-1;target.tabIndex=0;target.focus({preventScroll:true});
    });
    this.el.addEventListener('click',e=>{
      if(e.detail===0&&e.target.dataset.square)this.downSquare(e.target.dataset.square);
    });
    for(const c of ['b','w'])for(const t of ['r','n','q','k','b','p']){const img=new Image();img.src=art(c+t)}
  }
  setPosition(fen,last,options){
    const prev=this.game,flip=options.flip,changedFlip=this.options.flip!==flip;
    this.clear();this.options={...options};this.game=new Chess(fen);this.last=last;
    this.squares={};
    const checked=this.game.isCheck();
    const el=$('tiles');el.innerHTML='';
    const toDraw=[],old=[...$('pieces').children];
    const used=new Set();
    for(let y=0;y<8;y++)for(let x=0;x<8;x++){
      const sq=idAt(x,y,flip),p=this.game.get(sq);
      const a=document.createElement('button');a.type='button';a.dataset.square=sq;
      a.className='tile '+((x+y)%2?'dark':'light')+(last&&(sq===last.slice(0,2)||sq===last.slice(2,4))?' last':'');
      if(checked&&p?.color===this.game.turn()&&p.type==='k')a.classList.add('checked');
      a.tabIndex=sq===(flip?'e7':'e2')?0:-1;
      a.dataset.base=sq+(p?', '+side(p.color)+' '+names[p.type]:', empty');
      a.setAttribute('aria-label',a.dataset.base);
      if(options.coords)a.innerHTML=(x===0?'<small class="rank">'+sq[1]+'</small>':'')+(y===7?'<small class="file">'+sq[0]+'</small>':'');
      el.append(a);this.squares[sq]=a;
      if(!p)continue;
      const key=p.color+p.type;
      if(p.color===this.game.turn())a.classList.add('own');
      const found=old.find(n=>n.dataset.at===sq&&n.dataset.key===key);
      if(found)used.add(found);
      toDraw.push({key,sq,found});
    }
    const animate=options.animate&&!changedFlip&&!!prev&&toDraw.length-used.size<=3;
    for(const {key,sq,found} of toDraw){
      let item=found;
      if(!item&&animate){
        item=old.find(n=>n.dataset.key===key&&!used.has(n));
        if(item){item.classList.add('moving');setTimeout(()=>item.classList.remove('moving'),170)}
      }
      if(!item){item=document.createElement('img');item.src=art(key);item.alt='';item.draggable=false;item.dataset.key=key;$('pieces').append(item)}
      used.add(item);item.dataset.at=sq;item.style.transform=pos(sq,flip);
    }
    old.filter(n=>!used.has(n)).forEach(n=>n.remove());
    this.setLastTags(options.lastTags);
  }
  setLastTags(tags=[]){
    const kind=lastKind(tags);
    this.lastColor=kind?tagColor(kind):'#b8b0c3';
    $('tiles').style.setProperty('--last-ink',this.lastColor);
    $('tiles').dataset.lastKind=kind||'pending';
  }
  square(e){
    const rect=this.el.getBoundingClientRect(),x=Math.floor((e.clientX-rect.left)*8/rect.width),y=Math.floor((e.clientY-rect.top)*8/rect.height);
    return (x<0||y<0||x>7||y>7)?null:idAt(x,y,this.options.flip);
  }
  select(sq){
    this.clear();
    if(!sq||this.game.get(sq)?.color!==this.game.turn())return;
    this.selected=sq;
    this.selectedImage=$('pieces').querySelector('[data-at="'+sq+'"]');
    this.selectedImage?.classList.add('picked');
    this.possible=this.game.moves({verbose:true,square:sq});
    this.squares[sq].classList.add('selected');
    this.el.classList.add('interacting');
    for(const m of this.possible)this.squares[m.to].classList.add(m.captured&&!m.isEnPassant()?'capture':'legal');
    this.onSelect?.(sq);
  }
  setArrows(rows,focus){
    this.overlay={rows,focus};
    this.positionArrows();
  }
  positionArrows(now=performance.now()){
    if(!this.overlay)return;
    const {rows,focus}=this.overlay;
    const d=this.drag?.point?this.drag:null;
    const drag=d?{point:d.point,square:this.selected}:null;
    const motion=d?{routes:d.routes??=new Map(),dt:Math.min(34,Math.max(0,now-(d.lastFrame??now-16))),moving:false}:null;
    const arrows=arrowGeometry(rows,this.options.flip,drag,motion,sq=>this.game.get(sq),this.stampKinds,this.selected);
    const layer=$('arrows');
    // Keep source masks and gradients mounted while the pointer moves.
    if(d&&this.painted===this.overlay){
      for(const [i,a] of arrows.entries()){
        const el=$('route'+i);
        el.setAttribute('d',a.path);
        el.setAttribute('opacity',a.visibility);
        if(a.canHatch){
          const marks=$('hatch'+i);
          marks.setAttribute('d',a.hatch);
          marks.setAttribute('opacity',a.visibility);
        }
        if(a.fade.id!==i)continue;
        const fade=$('fade'+i);
        if(a.fade.shared){
          fade.setAttribute('cx',a.p[0]);
          fade.setAttribute('cy',a.p[1]);
          fade.setAttribute('r',a.fade.r);
          continue;
        }
        fade.setAttribute('x1',a.start[0]);
        fade.setAttribute('y1',a.start[1]);
        fade.setAttribute('x2',a.q[0]);
        fade.setAttribute('y2',a.q[1]);
      }
      layer.querySelector('[data-source="'+this.selected+'"]')?.setAttribute('transform',sourceTransform(d.point,true));
    }else{
      const ink=renderArrows(arrows,focus,drag,this.options.dynamicBorders,this.rimTints,this.options.flip,this.options.arrowBorder,this.stampKinds);
      layer.innerHTML=ink;
      this.painted=this.overlay;
    }
    if(d){
      d.lastFrame=now;
      if(motion.moving)this.queueArrows(d);
    }
  }
  queueArrows(d){
    if(d.frame||!this.overlay?.rows.length)return;
    d.frame=requestAnimationFrame(now=>{
      d.frame=0;
      if(this.drag===d)this.positionArrows(now);
    });
  }
  paint(gradesByMove,status,settings){
    const {stamps,dynamicBorders,arrowBorder}=settings;
    Object.assign(this.options,{stamps,dynamicBorders,arrowBorder});
    this.grades=gradesByMove;
    this.stampKinds=new Map();
    this.rimTints=new Map();
    if(this.last){
      for(const sq of [this.last.slice(0,2),this.last.slice(2,4)])this.rimTints.set(sq,this.lastColor);
    }
    if(this.selected)this.rimTints.set(this.selected,'#ffcf50');
    const overlay=$('indicators');
    overlay.replaceChildren();
    if(!this.selected)return;
    let pending=0;
    const destinations=new Set(this.possible.map(m=>m.to));
    for(const sq of destinations){
      const tile=this.squares[sq];
      const options=this.possible.filter(m=>m.to===sq);
      const hit=bestDestination(options,gradesByMove);
      tile.classList.remove('pending','rated');
      tile.setAttribute('aria-label',tile.dataset.base);
      tile.removeAttribute('title');
      delete tile.dataset.grade;
      if(!hit){
        if(status==='loading'){tile.classList.add('pending');pending++}
        continue;
      }
      if(options.length>1&&new Set(options.map(m=>gradesByMove.get(m.lan)?.tags.join(','))).size>1){
        tile.title='Choose a promotion to compare each move';
        tile.setAttribute('aria-label',tile.dataset.base+', '+tile.title);
        continue;
      }
      const {entry,move}=hit;
      const label=[move.san,...entry.tags.map(tagName),evaluation(entry,move.color),'Depth '+entry.depth].join(' · ');
      tile.setAttribute('aria-label',tile.dataset.base+', '+label);
      tile.title=label+(entry.state==='provisional'?' · Provisional':'')+(entry.explanation?' — '+entry.explanation:'');
      tile.dataset.grade=entry.tags[0];
      tile.classList.add('rated');
      const mark=document.createElement('div');
      mark.className='squareMark';
      mark.style.transform=pos(sq,this.options.flip);
      this.stampKinds.set(sq,stampKey(entry.tags));
      mark.innerHTML=stampSVG(entry,sq);
      overlay.append(mark);
    }
    this.paintPromotions();
    return pending;
  }
  paintPromotions(){
    for(const button of $('promotion').children){
      const row=this.grades.get(button.dataset.uci);
      const tags=this.options.stamps&&row?row.tags:[],info=tags.map(tagName).join(', ');
      button.setAttribute('aria-label',button.dataset.base+(info?', '+info:''));
      button.title=row?button.dataset.base+' · '+info+' · '+evaluation(row,this.game.turn()):button.dataset.base;
      button.querySelectorAll('.stamp').forEach(tag=>tag.remove());
      if(tags.length)button.insertAdjacentHTML('beforeend',stampSVG(row,button.dataset.uci));
    }
  }
  endDrag(){
    this.el.classList.remove('dragActive');
    if(this.drag?.img){
      this.drag.img.classList.remove('dragging');
      this.drag.img.style.transform=pos(this.selected,this.options.flip);
    }
    this.hoverSquare?.classList.remove('hovered');this.hoverSquare=null;
    if(this.drag?.frame)cancelAnimationFrame(this.drag.frame);
    const moved=this.drag?.moved;
    this.drag=null;
    if(moved)this.positionArrows();
  }
  clear(){
    this.endDrag();
    this.el.classList.remove('interacting');
    this.el.querySelectorAll('.selected,.legal,.capture').forEach(n=>{
      n.classList.remove('selected','legal','capture','rated','pending');
      n.removeAttribute('title');
      n.setAttribute('aria-label',n.dataset.base);delete n.dataset.grade;
    });
    this.stampKinds=new Map();
    $('indicators').replaceChildren();
    this.selectedImage?.classList.remove('picked');
    this.selectedImage=null;
    const prev=this.selected;
    this.selected=null;this.possible=[];$('promotion').hidden=true;$('promotion').innerHTML='';
    if(prev)this.onSelect?.(null);
  }
  downSquare(sq){
    if(this.possible.some(m=>m.to===sq))return this.commit(sq);
    this.select(sq===this.selected?null:sq);
  }
  down(e){
    if(e.button!==0||!e.isPrimary||e.target.closest('#promotion'))return;
    e.preventDefault();document.activeElement?.blur?.();
    const sq=this.square(e);
    if(!$('promotion').hidden){this.clear();return}
    if(this.possible.some(m=>m.to===sq)){this.commit(sq);return}
    const same=sq===this.selected;
    if(!same)this.select(sq);
    if(this.selected){
      const img=$('pieces').querySelector('[data-at="'+sq+'"]');
      this.drag={same,img,id:e.pointerId,x:e.clientX,y:e.clientY};
      this.el.setPointerCapture(e.pointerId);
    }
  }
  move(e){
    const d=this.drag;
    if(!d||e.pointerId!==d.id)return;
    if(!d.moved&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<5)return;
    d.moved=true;this.el.classList.add('dragActive');
    const r=this.el.getBoundingClientRect(),size=r.width/8;
    d.point=[(e.clientX-r.left)*800/r.width,(e.clientY-r.top)*800/r.height];
    this.queueArrows(d);
    d.img.classList.add('dragging');
    d.img.style.transform='translate('+(e.clientX-r.left-size/2)+'px,'+(e.clientY-r.top-size/2)+'px) scale(1.12)';
    this.hoverSquare?.classList.remove('hovered');
    this.hoverSquare=this.squares[this.square(e)];this.hoverSquare?.classList.add('hovered');
  }
  up(e){
    const d=this.drag;
    if(!d||e.pointerId!==d.id)return;
    const sq=this.square(e);
    this.endDrag();
    if(d.moved&&this.possible.some(m=>m.to===sq))this.commit(sq,true);
    else if((!d.moved&&d.same)||(d.moved&&sq!==this.selected))this.clear();
  }
  commit(sq,drag=false){
    const moves=this.possible.filter(m=>m.to===sq);
    if(!moves.length)return;
    if(moves[0].promotion){
      const el=$('promotion'),[x,y]=at(sq,this.options.flip);
      el.style.left=(12.5*x)+'%';el.style.top=(y===0?'0%':'50%');
      el.style.flexDirection=y===0?'column':'column-reverse';
      el.hidden=false;
      for(const type of ['q','r','b','n']){
        const move=moves.find(m=>m.promotion===type),b=document.createElement('button');
        b.dataset.base='Promote to '+names[type];b.dataset.uci=move.lan;
        b.innerHTML='<img alt="" src="'+art(move.color+type)+'">';
        b.onclick=()=>{this.clear();this.onMove(move.lan,drag)};el.append(b);
      }
      this.paintPromotions();el.firstChild.focus({preventScroll:true});return;
    }
    this.clear();this.onMove(moves[0].lan,drag);
  }
}
