import {installMenu,installInfo,promptInstall} from './install.mjs?v=28ce7b61ec36';
import {catalog,lookup,recognize,routeKey,source} from './catalog.mjs';
import {accuracy,grades,moveGrades,moveTags,reviewTags,arrowRows,sound} from './hints.mjs';
import {personalBook,visibleTags,matchBook,collection,serializeLibrary,toggle,browse,guideFor,freshBoard,isFresh,resumable,remember,routeInfo,studyRoute,selectRoute} from './repertoire.mjs';
import {networkURL,releaseFull,isReady} from './network.mjs';
import {Chess} from './lib/chess.mjs';
import icons from './lib/icons.mjs';
import {Board,kinds,arrowTypes,stampSVG,bookMarker,tagName,tagMarks,tagGlyph,tagColor} from './board.mjs';
import {Study,endState,prettyMove,passPosition,checkArrows,pathTo} from './study.mjs';
import {side,evaluation} from './tactics.mjs';

const $=id=>document.getElementById(id);
const icon=n=>'<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">'+(icons[n]||icons['chess-knight'])+'</svg>';
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const badge=key=>'<span class="badge" data-kind="'+key+'" style="--tone:'+tagColor(key)+'">'+tagGlyph(key)+tagName(key)+'</span>';
const btn=(action,text,cls='subtle',symbol='',extra='')=>'<button class="'+cls+'" data-action="'+action+'" '+extra+'>'+(symbol?icon(symbol):'')+text+'</button>';
const load=(key,def)=>{try{return JSON.parse(localStorage.getItem('gambit-'+key))??def}catch{return def}};
const save=(key,data)=>{try{localStorage.setItem('gambit-'+key,JSON.stringify(data));return true}catch{return false}};
const defaults={stamps:true,dynamicBorders:true,arrowBorder:0,threats:false,arrowLimit:3,bookEnabled:true,full:false,count:4,depth:14,creative:true,engine:true,coords:true,animate:true,flip:false,arrows:true,theme:'slate',speed:1100,muted:[]};
const savedOptions=load('options',{});
const options={...defaults,...savedOptions};
if(savedOptions.stamps==null)options.stamps=options.colors!==false||options.squareColors!==false;
delete options.colors;delete options.squareColors;
options.count=Number.isFinite(options.count)?Math.max(0,Math.min(5,Math.trunc(options.count))):defaults.count;
let tree=freshBoard(),items=collection(load('library',{}));
let bookMoves,scopeKey;
function syncBook(){
  const color=defaultSide();
  const key=tree.bookPath||color+':'+[...items[color]].join(',');
  if(key===scopeKey)return;
  bookMoves=personalBook(items,color,tree.bookPath);
  scopeKey=key;
}
let previous=load('study',null);
const storeLibrary=()=>save('library',serializeLibrary(items));
delete options.favoritew;delete options.favoriteb;
let displayRows=[],book=null,engineContinuation=null,renderedBook=null;
let result=null,selected='',collapsed=false,hover='',preview=null,autotimer=0,analysisTimer=0,analyst=null,generation=0,terminal=null,record=null;
let toastTimer=0,restore=null;
const cache=new Map();
let scanner=null,scanTimer=0,scanId=0,scanKey='',quick=null,scanState='idle';
const quickCache=new Map();
const board=new Board(makeMove,selectionChanged);
document.querySelectorAll('i[data-icon]').forEach(i=>i.innerHTML=icon(i.dataset.icon));
const actions={};
function toast(text,undo=null){
  clearTimeout(toastTimer);restore=undo;$('toast').hidden=false;
  $('toast').innerHTML=esc(text)+(restore?btn('restore','Undo',''):'');
  toastTimer=setTimeout(()=>{$('toast').hidden=true;restore=null},undo?6500:3000);
}
function persist(){
  save('options',options);
  const current=remember(tree,previous);
  if(current!==previous){previous=current;save('study',previous)}
}
// A fast drop may finish before the destination scan. Fill those gaps one
// position at a time after the live board is ready, including on variations.
const pendingTags=new Set();
let tagWorker=null;
function queueTags(node,entry){
  if(!options.engine||!node.parent)return;
  if(node.tags?.length&&!node.pendingReview&&!entry?.analyzed)return;
  if(entry?.grade){
    node.tags=reviewTags(entry);
    // A shortlist alone cannot tell whether a bad move was the worst.
    if(entry.analyzed&&entry.depth>=9&&(entry.completeField||entry.compared||sound(entry.grade))){
      node.pendingReview=false;
      pendingTags.delete(node);
      return;
    }
  }
  node.pendingReview=true;
  pendingTags.add(node);
}
function finishTags(){
  if(!options.engine){
    tagWorker?.terminate();tagWorker=null;pendingTags.clear();return;
  }
  if(tagWorker||scanState==='loading'||autotimer||preview)return;
  for(const node of pendingTags){
    if(tree.nodes.get(node.id)!==node){pendingTags.delete(node);continue}
    const job={quick:true,fen:node.parent.fen,root:tree.root.fen,moves:pathTo(node.parent).map(n=>n.uci)};
    const key=JSON.stringify(job);
    const apply=rows=>{
      if(!pendingTags.delete(node)||!rows||tree.nodes.get(node.id)!==node)return;
      const row=moveGrades(rows,null).get(node.uci);
      if(row){node.tags=reviewTags(row);node.pendingReview=false;if(!preview&&tree.current===node){board.setLastTags(visibleTags(node,bookMoves));drawArrows()}renderHistory();persist()}
    };
    if(quickCache.has(key)){apply(quickCache.get(key));continue}
    try{
      const w=tagWorker=new Worker(new URL('./analyst.mjs?v=5f0a1ce97f93',import.meta.url),{type:'module'});
      const done=rows=>{
        if(w!==tagWorker)return;
        w.terminate();tagWorker=null;
        if(rows)rememberScan(key,rows);
        apply(rows);finishTags();
      };
      w.onerror=()=>done();
      w.onmessage=({data})=>{if(data.done||data.error)done(data.quick)};
      w.postMessage(job);
      return;
    }catch{tagWorker?.terminate();tagWorker=null;pendingTags.delete(node)}
    // A failed scan must not stall tags for later moves.
  }
}
function rememberScan(key,rows){
  quickCache.set(key,rows);
  if(quickCache.size>72)quickCache.delete(quickCache.keys().next().value);
}
function makeMove(uci,drag=false){
  const rating=options.engine?currentRatings().get(uci):null;
  const track=tree.bookPath&&!preview?book?.opts.find(m=>m.uci===uci):null;
  if(preview)commitPreview(false);
  stopPlay();
  try{queueTags(tree.add(uci),rating);if(track)tree.bookPath=track.route.key;$('toast').hidden=true;refresh(!drag)}catch{toast('That move is not legal here.')}
}
function replace(t,orient=options.flip){
  const old=tree,oldFlip=options.flip;options.flip=orient;tree=t;$('dialog').close();refresh(false);
  toast(t.title||'New board',()=>{options.flip=oldFlip;tree=old;refresh(false)});
}
function go(n,manual=true){
  if(!n)return;
  if(manual)stopPlay();
  if(tree.bookPath&&n.parent?.children.length>1){
    const m=matchBook(n.parent.fen,tree.bookPath)?.opts.find(m=>m.uci===n.uci);
    if(m)tree.bookPath=m.route.key;
  }
  tree.go(n);refresh();
}
function refresh(animate=true){
  if(preview)stopPlay();
  preview=null;hover='';selected='';collapsed=false;record=null;result=null;
  terminal=endState(new Chess(tree.current.fen),tree.repetition);
  document.body.dataset.theme=options.theme;
  syncBook();
  book=options.bookEnabled&&!terminal?guideFor(tree,items,defaultSide()):null;
  engineContinuation=null;collapsed=!!book;displayRows=[];
  if(!autotimer){
    queueTags(tree.current);
    for(const node of tree.variation)queueTags(node);
  }
  renderBoard(animate);renderHistory();persist();startSearch();
}
function currentFrame(){
  let frame=tree.current;
  for(let i=0;i<(preview?.ply||0);i++){
    const {fen,san,uci,tags}=preview.line[i];
    frame={parent:frame,fen,san,uci,tags};
  }
  return frame;
}
let previewTagWorker=null;
function gradePreview(){
  previewTagWorker?.terminate();previewTagWorker=null;
  if(!preview?.ply||!options.engine)return;
  const i=preview.ply-1,m=preview.line[i];
  if(i===0){
    const r=result?.ranked?.find(r=>r.u===m.uci);
    if(r&&r.analyzed&&sound(accuracy(result.ranked[0],r)))m.tags=reviewTags(r,accuracy(result.ranked[0],r));
  }
  if(m.tags)return;
  const fen=i?preview.line[i-1].fen:tree.current.fen;
  const job={quick:true,fen,root:tree.root.fen,moves:tree.line.map(n=>n.uci).concat(preview.line.slice(0,i).map(n=>n.uci))};
  const key=JSON.stringify(job);
  const apply=rows=>{
    m.tags=reviewTags(moveGrades(rows,null).get(m.uci));
    if(preview?.line[preview.ply-1]===m){board.setLastTags(visibleTags(currentFrame(),bookMoves));drawArrows()}
  };
  if(quickCache.has(key)){apply(quickCache.get(key));return}
  try{
    const w=previewTagWorker=new Worker(new URL('./analyst.mjs?v=5f0a1ce97f93',import.meta.url),{type:'module'});
    w.onmessage=({data})=>{
      if(w!==previewTagWorker)return;
      if(data.done&&data.quick)apply(data.quick);
      if(data.done&&data.quick)rememberScan(key,data.quick);
      if(data.done||data.error){w.terminate();previewTagWorker=null}
    };
    w.onerror=()=>{w.terminate();if(w===previewTagWorker)previewTagWorker=null};
    w.postMessage(job);
  }catch{previewTagWorker?.terminate();previewTagWorker=null}
}
function renderBoard(animate=true){
  gradePreview();
  const frame=currentFrame();
  board.setPosition(frame.fen,frame.uci,{...options,lastTags:visibleTags(frame,bookMoves),animate:animate&&options.animate});
  namedPosition();startScan();finishTags();updateThreats();drawArrows();toolbar();bar();
}
function toolbar(){
  const turn=board.game.turn();
  const atEnd=preview?preview.ply===preview.line.length:!tree.forward;
  const atStart=preview?!preview.ply:!tree.current.parent;
  const over=preview?endState(board.game):terminal;
  const turnText=preview?'Line '+preview.ply+' / '+preview.line.length:over&&!over.claim?over.title:side(turn)+' to move';
  $('turn').innerHTML='<span class="turn-dot '+turn+'"></span>'+turnText;
  $('back').disabled=$('start').disabled=atStart;
  $('next').disabled=$('end').disabled=atEnd;
  $('autoplay').disabled=!preview&&atStart&&atEnd;
  $('autoplay').innerHTML=icon(autotimer?'pause':'play');
  $('toggleArrows').innerHTML=icon(options.arrows?'eye':'eye-off');
  $('toggleArrows').setAttribute('aria-pressed',String(options.arrows));
  $('focus').innerHTML=icon(document.body.classList.contains('focus')?'shrink':'expand');
  $('aids').hidden=!!preview;
  syncAids();
  $('previewBar').hidden=!preview;
  if(preview)$('previewBar').innerHTML=btn('leave','Exit preview','outline','x')+'<span class="muted">'+(preview.ply?preview.line[preview.ply-1].san:'Start')+'</span>'+btn('commit','Add to history','primary','plus',preview.ply?'':'disabled');
}
function syncAids(){
  $('moveColors').setAttribute('aria-pressed',String(options.stamps));
  $('arrowSwitch').setAttribute('aria-pressed',String(options.arrows));
  $('threatSwitch').setAttribute('aria-pressed',String(options.threats));
  $('moveColors').title=options.engine?'Show move stamps (C)':'Enable Stockfish for move stamps (E)';
  for(const control of document.querySelectorAll('input[data-limit],#arrowLimit')){
    control.value=options.arrowLimit;
    control.style.setProperty('--range',options.arrowLimit*20+'%');
    control.setAttribute('aria-valuetext',options.arrowLimit+' green arrows');
    control.nextElementSibling.textContent=String(options.arrowLimit);
  }
  for(const button of document.querySelectorAll('.arrowFilter')){
    button.setAttribute('aria-pressed',String(arrowEnabled(button.dataset.kind)));
  }
}
function adjustLimit(e){
  const n=Number(e.target.value);
  options.arrowLimit=n;
  if(n>0)options.muted=options.muted.filter(k=>k!=='best');
  save('options',options);syncAids();drawArrows();
}
$('arrowLimit').addEventListener('input',adjustLimit);
function selectionChanged(sq){
  if(sq&&autotimer){
    stopPlay();toolbar();
    if(!preview){updateThreats();startSearch()}else renderAnalysis();
  }
  if(sq)startScan(true);
  syncAids();drawArrows();
}
function stopScan(){
  clearTimeout(scanTimer);scanner?.terminate();scanner=null;
  scanId++;scanKey='';quick=null;scanState='idle';
}
function startScan(immediate=false){
  if(!options.stamps||!options.engine||(!preview&&terminal&&!terminal.claim)||(!immediate&&(autotimer||preview))){
    stopScan();return;
  }
  const frame=currentFrame();
  const moves=tree.line.map(n=>n.uci).concat(preview?preview.line.slice(0,preview.ply).map(m=>m.uci):[]);
  const job={quick:true,fen:frame.fen,root:tree.root.fen,moves};
  const key=JSON.stringify(job);
  if(scanKey===key&&scanState!=='failed')return;
  stopScan();scanKey=key;
  if(quickCache.has(key)){quick=quickCache.get(key);scanState='ready';return}
  const version=scanId;
  scanState='loading';
  const done=state=>{
    scanner?.terminate();scanner=null;scanState=state;
    if(board.selected)drawArrows();
    finishTags();
  };
  scanTimer=setTimeout(()=>{
    if(version!==scanId)return;
    try{
      scanner=new Worker(new URL('./analyst.mjs?v=5f0a1ce97f93',import.meta.url),{type:'module'});
      scanner.onerror=()=>{if(version===scanId)done('failed')};
      scanner.onmessage=({data})=>{
        if(version!==scanId)return;
        if(data.error){done('failed');return}
        quick=data.quick;
        if(data.done){
          rememberScan(key,quick);
          done('ready');
        }else if(board.selected)drawArrows();
      };
      scanner.postMessage(job);
    }catch{done('failed')}
  },immediate?0:75);
}
function paintDestinations(ratings){
  const enabled=!!ratings;
  const pending=board.paint(ratings||new Map(),enabled?scanState:'idle',options);
  const error=enabled&&scanState==='failed'&&!quick;
  const status=!enabled?'':!board.possible.length?'No legal moves':error?'Some squares could not be evaluated. Reselect the piece to retry.':pending?'Evaluating legal moves':'Move analysis ready';
  if($('gradeStatus').textContent!==status){
    $('gradeStatus').textContent=status;
    if(error)toast(status);
  }
}
// Keep the evaluation search and the opponent's hypothetical turn separate.
let threatTimer=0,threatWorker=null,threatRows=[],threatVersion=0;
const threatCache=new Map();
function updateThreats(){
  clearTimeout(threatTimer);threatWorker?.terminate();threatWorker=null;threatRows=[];
  const version=++threatVersion,note=$('threatNote');
  note.hidden=!options.threats||!!preview||!!autotimer||!!terminal;
  if(note.hidden)return;
  const game=board.game,us=side(game.turn()),them=game.turn()==='w'?'Black':'White';
  if(!options.engine){note.textContent='Turn on Stockfish to see threats.';return}
  if(game.isCheck()){
    threatRows=checkArrows(game);
    note.textContent=us+' is in check from '+threatRows.map(r=>r.san).join(' and ')+'.';
    return;
  }
  const fen=passPosition(game);
  if(!fen){note.hidden=true;return}
  const show=rows=>{
    threatRows=rows;
    note.textContent=rows.length?'If '+us+' waits, '+them+' can play '+rows.map(r=>r.san).join(' or ')+'.':'No legal reply after a pass.';
  };
  if(threatCache.has(fen)){show(threatCache.get(fen));return}
  note.textContent='Checking '+them+'’s threats…';
  threatTimer=setTimeout(()=>{
    if(version!==threatVersion)return;
    const finish=rows=>{
      if(version!==threatVersion)return;
      threatWorker?.terminate();threatWorker=null;
      if(!rows){note.textContent='Threat search unavailable. Switch threats off and back on to retry.';return}
      threatCache.set(fen,rows);
      if(threatCache.size>80)threatCache.delete(threatCache.keys().next().value);
      show(rows);drawArrows();
    };
    try{
      threatWorker=new Worker(new URL('./analyst.mjs?v=5f0a1ce97f93',import.meta.url),{type:'module'});
      threatWorker.onmessage=({data})=>finish(data.threats);
      threatWorker.onerror=()=>finish();
      threatWorker.postMessage({fen,threats:true});
    }catch{finish()}
  },115);
}
function currentRatings(){
  return moveGrades(quick,preview?null:result,bookMoves(currentFrame()));
}
function drawArrows(){
  const shown=options.arrows&&!preview;
  const from=board.selected;
  const showBook=shown&&book&&!from;
  let rows=shown&&options.engine?arrowRows(result?.ranked||[],options.arrowLimit,options.muted):[];
  const ratings=from&&options.stamps&&options.engine?currentRatings():null;
  if(from)rows=rows.filter(r=>r.u.startsWith(from)&&(r.kind!=='best'||!ratings?.has(r.u)||sound(ratings.get(r.u).grade)));
  const highlight=rows.some(r=>r.u===hover)?hover:'';
  paintDestinations(ratings);
  board.setArrows(rows.concat(threatRows),highlight,showBook?bookMarker(book.uci,options.flip,!!highlight&&highlight!==book.uci):'');
}
function bar(){
  const g=new Chess(tree.current.fen),m=$('meter');
  let row=result?.ranked?.[0],pct=50,text='',negative=false;
  if(terminal){
    if(terminal.title==='Checkmate'){pct=g.turn()==='w'?0:100;text='M';negative=!pct}
    else{text='½'}
  }else if(row&&options.engine){
    const val=(g.turn()==='w'?1:-1)*row.score;
    negative=val<0;
    pct=Math.min(99,Math.max(1,50+50*Math.tanh(val/440)));
    text=row.mate!=null?'M'+Math.abs(row.mate):Math.min(99,Math.abs(val/100)).toFixed(Math.abs(val)>=1000?0:1);
  }
  m.classList.toggle('black',negative);
  m.classList.toggle('flipped',options.flip);
  $('whiteMeter').style.height=pct+'%';
  $('barScore').textContent=text;
  const info=preview?'Preview • evaluation at start of line':terminal?terminal.title:!row?'Evaluation pending':'White’s evaluation '+evaluation(row,g.turn());
  m.title=info;m.setAttribute('aria-label',info);
}
function renderHistory(){
  const el=$('history'),line=tree.variation;
  if(!line.length){
    el.innerHTML='<div class="hint">Play a move to start a line.</div>';
    return;
  }
  let html='',future=tree.current===tree.root,open=false;
  for(const n of line){
    const [,turn,,,,num]=n.parent.fen.split(' ');
    if(turn==='w'||!open){
      if(open)html+='</span>';
      html+='<span class="group"><span class="num">'+num+(turn==='w'?'.':'...')+'</span>';open=true;
    }
    const active=n===tree.current;
    const tags=visibleTags(n,bookMoves);
    const summary=[n.san,...tags.map(tagName)].join(', ');
    const marks=tags.length?'<span class="historyTags">'+tagMarks(tags)+'</span>':'';
    html+=btn('go',n.san+marks,active?'selected':future?'future':'','','data-id="'+n.id+'" title="'+esc(summary)+'" aria-label="'+esc(summary)+'" '+(active?'aria-current="step"':''));
    if(n.parent.children.length>1)html+=btn('branches','','branch','git-branch','data-id="'+n.parent.id+'" title="Choose variation" aria-label="Choose variation at move '+num+'"');
    if(active)future=true;
  }
  el.innerHTML=html+(open?'</span>':'');
  const focus=el.querySelector('.selected');
  requestAnimationFrame(()=>{
    if(!focus?.isConnected){if(!focus)el.scrollTop=0;return}
    const f=focus.getBoundingClientRect(),r=el.getBoundingClientRect();
    if(f.bottom>r.bottom-7)el.scrollTop+=f.bottom-r.bottom+12;
    else if(f.top<r.top)el.scrollTop+=f.top-r.top-6;
  });
}
function startSearch(){
  clearTimeout(analysisTimer);analyst?.terminate();analyst=null;
  const version=++generation;
  const job={arrowPool:true,bookMove:book?.uci,full:options.full,bookMoves:[...bookMoves(tree.current)],fen:tree.current.fen,root:tree.root.fen,moves:tree.line.map(n=>n.uci),count:5,depth:options.depth,creative:options.creative};
  const key=JSON.stringify(job);
  if(!options.engine||terminal){result=null;renderAnalysis();return}
  result=cache.get(key)||null;renderAnalysis();
  if(result?.done||autotimer)return;
  analysisTimer=setTimeout(async()=>{
    if(version!==generation)return;
    const fail=reason=>{
      if(version!==generation)return;
      analyst?.terminate();analyst=null;
      if(job.full){
        options.full=false;releaseFull();persist();
        const problem=!job.wasmURL?'Download failed':reason==='Engine load timed out'?'Startup timed out':'Engine stopped';
        toast('Stockfish Full · '+problem+'. Running Lite.');
        const control=modal.querySelector('[data-key="full"]');
        if(control)control.setAttribute('aria-checked','false');
        startSearch();return;
      }
      result=result?.rows?.length?{...result,done:true,partial:true}:{error:true};
      renderAnalysis();
    };
    try{
      if(job.full){
        const url=await networkURL();
        if(version!==generation)return;
        job.wasmURL=url;renderAnalysis();
      }
      analyst=new Worker(new URL('./analyst.mjs?v=5f0a1ce97f93',import.meta.url),{type:'module'});
      analyst.onerror=fail;
      analyst.onmessage=e=>{
        if(version!==generation)return;
        const r=e.data;
        if(r.error){fail(r.error);return}
        if(!r.rows?.length)return;
        result=r;
        if(r.done){cache.set(key,r);if(cache.size>100)cache.delete(cache.keys().next().value);analyst?.terminate();analyst=null}
        renderAnalysis();
      };
      analyst.postMessage(job);
    }catch{fail()}
  },80);
}
function msg(heading,text,symbol,action){
  return '<div class="empty">'+icon(symbol)+'<h3>'+heading+'</h3><p>'+text+'</p>'+(action||'')+'</div>';
}
function shortLine(line,n=8){
  return line.slice(0,n).map((move,i)=>(move.color==='w'?move.number+'. ':i===0?move.number+'... ':'')+move.san).join(' ');
}
function renderAnalysis(){
  renderBook();
  if(preview?.book){drawArrows();bar();return}
  $('engineSwitch').setAttribute('aria-checked',String(options.engine));
  let waiting='',status='',active=false;
  const wrap=$('results');
  $('edition').textContent=options.full?' Full':'';
  $('edition').parentElement.title='Stockfish 19 '+(options.full?'Full':'Lite')+' · Single thread';
  if(terminal){
    waiting=msg(terminal.title,terminal.detail,terminal.title==='Checkmate'?'chess-king':'chess-pawn',
      (tree.current.parent?btn('back','Previous move','outline','undo-2'):'')+btn('new','New board','subtle','plus'));
    status='Game over';if(terminal.claim)status='Draw';
  }else if(!options.engine){
    status='Off';waiting=msg('Analysis paused','Play either side or explore earlier moves. Turn the engine on to see suggestions.','pause',btn('engine','Resume analysis','primary','play'));
  }else if(result?.error){
    status='Offline';waiting=msg('Engine unavailable','The browser could not start Stockfish. Your moves are still saved on this device.','cpu',btn('retry','Try again','primary','refresh-cw'));
  }else if(!result&&options.full&&!isReady()&&!autotimer){
    status='Loading';active=true;
    waiting=msg('Loading Stockfish 19 Full','The full network downloads about 79 MB the first time. You can keep playing while it loads.','cpu',btn('lite','Use Lite instead','subtle'));
  }else if(!result){
    status=autotimer?'Replay':'Starting';active=true;
    waiting=msg(autotimer?'Playing moves':'Analyzing position',autotimer?'Pause to analyze this position.':'Stockfish is searching for candidate moves.','activity');
  }else{
    status='Depth '+result.depth;active=!result.done;
  }
  $('depth').textContent=status;
  $('depth').title=active?'Analyzing on your device':result?.partial?'Partial search':result?.done?'Search complete':'';
  $('depth').className=active?'searching':!result?.rows?'paused':'';
  if(waiting){displayRows=[];wrap.innerHTML=waiting;drawArrows();bar();return}
  const rows=result.rows.slice(0,options.count);
  const books=bookMoves(tree.current);
  displayRows=rows.map(r=>({...r,book:books.has(r.u)}));
  if(!rows.length){
    wrap.innerHTML=msg('Recommendations hidden','The evaluation and board tools are still active.','eye-off',btn('settings','Settings','outline','settings'));
    drawArrows();bar();return;
  }
  if(record&&!rows.some(r=>r.u===record.u)&&!preview){selected='';collapsed=false;record=null}
  const current=selected||rows[0].u;
  const turn=tree.current.fen.split(' ')[1];
  const scroll=wrap.querySelector('.option.open')?.dataset.u===current?wrap.querySelector('.cont')?.scrollLeft||0:0;
  wrap.innerHTML=displayRows.map((r,i)=>{
    if(preview?.row.u===r.u)r={...r,line:preview.row.line,accept:preview.row.accept};
    const open=r.u===current&&!collapsed;
    const m=r.line[0];
    const score=evaluation(r,turn);
    const grade=accuracy(result.ranked?.[0]||result.rows[0],r);
    const tags=moveTags(r,grade);
    const tag='<span class="moveTags">' +tags.map(badge).join('')+'</span>';
    let top='<span class="piece-mini '+turn+'"><img src="pieces/'+turn+m.piece+'.svg" alt=""></span><span class="san">'+m.san+'</span>'+tag+'<span class="spacer"></span><span class="score" title="White’s evaluation at depth '+r.depth+'">'+score+'</span>'+icon(open?'chevron-up':'chevron-down');
    let body=btn('choose',shortLine(r.line),'quickline','','tabindex="-1" data-u="'+r.u+'"');
    if(open){
      const isAlt=preview?.alt&&preview.row.u===r.u;
      const line=isAlt?r.accept.line:r.line;
      const cont=line.map((m,j)=>{
        const active=preview?.ply===j+1&&preview.row.u===r.u;
        const num=m.color==='w'?m.number+'.':j===0?m.number+'...':'';
        return (num?'<span class="num">'+num+'</span>':'')+btn('ply',m.san,active?'active':'','','title="Preview through '+m.san+'" data-u="'+r.u+'" data-ply="'+(j+1)+'"');
      }).join('');
      const explanation=isAlt?'If '+side(turn==='w'?'b':'w')+(r.accept.type==='capture'?' accepts with ':' tries ')+line[1].san+', '+side(turn)+' can play '+line[2].san+'. '+(r.accept.mate?'Stockfish sees mate for '+side(r.accept.mate>0?turn:turn==='w'?'b':'w')+'.':'The resulting line scores '+evaluation(r.accept,turn)+' for White at depth '+r.accept.depth+'.'):r.explanation;
      body='<div class="idea"><div class="cont" tabindex="0" aria-label="Engine line">'+cont+'</div><p>'+explanation+'</p>'+
        (r.accept?btn('alt',isAlt?'Show main line':'What if '+r.accept.line[1].san+'?','alt','git-fork','data-u="'+r.u+'"'):'')+
        '<div class="actions">'+(preview?btn('autoplay',autotimer?'Pause':'Play line','action-main',autotimer?'pause':'play')+btn('leave','Exit preview','subtle','x'):btn('preview','Preview line','action-main','play','data-u="'+r.u+'"')+btn('play', 'Play '+m.san, 'subtle','','data-u="'+r.u+'"'))+'</div></div>';
    }
    return '<article class="option '+(open?'open':'')+'" data-u="'+r.u+'" data-kind="'+r.kind+'">'+btn('choose',top,'optTop','','aria-expanded="'+open+'" data-u="'+r.u+'"')+body+'</article>';
  }).join('')+(result.partial?btn('retry','Partial search · Retry','link','refresh-cw'):'');
  const lineEl=wrap.querySelector('.cont');
  if(lineEl){
    lineEl.scrollLeft=scroll;
    const x=lineEl.querySelector('.active');
    if(x){
      const a=x.getBoundingClientRect(),b=lineEl.getBoundingClientRect();
      if(a.right>b.right||a.left<b.left)lineEl.scrollLeft+=a.left-b.left-b.width*.45;
    }
  }
  drawArrows();bar();
}
function findRow(u){
  return result?.rows?.find(p=>p.u===u)||(record?.u===u?record.row:null);
}
function chooseRow(u){
  const r=findRow(u);if(!r)return;
  if(preview){leavePreview();if(u===selected)return}
  const same=u===(selected||result.rows[0]?.u);
  collapsed=same&&!collapsed;selected=u;record={row:r,u,index:Math.max(0,result.rows.indexOf(r))};
  renderAnalysis();
}
function revealBoard(){
  if(matchMedia('(max-width:940px)').matches&&$('board').getBoundingClientRect().top<-25){
    document.querySelector('.board-area').scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'});
  }
}
function showPreview(r,ply=1,alt=false,play=false){
  if(!r)return;
  stopPlay();collapsed=false;selected=r.u;
  record={row:r,u:r.u,index:Math.max(0,result.rows.indexOf(r))};
  preview={row:r,ply,alt,line:alt?r.accept.line:r.line};
  if(play)schedule();
  renderBoard();renderAnalysis();revealBoard();
}
function leavePreview(){
  stopPlay();preview=null;renderBoard(false);renderAnalysis();
}
function commitPreview(redraw=true){
  if(!preview)return;
  stopPlay();
  const first=result?.ranked?.[0];
  for(const [i,m] of preview.line.slice(0,preview.ply).entries()){
    const row=i===0&&first&&displayRows.find(r=>r.u===m.uci);
    queueTags(tree.add(m.uci),row?{...row,grade:accuracy(first,row)}:null);
  }
  preview=null;
  if(redraw)refresh(false);
}
function stopPlay(){clearTimeout(autotimer);autotimer=0}
function schedule(){
  stopPlay();
  autotimer=setTimeout(()=>{
    if(preview){
      if(preview.ply<preview.line.length)preview.ply++;
      if(preview.ply===preview.line.length)stopPlay();else schedule();
      renderBoard();renderAnalysis();
    }else{
      const n=tree.forward;
      if(!n){stopPlay();refresh();return}
      if(!(n.next||n.children.length))stopPlay();else schedule();
      go(n,false);
    }
  },options.speed);
}
function navigate(dir){
  stopPlay();
  if(preview){
    preview.ply=dir==='start'?0:dir==='end'?preview.line.length:Math.max(0,Math.min(preview.line.length,preview.ply+(dir==='next'?1:-1)));
    renderBoard();renderAnalysis();return;
  }
  const target=dir==='start'?tree.root:dir==='back'?tree.current.parent:dir==='end'?tree.variation.at(-1):tree.forward;
  if(target)go(target);else{toolbar();if(!result){startScan();updateThreats();startSearch()}}
}
Object.assign(actions,{
  start:()=>navigate('start'),back:()=>navigate('back'),next:()=>navigate('next'),end:()=>navigate('end'),
  go:b=>{$('dialog').close();go(tree.nodes.get(+b.dataset.id));revealBoard()},
  choose:b=>chooseRow(b.dataset.u),
  ply:b=>showPreview(preview?.row||findRow(b.dataset.u),+b.dataset.ply,preview?.alt),
  alt:b=>showPreview(preview?.row||findRow(b.dataset.u),2,!preview?.alt,true),
  preview:b=>showPreview(findRow(b.dataset.u),1,false,true),
  leave:()=>leavePreview(),commit:()=>commitPreview(),play:b=>{makeMove(b.dataset.u);revealBoard()},
  autoplay:()=>{
    if(autotimer){stopPlay();if(preview){toolbar();renderAnalysis()}else refresh(false);return}
    if(preview){if(preview.ply===preview.line.length)preview.ply=0;schedule();renderBoard();renderAnalysis();return}
    if(!tree.variation.length)return;
    schedule();go(tree.forward?tree.current:tree.root,false);
  },
  retry:()=>{result=null;startSearch()},
  new:()=>{stopPlay();replace(freshBoard())},
  resume:()=>{
    try{const t=Study.restore(previous);if(!lookup(t.bookPath))t.bookPath='';stopPlay();replace(t)}
    catch{toast('This study could not be reopened.')}
  },
  restore:()=>{restore?.();restore=null;$('toast').hidden=true},
  flip:()=>{options.flip=!options.flip;if(!tree.bookPath&&(items.w.size||items.b.size))refresh(false);else{persist();renderBoard(false)}},
  focus:()=>{document.body.classList.toggle('focus');toolbar()},
  arrows:()=>setOption('arrows',!options.arrows),
  stamps:()=>setOption('stamps',!options.stamps),
  threats:()=>setOption('threats',!options.threats),
  key:classificationKey,
  filter:b=>{
    const key=b.dataset.kind;
    if(key==='threat')return setOption('threats',!options.threats);
    const zero=key==='best'&&options.arrowLimit===0;
    if(zero)options.arrowLimit=3;
    if(!options.arrows){options.muted=Object.keys(kinds).filter(k=>k!==key);options.arrows=true}
    else if(zero||options.muted.includes(key))options.muted=options.muted.filter(k=>k!==key);
    else options.muted.push(key);
    if(Object.keys(kinds).every(k=>options.muted.includes(k))){options.arrows=false;options.muted=[]}
    persist();drawArrows();toolbar();
  },
  engine:()=>{stopPlay();options.engine=!options.engine;refresh(false)}
});
$('results').addEventListener('pointerover',e=>{
  if(e.pointerType!=='mouse')return;
  const u=e.target.closest('.option')?.dataset.u||'';
  if(hover!==u){hover=u;drawArrows()}
});
$('results').addEventListener('pointerleave',()=>{hover='';drawArrows()});
for(const box of [$('results'),$('repertoire')])box.addEventListener('wheel',e=>{
  const el=e.target.closest('.cont');
  if(!el||el.scrollWidth<=el.clientWidth||!e.deltaY)return;
  const before=el.scrollLeft;el.scrollLeft+=e.deltaY;
  if(before!==el.scrollLeft)e.preventDefault();
},{passive:false});

