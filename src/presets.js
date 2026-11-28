'use strict';

// The factory looks are tuned for a 768 × 128 strip at 30 fps.
const standardMotion = {
  responseSpeed:'standard', bounceStrength:'standard', sensitivityLevel:'standard',
  motionDetail:'standard', heightContrast:'standard'
};
const factoryPresets = [
  {id:'mint', ja:'スタジオ・ミント', en:'Studio Mint', motion:{}, values:{bars:64,radius:0}},
  {id:'amber', ja:'アンバーLED', en:'Amber LED',
    motion:{responseSpeed:'fast', heightContrast:'high'}, values:{
    bars:64, mode:'led', width:.82, radius:0, ledSegments:12, ledGap:2, gradientEnd:'area',
    low:'#d86b23', high:'#ffdf79', hold:.30, decay:.55, peakSegments:1
  }},
  {id:'glacier', ja:'氷河ミラー', en:'Glacier Mirror',
    motion:{responseSpeed:'slow', bounceStrength:'subtle', motionDetail:'smooth', heightContrast:'flat'}, values:{
    bars:96, dual:true, colorMode:'band', low:'#6c9bff', high:'#a7ffe2',
    width:.64, radius:2, peakMode:'off'
  }},
  {id:'sunset', ja:'夕映えスクロール', en:'Sunset Scroll',
    motion:{bounceStrength:'large', motionDetail:'smooth'}, values:{
    bars:96, colorMode:'loop_band', low:'#ffbd68', high:'#e86ca6', scrollMode:'left',
    scrollStep:4, width:.78, radius:0, hold:.10, decay:.25, boostCurve:'legacy'
  }},
  {id:'silver', ja:'銀糸', en:'Silver Filaments',
    motion:{responseSpeed:'slow', bounceStrength:'subtle', sensitivityLevel:'low', motionDetail:'detailed', heightContrast:'high'}, values:{
    bars:128, width:.44, radius:1, low:'#a7b7cf', high:'#f4f7ff', peakMode:'off',
    boostCurve:'legacy'
  }},
  {id:'neon', ja:'ネオンLEDミラー', en:'Neon LED Mirror',
    motion:{responseSpeed:'fast', bounceStrength:'large', sensitivityLevel:'high', motionDetail:'detailed', heightContrast:'high'}, values:{
    bars:128, mode:'led', dual:true, colorMode:'loop_band', low:'#36e0d4', high:'#b48aff',
    width:.72, radius:0, ledSegments:8, ledGap:1, scrollMode:'right', scrollStep:6,
    hold:.20, decay:.35, boostCurve:'legacy'
  }}
];

