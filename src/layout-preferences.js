'use strict';

const preferencePrefix='spectrum-overlay.settings.';
const preferenceGroups=[
  ['rectWidth','rectHeight'], ['canvasWidth','canvasHeight'], ['minHz','maxHz'],
  ...['sideMargin','bottomMargin','maxHeight','size','anchor','offsetX','offsetY',
    'fps','videoQuantizer','pair','whitePng','freqMode'].map(id=>[id])
];
const browserSettingIds=new Set(preferenceGroups.flat());

function validPreference(id,value){
  const el=document.getElementById(id);
  if(el.type==='checkbox')return typeof value==='boolean';
  if(el.options)return typeof value==='string' && Array.from(el.options).some(o=>o.value===value);
  return Number.isInteger(value) && value>=Number(el.min) && value<=Number(el.max);
}

function syncPreferenceGroup(ids,restore){
  const key=preferencePrefix+ids[0], fields=ids.map(id=>document.getElementById(id));
  try{
    const values=restore?JSON.parse(localStorage.getItem(key)):fields.map(el=>{
      if(el.type==='checkbox')return el.checked;
      return el.type==='number'?el.valueAsNumber:el.value;
    });
    if(!Array.isArray(values)||values.length!==ids.length||!ids.every((id,i)=>validPreference(id,values[i])))return;
    if(ids[0]==='minHz' && values[0]>=values[1])return;
    if(restore){
      fields.forEach((el,i)=>{if(el.type==='checkbox')el.checked=values[i];else el.value=values[i];});
    }else localStorage.setItem(key,JSON.stringify(values));
  }catch{ /* Settings remain usable when browser storage is unavailable. */ }
}

function setupSizePresets(kind,system,tr){
  const select=document.getElementById(kind+'Sizes'), add=document.getElementById(kind+'Add'), remove=document.getElementById(kind+'Remove');
  const width=document.getElementById(kind+'Width'), height=document.getElementById(kind+'Height');
  const prefix='spectrum-overlay.dimensions.'+kind+'.';
  const userSizes=new Set();
  function load(){
    userSizes.clear();
    try{
      for(const key of Object.keys(localStorage)){
        if(!key.startsWith(prefix))continue;
        const size=key.slice(prefix.length), [w,h]=size.split('x').map(Number);
        if(size===w+'x'+h && validPreference(width.id,w) && validPreference(height.id,h) && !system.includes(size))userSizes.add(size);
      }
    }catch{ /* The system sizes remain available. */ }
  }
  function sync(){
    const size=width.valueAsNumber+'x'+height.valueAsNumber;
    select.value=system.includes(size)||userSizes.has(size)?size:'custom';
    add.disabled=select.value!=='custom'||!validPreference(width.id,width.valueAsNumber)||!validPreference(height.id,height.valueAsNumber);
    remove.disabled=!userSizes.has(size);
  }
  function labels(){
    const custom=new Option(tr('任意サイズ','Custom size'),'custom');
    custom.disabled=true;select.replaceChildren(custom);
    for(const [label,sizes] of [[tr('標準サイズ','Built-in sizes'),system],[tr('登録したサイズ','Saved sizes'),Array.from(userSizes).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))]]){
      if(!sizes.length)continue;
      const group=document.createElement('optgroup');group.label=label;
      for(const size of sizes)group.append(new Option(size.replace('x',' × '),size));
      select.append(group);
    }
    sync();
  }
  select.oninput=()=>{
    const [w,h]=select.value.split('x');
    width.value=w;height.value=h;
    syncPreferenceGroup([width.id,height.id],false);
  };
  function change(addSize){
    const size=width.valueAsNumber+'x'+height.valueAsNumber;
    if(!addSize && !confirm(tr(size+' を登録サイズから削除しますか？','Remove '+size+' from saved sizes?')))return;
    try{
      if(addSize)localStorage.setItem(prefix+size,'1');
      else localStorage.removeItem(prefix+size);
    }catch{alert(tr('ブラウザに保存できませんでした。','Could not save to browser storage.'));return;}
    load();labels();
  }
  add.onclick=()=>change(true);remove.onclick=()=>change(false);
  window.addEventListener('storage',e=>{if(e.key===null||e.key.startsWith(prefix)){load();labels();}});
  load();labels();
  return {sync,labels};
}
