import {tagKeys} from './hints.mjs?v=d0bea2583046';
import { Chess, DEFAULT_POSITION } from './lib/chess.mjs';

export function normalizeFen(text){
  const f=text.trim().split(/\s+/);
  if(f.length===4)f.push('0','1');
  if(f.length!==6 || !/^\d+$/.test(f[4]) || !/^[1-9]\d*$/.test(f[5])|| Number(f[4])>9999||Number(f[5])>99999)throw Error('Enter a FEN with four or six fields.');
  const g=new Chess(f.join(' '));
  for(const c of ['w','b']){
    const pieces=g.board().flat().filter(p=>p?.color===c);
    if(pieces.length>16||pieces.filter(p=>p.type==='p').length>8)throw Error('There are too many pieces for one side.');
    if(g.turn()!==c && g.isAttacked(pieces.find(p=>p.type==='k').square,g.turn()))throw Error('The side that just moved cannot be in check. Check the turn and king positions.');
    const r=c==='w'?'1':'8';
    for(const k of c==='w'?['K','Q']:['k','q']){
      if(f[2].includes(k)){
        const king=g.get('e'+r),rook=g.get((k.toLowerCase()==='k'?'h':'a')+r);
        if(king?.type!=='k'||king.color!==c||rook?.type!=='r'||rook.color!==c)throw Error('Castling rights do not match the king and rook positions.');
      }
    }
  }
  if(f[3]!=='-'){
    const s=f[3],pawn=g.get(s[0]+(g.turn()==='w'?'5':'4'));
    if(g.get(s)||pawn?.type!=='p'||pawn.color===g.turn())throw Error('Invalid en passant square.');
  }
  return g.fen();
}
export function endState(g,repetition=false){
  if(g.isCheckmate())return {title:'Checkmate',detail:(g.turn()==='w'?'Black':'White')+' wins. The king is in check with no legal escape.',result:g.turn()==='w'?'0-1':'1-0'};
  if(g.isStalemate())return {title:'Stalemate',detail:'The side to move has no legal move and is not in check.',result:'1/2-1/2'};
  if(g.isInsufficientMaterial())return {title:'Draw',detail:'Neither side has enough material to give checkmate.',result:'1/2-1/2'};
  if(repetition>=5)return {title:'Draw',detail:'Fivefold repetition ends the game.',result:'1/2-1/2'};
  if(+g.fen().split(' ')[4]>=150)return {title:'Draw',detail:'Seventy-five moves without a pawn move or capture.',result:'1/2-1/2'};
  if(repetition===true||repetition>=3||g.isThreefoldRepetition())return {title:'Draw available',detail:'This position has occurred three times. A draw can be claimed.',result:'1/2-1/2',claim:true};
  if(g.isDrawByFiftyMoves())return {title:'Draw available',detail:'Fifty moves have passed without a pawn move or capture.',result:'1/2-1/2',claim:true};
  return null;
}
// A hypothetical pass must never be added to history. Passing expires en
// passant and preserves castling rights. There is no legal pass in check.
export function passPosition(g){
  if(g.isCheck()||g.isGameOver())return null;
  const parts=g.fen().split(' ');
  if(g.turn()==='b')parts[5]=String(+parts[5]+1);
  parts[1]=g.turn()==='w'?'b':'w';
  parts[3]='-';
  return parts.join(' ');
}
export function checkArrows(g){
  if(!g.isCheck())return [];
  const king=g.board().flat().find(p=>p?.type==='k'&&p.color===g.turn());
  return g.attackers(king.square,g.turn()==='w'?'b':'w').map(from=>({
    u:from+king.square,kind:'threat',san:from
  }));
}
export function pathTo(n){
  const line=[];
  while(n?.parent){line.push(n);n=n.parent}
  return line.reverse();
}
export function prettyMove(n,first=false){
  const a=n.parent.fen.split(' ');
  return (a[1]==='w'?a[5]+'. ':first?a[5]+'... ':'')+n.san;
}
export class Study {
  constructor(fen=DEFAULT_POSITION, title=''){
    this.title=title;this.bookPath='';this.guided=false;
    this.nodes=new Map();
    this.serial=0;
    this.current=this.root=this.node(null,normalizeFen(fen));
  }
  node(parent,fen,move={}){
    const id=this.serial++;
    const n={parent,fen,id,san:move.san,uci:move.lan,children:[],next:null};
    this.nodes.set(id,n);
    if(parent)parent.children.push(n);
    return n;
  }
  get line(){return pathTo(this.current)}
  get forward(){return this.current.next||this.current.children[0]}
  get variation(){
    const line=this.line;
    let n=this.current;
    while((n=n.next||n.children[0]))line.push(n);
    return line;
  }
  get repetition(){return this.repetitions>=3}
  get repetitions(){
    const pos=n=>n.fen.split(' ').slice(0,4).join(' ');
    const id=pos(this.current);
    return [this.root,...this.line].filter(n=>pos(n)===id).length;
  }
  go(n){
    if(typeof n==='number')n=this.nodes.get(n);
    if(!n)return;
    this.current=n;
    while(n.parent){n.parent.next=n;n=n.parent}
  }
  add(input,from=this.current,select=true){
    const g=new Chess(from.fen);
    const m=g.move(input);
    const n=from.children.find(c=>c.uci===m.lan)||this.node(from,g.fen(),m);
    if(select){from.next=n;this.current=n}
    return n;
  }
  promote(){
    for(const n of this.line){
      const sib=n.parent.children;
      sib.splice(sib.indexOf(n),1);sib.unshift(n);
    }
  }
  drop(n=this.current){
    if(!n.parent)return;
    const p=n.parent;
    if(this.current===n||this.line.includes(n))this.go(p);
    p.children.splice(p.children.indexOf(n),1);
    if(p.next===n)p.next=null;
    const remove=[n];while(remove.length){const k=remove.pop();remove.push(...k.children);this.nodes.delete(k.id)}
  }
  serialize(){
    return {tagVersion:5,fen:this.root.fen,title:this.title,bookPath:this.bookPath,guided:this.guided,tree:Array.from(this.nodes.values(),n=>[n.id,n.parent?.id,n.uci,n.next?.id,n.children.map(c=>c.id),n.pendingReview?undefined:n.tags?.filter(t=>t!=='book'),n.pendingReview?undefined:n.review]),cursor:this.current.id};
  }
  static restore(s){
    const t=new Study(s.fen,s.title),ids=new Map([[0,t.root]]);t.bookPath=s.bookPath||'';t.guided=!!s.guided;
    for(const [id,parent,uci] of s.tree.slice(1))ids.set(id,t.add(uci,ids.get(parent),false));
    for(const [id,,,next,kids,tags,review] of s.tree){
      const n=ids.get(id);n.next=ids.get(next);
      n.children=kids.map(k=>ids.get(k));
      // Replay older studies with their moves intact, then regrade them.
      if(s.tagVersion===5&&Array.isArray(tags)){
        n.tags=[...new Set(tags.filter(tag=>tagKeys.has(tag)&&tag!=='book'))];
        if(review?.uci===n.uci&&review?.fen===n.parent?.fen)n.review=review;
      }
    }
    t.go(ids.get(s.cursor));return t;
  }
  static parse(input){
    const text=input.replace(/\r/g,'').trim();
    if(!text)throw Error('Paste a position or game first.');
    if(/^[1-8pnbrqkPNBRQK]+\/[1-8pnbrqkPNBRQK/]+\s+[wb]\s/.test(text))return new Study(text,'Imported position');
    const start=text.match(/\[FEN\s+"([^"]+)"\]/i)?.[1];
    const t=new Study(start,'Imported game');
    const clean=text.replace(/^\s*%.*$/gm,' ').replace(/\[\w+\s+"(?:\\.|[^"\\])*"\s*\]/g,' ').replace(/\{[^}]*\}|;[^\n]*/g,' ').replace(/\$\d+/g,' ').replace(/\d+\.(?:\.\.)?/g,' ').replace(/\.\.\./g,' ').replace(/([()])/g,' $1 ');
    const stack=[];let n=t.root,done=false;
    for(let tok of clean.trim().split(/\s+/)){
      if(!tok)continue;
      if(tok==='('){if(!n.parent||stack.length>=50)throw Error('Unexpected variation. Check the parentheses.');stack.push(n);n=n.parent;continue}
      if(tok===')'){if(!stack.length)throw Error('Unexpected closing parenthesis.');n=stack.pop();continue}
      if(/^(?:1-0|0-1|1\/2-1\/2|\*)$/.test(tok)){if(!stack.length)done=true;continue}
      tok=tok.replace(/[?!]+$/,'').replace(/^0-0(-0)?/,m=>m.replaceAll('0','O'));
      if(!tok||tok==='e.p.')continue;
      if(done)throw Error('Import one game at a time.');
      if(t.serial>3000)throw Error('Use a game with at most 3,000 half-moves.');
      try{n=t.add(tok,n,false)}catch{throw Error('Cannot play “'+tok.slice(0,26)+'” at move '+n.fen.split(' ')[5]+'. Check the move order.')}
    }
    if(stack.length)throw Error('A variation is missing a closing parenthesis.');
    if(!start&&!n.parent)throw Error('No moves found. Paste a PGN, FEN or a move list.');
    t.go(n);return t;
  }
  pgn(){
    const walk=(node,only=false)=>{
      const tokens=[];let first=true;
      while(node){
        tokens.push(prettyMove(node,first));
        if(!only||!first)for(const alt of node.parent.children.slice(1))tokens.push('('+walk(alt,true)+')');
        first=false;node=node.children[0];
      }
      return tokens.join(' ');
    };
    let last=this.root;
    while(last.children[0])last=last.children[0];
    const result=endState(new Chess(last.fen))?.result||'*';
    const setup=this.root.fen===DEFAULT_POSITION?'':'[SetUp "1"]\n[FEN "'+this.root.fen+'"]\n';
    return '[Event "Rookery analysis"]\n[Result "'+result+'"]\n'+setup+'\n'+(this.root.children.length?walk(this.root.children[0])+' ':'')+result;
  }
}

