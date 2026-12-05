(() => {
"use strict";
const $ = id => document.getElementById(id);
const DB = "tharlyan-player-pwa", STORE = "tracks";
const defaults = () => ({enabled:true,hpFreq:20,lpFreq:20000,hpSlope:24,lpSlope:24,bands:[{freq:80,gain:0,q:1},{freq:400,gain:0,q:1},{freq:2500,gain:0,q:1},{freq:12000,gain:0,q:1}]});
let state = {tracks:[],playlists:[],favorites:[],eq:defaults(),masterDB:0,fade:.8,crossfade:0,keepAwake:true,tab:"tracks",shuffle:false,repeat:"off",queue:[],qIndex:0,currentId:null,playing:false,folderFilter:null,activeSheet:null};
let audioCtx=null, source=null, filters=[], masterGain=null, fadeGain=null, analyser=null, audioEl=new Audio(), raf=null, crossTimer=null, fadeTimer=null, db=null, objectUrls=new Map(), toastTimer=null, dragMarker=null;
audioEl.preload="metadata"; audioEl.crossOrigin="anonymous";
const fmt = t => {t=Math.max(0,Math.floor(Number(t)||0));return String(Math.floor(t/60)).padStart(2,"0")+":"+String(t%60).padStart(2,"0")};
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const lognorm=(v,lo,hi)=>clamp(Math.log(Math.max(v,lo)/lo)/Math.log(hi/lo),0,1);
const logdenorm=(n,lo,hi)=>lo*Math.pow(hi/lo,clamp(n,0,1));
function toast(s){$("toast").textContent=s;$("toast").classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").classList.remove("show"),2300)}
function openDB(){return new Promise((res,rej)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE,{keyPath:"id"});r.onsuccess=()=>{db=r.result;res(db)};r.onerror=()=>rej(r.error)})}
function tx(mode="readonly"){return db.transaction(STORE,mode).objectStore(STORE)}
function persistTrack(t){return new Promise((res,rej)=>{const r=tx("readwrite").put(t);r.onsuccess=()=>res();r.onerror=()=>rej(r.error)})}
function deleteTrack(id){return new Promise(res=>{const r=tx("readwrite").delete(id);r.onsuccess=()=>res()})}
function loadTracks(){return new Promise((res,rej)=>{const r=tx().getAll();r.onsuccess=()=>res(r.result||[]);r.onerror=()=>rej(r.error)})}
function saveSettings(){try{localStorage.setItem("tharlyan-settings",JSON.stringify({eq:state.eq,masterDB:state.masterDB,fade:state.fade,crossfade:state.crossfade,keepAwake:state.keepAwake,playlists:state.playlists,favorites:state.favorites}))}catch(e){}}
function loadSettings(){try{const s=JSON.parse(localStorage.getItem("tharlyan-settings")||"{}");Object.assign(state,s);if(!state.eq?.bands)state.eq=defaults()}catch(e){state.eq=defaults()}}
function setupAudio(){
 if(audioCtx)return;
 const C=window.AudioContext||window.webkitAudioContext;if(!C){toast("Este navegador não oferece Web Audio.");return}
 audioCtx=new C();source=audioCtx.createMediaElementSource(audioEl);
 let node=source;
 // HP em cascata: dois estágios para permitir 12 ou 24 dB/oitava.
 for(let i=0;i<2;i++){const f=audioCtx.createBiquadFilter();f.type="highpass";f.frequency.value=10;f.Q.value=.707;filters.push(f);node.connect(f);node=f}
 // Quatro bandas paramétricas.
 for(let i=0;i<4;i++){const f=audioCtx.createBiquadFilter();f.type="peaking";filters.push(f);node.connect(f);node=f}
 // LP em cascata.
 for(let i=0;i<2;i++){const f=audioCtx.createBiquadFilter();f.type="lowpass";f.frequency.value=20000;f.Q.value=.707;filters.push(f);node.connect(f);node=f}
 fadeGain=audioCtx.createGain();fadeGain.gain.value=1;node.connect(fadeGain);
 masterGain=audioCtx.createGain();fadeGain.connect(masterGain);
 analyser=audioCtx.createAnalyser();analyser.fftSize=1024;analyser.smoothingTimeConstant=.78;
 masterGain.connect(analyser);analyser.connect(audioCtx.destination);applyEQ();applyMaster();
}
function applyEQ(){
 if(!audioCtx)return;
 const e=state.eq,now=audioCtx.currentTime;
 const hpActive=e.enabled&&e.hpFreq>20.5,lpActive=e.enabled&&e.lpFreq<19500;
 // H = passa-altas: remove frequências abaixo do corte.
 // L = passa-baixas: remove frequências acima do corte.
 filters[0].type=hpActive?"highpass":"allpass";
 filters[0].frequency.setTargetAtTime(hpActive?e.hpFreq:1000,now,.015);
 filters[1].type=(hpActive&&e.hpSlope===24)?"highpass":"allpass";
 filters[1].frequency.setTargetAtTime(hpActive?e.hpFreq:1000,now,.015);
 for(let i=0;i<4;i++){
   const f=filters[i+2],band=e.bands[i];
   f.type=e.enabled?"peaking":"allpass";
   f.frequency.setTargetAtTime(clamp(band.freq,20,20000),now,.015);
   f.gain.setTargetAtTime(e.enabled?band.gain:0,now,.015);
   f.Q.setTargetAtTime(clamp(band.q,.1,18),now,.015);
 }
 filters[6].type=lpActive?"lowpass":"allpass";
 filters[6].frequency.setTargetAtTime(lpActive?e.lpFreq:1000,now,.015);
 filters[7].type=(lpActive&&e.lpSlope===24)?"lowpass":"allpass";
 filters[7].frequency.setTargetAtTime(lpActive?e.lpFreq:1000,now,.015);
 [0,1,6,7].forEach(i=>filters[i].Q.setTargetAtTime(.707,now,.015));
}
function applyMaster(){if(masterGain){let dbv=state.masterDB;masterGain.gain.setTargetAtTime(dbv<=-50?0:Math.pow(10,dbv/20),audioCtx.currentTime,.02)}$("dbText").textContent=state.masterDB<=-50?"−∞":state.masterDB>0?"+"+Math.round(state.masterDB):Math.round(state.masterDB);$("masterFader").value=state.masterDB}
function currentTrack(){return state.tracks.find(t=>t.id===state.currentId)||null}
function trackUrl(t){if(!objectUrls.has(t.id))objectUrls.set(t.id,URL.createObjectURL(t.blob));return objectUrls.get(t.id)}
function setOnline(v){$("onlineDot").style.background=v?"#18c65b":"#777";$("onlineText").textContent=v?"TOCANDO":"PRONTO"}
function updatePlayer(){const t=currentTrack();$("trackTitle").textContent=t?t.title:"NENHUMA MÚSICA";$("trackArtist").textContent=t?(t.artist||"BIBLIOTECA LOCAL").toUpperCase():"TOQUE EM ARQUIVOS";$("folderName").textContent=(t?.folder||"MÚSICAS").toUpperCase();$("favoriteCurrent").textContent=t&&state.favorites.includes(t.id)?"♥":"♡";$("favoriteCurrent").style.opacity=t?1:.35;$("play").textContent=state.playing?"Ⅱ":"▶";$("shuffle").classList.toggle("active",state.shuffle);$("repeat").classList.toggle("active",state.repeat!=="off");$("repeat").textContent=state.repeat==="one"?"↻¹":"↻";if(t){let art=t.artwork;$("artwork").innerHTML=art?`<img alt="Capa do álbum" src="${art}">`:'<div class="bars-icon"><i></i><i></i><i></i></div>'}else $("artwork").innerHTML='<div class="bars-icon"><i></i><i></i><i></i></div>'}
async function playTrack(t,queue=null){if(!t)return;setupAudio();if(!audioCtx)return;await audioCtx.resume();if(queue)state.queue=queue.map(x=>x.id);else if(!state.queue.length)state.queue=state.tracks.map(x=>x.id);let i=state.queue.indexOf(t.id);state.qIndex=i<0?0:i;state.currentId=t.id;audioEl.src=trackUrl(t);audioEl.load();try{await audioEl.play();state.playing=true;setOnline(true);if(state.fade>0)fadeVolume(0,1,Math.min(state.fade,3));}catch(e){state.playing=false;setOnline(false);toast("Não foi possível reproduzir este arquivo.");}updatePlayer();renderLibrary()}
function fadeVolume(from,to,duration){if(!audioCtx||!fadeGain)return;clearInterval(fadeTimer);let start=performance.now();fadeTimer=setInterval(()=>{let p=clamp((performance.now()-start)/(Math.max(.05,duration)*1000),0,1);fadeGain.gain.value=from+(to-from)*p;if(p>=1)clearInterval(fadeTimer)},20)}
function togglePlay(){if(!currentTrack()){if(state.tracks.length)playTrack(state.tracks[0]);else toast("Adicione músicas em ARQUIVOS.");return}setupAudio();audioCtx?.resume();if(state.playing){state.playing=false;if(state.fade>0)fadeVolume(masterGain.gain.value,0,Math.min(state.fade,1.5));audioEl.pause()}else{audioEl.play().then(()=>{state.playing=true;if(state.fade>0)fadeVolume(0,1,Math.min(state.fade,1.5));updatePlayer()}).catch(()=>toast("Toque novamente para iniciar o áudio."))}updatePlayer()}
function nextTrack(manual=false){if(!state.queue.length)return;let n=state.qIndex+1;if(n>=state.queue.length)n=state.repeat==="all"||manual?0:-1;if(n<0){state.playing=false;updatePlayer();return}let t=state.tracks.find(x=>x.id===state.queue[n]);if(t)playTrack(t)}
function previousTrack(){if(audioEl.currentTime>3){audioEl.currentTime=0;return}let n=Math.max(0,state.qIndex-1);let t=state.tracks.find(x=>x.id===state.queue[n]);if(t)playTrack(t)}
function toggleShuffle(){state.shuffle=!state.shuffle;let cur=currentTrack();if(state.shuffle){let rest=state.tracks.filter(t=>t.id!==cur?.id).sort(()=>Math.random()-.5);state.queue=[...(cur?[cur]:[]),...rest].map(t=>t.id);state.qIndex=0}else state.queue=state.tracks.map(t=>t.id);updatePlayer()}

function decodeID3Text(bytes){
 if(!bytes||!bytes.length)return "";
 const enc=bytes[0],body=bytes.slice(1);
 try{
   if(enc===3)return new TextDecoder("utf-8").decode(body).replace(/\0+$/g,"").trim();
   if(enc===1||enc===2)return new TextDecoder(enc===1?"utf-16":"utf-16be").decode(body).replace(/\0+$/g,"").trim();
   return Array.from(body).map(x=>String.fromCharCode(x)).join("").replace(/\0+$/g,"").trim();
 }catch(e){return ""}
}
function synchsafe(a,b,c,d){return (a&127)*2097152+(b&127)*16384+(c&127)*128+(d&127)}
async function readMP3Tags(file){
 try{
  const buf=await file.slice(0,Math.min(file.size,5*1024*1024)).arrayBuffer(),v=new DataView(buf),u=new Uint8Array(buf);
  if(u.length<10||String.fromCharCode(...u.slice(0,3))!=="ID3")return {};
  const ver=u[3],tagSize=synchsafe(u[6],u[7],u[8],u[9]),end=Math.min(u.length,10+tagSize);
  let pos=10,out={};
  while(pos+10<=end){
   let id=String.fromCharCode(...u.slice(pos,pos+4));if(!id.trim()||id.charCodeAt(0)===0)break;
   let size=ver===4?synchsafe(u[pos+4],u[pos+5],u[pos+6],u[pos+7]):v.getUint32(pos+4,false);
   if(size<=0||pos+10+size>end)break;
   let frame=u.slice(pos+10,pos+10+size);
   if(id==="TIT2")out.title=decodeID3Text(frame);
   if(id==="TPE1")out.artist=decodeID3Text(frame);
   if(id==="TALB")out.album=decodeID3Text(frame);
   if(id==="APIC"&&frame.length>10){
    let enc=frame[0],i=1;while(i<frame.length&&frame[i]!==0)i++;
    let mime=new TextDecoder().decode(frame.slice(1,i))||"image/jpeg";i++;
    i+=1; // picture type
    if(enc===1||enc===2){while(i+1<frame.length&&(frame[i]!==0||frame[i+1]!==0))i+=2;i+=2}
    else {while(i<frame.length&&frame[i]!==0)i++;i++}
    if(i<frame.length){let bytes=frame.slice(i),bin="";for(let k=0;k<bytes.length;k+=0x8000)bin+=String.fromCharCode(...bytes.slice(k,k+0x8000));out.artwork=`data:${mime};base64,${btoa(bin)}`}
   }
   pos+=10+size;
  }
  return out;
 }catch(e){return {}}
}

function addFiles(files){let arr=[...files].filter(f=>f.type.startsWith("audio/")||/\.(mp3|m4a|aac|wav|aiff|flac|ogg|opus)$/i.test(f.name));if(!arr.length){toast("Nenhum arquivo de áudio compatível.");return}let added=0;arr.forEach(f=>{let id=crypto.randomUUID();let title=f.name.replace(/\.[^.]+$/,"");let folder=f.webkitRelativePath?.split("/").slice(-2,-1)[0]||"Músicas";let t={id,title,artist:"",album:"",folder,duration:0,size:f.size,blob:f,artwork:null};let a=new Audio();a.preload="metadata";a.src=URL.createObjectURL(f);a.onloadedmetadata=()=>{t.duration=Number.isFinite(a.duration)?a.duration:0;persistTrack(t).catch(()=>{});let ix=state.tracks.findIndex(x=>x.id===id);if(ix>=0)state.tracks[ix].duration=t.duration;renderLibrary()};state.tracks.push(t);readMP3Tags(f).then(meta=>{if(meta.title)t.title=meta.title;if(meta.artist)t.artist=meta.artist;if(meta.album)t.album=meta.album;if(meta.artwork)t.artwork=meta.artwork;persistTrack(t).catch(()=>{});renderLibrary();updatePlayer()});persistTrack(t).catch(()=>toast("Não foi possível salvar este arquivo."));added++});state.tracks.sort((a,b)=>a.folder.localeCompare(b.folder)||a.title.localeCompare(b.title));state.queue=state.tracks.map(t=>t.id);renderLibrary();toast(`${added} arquivo(s) adicionado(s).`)}
function folders(){return [...new Set(state.tracks.map(t=>t.folder||"Músicas"))].sort((a,b)=>a.localeCompare(b))}
function visibleTracks(){if(state.tab==="favorites")return state.tracks.filter(t=>state.favorites.includes(t.id));if(state.tab==="folders"&&state.folderFilter)return state.tracks.filter(t=>t.folder===state.folderFilter);return state.tracks}
function renderLibrary(){const root=$("libraryContent");root.innerHTML="";document.querySelectorAll("#libraryTabs button").forEach(b=>b.classList.toggle("selected",b.dataset.tab===state.tab));$("playAll").style.display=state.tab==="folders"&&!state.folderFilter?"none":"";$("shuffleAll").style.display=$("playAll").style.display;
 if(state.tab==="folders"&&!state.folderFilter){folders().forEach(f=>{let n=state.tracks.filter(t=>t.folder===f).length;let el=document.createElement("button");el.className="folder-row";el.innerHTML=`<span>▰</span><span style="flex:1;text-align:left">${escapeHtml(f)}</span><small>${n}</small><span>›</span>`;el.onclick=()=>{state.folderFilter=f;renderLibrary()};root.append(el)});if(!folders().length)root.innerHTML='<div class="empty">Nada aqui ainda.\\nToque no + para adicionar músicas.</div>';return}
 if(state.tab==="playlists"){let create=document.createElement("button");create.className="folder-row";create.innerHTML="＋ &nbsp; Nova playlist";create.onclick=()=>{let name=prompt("Nome da playlist:");if(name?.trim()){state.playlists.push({id:crypto.randomUUID(),name:name.trim(),trackIDs:[]});saveSettings();renderLibrary()}};root.append(create);state.playlists.forEach(p=>{let el=document.createElement("button");el.className="playlist-row";el.innerHTML=`<span>♫</span><span style="flex:1;text-align:left">${escapeHtml(p.name)} (${p.trackIDs.length})</span><span>›</span>`;el.onclick=()=>{state.folderFilter="playlist:"+p.id;renderPlaylist(p)};root.append(el)});return}
 let list=visibleTracks();if(state.tab==="folders"&&state.folderFilter?.startsWith("playlist:")){let p=state.playlists.find(x=>x.id===state.folderFilter.split(":")[1]);list=state.tracks.filter(t=>p?.trackIDs.includes(t.id))}
 if(!list.length){root.innerHTML='<div class="empty">Nada aqui ainda.\\nToque no + para adicionar músicas.</div>';return}
 list.forEach(t=>{let el=document.createElement("div");el.className="track-row"+(t.id===state.currentId?" current":"");el.innerHTML=`<div class="track-info"><strong>${escapeHtml(t.title)}</strong><small>${escapeHtml(t.artist||t.folder||"")}</small></div><time>${fmt(t.duration)}</time><button class="row-more" aria-label="Opções">•••</button>`;el.querySelector(".track-info").onclick=()=>{let q=list.map(x=>x.id);playTrack(t,q)};el.querySelector(".row-more").onclick=()=>trackMenu(t);root.append(el)})}
function renderPlaylist(p){state.tab="folders";state.folderFilter="playlist:"+p.id;const root=$("libraryContent");root.innerHTML="";let list=state.tracks.filter(t=>p.trackIDs.includes(t.id));list.forEach(t=>{let el=document.createElement("div");el.className="track-row";el.innerHTML=`<div class="track-info"><strong>${escapeHtml(t.title)}</strong><small>${escapeHtml(t.artist||t.folder)}</small></div><time>${fmt(t.duration)}</time><button class="row-more">•••</button>`;el.querySelector(".track-info").onclick=()=>playTrack(t,list);el.querySelector(".row-more").onclick=()=>{if(confirm("Remover esta música da playlist?")){p.trackIDs=p.trackIDs.filter(id=>id!==t.id);saveSettings();renderPlaylist(p)}};root.append(el)})}
function trackMenu(t){let a=prompt(`Opções para "${t.title}":\\n1 - ${state.favorites.includes(t.id)?"Remover dos favoritos":"Favoritar"}\\n2 - Adicionar à playlist\\n3 - Remover da biblioteca`);if(a==="1"){state.favorites=state.favorites.includes(t.id)?state.favorites.filter(x=>x!==t.id):[...state.favorites,t.id];saveSettings();renderLibrary();updatePlayer()}else if(a==="2"){let p=state.playlists[0];if(!p){toast("Crie uma playlist primeiro.");return}p.trackIDs=[...new Set([...p.trackIDs,t.id])];saveSettings();toast("Adicionada à playlist "+p.name)}else if(a==="3"&&confirm("Remover da biblioteca?")){state.tracks=state.tracks.filter(x=>x.id!==t.id);state.favorites=state.favorites.filter(x=>x!==t.id);state.playlists.forEach(p=>p.trackIDs=p.trackIDs.filter(id=>id!==t.id));deleteTrack(t.id);if(state.currentId===t.id){audioEl.pause();state.currentId=null;state.playing=false}renderLibrary();updatePlayer()}}
function escapeHtml(s){return String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function showSheet(id){document.querySelectorAll(".sheet").forEach(s=>s.classList.add("hidden"));$(id).classList.remove("hidden");state.activeSheet=id;if(id==="eqSheet")drawEQ();if(id==="analyzerSheet")drawSpectrum()}
function closeSheet(id){$(id).classList.add("hidden");state.activeSheet=null}
function eqFreqText(f){if(f<100)return f.toFixed(1)+"Hz";if(f<1000)return Math.round(f)+"Hz";if(f<10000)return (f/1000).toFixed(2)+"kHz";return (f/1000).toFixed(1)+"kHz"}
function peakingDB(f,f0,gain,q){if(Math.abs(gain)<.001)return 0;let A=Math.pow(10,gain/40),w0=2*Math.PI*f0/44100,alpha=Math.sin(w0)/(2*Math.max(.1,q)),b0=1+alpha*A,b1=-2*Math.cos(w0),b2=1-alpha*A,a0=1+alpha/A,a1=-2*Math.cos(w0),a2=1-alpha/A,w=2*Math.PI*f/44100,c1=Math.cos(w),s1=Math.sin(w),c2=Math.cos(2*w),s2=Math.sin(2*w),nr=b0+b1*c1+b2*c2,ni=-(b1*s1+b2*s2),dr=a0+a1*c1+a2*c2,di=-(a1*s1+a2*s2);return 10*Math.log10(Math.max((nr*nr+ni*ni)/(dr*dr+di*di),1e-12))}
function totalDB(f){let e=state.eq,dbv=e.bands.reduce((a,b)=>a+peakingDB(f,b.freq,b.gain,b.q),0);if(e.hpFreq>20.5){let x=Math.pow(f/e.hpFreq,4),one=10*Math.log10(Math.max(x/(1+x),1e-12));dbv+=(e.hpSlope===24?2:1)*one}if(e.lpFreq<19500){let x=Math.pow(f/e.lpFreq,4),one=10*Math.log10(1/(1+x));dbv+=(e.lpSlope===24?2:1)*one}return dbv}
function drawEQ(){let c=$("eqCanvas"),box=$("eqGraph"),w=box.clientWidth,h=box.clientHeight,dpr=window.devicePixelRatio||1;c.width=w*dpr;c.height=h*dpr;let ctx=c.getContext("2d");ctx.scale(dpr,dpr);let pad=24,vpad=8,labelH=20,ph=h-labelH,xFor=f=>pad+(w-2*pad)*lognorm(f,20,20000),yFor=db=>vpad+(ph-2*vpad)*(12-db)/24;
 const freqs=[20,30,40,50,60,70,80,90,100,200,300,400,500,600,700,800,900,1000,2000,3000,4000,5000,6000,7000,8000,9000,10000,20000],maj=[20,100,1000,10000,20000];ctx.strokeStyle="rgba(255,255,255,.18)";ctx.setLineDash([3,3]);freqs.forEach(f=>{ctx.beginPath();ctx.moveTo(xFor(f),0);ctx.lineTo(xFor(f),ph);ctx.strokeStyle=maj.includes(f)?"#ffffff66":"#ffffff26";ctx.stroke()});for(let db=-12;db<=12;db+=3){ctx.beginPath();ctx.moveTo(0,yFor(db));ctx.lineTo(w,yFor(db));ctx.strokeStyle=db===0?"#ffffff80":"#ffffff30";ctx.stroke()}
 let pts=[];for(let i=0;i<=160;i++){let f=logdenorm(i/160,20,20000);pts.push([pad+(w-2*pad)*i/160,yFor(clamp(totalDB(f),-12.5,12.5))])}ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(pad,yFor(0));pts.forEach(p=>ctx.lineTo(...p));ctx.lineTo(w-pad,yFor(0));ctx.closePath();ctx.fillStyle="#2b8ce8e6";ctx.fill();ctx.beginPath();pts.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.strokeStyle="#ffffffdd";ctx.lineWidth=1.2;ctx.stroke();
 ctx.font="10px sans-serif";ctx.fillStyle="white";[["20",20],["50",50],["100",100],["200",200],["500",500],["1K",1000],["2K",2000],["5K",5000],["10K",10000],["20K",20000]].forEach(([t,f])=>ctx.fillText(t,xFor(f)-8,h-5));[["+12",12],["+6",6],["0",0],["-6",-6],["-12",-12]].forEach(([t,v])=>ctx.fillText(t,2,yFor(v)+3));
 const e=state.eq,marks=[{key:"hp",x:xFor(e.hpFreq),y:yFor(0),label:"H",color:"hp"},{key:"lp",x:xFor(e.lpFreq),y:yFor(0),label:"L",color:"lp"},...e.bands.map((b,i)=>({key:"b"+i,x:xFor(b.freq),y:yFor(b.gain),label:String(i+1),color:"band"}))];$("eqMarkers").innerHTML="";marks.forEach(m=>{let el=document.createElement("div");el.className="eq-marker "+m.color;el.textContent=m.label;el.style.left=m.x+"px";el.style.top=m.y+"px";el.dataset.key=m.key;el.addEventListener("pointerdown",ev=>{ev.preventDefault();dragMarker=m.key;el.setPointerCapture(ev.pointerId)});el.addEventListener("pointermove",ev=>{if(dragMarker!==m.key)return;let r=box.getBoundingClientRect(),x=ev.clientX-r.left,y=ev.clientY-r.top;if(m.key==="hp")e.hpFreq=clamp(logdenorm((x-pad)/(w-2*pad),20,20000),20,5000);else if(m.key==="lp")e.lpFreq=clamp(logdenorm((x-pad)/(w-2*pad),20,20000),200,20000);else{let i=+m.key.slice(1);e.bands[i].freq=logdenorm((x-pad)/(w-2*pad),20,20000);e.bands[i].gain=clamp(12-24*(y-vpad)/(ph-2*vpad),-12,12)}applyEQ();drawEQ();renderEQRows();saveSettings()});el.addEventListener("pointerup",()=>dragMarker=null);$("eqMarkers").append(el)});$("bypass").classList.toggle("active",!e.enabled);renderEQRows()}
function paramCell(text,fraction,setter){let el=document.createElement("div");el.className="param-cell";el.innerHTML=`<span class="val">${text}</span><div class="bar"><i style="width:${clamp(fraction,.05,1)*100}%"></i></div>`;let start=null;el.addEventListener("pointerdown",e=>{start={y:e.clientY,f:fraction};el.setPointerCapture(e.pointerId)});el.addEventListener("pointermove",e=>{if(!start)return;setter(clamp(start.f-(e.clientY-start.y)/160,0,1));applyEQ();drawEQ();renderEQRows();saveSettings()});el.addEventListener("pointerup",()=>start=null);return el}
function textCell(text,action){let el=document.createElement("button");el.className="param-cell text";el.textContent=text;if(action)el.onclick=action;return el}
function renderEQRows(){let e=state.eq;const fr=$("freqRow"),gr=$("gainRow"),qr=$("qRow");[fr,gr,qr].forEach(r=>r.querySelectorAll(".param-cell").forEach(n=>n.remove()));fr.append(paramCell(e.hpFreq<=20.5?"OFF":eqFreqText(e.hpFreq),lognorm(e.hpFreq,20,5000),n=>e.hpFreq=logdenorm(n,20,5000)<=24?20:logdenorm(n,20,5000)));fr.append(paramCell(e.lpFreq>=19500?"OFF":eqFreqText(e.lpFreq),lognorm(e.lpFreq,200,20000),n=>e.lpFreq=logdenorm(n,200,20000)>=18500?20000:logdenorm(n,200,20000)));e.bands.forEach(b=>fr.append(paramCell(eqFreqText(b.freq),lognorm(b.freq,20,20000),n=>b.freq=logdenorm(n,20,20000))));
 gr.append(textCell("BUTTER\\nWORTH"),textCell("BUTTER\\nWORTH"));e.bands.forEach(b=>gr.append(paramCell(b.gain.toFixed(1)+"dB",(b.gain+12)/24,n=>b.gain=Math.round((n*24-12)*10)/10)));
 qr.append(textCell(e.hpSlope+"dB",()=>{e.hpSlope=e.hpSlope===24?12:24;renderEQRows();drawEQ();saveSettings()}),textCell(e.lpSlope+"dB",()=>{e.lpSlope=e.lpSlope===24?12:24;renderEQRows();drawEQ();saveSettings()}));e.bands.forEach(b=>qr.append(paramCell(b.q.toFixed(2),lognorm(b.q,.3,10),n=>b.q=Math.round(logdenorm(n,.3,10)*100)/100)));
}
function drawSpectrum(){let c=$("spectrum"),ctx=c.getContext("2d");let w=c.clientWidth,h=c.clientHeight,dpr=devicePixelRatio||1;c.width=w*dpr;c.height=h*dpr;ctx.scale(dpr,dpr);if(!analyser){ctx.fillStyle="#111";ctx.fillRect(0,0,w,h);return}let data=new Uint8Array(analyser.frequencyBinCount);analyser.getByteFrequencyData(data);ctx.clearRect(0,0,w,h);let count=32,gap=3,bw=w/count-gap;for(let i=0;i<count;i++){let lo=Math.floor(Math.pow(data.length,i/count)),hi=Math.max(lo+1,Math.floor(Math.pow(data.length,(i+1)/count))),v=0;for(let k=lo;k<hi;k++)v=Math.max(v,data[k]);let bh=Math.max(4,h*v/255);let gr=ctx.createLinearGradient(0,h-bh,0,h);gr.addColorStop(0,"#f8c70d");gr.addColorStop(1,"#f07824");ctx.fillStyle=gr;ctx.fillRect(i*(bw+gap),h-bh,bw,bh)}}
function animation(){updateMeters();if(state.activeSheet==="analyzerSheet"){drawSpectrum();let l=-80,r=-80;if(analyser){let a=new Uint8Array(analyser.fftSize);analyser.getByteTimeDomainData(a);let rms=Math.sqrt(a.reduce((s,v)=>s+Math.pow((v-128)/128,2),0)/a.length);l=r=20*Math.log10(Math.max(rms,1e-5))} $("anL").textContent="L "+Math.round(l)+" dB";$("anR").textContent="R "+Math.round(r)+" dB"}if(state.playing){$("currentTime").textContent=fmt(audioEl.currentTime);$("duration").textContent=fmt(audioEl.duration||currentTrack()?.duration||0);$("seek").max=audioEl.duration||1;$("seek").value=audioEl.currentTime||0}raf=requestAnimationFrame(animation)}
function initMeters(){for(let id of ["meterL","meterR"]){let e=$(id);for(let i=0;i<30;i++){let s=document.createElement("i");s.className="segment";if(i>25)s.dataset.level="red";else if(i>21)s.dataset.level="yellow";e.append(s)}}}
function updateMeters(){if(!analyser)return;let a=new Uint8Array(analyser.fftSize);analyser.getByteTimeDomainData(a);let rms=Math.sqrt(a.reduce((s,v)=>s+Math.pow((v-128)/128,2),0)/a.length);let db=20*Math.log10(Math.max(rms,1e-5));["meterL","meterR"].forEach(id=>[...$(id).children].forEach((el,i)=>{let on=i/30*60-50<db;el.className="segment"+(on?(el.dataset.level==="red"?" on red":el.dataset.level==="yellow"?" on yellow":" on"):"")}))}
function bind(){initMeters();$("dbScale").innerHTML=Array.from({length:13},(_,i)=>`<span style="top:${i/12*100}%">${10-i*5>0?"+"+(10-i*5):10-i*5}</span>`).join("");$("masterFader").oninput=e=>{state.masterDB=+e.target.value;applyMaster();saveSettings()};
 $("play").onclick=togglePlay;$("next").onclick=()=>nextTrack(true);$("previous").onclick=previousTrack;$("shuffle").onclick=toggleShuffle;$("repeat").onclick=()=>{state.repeat=state.repeat==="off"?"all":state.repeat==="all"?"one":"off";updatePlayer()};
 $("seek").onchange=e=>{audioEl.currentTime=+e.target.value};$("seek").oninput=e=>{$("currentTime").textContent=fmt(e.target.value)};
 $("favoriteCurrent").onclick=()=>{let t=currentTrack();if(!t)return;state.favorites=state.favorites.includes(t.id)?state.favorites.filter(x=>x!==t.id):[...state.favorites,t.id];saveSettings();updatePlayer()};
 $("openLibrary").onclick=()=>{state.tab="tracks";state.folderFilter=null;renderLibrary();showSheet("librarySheet")};
 $("addFiles").onclick=()=>{let choice=confirm("OK para escolher músicas. Cancelar para escolher uma pasta.");(choice?$("audioInput"):$("folderInput")).click()};
 $("audioInput").onchange=e=>{addFiles(e.target.files);e.target.value=""};$("folderInput").onchange=e=>{addFiles(e.target.files);e.target.value=""};
 $("libraryTabs").onclick=e=>{let b=e.target.closest("button[data-tab]");if(!b)return;state.tab=b.dataset.tab;state.folderFilter=null;renderLibrary()};
 $("playAll").onclick=()=>{let list=visibleTracks();if(list.length)playTrack(list[0],list)};$("shuffleAll").onclick=()=>{let list=visibleTracks().slice().sort(()=>Math.random()-.5);state.shuffle=true;if(list.length)playTrack(list[0],list)};
 $("prevFolder").onclick=()=>moveFolder(-1);$("nextFolder").onclick=()=>moveFolder(1);
 function moveFolder(d){let f=folders();if(!f.length)return;let i=f.indexOf(currentTrack()?.folder);let n=(i+d+f.length)%f.length;let list=state.tracks.filter(t=>t.folder===f[n]);if(list.length)playTrack(list[0],list)}
 document.querySelectorAll("[data-sheet]").forEach(b=>b.onclick=()=>showSheet(({eq:"eqSheet",analyzer:"analyzerSheet",settings:"settingsSheet"})[b.dataset.sheet]));document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>closeSheet(b.dataset.close));
 $("bypass").onclick=()=>{state.eq.enabled=!state.eq.enabled;applyEQ();drawEQ();saveSettings()};$("resetEQ").onclick=()=>{state.eq=defaults();applyEQ();drawEQ();saveSettings()};
 $("fade").oninput=e=>{state.fade=+e.target.value;$("fadeOut").textContent=state.fade.toFixed(1)+" s";saveSettings()};$("crossfade").oninput=e=>{state.crossfade=+e.target.value;$("crossLabel").firstChild.textContent=state.crossfade===0?"Crossfade: desligado":"Crossfade: "+state.crossfade.toFixed(1)+" s";saveSettings()};
 $("keepAwake").onchange=e=>{state.keepAwake=e.target.checked;saveSettings()};
 $("masterFader").value=state.masterDB;$("fade").value=state.fade;$("fadeOut").textContent=state.fade.toFixed(1)+" s";$("crossfade").value=state.crossfade;$("keepAwake").checked=state.keepAwake;
 $("eqGraph").addEventListener("pointerup",()=>dragMarker=null);
 audioEl.addEventListener("ended",()=>{state.playing=false;if(state.repeat==="one"){audioEl.currentTime=0;audioEl.play();state.playing=true}else nextTrack(false);updatePlayer()});
 audioEl.addEventListener("play",()=>{state.playing=true;updatePlayer()});audioEl.addEventListener("pause",()=>{state.playing=false;updatePlayer()});audioEl.addEventListener("error",()=>{setOnline(false);toast("Erro ao abrir o áudio.")});
 audioEl.addEventListener("timeupdate",()=>{if(Number.isFinite(audioEl.duration)){$("seek").max=audioEl.duration;$("seek").value=audioEl.currentTime;$("currentTime").textContent=fmt(audioEl.currentTime);$("duration").textContent=fmt(audioEl.duration)}});
 $("eqSheet").addEventListener("transitionend",drawEQ);window.addEventListener("resize",()=>{if(state.activeSheet==="eqSheet")drawEQ()});
}
async function init(){loadSettings();bind();try{await openDB();state.tracks=await loadTracks();state.tracks.sort((a,b)=>(a.folder||"").localeCompare(b.folder||"")||a.title.localeCompare(b.title));state.queue=state.tracks.map(t=>t.id)}catch(e){toast("O armazenamento local não está disponível.")}applyMaster();updatePlayer();renderLibrary();animation();if("serviceWorker"in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});if(state.keepAwake&&"wakeLock"in navigator){document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&state.playing)navigator.wakeLock?.request("screen").catch(()=>{})})}}
init();
})();