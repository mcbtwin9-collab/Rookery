const bundled=!!globalThis.gambitStandalone||location.protocol==='file:';
let invitation=null,installed=matchMedia('(display-mode: standalone)').matches;
let offline='Preparing the board for offline use…';
function update(){
  const prompt=document.getElementById('installPrompt');
  if(prompt)prompt.hidden=installed||!invitation;
  const status=document.getElementById('offlineState');
  if(status)status.textContent=offline;
  const label=document.getElementById('installLabel');
  if(label)label.textContent=installed?'Rookery is installed':'Install Rookery';
}
function setup(){
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();invitation=event;update();
  });
  window.addEventListener('appinstalled',()=>{invitation=null;installed=true;update()});
  const failed=()=>{offline='Offline storage is unavailable in this browser.';update()};
  if(!window.isSecureContext||!('serviceWorker' in navigator)){failed();return}
  const ready='Ready offline with Stockfish Lite and the opening library.';
  const show=text=>{offline=text;update()};
  let missing='';
  navigator.serviceWorker.addEventListener('message',({data})=>{
    if(data?.type!=='rookery-offline-error'||typeof data.file!=='string')return;
    missing='Could not save '+data.file+' for offline use. Reopen Rookery online to retry.';
    show(missing);
  });
  // A returning installed app can still be controlled by the previous
  // release. Upgrade the offline copy in place, preserving all local studies.
  const src='./sw.js?v=167ffdf3353e';
  navigator.serviceWorker.register(src,{updateViaCache:'none'}).then(async reg=>{
    const watch=()=>{
      const worker=reg.installing||reg.waiting;
      if(!worker)return;
      missing='';
      const replacing=!!reg.active;
      const changed=()=>{
        if(worker.state==='activated')show(ready);
        else if(worker.state==='redundant'){
          if(missing)show(missing);
          else if(reg.active)show('Offline update interrupted. Your previous copy is still available.');
          else failed();
        }else if(replacing)show('Updating the offline board…');
      };
      worker.addEventListener('statechange',changed);
      changed();
    };
    reg.addEventListener('updatefound',watch);
    if(reg.installing||reg.waiting){watch();return}
    if(reg.active)show(ready);
    if(navigator.onLine&&reg.active){
      try{await reg.update()}catch{show('Using your saved offline copy. Updates will resume when connected.')}
    }
  }).catch(()=>navigator.serviceWorker.controller?show('Using your saved offline copy. Updates will resume when connected.'):failed());
}
if(!bundled)setup();
export function installMenu(btn){
  if(bundled)return '';
  return '<div class="row appInstall"><div><strong id="installLabel">'+(installed?'Rookery is installed':'Install Rookery')+'</strong><span class="desc" id="offlineState">'+offline+'</span></div>'+
    btn('installation',installed?'Info':'Install','outline','download')+'</div>';
}
export function installInfo(dialog,btn){
  dialog('Rookery app','<p id="offlineState">'+offline+'</p>'+
    (installed?'<h3>Installed on this device</h3>':
    '<h3>Google Pixel</h3><p>Open this page in Chrome. Use Install below if available, or open the Chrome menu and choose Install and create shortcut or Add to Home screen, then Install.</p>'+
    '<h3>Windows</h3><p>Open this page in Edge or Chrome and select the install icon in the address bar. In Edge you can also use the Apps menu.</p>')+
    '<h3>Saved on this device</h3><p>Favorites and bookmarks stay in this browser profile. Open the app online once to prepare the offline board. Choose Full network while online to load the optional larger engine.</p>'+
    '<div class="footer">'+btn('settings','Back','link')+'<div class="spacer"></div>'+btn('install','Install','primary','download','id="installPrompt" hidden')+btn('close','Done','subtle')+'</div>');
  update();
}
export async function promptInstall(){
  if(!invitation)return;
  const chosen=invitation;invitation=null;update();
  try{await chosen.prompt();await chosen.userChoice}catch{update()}
}