function setupPresets(readValues, refreshSettings, tr) {
  function spectrumValues(){
    return Object.fromEntries(Object.entries(readValues()).filter(([key])=>!browserSettingIds.has(key)));
  }
  const defaults=spectrumValues();
  const prefix='spectrum-overlay.preset.v1.';
  const select=document.getElementById('preset'), dialog=document.getElementById('presetDialog');
  const nameInput=document.getElementById('presetName'), error=document.getElementById('presetError');
  const users=new Map();
  let origin='factory:'+factoryPresets[0].id;

  function savedValues(raw) {
    const record=JSON.parse(raw);
    if(!record || typeof record!=='object' || Array.isArray(record) || !Object.hasOwn(record,'bars'))return null;
    if(!Object.hasOwn(record,'motionMode'))record.motionMode='fixed';
    if(!Object.hasOwn(record,'gradientEnd') && record.mode==='led')record.gradientEnd='area';
    if(!Object.hasOwn(record,'boostCurve') && record.boost>0)record.boostCurve='legacy';
    if(!Object.hasOwn(record,'peakMode') && Object.hasOwn(record,'peak')){
      if(typeof record.peak!=='boolean')return null;
      record.peakMode=record.peak?'marker':'off';
    }
    const values={...defaults};
    for(const [key,initial] of Object.entries(defaults)) {
      if(!Object.hasOwn(record,key))continue;
      const value=record[key], input=document.getElementById(key);
      if(typeof value!==typeof initial)return null;
      if(input.type==='number' && input.step==='1' && !Number.isInteger(value))return null;
      if(typeof value==='number' && (!Number.isFinite(value) || (input.min && value<+input.min) || (input.max && value>+input.max)))return null;
      if(input.options && !Array.from(input.options).some(option=>option.value===String(value)))return null;
      if(input.type==='color' && !/^#[0-9a-f]{6}$/i.test(value))return null;
      values[key]=value;
    }
    return values.gateMinDb<values.gateMaxDb?values:null;
  }
  function loadUsers() {
    users.clear();
    try {
      for(const key of Object.keys(localStorage)) {
        if(!key.startsWith(prefix))continue;
        const name=key.slice(prefix.length);
        try {
          const values=savedValues(localStorage.getItem(key));
          if(name && values)users.set(name,values);
        } catch { /* Other presets remain available if one record is damaged. */ }
      }
    } catch { /* Factory looks also work when browser storage is unavailable. */ }
  }
  function valuesFor(id) {
    const factory=factoryPresets.find(p=>'factory:'+p.id===id);
    const saved=id.startsWith('user:')?users.get(id.slice(5)):null;
    if(!factory && !saved)return null;
    const values=factory?{...defaults,...factory.values,...standardMotion,...factory.motion}:{...saved};
    const profile=quickMotionSettings({...values,fps:Number(document.getElementById('fps').value)});
    if(profile)Object.assign(values,profile);
    else for(const key of motionChoiceIds)values[key]='custom';
    return values;
  }
  function markEdited() {
    const actual=readValues(), expected=valuesFor(origin);
    const matches=expected && Object.entries(expected).every(([key,value])=>actual[key]===value);
    select.value=matches?origin:'custom';
    document.getElementById('deletePreset').disabled=!select.value.startsWith('user:');
  }
  function refreshLabels() {
    const custom=new Option(tr('カスタム','Custom'),'custom');
    custom.disabled=true;
    const group=document.createElement('optgroup');
    group.label=tr('標準プリセット','Factory presets');
    for(const p of factoryPresets) group.append(new Option(tr(p.ja,p.en)+' · '+p.values.bars,'factory:'+p.id));
    select.replaceChildren(custom,group);
    if(users.size) {
      const saved=document.createElement('optgroup');
      saved.label=tr('マイプリセット','My presets');
      for(const name of Array.from(users.keys()).sort((a,b)=>a.localeCompare(b)))
        saved.append(new Option(name,'user:'+name));
      select.append(saved);
    }
    markEdited();
  }
  function writeValues(values) {
    for(const [key,value] of Object.entries(values)) {
      const input=document.getElementById(key);
      if(input.type==='checkbox')input.checked=value;
      else input.value=value;
    }
  }
  select.onchange=()=>{
    const values=valuesFor(select.value);
    if(!values)return;
    origin=select.value;
    writeValues(values);
    refreshSettings();markEdited();
  };
  document.getElementById('savePreset').onclick=()=>{
    nameInput.value=origin.startsWith('user:')?origin.slice(5):'';
    error.textContent='';dialog.showModal();nameInput.focus();nameInput.select();
  };
  document.getElementById('cancelPreset').onclick=()=>dialog.close();
  document.getElementById('presetForm').onsubmit=event=>{
    event.preventDefault();
    const name=nameInput.value.trim();
    if(!name){error.textContent=tr('名前を入力してください。','Enter a name.');nameInput.focus();return;}
    const values=spectrumValues();
    try {
      if(localStorage.getItem(prefix+name)!==null &&
        !confirm(tr('「'+name+'」を上書きしますか？','Overwrite “'+name+'”?')))return;
      localStorage.setItem(prefix+name,JSON.stringify(values));
    } catch {error.textContent=tr('ブラウザに保存できませんでした。','Could not save to browser storage.');return;}
    users.set(name,values);origin='user:'+name;refreshLabels();dialog.close();
  };
  document.getElementById('deletePreset').onclick=()=>{
    if(!select.value.startsWith('user:'))return;
    const name=select.value.slice(5);
    if(!confirm(tr('「'+name+'」を削除しますか？','Delete “'+name+'”?')))return;
    try {localStorage.removeItem(prefix+name);}
    catch {alert(tr('プリセットを削除できませんでした。','Could not delete this preset.'));return;}
    users.delete(name);origin='custom';refreshLabels();
  };
  window.addEventListener('storage',event=>{
    if(event.key!==null && !event.key.startsWith(prefix))return;
    loadUsers();refreshLabels();
  });
  loadUsers();
  writeValues(valuesFor(origin));
  return {refreshLabels,markEdited};
}