const modal=$('dialog');
function dialog(title,body,{keepSelection=false}={}){
  if(autotimer){stopPlay();toolbar();if(!preview)startSearch();else renderAnalysis()}
  if(!keepSelection)board.clear();
  modal.innerHTML='<div class="modal-head"><h2 id="dialogTitle">'+title+'</h2>'+btn('close','','icon','x','aria-label="Close dialog"')+'</div><div class="modal-content">'+body+'<span class="srOnly" id="saveStatus" role="status"></span>'+'</div>';
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
}
modal.addEventListener('click',e=>{if(e.target===modal){
  const r=modal.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close()
}});
function arrowEnabled(key){
  if(key==='threat')return options.threats;
  return options.arrows&&!options.muted.includes(key)&&(key!=='best'||options.arrowLimit>0);
}
function classificationKey(){
  const filters=Object.entries(arrowTypes).map(([key,{label,color}])=>{
    const arrow='<svg class="keyArrow" viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M4 23.6 16.4 11.2 12 6.8Q10.4 5.2 12.6 5L27 4Q28.2 3.9 28 5.2L27 19.4Q26.8 21.6 25.2 20L20.8 15.6 8.4 28Q7.6 28.8 6.8 28L4 25.2Q3.2 24.4 4 23.6Z"/></svg>';
    return btn('filter',arrow+label+icon('check'),'arrowFilter','',
      'data-kind="'+key+'" style="--tone:'+color+'" aria-label="'+label+' arrows" aria-pressed="'+arrowEnabled(key)+'"');
  }).join('');
  const stamps=keys=>keys.map(key=>'<span data-kind="'+key+'">'+
    stampSVG({tags:[key],tint:tagColor(key)},'key-'+key)+tagName(key)+'</span>').join('');
  const history=['miss','missedWin'].map(key=>'<span>'+tagMarks([key])+tagName(key)+'</span>').join('');
  return dialog('Classification key',
    '<section class="classification"><div class="keyHeading"><h3>Arrows</h3><span>Tap a type to show or hide it</span></div>'+
    '<div class="arrowFilters" role="group" aria-label="Arrow filters">'+filters+'</div>'+
    '<h3>Move stamps</h3><p>Color shows accuracy. The cutout shows the move type.</p>'+
    '<div class="stampList">'+stamps(['best','excellent','good','great','inaccuracy','mistake','blunder','gift',
      'brilliant','tricky','sacrifice','book','forced','waiting','dubious','zugzwang'])+'</div>'+
    '<h3>History only</h3><div class="historyList">'+history+'</div></section>'+
    '<div class="footer">'+btn('help','Guide & shortcuts','link','circle-question-mark')+'<div class="spacer"></div>'+btn('close','Done','primary')+'</div>',
    {keepSelection:true});
}
const settingsList=[
  ['stamps','Move stamps',null,'Select a piece to see one cutout per legal move. Greener circles mean stronger moves. C or G toggles stamps.'],
  ['arrows','Arrows',null,'Show translucent suggestions over the board.'],
  ['arrowBorder','Arrow border',[[0,'Off'],[1.8,'Thin'],[3.2,'Medium'],[5,'Thick']],'Set the outline width for all arrows.'],
  ['dynamicBorders','Dynamic arrow borders',null,'Use a pale outline on dark squares and muted lavender on light squares. Turn off for a uniform outline.'],
  ['threats','Threat arrows',null,'Show the opponent’s strongest ideas in red if you skip a turn. Requires Stockfish.'],
  ['arrowLimit','Best arrows',null,'Show up to five green arrows. Larger arrows rank higher. Arrows from the same piece share the strongest opacity.'],
  ['bookEnabled','Opening guide',null,'After the first move, show matching bookmarks for the side facing you.'],
  ['full','Full network',null,'Stockfish 19 Full downloads 79 MB. Lite starts faster and uses less memory.'],
  ['depth','Search depth',[[10,'10 · Fast'],[14,'14 · Balanced'],[18,'18 · Deep'],[22,'22 · Extended']],'Target depth per position. Slow searches have a time limit.'],
  ['count','Recommendations',[[0,'0 · Off'],[1,'1 move'],[2,'2 moves'],[3,'3 moves'],[4,'4 moves'],[5,'5 moves']],'Show up to five strong moves in Stockfish order. This does not change arrows or the evaluation.'],
  ['creative','Check tricky defenses',null,'Compare the top two replies to spot moves with only one good defense.'],
  ['theme','Board colors',[['slate','Rookery'],['carbon','Carbon'],['classic','Slate'],['forest','Forest'],['walnut','Walnut'],['graphite','Graphite']]],
  ['coords','Coordinates'],
  ['animate','Piece animation'],
  ['speed','Line playback',[[650,'Fast'],[1100,'Normal'],[2000,'Slow']]]
];
function openSettings(){
  const rows=settingsList.map(([key,label,values,desc])=>{
    const control=key==='arrowLimit'?'<div class="countControl"><input data-limit type="range" min="0" max="5" step="1" aria-label="Best arrows" value="'+options.arrowLimit+'"><output>'+options.arrowLimit+'</output></div>':values?'<select aria-label="'+label+'" data-setting="'+key+'">'+values.map(([v,name])=>'<option '+(v===options[key]?'selected':'')+' value="'+v+'">'+name+'</option>').join('')+'</select>':
      btn('setting','','switch','','data-key="'+key+'" role="switch" aria-label="'+label+'" aria-checked="'+options[key]+'"');
    return '<div class="row"><div>'+label+(desc?'<span class="desc">'+desc+'</span>':'')+'</div>'+control+'</div>';
  }).join('');
  dialog('Settings',installMenu(btn)+rows+'<div class="footer">'+btn('help','Guide & shortcuts','link','circle-question-mark')+'<div class="spacer"></div>'+btn('close','Done','primary')+'</div>');
  syncAids();modal.querySelector('input[data-limit]').oninput=adjustLimit;
}
function setOption(key,value){
  options[key]=value;persist();
  if(key==='dynamicBorders'||key==='arrowBorder'){drawArrows();return}
  if(key==='threats'){updateThreats();syncAids();drawArrows();return}
  if(key==='stamps'||key==='arrows'){
    if(key==='stamps'){startScan(!!board.selected);finishTags()}
    toolbar();drawArrows();
    if(key==='stamps'&&value&&!options.engine)toast('Turn on Stockfish to grade moves.');
    return;
  }
  if(key==='count'){
    if(preview)leavePreview();
    renderAnalysis();return;
  }
  if(key==='full'&&!value)releaseFull();
  if(['depth','creative','full','bookEnabled'].includes(key))refresh(false);
  else{document.body.dataset.theme=options.theme;renderBoard(false)}
}
modal.addEventListener('change',e=>{
  const k=e.target.dataset.setting;
  if(k)setOption(k,typeof defaults[k]==='number'?Number(e.target.value):e.target.value);
});
async function copyText(id){
  const input=$(id);
  try{await navigator.clipboard.writeText(input.value)}
  catch{
    input.select();
    if(!document.execCommand('copy')){input.setSelectionRange(0,input.value.length);$('copyStatus').textContent='Press Ctrl+C or use your device’s Copy command.';return}
  }
  $('copyStatus').textContent=id==='fen'?'FEN copied.':'PGN copied.';
}
function drop(n){
  if(!n.parent)return;
  const old=tree.serialize();tree.drop(n);modal.close();refresh();
  toast('Line deleted',()=>{tree=Study.restore(old);refresh(false)});
}
Object.assign(actions,{
  close:()=>modal.close(),
  settings:openSettings,installation:()=>installInfo(dialog,btn),install:promptInstall,lite:()=>setOption('full',false),
  setting:b=>{const key=b.dataset.key;setOption(key,!options[key]);b.setAttribute('aria-checked',options[key])},
  import:()=>{
    dialog('Import game or position','<p>Paste a PGN, a list of moves or a FEN position. Variations in parentheses are preserved.</p><textarea id="input" rows="6" spellcheck="false" aria-label="PGN, moves or FEN" placeholder="1. e4 e5 2. Nf3 Nc6 3. Bc4…"></textarea><input id="file" type="file" accept=".pgn,.fen,.txt" hidden><p id="importError" class="error" role="alert"></p><div class="footer">'+btn('file','Choose file','link','folder-open')+'<div class="spacer"></div>'+btn('load','Load position','primary')+'</div>');
    $('file').onchange=async e=>{
      const file=e.target.files[0];if(!file)return;
      if(file.size>1000000){$('importError').textContent='Choose a single game file under 1 MB.';return}
      try{$('input').value=await file.text();$('importError').textContent=''}catch{$('importError').textContent='This file could not be read.'}
    };
    $('input').focus();
  },
  file:()=>$('file').click(),
  load:()=>{try{replace(Study.parse($('input').value))}catch(err){$('importError').textContent=err.message}},
  export:()=>{
    dialog('Export analysis','<h3>Position · FEN</h3><textarea id="fen" rows="2" readonly aria-label="Current FEN">'+esc(currentFrame().fen)+'</textarea>'+btn('copyFen','Copy FEN','subtle','copy')+'<h3>Game and variations · PGN</h3><textarea id="pgn" rows="5" readonly aria-label="Game PGN">'+esc(tree.pgn())+'</textarea><div class="footer">'+btn('copyPgn','Copy PGN','subtle','copy')+btn('download','Save PGN','primary','download')+'</div><p id="copyStatus" aria-live="polite"></p>')
  },
  copyFen:()=>copyText('fen'),copyPgn:()=>copyText('pgn'),
  download:()=>{
    if(globalThis.gambitStandalone&&globalThis.GambitExport?.save){globalThis.GambitExport.save(tree.pgn());return}
    const url=URL.createObjectURL(new Blob([tree.pgn()],{type:'application/x-chess-pgn'}));
    const a=document.createElement('a');a.href=url;a.download='Rookery.pgn';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  },
  history:()=>{
    const forks=tree.variation.filter(n=>n.parent.children.length>1);
    const branch=forks.filter(n=>n.parent.children[0]!==n).at(-1);
    const n=tree.current;
    dialog('Move history','<p>Go back and make a different move to start a variation. Use the branch icon to switch lines.</p><div class="actions-list">'+
      (isFresh(tree)&&resumable(previous)?btn('resume','Resume previous analysis','','history'):'')+
      btn('promote','Make current line the main line','','git-merge',tree.line.some(c=>c!==c.parent.children[0])?'':'disabled')+
      btn('delete','Delete move and continuation','danger','trash-2',n.parent?'':'disabled')+
      (branch?btn('deleteBranch','Delete variation from '+prettyMove(branch,true),'danger','git-branch','data-id="'+branch.id+'"'):'')+
      btn('export','Export PGN or FEN','','download')+btn('help','Guide & shortcuts','','keyboard')+'</div>');
  },
  promote:()=>{tree.promote();modal.close();persist();renderHistory();toast('Main line updated')},
  delete:()=>drop(tree.current),deleteBranch:b=>drop(tree.nodes.get(+b.dataset.id)),
  branches:b=>{
    const n=tree.nodes.get(+b.dataset.id);
    dialog('Choose a variation','<div class="actions-list">'+n.children.map((child,i)=>{
      const path=[prettyMove(child,true)];let x=child;
      while(path.length<5&&(x=x.next||x.children[0]))path.push(x.san);
      return btn('go',path.join(' ')+(i===0?'<span class="muted">Main</span>':''),'',child===n.next?'check':'git-branch','data-id="'+child.id+'"')
    }).join('')+'</div>')
  },
  help:()=>dialog('Guide & shortcuts',
    '<p>Click or drag a piece to move. Try a different move anywhere in the history to branch. Click the move notation in a suggestion to preview that exact point.</p>'+
    '<h3>Opening guide</h3><p>Your Favorites and both repertoires start empty. Star any line to keep it in Favorites. Bookmark a line for White or Black to use it as a guide when that side faces you. New boards open without moves. Use Move history to resume the last analysis. Search by name, ECO code or moves. Choose White or Black, then From start or Load position. From board lists continuations for the current position. Move history names the position or marks the last recognized opening. The book icon marks your guide move. Select a different continuation from the guide or open any study from Openings. The guide follows the position and turns off outside the repertoire. The score next to the book is for that move, while the bar shows the best engine score. All scores are from White’s perspective.</p>'+
    '<h3>Move stamps</h3><p>Select a piece to see a stamp on each legal destination. The circle goes from green to yellow, orange and red as the move loses more of the evaluation. A pulsing dot means a score is pending. Hover for all tags, the score and the depth.</p>'+
    '<p>An error keeps its accuracy symbol even when the move sets a trap or follows a book line. The crimson present marks a Gift. For strong moves, Brilliant takes priority over Tricky, then Sacrifice. The two last-move squares match the stamp type. History keeps the full set of tags, including missed chances.</p>'+
    '<p class="gradeGuide">'+Object.keys(grades).map((k,i)=>'<span style="--tint:'+tagColor(k)+'"><i aria-hidden="true">'+tagGlyph(k)+'</i>'+tagName(k)+'<b>'+['0–0.20','0.21–0.35','0.36–0.60','0.61–1.20','1.21–2.50','Over 2.50'][i]+'</b></span>').join('')+'</p>'+
    '<p>These estimates use the drop in evaluation in pawns from the best move for the side to play. A move keeping a lead of four pawns or more stays at least good, unless it misses forced mate. Mates are graded separately. Promotion squares show the strongest promotion, then each choice gets its own stamp.</p>'+
    '<h3>Special move types</h3><p>Rookery uses local Stockfish scores and tactical rules. These estimates can differ from Chess.com and Lichess.</p>'+
    [['gift','The single lowest-rated legal move, if it falls below Good. A full search of every move must confirm it. Tied scores at the bottom get no present.'],
     ['missedWin','In history, a minus marks a move that gives up forced mate or a lead of at least 3.00 pawns and leaves at most 0.50.'],
     ['miss','In history, a cross marks a missed tactical chance to gain a clear advantage in a position that stays close to equal.'],
     ['great','A critical best move that beats every alternative by at least 1.20 pawns. Routine recaptures and immediate checkmates are excluded.'],
     ['forced','There is exactly one legal move.'],
     ['dubious','An inaccuracy involving a check, tactical idea or material offer.'],
     ['zugzwang','In an ending with seven pieces or fewer, the opponent would gain at least a pawn of evaluation if allowed to pass.']].map(([k,s])=>'<div class="help-row">'+badge(k)+'<p>'+s+'</p></div>').join('')+
    '<h3>Recommendations</h3><p>Choose 0–5 moves in Settings. Rookery lists the strongest continuations for the side to play, in Stockfish order. It leaves slots empty when the remaining moves lose more than 0.60 pawns or miss a forced mate. Only an unrestricted search can supply a recommendation.</p>'+
    '<h3>Reading the arrows</h3><p>The Best arrows slider sets a limit of 0–5 green arrows. Only moves graded Good or better qualify. Wider green arrows rank higher. Arrows from the same piece share the strongest opacity. At zero, only tactical arrows remain. Select a piece to focus its arrows. Arrows of the same color can branch as you drag. Different colors leave the piece separately. Opposing captures curve around each other. Arrowheads stop at stamps, and diagonal stripes show where a shaft passes through. In Settings, choose an Arrow border width and turn Dynamic arrow borders on to vary the outline by square.</p>'+
    '<h3>Threats</h3><p>Toggle Threats or press T. The red arrows show what the opponent could play if you did nothing. Stockfish looks for the strongest move and up to two close forcing alternatives. A quiet move can be the best plan. In check, red arrows point from the attackers to your king. This search leaves the evaluation and move history alone.</p>'+
    '<p>Open Key below the board and select an arrow type to show or hide it. Special labels take priority over green. Positive scores favor White. M2 means mate in two.</p>'+
    [['best','One of Stockfish’s leading moves. Compare the scores to see how close they are.'],
    ['brilliant','A near-best piece offer with compensation. Stockfish must take the piece in its main line or confirm a top-rated capture.'],
    ['sacrifice','A move graded Good or better that offers material after recaptures. A separate Stockfish search must rate taking it Best or Brilliant for the opponent. A Brilliant offer gets its own grade instead of a flame.'],
    ['tricky','A fork, mate threat, discovered or double check, check with at most two replies, or a new attack on the queen. En passant and underpromotion need a tactic too. A quiet move can also qualify if the next defense loses at least 1.10 pawns compared with the best reply.'],
    ['book','In regular analysis, Book marks moves from the repertoire facing you, including replies. Stars alone do not count. In practice, only the chosen line counts until its final position. From there, Book can follow any catalog line that continues from that position.'],
    ['waiting','A quiet, reversible move within 0.20 pawns of both the best move and a hypothetical pass. This is an estimate of a waiting move, independent of the player’s intent.']].map(([kind,s])=>'<div class="help-row">'+badge(kind)+'<p>'+s+'</p></div>').join('')+
    '<p>Rookery assigns the labels with tactical rules. They are estimates and can change as the engine searches. The main search refines the initial Lite estimates.</p>'+
    '<h3>Keyboard</h3>'+[['Previous / next','Left / Right'],['First / last','Home / End'],['Play or pause','Space'],['Flip board','F'],['Toggle arrows','A'],['Toggle move stamps','C or G'],['Toggle threats','T'],['Toggle engine','E'],['Opening repertoire','O'],['Focus mode','Z'],['Exit preview or focus','Esc']].map(([n,k])=>'<div class="row">'+n+'<kbd>'+k+'</kbd></div>').join('')+
    '<h3>About</h3><p>Stockfish 19 runs locally in your browser. Stamps and tags share a Lite search. Threats use a separate search. Choose the Lite or Full network in settings. The current board and settings save on this device. Export a PGN to keep a separate copy.</p>'+
    '<div class="footer">'+btn('credits','Open-source credits','link')+'<div class="spacer"></div>'+btn('close','Done','primary')+'</div>'),
  credits:()=>dialog('Open-source credits',
    '<h3>Stockfish 19</h3><p>Stockfish by T. Romstad, M. Costalba, J. Kiiski, G. Linscott and contributors. Stockfish.js 19.0.2 by Nathan Rugg and Chess.com, LLC. Lite network by Chris Bao. Distributed unmodified under <a href="licenses/GPL-3.0.txt" target="_blank">GPLv3</a>. <a href="https://github.com/nmrugg/stockfish.js/tree/v19.0.2" target="_blank" rel="noopener">Corresponding source and build instructions</a>.</p>'+
    '<h3>Openings</h3><p><a href="'+source+'" target="_blank" rel="noopener">Lichess chess-openings</a> · CC0. This local snapshot contains '+amount(catalog.length)+' named lines. It includes opening moves and ECO codes. Game statistics are separate.</p>'+
    '<h3>Interface</h3><p>Rules by <a href="licenses/chess-js.txt" target="_blank">chess.js</a>. Cburnett chess pieces by Colin M.L. Burnett via Chessground, adapted for color and SVG scaling under <a href="licenses/GPL-3.0.txt" target="_blank">GPLv3</a>. <a href="licenses/lucide.txt" target="_blank">Lucide icons</a>.</p>'+
    '<h3>Fonts</h3><p>Qilka Bold © Rahagita Studio and <a href="licenses/martel-sans.txt" target="_blank">Martel Sans</a>.</p><div class="footer">'+btn('help','Back to guide','subtle')+'</div>')
});
document.addEventListener('click',e=>{
  const b=e.target.closest('button[data-action]');
  if(b&&!b.disabled)actions[b.dataset.action]?.(b);
});
document.addEventListener('keydown',e=>{
  if(modal.open){
    if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&$('input'))actions.load();
    return;
  }
  if(e.metaKey||e.ctrlKey||e.altKey||e.target.matches('input,select,textarea')&&!(e.target.id==='arrowLimit'&&/^[acgt]$/i.test(e.key)))return;
  if(e.key==='Escape'){
    if(board.selected)board.clear();
    else if(preview)leavePreview();
    else if(document.body.classList.contains('focus'))actions.focus();
    else if(autotimer)actions.autoplay();
    return;
  }
  const key=({ArrowLeft:'back',ArrowRight:'next',Home:'start',End:'end',' ':'autoplay',f:'flip',a:'arrows',c:'stamps',g:'stamps',t:'threats',z:'focus',o:'openings',e:'engine','?':'help'})[e.key.length===1?e.key.toLowerCase():e.key];
  if(key){
    if(e.key===' '&&e.target.matches('button:focus-visible'))return;
    e.preventDefault();
    if(e.repeat&&!['next','back'].includes(key))return;
    actions[key]();
  }
});

