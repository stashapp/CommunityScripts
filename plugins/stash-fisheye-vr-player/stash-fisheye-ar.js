/* Passthrough selection is independent of lens projection. */
(() => {
  'use strict';
  const names=tags=>(tags||[]).map(t=>String(t.name??t).trim().toUpperCase());
  const tagged=tags=>names(tags).some(t=>['VR','AR','ALPHA','CHROMA KEY'].includes(t));
  function plan(tags,settings={}){
    const t=names(tags),choice=settings.passthrough||'auto';
    if(!['auto','off','alpha','chroma'].includes(choice))throw Error('Unknown passthrough mode');
    const mode=choice==='auto'?(t.includes('ALPHA')?'alpha':t.includes('CHROMA KEY')?'chroma':'off'):choice;
    const hex=/^#[0-9a-f]{6}$/i.test(settings.keyColor||'')?settings.keyColor:'#2be640';
    const bound=(v,d,min,max)=>Number.isFinite(Number(v))?Math.max(min,Math.min(max,Number(v))):d;
    const colorRange=bound(settings.colorRange,35,0,100),falloff=bound(settings.falloff,25,0,100),opacity=bound(settings.layerOpacity,100,0,100);
    return {alphaView:settings.alphaView==='matte'?'matte':'normal',colorRange,falloff,opacity:opacity/100,matteRadius:falloff/25,
      keyMethod:'brightness-independent chroma direction with neutral protection',
      matteFilter:'cubic B-spline, independently unpacked taps',mode,sessionMode:mode==='off'?'immersive-vr':'immersive-ar',
      keyColor:[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255),keyHex:hex,
      threshold:colorRange/100,softness:Math.max(.001,falloff/100*.5),
      alphaPacking:mode==='alpha'?'DeoVR 40% six-piece corner matte (red channel)':null};
  }
  window.__sfvrpAR={plan,tagged};
})();
