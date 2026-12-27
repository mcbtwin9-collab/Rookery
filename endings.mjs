// Local king and pawn solver. Mirror Black pawns. A pawn push leads to
// a previously solved rank. Cycles with no forced conversion are draws.
const file=s=>s&7,rank=s=>s>>3;
const distance=(a,b)=>Math.max(Math.abs(file(a)-file(b)),Math.abs(rank(a)-rank(b)));
const square=s=>s.charCodeAt(0)-97+8*(Number(s[1])-1);
const near=Array.from({length:64},(_,i)=>Array.from({length:64},(_,j)=>j).filter(j=>distance(i,j)===1));
const attacks=(p,b)=>rank(b)===rank(p)+1&&Math.abs(file(p)-file(b))===1;
const index=(p,w,b,t)=>((p*64+w)*64+b)*2+t;
const solved=new Map();
function solve(col){
  const table=new Uint8Array(64*64*64*2);
  for(let p=48+col;p>=8;p-=8){
    let changed;
    do{
      changed=false;
      for(let w=0;w<64;w++)for(let b=0;b<64;b++){
        if(w===p||b===p||distance(w,b)<=1)continue;
        const id=index(p,w,b,0);
        if(!table[id]&&!attacks(p,b)){
          let win=false;
          const q=p+8;
          if(q!==w&&q!==b){
            if(q>=56)win=distance(q,b)>1||distance(q,w)===1;
            else{
              win=!!table[index(q,w,b,1)];
              if(p<16&&q+8!==w&&q+8!==b)win||=!!table[index(q+8,w,b,1)];
            }
          }
          if(!win)for(const k of near[w]){
            if(k!==p&&distance(k,b)>1&&table[index(p,k,b,1)]){win=true;break}
          }
          if(win){table[id]=1;changed=true}
        }
        if(table[id+1])continue;
        let legal=false,escape=false;
        for(const k of near[b]){
          if(distance(k,w)<=1||attacks(p,k))continue;
          legal=true;
          if(k===p||!table[index(p,w,k,0)]){escape=true;break}
        }
        if(!escape&&(legal||attacks(p,b))){table[id+1]=1;changed=true}
      }
    }while(changed);
  }
  solved.set(col,table);
  return table;
}
export function invert(result){return ({D:'D',W:'L',L:'W'})[result]}
export function exact(g){
  if(g.isCheckmate())return 'L';
  if(g.isStalemate()||g.isInsufficientMaterial()||+g.fen().split(' ')[4]>=150)return 'D';
  const men=g.board().flat().filter(Boolean);
  if(men.length>4||+g.fen().split(' ')[4]>=60)return;
  const p=men.find(m=>m.type==='p');
  if(!p)return;
  const norm=m=>square(m.square)^(p.color==='b'?56:0);
  const pawn=norm(p),w=norm(men.find(m=>m.type==='k'&&m.color===p.color));
  const b=norm(men.find(m=>m.type==='k'&&m.color!==p.color)),turn=+(g.turn()!==p.color);
  if(men.length===3){
    const table=solved.get(file(pawn))||solve(file(pawn));
    return table[index(pawn,w,b,turn)]?(turn?'L':'W'):'D';
  }
  const bishop=men.find(m=>m.type==='b'&&m.color===p.color),corner=56+file(pawn);
  if(!bishop||![0,7].includes(file(pawn)))return;
  if((file(norm(bishop))+rank(norm(bishop)))%2===(file(corner)+7)%2)return;
  if(b===corner||turn&&g.moves({verbose:true}).some(m=>norm({square:m.to})===corner))return 'D';
}