function displayName(match){return esc(match.route.book.name.split(': ').at(-1))}
function numbered(m){return m.number+(m.color==='w'?'. ':'… ')+m.san}
function scoredBookMove(){
  if(!book)return null;
  return result?.book?.u===book.uci?result.book:result?.rows?.find(r=>r.u===book.uci);
}
function renderBook(){
  const panel=$('repertoire');
  const visible=!!book&&(!preview||preview.book);
  panel.hidden=!visible;
  panel.parentElement.classList.toggle('guided',!!visible);
  panel.parentElement.classList.toggle('reading',!!preview?.book);
  if(!visible){renderedBook=null;panel.innerHTML='';return}
  const {route,opts,line,turn}=book;
  const r=engineContinuation||scoredBookMove();
  const compare=preview?.book?preview.compare:!!engineContinuation;
  const showing=preview?.line||(compare?r.line:line);
  const isReply=route.book.side!==turn;
  const text=displayName(book);
  const current=preview?.ply||0;
  // Engine updates must not replace controls between pointer-down and click.
  // Keep the continuation and scroll position stable while the score changes.
  const mode=preview?.book?'preview':compare?'engine':'guide';
  const same=renderedBook?.book===book&&renderedBook.mode===mode;
  const choice=book.line[0];
  const updateScore=()=>{
    const score=panel.querySelector('.bookScore'),toggle=panel.querySelector('.compare');
    if(!toggle)return;
    const caution=panel.querySelector('.bookCaution');
    const hasScore=!!(r&&options.engine&&result?.rows?.length);
    toggle.hidden=!hasScore;
    let warning='';
    if(hasScore){
      const best=result.rows[0],gap=best.score-r.score;
      if(r.mate<0&&!(best.mate<0))warning='This move allows forced mate.';
      else if(best.mate>0&&!(r.mate>0))warning='Stockfish found a forced mate with '+best.line[0].san+'.';
      else if(gap>90&&r.mate==null&&best.mate==null)warning='About '+(gap/100).toFixed(1)+' pawns below '+best.line[0].san+' at this depth.';
      if(score){
        score.title='Stockfish evaluation after '+choice.san+' at depth '+r.depth;
        score.textContent=evaluation(r,turn);
      }
    }
    caution.hidden=!warning;
    caution.textContent=warning;
  };
  if(same&&!preview){updateScore();return}
  renderedBook={book,mode};
  const cardTitle=btn('openDetail',icon('book-open')+'<span>'+text+'</span>'+icon('chevron-down'),'bookTitle','','title="Choose a study line" data-key="'+route.key+'"');
  const sideLabel=preview?.book?(compare?'Engine preview':'Book preview'):isReply?'Example reply':side(turn)+' repertoire';
  const head='<div class="bookHead">'+cardTitle+'<div class="spacer"></div><span class="bookSide">'+sideLabel+'</span></div>';
  let branches='';
  if(opts.length>1&&!preview){
    branches='<div class="bookBranches">'+opts.slice(0,3).map((m,i)=>{
      const label=opts.length===2?' · '+m.route.book.eco:'';
      return btn('follow','<strong>'+m.san+'</strong>'+label,'branchChoice'+(!i?' picked':''),'','data-key="'+m.route.key+'" title="'+esc(m.route.book.name)+' · '+m.route.label+'"');
    }).join('')+(opts.length>3?btn('choices','+'+(opts.length-3)+' more','branchChoice'):'')+'</div>';
  }
  const theory='<div class="cont bookMoves" aria-label="Opening continuation">'+showing.map((m,i)=>{
    const num=m.color==='w'?m.number+'.':i===0?m.number+'…':'';
    return (num?'<span class="num">'+num+'</span>':'')+btn('bookPly',m.san,current===i+1?'active':'','','title="Preview through '+m.san+'" data-index="'+(i+1)+'"');
  }).join('')+'</div>';
  const note=compare?'Stockfish’s continuation after '+numbered(choice)+'. Compare the defense here with the study line.':showing[Math.max(0,current-1)]?.note||route.plan;
  const controls=preview?.book?btn('autoplay',autotimer?'Pause':'Play line','subtle',autotimer?'pause':'play')+btn('leave','Exit preview','subtle','x')+btn('commit','Add line','primary','plus',current?'':'disabled'):
    btn('playBook','Play '+choice.san,'primary')+btn('previewBook','Preview','subtle','play')+'<div class="spacer"></div>'+
    btn('compare',compare?'Book line':'Engine <span class="bookScore"></span>','compare',compare?'book-open':'cpu','aria-pressed="'+compare+'" title="Compare the engine continuation for '+choice.san+'"');
  const scroll=same?panel.querySelector('.bookMoves')?.scrollLeft||0:0;
  panel.innerHTML=head+branches+theory+'<p class="bookNote">'+note+'</p>'+
    '<div class="bookActions">'+controls+'</div><p class="bookCaution" hidden></p>';
  updateScore();
  const bar=panel.querySelector('.bookMoves');
  bar.scrollLeft=scroll;
  const active=bar.querySelector('.active');
  if(active){
    const a=active.getBoundingClientRect(),b=bar.getBoundingClientRect();
    if(a.right>b.right-14||a.left<b.left)bar.scrollLeft+=a.left-b.left-b.width*.5;
  }
}
function bookPreview(ply=1,play=false){
  if(!book)return;
  stopPlay();
  const compare=preview?.compare??!!engineContinuation;
  const line=preview?.line||engineContinuation?.line||book.line;
  preview={book:true,line,ply:Math.min(ply,line.length),compare};
  if(play&&line.length>1)schedule();
  renderBoard();renderAnalysis();revealBoard();
}
function numberedRoute(route){
  return route.steps.map((m,i)=>(i%2?'':'<span class="num">'+(i/2+1)+'. </span>')+
    (i===route.book.at?'<strong>'+m.san+'</strong>':m.san)).join(' ');
}
const defaultSide=()=>options.flip?'b':'w';
function namedPosition(){
  const spot=$('openingName');
  const match=recognize(tree.current,preview?.line.slice(0,preview.ply));
  spot.hidden=!match;
  if(!match)return;
  const {entry,back}=match;
  const label=(back?'Last opening · ':'')+entry.eco+' · '+entry.name;
  spot.title=label;spot.setAttribute('aria-label',label);
  spot.dataset.key=routeKey(entry,defaultSide());
  spot.innerHTML='<span class="ecoPill">'+entry.eco+'</span><span class="openText">'+(back?'<span>Last opening · </span>':'')+esc(entry.name)+'</span>'+icon('chevron-right');
}
let library={color:'w',tab:'all',query:'',page:0};
const pageSize=8;
const amount=n=>n.toLocaleString('en-US');
function librarySwitch(){
  return '<div class="row librarySwitch"><div>Opening guide<span class="desc">Suggest bookmarked lines after the first move.</span></div>'+btn('setting','','switch','','data-key="bookEnabled" role="switch" aria-label="Opening guide" aria-checked="'+options.bookEnabled+'"')+'</div>';
}
function libraryTools(entry,color,wide=false){
  const action=(kind,iconName)=>{
    const favorite=kind==='stars',active=items[kind].has(entry.id);
    const label=favorite?(active?'Remove from Favorites':'Add to Favorites'):(active?'Remove from ':'Bookmark for ')+side(color)+(active?' repertoire':'');
    const text=wide?(favorite?(active?'Starred':'Favorite'):(active?'In repertoire':'Bookmark')):'';
    const name=label+' · '+entry.name+' · '+entry.san;
    return btn('collect',text,'saveLine '+iconName,iconName,'title="'+label+'" aria-label="'+esc(name)+'" data-key="'+routeKey(entry,color)+'" data-kind="'+kind+'" aria-pressed="'+active+'"');
  };
  return '<div class="lineTools'+(wide?' wide':'')+'">'+action('stars','star')+action(color,'bookmark')+'</div>';
}
function catalogRow(e){
  const key=routeKey(e,library.color);
  const info=e.san.split(' ').map((san,i)=>i%2?san:(i/2+1)+'. '+san).join(' ');
  const content='<span class="volume"><strong>'+esc(e.name)+'</strong><span class="lineMeta"><span class="eco">'+e.eco+'</span><span class="notation"><bdi dir="ltr">'+esc(info)+'</bdi></span></span></span>';
  return '<div class="libraryEntry">'+btn('openDetail',content,'entryInfo','','data-key="'+key+'" title="'+esc(info)+'"')+libraryTools(e,library.color)+'</div>';
}
function fillLibrary(){
  const {color,tab,query}=library;
  const target=$('libraryRows');
  for(const item of modal.querySelectorAll('[data-page-tab]'))item.setAttribute('aria-pressed',String(item.dataset.pageTab===tab));
  for(const c of ['w','b'])modal.querySelector('[data-side="'+c+'"]').setAttribute('aria-pressed',String(c===color));
  const entries=browse(items,color,tab,query,tree.current.fen);
  const n=entries.length;
  library.page=Math.max(0,Math.min(library.page,Math.ceil(n/pageSize)-1));
  const page=library.page,start=pageSize*page;
  const count=amount(n)+' '+(n===1?'line':'lines');
  const movePage=(label,dir,disabled)=>btn('page','', 'icon',dir<0?'chevron-left':'chevron-right','aria-label="'+label+'" data-dir="'+dir+'" '+(disabled?'disabled':''));
  const pager=n>pageSize?movePage('Previous results',-1,page===0)+'<span>'+amount(start+1)+'–'+amount(Math.min(start+pageSize,n))+'</span>'+movePage('Next results',1,start+pageSize>=n):'';
  const saved=tab==='saved',starred=tab==='stars';
  const empty=query.trim()?'No matching lines. Try a different name, ECO code or move sequence.':saved?'Bookmark an opening with '+side(color)+' selected to add it here.':starred?'Star an opening to keep it here for either side.':'No lines continue from this position.';
  const summary=saved?side(color)+' repertoire':starred?'Favorites':tab==='here'?'From this position':'Lichess';
  $('ecoQuery').placeholder=saved?'Search '+side(color)+' repertoire':starred?'Search favorites':'Search by opening, ECO or moves';
  target.innerHTML='<div class="libraryCount"><span role="status">'+count+' · '+summary+'</span><span class="spacer"></span>'+pager+'</div>'+
    (n?entries.slice(start,start+pageSize).map(catalogRow).join(''):'<div class="noLines">'+icon(saved?'bookmark':starred?'star':'book-open')+'<p>'+empty+'</p>'+btn('allLines','Browse all openings','link','library-big')+'</div>');
}
function openLibrary(color='w',reset=true){
  if(reset)library={color,tab:'all',query:'',page:0};
  else library.color=color;
  const tab=c=>btn('bookTab','<span class="turn-dot '+c+'"></span>'+side(c),'libraryTab','','data-side="'+c+'"');
  const category=(name,val)=>btn('libraryMode',name,'libraryMode','','data-page-tab="'+val+'"');
  dialog('Openings','<div class="libraryTabs">'+tab('w')+tab('b')+'</div>'+
    '<div class="ecoSearch"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/></svg><input aria-label="Search openings" type="search" id="ecoQuery" autocomplete="off" spellcheck="false"></div>'+
    '<div class="libraryModes">'+category('All','all')+category('Favorites','stars')+category('Repertoire','saved')+category('From board','here')+'</div><div id="libraryRows"></div>'+librarySwitch());
  const q=$('ecoQuery');
  q.value=library.query;
  q.oninput=()=>{library.query=q.value;library.page=0;fillLibrary()};
  fillLibrary();
}
function catalogDetail(key){
  const {color,entry}=lookup(key),route=routeInfo(key);
  const current=matchBook(tree.current.fen,key);
  const buttonSide=c=>btn('studySide','<span class="turn-dot '+c+'"></span>'+side(c),'libraryTab','','data-key="'+routeKey(entry,c)+'" aria-pressed="'+(color===c)+'"');
  const data='data-key="'+key+'"';
  dialog('Opening line',btn('backLibrary','Openings','link','chevron-left','data-side="'+color+'"')+
    '<div class="lineHeading"><span class="ecoPill">'+entry.eco+'</span><h3>'+esc(entry.name)+'</h3></div>'+
    '<div class="theoryLine">'+numberedRoute(route)+'</div>'+
    '<div class="lineLabel">Study as</div><div class="libraryTabs">'+buttonSide('w')+buttonSide('b')+'</div>'+
    libraryTools(entry,color,true)+
    '<p class="pinInfo">Stars are shared across colors. Bookmarks go in your '+side(color)+' repertoire.</p>'+
    (current&&!isFresh(tree)?btn('follow','Continue here with '+current.san,'matchHere','git-branch',data):'')+
    '<div class="footer studyFoot">'+btn('studyKey','Load position','outline','target',data)+btn('studyStart','From start','primary','play',data)+'</div>');
}
Object.assign(actions,{
  identified:b=>{library={color:defaultSide(),query:'',tab:'here',page:0};catalogDetail(b.dataset.key)},
  backLibrary:b=>openLibrary(b.dataset.side,false),
  libraryMode:b=>{
    if(library.tab===b.dataset.pageTab)return;
    library.tab=b.dataset.pageTab;library.page=0;library.query=$('ecoQuery').value='';
    fillLibrary();
  },
  allLines:()=>{library.query=$('ecoQuery').value='';library.tab='all';library.page=0;fillLibrary()},
  page:b=>{library.page+=Number(b.dataset.dir);fillLibrary();modal.scrollTop=0},
  studySide:b=>catalogDetail(b.dataset.key),
  collect:b=>{
    const {key,kind}=b.dataset,{entry,color}=lookup(key);
    const added=toggle(items,kind,entry.id);
    const message=kind==='stars'?(added?'Added to Favorites':'Removed from Favorites'):(added?'Added to ':'Removed from ')+side(color)+' repertoire';
    if(!storeLibrary())$('saveStatus').textContent='Storage unavailable. Saved until this tab closes.';
    else $('saveStatus').textContent=message;
    if($('libraryRows'))fillLibrary();
    else b.closest('.lineTools').outerHTML=libraryTools(entry,color,true);
    const control=modal.querySelector('[data-kind="'+kind+'"][data-key="'+key+'"]');
    if(control)control.focus({preventScroll:true});
    if(kind!=='stars'&&!tree.bookPath&&color===defaultSide())refresh(false);
  }
});
function openDetail(key){if(lookup(key))catalogDetail(key)}
function chooseLineHere(key){
  if(!selectRoute(tree,key))return;
  if(lookup(key))options.flip=lookup(key).color==='b';
  stopPlay();options.bookEnabled=true;modal.close();refresh(false);revealBoard();
}
function startStudy(key,start){
  stopPlay();options.bookEnabled=true;
  replace(studyRoute(key,start),routeInfo(key).book.side==='b');revealBoard();
}
Object.assign(actions,{
  openings:()=>openLibrary(defaultSide()),
  bookTab:b=>{library.color=b.dataset.side;library.page=0;fillLibrary()},
  openDetail:b=>openDetail(b.dataset.key),
  studyStart:b=>startStudy(b.dataset.key,true),
  studyKey:b=>startStudy(b.dataset.key,false),
  follow:b=>chooseLineHere(b.dataset.key),
  choices:()=>dialog('Opening continuations',book.opts.map(m=>btn('follow','<strong>'+m.san+'</strong><span class="volume">'+esc(m.route.book.name)+'<span class="desc">'+m.route.label+'</span></span>'+icon('chevron-right'),'volumeRow','','data-key="'+m.route.key+'"')).join('')),
  playBook:()=>{if(!book)return;tree.bookPath=book.route.key;makeMove(book.uci);revealBoard()},
  compare:()=>{engineContinuation=engineContinuation?null:scoredBookMove();renderBook()},
  previewBook:()=>bookPreview(1,true),
  bookPly:b=>bookPreview(+b.dataset.index,false)
});
refresh(false);
