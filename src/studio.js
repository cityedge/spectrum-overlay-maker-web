'use strict';
const $ = id=>document.getElementById(id);
const engine=spectrumEngine(), ctx=$('screen').getContext('2d',{alpha:false});
let language='ja';
const tr=(ja,en)=>language==='ja'?ja:en;
for(const option of $('peakMode').options)$('lookPeakMode').append(option.cloneNode(true));
$('lookPeakMode').oninput=()=>{ $('peakMode').value=$('lookPeakMode').value; };
const titles=[...document.querySelectorAll('[data-en]')].map(el=>[el,el.textContent]);
function translate(lang) {
  language=lang; document.documentElement.lang=lang;
  for(const [el,ja] of titles) el.textContent=lang==='en'?el.dataset.en:ja;
  $('videoQuantizer').title=$('cqpHint').textContent;
  for(const key of ['ja','en']) $(key).setAttribute('aria-pressed',key===lang);
  transportState(); updateColorControls(); updateMarginLabel(); updateBandCountHint(); updateFrequencyHint(); presets.refreshLabels();sizePresets.forEach(p=>p.labels()); showStatus();
}
const tabs=[...document.querySelectorAll('.settings-tabs [role="tab"]')];
function selectTab(tab) {
  for(const button of tabs){
    const selected=button===tab;
    button.setAttribute('aria-selected',String(selected));
    button.tabIndex=selected?0:-1;
    $(button.getAttribute('aria-controls')).hidden=!selected;
  }
}
for(const [i,tab] of tabs.entries()){
  tab.onclick=()=>selectTab(tab);
  tab.onkeydown=event=>{
    const index={ArrowRight:(i+1)%tabs.length,ArrowLeft:(i+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[event.key];
    if(index===undefined)return;
    event.preventDefault();selectTab(tabs[index]);tabs[index].focus();
  };
}
function updateMarginLabel() {
  $('marginLabel').textContent=$('dual').checked?tr('上下の外側余白 (%)','Outer margins (%)'):tr('下余白 (%)','Bottom margin (%)');
}
$('fixSize').onclick=()=>{
  selectTab($('layoutTab'));
  dimensionInputs.map($).find(input=>input.willValidate && !input.validity.valid)?.focus();
};
function updateColorControls() {
  const mode=$('colorMode').value;
  let low=tr('下側','Bottom'), high=tr('上側','Top');
  if(mode==='band'){
    low=tr('低域','Low band'); high=tr('高域','High band');
  } else if(mode==='loop_band'){
    low=tr('両端','Ends'); high=tr('中央','Center');
  } else if($('dual').checked){
    low=tr('中央','Center'); high=tr('上下端','Ends');
  }
  $('lowLabel').textContent=low; $('highLabel').textContent=high;
  $('gradientEnd').hidden=mode!=='vertical';
  $('gradientEnd').setAttribute('aria-label',tr('縦グラデーションの終点','Vertical gradient endpoint'));
  $('scrollStep').disabled=$('scrollMode').value==='none';
  const opaque=Number($('opacity').value)===1;
  $('edgeGlow').disabled=!opaque;
  $('glowHint').hidden=opaque;
}
for(const key of ['ja','en']) $(key).onclick=()=>translate(key);
for(const n of [18,24,32,48,64,80,96,112,128]) $('bars').add(new Option(n,n,false,n===64));
const geometryInputs=['ledSegments','ledGap','peakLength','peakSegments','sideMargin','bottomMargin','maxHeight'];
const dimensionInputs=['rectWidth','rectHeight','canvasWidth','canvasHeight'];
const relativeInputs=['relativeRange','peakPercentile','baseCut','gateMinDb','gateMaxDb'];
const responseInputs=[...relativeInputs,'pulseSpeed'];
const numeric=['fps','bars','analysisBands','width','radius','opacity','scrollStep','hold','decay','gamma','attack','release','gain','boost','fft','minHz','maxHz','pulse','videoQuantizer','offsetX','offsetY',...responseInputs,...geometryInputs];
function panelValues() {
  const s={};
  for(const id of numeric) {
    const el=$(id), initial=Number(el.defaultValue)||0, value=el.value===''?initial:Number(el.value);
    s[id]=Math.max(el.min?Number(el.min):-Infinity,Math.min(el.max?Number(el.max):Infinity,value));
  }
  for(const id of geometryInputs)s[id]=Math.round(s[id]);
  for(const key of dimensionInputs)s[key]=$(key).valueAsNumber;
  for(const key of [...motionChoiceIds,'freqMode','mode','motionMode','peakMode','edgeGlow','low','high','anchor','colorMode','gradientEnd','scrollMode','boostCurve','size'])s[key]=$(key).value;
  for(const key of ['dual','pair','whitePng']) s[key]=$(key).checked;
  return s;
}
function validRectangle() {
  return $('rectWidth').validity.valid && $('rectHeight').validity.valid;
}
function validCanvas() {
  return $('canvasWidth').validity.valid && $('canvasHeight').validity.valid;
}
function validDimensions() {
  return validRectangle() && ($('size').value==='small' || validCanvas());
}
let rangeResult=null, rangeWorker=null, rangeTask=null, rangeFailed=false;
function validFrequency() {
  return $('freqMode').value==='auto' || validManualRange();
}
function validManualRange() {
  return $('minHz').validity.valid && $('maxHz').validity.valid && +$('minHz').value < +$('maxHz').value;
}
function settings(previous) {
  const s=panelValues();
  if(s.freqMode==='auto')Object.assign(s,rangeResult??{minHz:80,maxHz:12000});
  else if(!validFrequency()){s.minHz=previous.minHz;s.maxHz=previous.maxHz;}
  const rectW=validRectangle()?s.rectWidth:previous.rectW;
  const rectH=validRectangle()?s.rectHeight:previous.rectH;
  const canvasWidth=validCanvas()?s.canvasWidth:previous.canvasWidth;
  const canvasHeight=validCanvas()?s.canvasHeight:previous.canvasHeight;
  const w=s.size==='full'?canvasWidth:rectW, h=s.size==='full'?canvasHeight:rectH;
  return {...s,led:s.mode==='led',rectW,rectH,canvasWidth,canvasHeight,canvasW:w+w%2,canvasH:h+h%2};
}
function updateReadout(id) {
  const input=$(id), number=Number(input.value);
  let value=Math.round(number*100)+'%';
  if(id==='gamma')value=number.toFixed(2);
  else if(id==='peakPercentile')value=number+'%';
  else if(['relativeRange','gateMinDb','gateMaxDb'].includes(id))value=String(number);
  $(id+'Value').textContent=value;
  input.title=value; input.setAttribute('aria-valuetext',value);
}
for(const group of preferenceGroups)syncPreferenceGroup(group,true);
let style=settings(), analyzer, frameIndex=-1, lastClip;
function updateFrequencyHint(){
  const auto=style.freqMode==='auto';
  for(const id of ['minHz','maxHz'])$(id).closest('label').hidden=auto;
  const hint=$('freqHint');
  hint.hidden=!auto && validFrequency();
  if(!auto)hint.textContent=tr('上下限の範囲を確認し、下限を上限より小さくしてください。','Check both limits. The lower limit must be below the upper limit.');
  else if(rangeResult)hint.textContent=tr('自動設定音域','Detected range')+' · '+rangeResult.minHz+'–'+rangeResult.maxHz+' Hz';
  else if(rangeFailed)hint.textContent=tr('推定できませんでした。80–12000 Hzを使用します。','Estimation failed. Using 80–12000 Hz.');
  else hint.textContent=info?tr('音源の先頭を解析中…','Analyzing the start of the track…'):tr('音源を選ぶと周波数範囲を推定します。','Select audio to estimate its frequency range.');
}
function startRangeScan(){
  if(style.freqMode!=='auto'||!info||rangeTask||rangeResult||rangeFailed)return;
  const source=file,ticket=loadingFile;
  rangeTask=(async()=>{
    let worker;
    try{
      worker=await makeClient();
      if(ticket!==loadingFile)return;
      rangeWorker=worker;
      const found=await worker.call('estimate',{file:source});
      if(ticket===loadingFile)rangeResult=found;
    }catch{if(ticket===loadingFile)rangeFailed=true;}
    finally{
      worker?.close();
      if(ticket===loadingFile){rangeWorker=null;rangeTask=null;refreshSettings();}
    }
  })();
}
function updateBandCountHint() {
  const hint=$('bandCountHint');
  hint.hidden=!style.analysisBands || style.analysisBands>=style.bars;
  if(!hint.hidden)hint.textContent=tr('表示本数に合わせて '+style.bars+' 帯域で解析します。',
    'Using '+style.bars+' bands to match the displayed bars.');
}
$('gateMinDb').oninput=()=>{$('gateMinDb').value=Math.min(+$('gateMinDb').value,+$('gateMaxDb').value-1);};
$('gateMaxDb').oninput=()=>{$('gateMaxDb').value=Math.max(+$('gateMaxDb').value,+$('gateMinDb').value+1);};
function updatePeakControls() {
  $('lookPeakMode').value=style.peakMode;
  $('ledLayout').hidden=!style.led;
  $('ledGap').disabled=style.ledSegments===1;
  $('normalPeakSize').hidden=style.led;
  $('ledPeakSize').hidden=!style.led;
  for(const id of ['hold','decay'])$(id).disabled=style.peakMode==='off';
  for(const id of ['peakLength','peakSegments'])$(id).disabled=style.peakMode==='off'||style.peakMode==='peak_bars';
}
updatePeakControls();
for(const id of geometryInputs)$(id).onchange=()=>{$(id).value=style[id];};
let file=null, info=null, audio=null, client=null, clip=null, clips=[], parked=0, playing=false, looping=false;
let outputGain=null, muted=false;
let generation=0, loadingFile=0, loadingClip=false, selection=null, busyExport=false, timer=0;
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
let demo=null, demoStart=0;
let status=['無音のデモを表示中です。音源を選択すると試聴できます。','Silent demo. Select an audio file to listen.'];
function showStatus(){ $('status').textContent=tr(...status); }
function message(ja,en=ja){status=[ja,en];showStatus();}
function errorText(e) {
  const code=e.message||String(e);
  if(code==='NO_AUDIO') return tr('デコード可能な音声トラックがありません。','No decodable audio track.');
  if(code==='NO_DURATION') return tr('音源の長さを取得できません。','Cannot determine audio duration.');
  if(code==='EMPTY_PARTIAL') return tr('保存可能なフレームがありません。','No complete frames to save.');
  if(code.includes('H.264 encoding is unavailable'))
    return tr('この環境では指定した出力寸法でH.264のCQP書き出しを利用できません。',
      'H.264 CQP export is unavailable at these dimensions on this device.');
  return code;
}
function transportState() {
  $('clock').hidden=!file;
  $('dropHint').hidden=!!file;
  $('play').textContent=playing?tr('Ⅱ 一時停止','Ⅱ Pause'):tr('▶ 再生','▶ Play');
  $('play').disabled=!info; $('seek').disabled=!info;
  $('export').disabled=!info||busyExport||!validDimensions()||!validFrequency()||(style.freqMode==='auto' && !rangeResult && !rangeFailed);
  $('loop').disabled=!info;
  $('loop').setAttribute('aria-pressed',looping);
}
const clock=t=>{
  const ms=Math.max(0,Math.round(t*1000));
  return String(Math.floor(ms/60000)).padStart(2,'0')+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
};
let workerURL;
async function workerScript() {
  const packed=Uint8Array.from(atob(mediaLibraryGzip),c=>c.charCodeAt(0));
  const bytes=await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return URL.createObjectURL(new Blob([bytes,'\n',mp3Timing.toString(),'\n',spectrumEngine.toString(),'\n(', mediaWorker.toString(),')();'],{type:'text/javascript'}));
}
async function makeClient(events=()=>{}) {
  workerURL??=workerScript();
  const worker=new Worker(await workerURL), requests=new Map();
  let next=0;
  function rejectAll(reason){for(const op of requests.values()) op.reject(reason); requests.clear();}
  worker.onerror=e=>rejectAll(Error(e.message||'Worker failed'));
  worker.onmessage=({data:m})=>{
    if(m.kind==='result'||m.kind==='error') {
      const op=requests.get(m.id); if(!op)return; requests.delete(m.id);
      m.kind==='result'?op.resolve(m.result):op.reject(Error(m.error));
    } else events(m,worker);
  };
  return {call(kind,payload={}) {const id=++next; return new Promise((resolve,reject)=>{
    requests.set(id,{resolve,reject}); worker.postMessage({kind,id,...payload});
  });}, post:m=>worker.postMessage(m), close(){rejectAll(Error('Closed'));worker.terminate();}};
}
function drawDemo(force=false) {
  if(!demo){demo=createDemoPreview(engine);demoStart=performance.now();}
  const time=.2+(reducedMotion.matches?0:(performance.now()-demoStart)/1000);
  demo.draw(ctx,style,time,force);
}
function show(t,part=clip) {
  // At 30 fps, e.g. 4.100 s can multiply to 122.99999999999999.
  const position=t*style.fps;
  const index=Math.min(Math.floor(position+Number.EPSILON*position), Math.max(0,Math.ceil((info?.duration||0)*style.fps)-1));
  if(part) {
    const hop=engine.rate/style.fps;
    const key=[style.fps,style.fft,Math.max(style.bars,style.analysisBands),style.minHz,style.maxHz,style.motionMode].join('/');
    if(part.bandKey!==key){part.bandKey=key;part.bands=new Map();}
    function advance(i,seed=false) {
      let db=part.bands.get(i);
      if(!db){db=analyzer.spectrum(part.mono,part.base,i).slice();part.bands.set(i,db);}
      analyzer.motion(db,seed);
    }
    if(!analyzer||frameIndex>index||frameIndex<Math.ceil((part.base+style.fft/2)/hop)-1||
      (part!==lastClip && Math.abs(frameIndex-index)>2)) {
      analyzer=new engine.Analyzer(style);
      frameIndex=Math.max(0,index-Math.ceil(.5*style.fps),part.base===0?0:Math.ceil((part.base+style.fft/2)/hop))-1;
      const seed=frameIndex>=0;
      advance(++frameIndex,seed);
    }
    while(frameIndex<index) advance(++frameIndex);
    lastClip=part;
  }
  if(!file)drawDemo(true);
  else engine.draw(ctx,style,part?analyzer:null,index,false,true);
  if(selection===null) { $('seek').value=t; $('clock').textContent=clock(t)+' / '+clock(info?.duration||0); }
}
function listenTime() {
  if(!audio) return 0;
  const ts=audio.getOutputTimestamp?.();
  return ts?.performanceTime ? Math.min(audio.currentTime,ts.contextTime+Math.max(0,performance.now()-ts.performanceTime)/1000) : audio.currentTime;
}
function updateVolume() {
  updateReadout('volume');
  $('mute').setAttribute('aria-pressed',muted);
  if(outputGain)outputGain.gain.setTargetAtTime(muted?0:Number($('volume').value),audio.currentTime,.008);
}
$('volume').oninput=updateVolume;
$('mute').onclick=()=>{muted=!muted;updateVolume();};
function current() {
  if(!playing || !clips.length) return parked;
  const now=listenTime();
  const item=clips.find(c=>now<c.until)||clips.at(-1);
  return Math.min(item.end,item.start+Math.max(0,now-item.when));
}
function halt() {
  const pos=current(); generation++; clearTimeout(timer); loadingClip=false;
  client?.post({kind:'invalidate'});
  for(const item of clips) { try{item.node.stop();item.node.disconnect();}catch{} }
  clips=[]; playing=false; parked=pos; transportState(); return pos;
}
function limits() {
  const d=info?.duration||0;
  const a=Math.max(0,Math.min(d,Number($('from').value)||0)), b=Math.min(d,Number($('to').value)||d);
  return looping&&b-a>=.05?{a,b}:{a:0,b:d};
}
function schedule(part) {
  const count=part.audio[0].length;
  if(!count) return;
  const buffer=audio.createBuffer(part.audio.length,count,part.sr);
  part.audio.forEach((p,c)=>buffer.copyToChannel(p,c)); part.audio=null;
  const node=audio.createBufferSource(); node.buffer=buffer; node.connect(outputGain);
  const when=Math.max(audio.currentTime+.025,clips.at(-1)?.until||0);
  node.start(when);
  clips.push(Object.assign(part,{node,when,until:when+buffer.duration}));
}
function releasePlayedClips(now) {
  while(clips.length>1 && now>=clips[1].when) {clips[0].node.disconnect(); clips.shift();}
}
async function pump(token) {
  if(token!==generation||!playing||loadingClip)return;
  releasePlayedClips(listenTime());
  const {a,b}=limits(), tail=clips.at(-1);
  let start=tail?.end??parked;
  if(start>=b-1/info.sampleRate) {
    if(looping) start=a;
    else return;
  }
  if(tail && tail.until-audio.currentTime>.85) {
    timer=setTimeout(()=>pump(token),Math.min(300,(tail.until-audio.currentTime-.8)*1000));return;
  }
  loadingClip=true;
  try {
    const part=await client.call('excerpt',{start,end:Math.min(b,start+1.5)});
    if(token!==generation)return;
    schedule(part); clip=clips[0]||part;
    if(!tail){analyzer=null;show(parked,part);message('再生中','Playing');}
  } catch(e){if(token===generation){halt();message(errorText(e));}return;}
  finally{if(token===generation)loadingClip=false;}
  if(token===generation)timer=setTimeout(()=>pump(token),20);
}
async function resumeAudio() {
  if(!audio){
    audio=new AudioContext();
    outputGain=audio.createGain();outputGain.gain.value=muted?0:Number($('volume').value);
    outputGain.connect(audio.destination);
  }
  await audio.resume();
}
async function seekTo(t,play=false) {
  halt(); const token=generation;
  parked=Math.max(0,Math.min(info.duration,t)); clip=null; analyzer=null;
  if(play) {
    const {a,b}=limits(); if(parked>=b-1/info.sampleRate || parked<a)parked=a;
    try {await resumeAudio();} catch(e){if(token===generation)message(errorText(e));return;}
    if(token!==generation)return;
    playing=true; transportState(); message('読み込み中…','Buffering…'); pump(token);
  } else {
    const start=Math.min(parked,Math.max(0,info.duration-.1));
    try {
      const part=await client.call('excerpt',{start,end:Math.min(info.duration,start+.12)});
      if(token!==generation)return;
      part.audio=null;clip=part;show(parked); message('一時停止','Paused');
    } catch(e){if(token===generation)message(errorText(e));}
  }
}
function tick() {
  if(!file)drawDemo();
  else if(playing && clips.length) {
    const now=listenTime();
    releasePlayedClips(now);
    const item=clips[0]; clip=item; parked=current();show(parked,item);
    if(!looping&&item.end>=info.duration-1/info.sampleRate&&now>=item.until) {
      halt(); parked=info.duration;show(parked,item);message('再生終了','Playback ended');
    }
  }
  requestAnimationFrame(tick);
}
async function openSource(selected) {
  if(!selected || busyExport)return;
  // Unlock audio in the input/drop event, before metadata and decoder setup.
  resumeAudio().catch(()=>{});
  demo=null;
  const ticket=++loadingFile;rangeWorker?.close();rangeWorker=null;rangeTask=null;rangeResult=null;rangeFailed=false;halt();client?.close();client=null; file=selected;info=null;clip=null;analyzer=null;parked=0;selection=null;
  looping=false; refreshSettings(); $('filename').textContent=file.name;message('音源を確認中…','Opening audio…');
  try{
    const next=await makeClient(); if(ticket!==loadingFile){next.close();return;} client=next;
    const meta=await client.call('open',{file}); if(ticket!==loadingFile)return; info=meta;
    $('seek').max=info.duration; $('from').value=0; $('to').value=info.duration.toFixed(3);
    refreshSettings();
    const autoplay=audio?.state==='running';
    await seekTo(0,autoplay);
    if(!autoplay && ticket===loadingFile && !playing && clip)
      message('「再生」を押すと試聴できます。','Press Play to start the preview.');
  }catch(e){
    if(ticket===loadingFile){
      client?.close();client=null;file=null;info=null;
      transportState();show(0);message(errorText(e));
    }
  }
}
$('source').onclick=()=>{resumeAudio().catch(()=>{});};
$('source').onchange=e=>{
  const selected=e.target.files[0];
  e.target.value='';
  openSource(selected);
};
const dropArea=$('dropArea');
dropArea.ondragover=e=>{
  if(!e.dataTransfer.types.includes('Files'))return;
  e.preventDefault();
  e.dataTransfer.dropEffect=busyExport?'none':'copy';
  dropArea.classList.toggle('drag-over',!busyExport);
};
dropArea.ondragleave=e=>{
  if(!dropArea.contains(e.relatedTarget))dropArea.classList.remove('drag-over');
};
dropArea.ondrop=e=>{
  e.preventDefault();
  dropArea.classList.remove('drag-over');
  openSource(e.dataTransfer.files[0]);
};
$('play').onclick=()=>{if(playing){const p=halt();seekTo(p);}else seekTo(parked,true);};
$('seek').oninput=()=>{selection=Number($('seek').value);$('clock').textContent=clock(selection)+' / '+clock(info.duration);};
$('seek').onchange=()=>{const t=Number($('seek').value);selection=null;seekTo(t,playing);};
function validLoop(){
  const a=$('from').valueAsNumber, b=$('to').valueAsNumber;
  if(a>=0 && b-a>=.05 && b<=info.duration+.001)return true;
  message('曲の範囲内で、開始と終了を0.05秒以上離してください。','Choose a loop of at least 0.05 s within the track.');
  return false;
}
$('loop').onclick=()=>{
  if(!info || (!looping && !validLoop()))return;
  looping=!looping;transportState();if(playing)seekTo(current(),true);
};
for(const id of ['from','to']) $(id).onchange=()=>{
  if(!info||!looping)return;
  if(!validLoop()){looping=false;transportState();}
  if(playing)seekTo(current(),true);
};
function refreshSettings() {
  const old=style, placed=$('size').value==='full';
  // Retain usable placement settings when switching away from an unfinished canvas edit.
  if(!placed && !validCanvas()){
    for(const id of ['canvasWidth','canvasHeight'])if(!$(id).validity.valid)$(id).value=old[id];
  }
  $('canvasFields').disabled=!placed;
  $('canvasHint').hidden=placed;
  if($('freqMode').value==='auto' && !validManualRange()){
    $('minHz').value=old.minHz; $('maxHz').value=old.maxHz;
  }
  style=settings(old);
  const valid=validDimensions();
  for(const id of dimensionInputs)$(id).setAttribute('aria-invalid',String(!$(id).validity.valid));
  $('sizeError').hidden=validRectangle();
  $('canvasError').hidden=!placed||validCanvas();
  $('fixSize').hidden=valid;
  sizePresets.forEach(p=>p.sync());
  const w=placed?style.canvasWidth:style.rectW, h=placed?style.canvasHeight:style.rectH;
  $('paddingNote').hidden=!valid||(w%2===0 && h%2===0);
  transportState();updatePeakControls();updateColorControls();updateMarginLabel();
  $('legacyBoostCurve').hidden=style.boostCurve!=='legacy';
  $('relativeControls').hidden=style.motionMode!=='relative';
  const customMotion=style.responseSpeed==='custom';
  $('quickMotionHint').hidden=!customMotion;
  if(customMotion!==(old.responseSpeed==='custom'))$('motionNumbers').open=customMotion;
  startRangeScan();updateFrequencyHint();updateBandCountHint();
  for(const id of ['width','opacity','gamma','attack','release','pulse',...responseInputs])updateReadout(id);
  const curveChanged=style.boost>0 && old.boostCurve!==style.boostCurve;
  const bandsChanged=Math.max(old.bars,old.analysisBands)!==Math.max(style.bars,style.analysisBands);
  const pulseSpeedChanged=style.pulse>0 && old.pulseSpeed!==style.pulseSpeed;
  const relativeChanged=style.motionMode==='relative' && relativeInputs.some(id=>old[id]!==style[id]);
  if(curveChanged || bandsChanged || pulseSpeedChanged || relativeChanged ||
    ['fps','fft','bars','motionMode','minHz','maxHz','pulse','gain','boost','attack','release','hold','decay'].some(id=>old[id]!==style[id])) {
    analyzer=null;
    demo?.resetAnalysis();
  }
  if(ctx.canvas.width!==style.canvasW)ctx.canvas.width=style.canvasW;
  if(ctx.canvas.height!==style.canvasH)ctx.canvas.height=style.canvasH;
  $('resolution').textContent=style.canvasW+' × '+style.canvasH;
  show(current());
}
function syncQuickMotion(changedId) {
  const choiceChanged=motionChoiceIds.includes(changedId);
  if(choiceChanged){
    for(const id of motionChoiceIds)if($(id).value==='custom')$(id).value='standard';
  }else if($('responseSpeed').value==='custom')return;

  const values=panelValues(), profile=quickMotionSettings(values);
  if(choiceChanged || changedId==='bars' || changedId==='fps'){
    for(const [key,value] of Object.entries(profile))$(key).value=value;
  }else if(Object.hasOwn(profile,changedId) && profile[changedId]!==values[changedId]){
    for(const id of motionChoiceIds)$(id).value='custom';
  }
}
document.addEventListener('input',e=>{
  if(!e.target.closest('[data-settings]') || !e.target.matches('input,select'))return;
  syncQuickMotion(e.target.id);
  refreshSettings();presets.markEdited();
  const group=preferenceGroups.find(ids=>ids.includes(e.target.id));
  if(group)syncPreferenceGroup(group,false);
});

let exportClient=null, discardRequested=false;
function spectrumOutputStem(filename,s) {
  const dot=filename.lastIndexOf('.');
  const track=dot>0 && dot<filename.length-1?filename.slice(0,dot):filename;
  let stem=track+'_spectrum_'+s.rectW+'x'+s.rectH+'_'+s.bars+'bars_bw'+Math.round(s.width*100)+'_r'+s.radius;
  if(s.led)stem+='_digital'+s.ledSegments+'g'+s.ledGap;
  if(s.size==='full')stem+='_canvas'+s.canvasWidth+'x'+s.canvasHeight;
  const opacity=Math.round(s.opacity*100);
  if(opacity!==100)stem+='_opacity'+opacity;
  return stem;
}
// Browsers cannot inspect Downloads. Number the group before adding the matte/PNG suffix.
const exportCounts=new Map();
async function reserveOutputStem(stem) {
  const key='spectrum-overlay.download.'+stem.normalize('NFC').toLowerCase();
  function reserve() {
    let count=exportCounts.get(key)??0;
    try {
      const stored=Number(localStorage.getItem(key));
      if(Number.isSafeInteger(stored))count=Math.max(count,stored);
      localStorage.setItem(key,String(count+1));
    }catch {} // In restricted storage, keep numbering within this tab.
    exportCounts.set(key,count+1);
    return count?stem+' ('+count+')':stem;
  }
  if(navigator.locks){
    try{return await navigator.locks.request(key,reserve);}catch {}
  }
  return reserve();
}
async function publishDownloads(stem,files) {
  if(!files.length)return [];
  const sharedStem=await reserveOutputStem(stem);
  const list=$('downloads');
  const old=[...list.children];
  const links=files.map(({suffix,blob})=>{
    const link=document.createElement('a');
    const name=sharedStem+suffix;
    link.download=name;link.href=URL.createObjectURL(blob);link.textContent='↓ '+name;
    return link;
  });
  list.replaceChildren(...links);
  for(const link of links)link.click();
  for(const link of old)URL.revokeObjectURL(link.href);
  return links.map(link=>link.download);
}
$('export').onclick=async()=>{
  if($('export').disabled)return;
  const snapshot={...style}, source=file, duration=info.duration, completed=[];
  busyExport=true;discardRequested=false;transportState();$('source').disabled=true;
  let storage, result, failure;
  try {
    halt();message('一時停止','Paused');$('progress').textContent=tr('生成中…','Rendering…');
    storage=await createDownloadStore(snapshot.pair?2:1);
    exportClient=await makeClient(async(m,worker)=>{
      if(m.kind==='disk') {
        let error;
        try { if(m.action==='write')await storage.write(m.index,m.data); }
        catch(e){error=e.name+': '+e.message;}
        worker.postMessage({kind:'ack',ticket:m.ticket,error});
      } else if(m.kind==='saved') completed.push(m.index);
      else if(m.kind==='progress') $('progress').textContent=Math.min(99,Math.floor(m.frame/(duration*snapshot.fps)*100))+'% · '+clock(m.frame/snapshot.fps)+' · '+(m.bytes/1048576).toFixed(1)+' MiB';
    });
    $('actions').hidden=false;$('partial').disabled=$('discard').disabled=false;
    result=await exportClient.call('export',{file:source,settings:snapshot});
  }catch(e){
    failure=e;
  }
  $('actions').hidden=true;
  exportClient?.close();exportClient=null;
  const files=[];
  try {
    if(!discardRequested)for(const i of completed)files.push({suffix:i===0?'.mp4':'_matte_dark.mp4',blob:await storage.file(i)});
  }catch(e){failure??=e;}
  if(snapshot.whitePng && result && !result.partial && !discardRequested){
    try{
      const white=new OffscreenCanvas(snapshot.canvasW,snapshot.canvasH), brush=white.getContext('2d',{alpha:false});
      brush.fillStyle='#fff';brush.fillRect(0,0,white.width,white.height);
      files.push({suffix:'_white.png',blob:await white.convertToBlob({type:'image/png'})});
    }catch(e){failure??=e;}
  }
  let names=[];
  try {names=await publishDownloads(spectrumOutputStem(source.name,snapshot),files);}catch(e){failure??=e;}
  try {await storage?.dispose();}catch(e){failure??=e;}
  if(discardRequested)$('progress').textContent=tr('破棄しました','Discarded');
  else if(failure){
    const text=/quota/i.test(failure.name+' '+failure.message)
      ?tr('一時保存用の空き容量が不足しています。','Insufficient temporary storage space.')
      :errorText(failure);
    $('progress').textContent=text+(names.length?' · '+tr('生成済み ','Ready ')+names.join(' / '):'');
  } else {
    $('progress').textContent=(result.partial?tr('途中まで生成','Partial export ready'):tr('生成完了','Export ready'))+
      ' · '+result.frames.toLocaleString()+' frames · '+tr('ダウンロードを要求しました','Download requested');
  }
  busyExport=false;$('source').disabled=false;transportState();
};
for(const [id,mode] of [['partial','keep'],['discard','discard']]) $(id).onclick=()=>{
  exportClient?.post({kind:'stop',mode});$(id).disabled=true;
  if(mode==='discard'){discardRequested=true;$('partial').disabled=true;}
};
const sizePresets=[
  setupSizePresets('rect',['768x128','800x240','1280x200'],tr),
  setupSizePresets('canvas',['1920x1080','1080x1920','1280x720','720x1280'],tr)
];
const presets=setupPresets(panelValues,refreshSettings,tr);
translate('ja');refreshSettings();updateVolume();tick();
