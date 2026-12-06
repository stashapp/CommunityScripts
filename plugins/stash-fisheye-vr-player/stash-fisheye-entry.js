/* Player control-bar entry. Capability detection, not device-name guessing. */

(() => {

  'use strict';

  window.__sfvrpEntry?.dispose();

  const awaitingStock=new WeakMap();
  let focusHost=null,entryFocus=null;
  function preparePageFocus(){
    // First entry must not leave focus on the player control that is disabled
    // while XR starts. Queue's Continue button already lives outside that player.
    const prior=document.activeElement;
    entryFocus={source:prior===button?'player control':prior?.closest?.('[data-sfvrp-queue-continue]')?'queue continue':'other',
      documentBefore:document.hasFocus?.()??null,fieldBefore:prior?.tagName||null};
    try{
      if(!focusHost){focusHost=document.createElement('div');focusHost.tabIndex=-1;focusHost.dataset.sfvrpEntryFocus='';
        focusHost.setAttribute('aria-label','Immersive playback');
        focusHost.style.cssText='position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';}
      const parent=document.fullscreenElement||document.body;
      if(focusHost.parentNode!==parent)parent.appendChild(focusHost);
      focusHost.focus({preventScroll:true});
      entryFocus.targetFocused=document.activeElement===focusHost;
      entryFocus.documentAfter=document.hasFocus?.()??null;
      entryFocus.connected=focusHost.isConnected;
    }catch(_){entryFocus.error='Page focus preparation failed';}
    // No awaits, keyboard launch, or focus retry: preserve requestSession activation.
  }
  let disposed=false,supported=false,arSupported=false,button,settingsButton,panel,host,lastError='';

  const choices=['180 LR','190 LR','190 LR RF52','200 LR','220 LR MKX220','220 LR VRCA220','360 TB'];

  const savedKey='sfvrp-compositor-preferences';

  let prefs={quality:'compact',lensProfile:'sample-aligned-190',blackRim:true,autoContinue:false};

  try{const p=JSON.parse(localStorage.getItem(savedKey)||'null');if(p&&[2048,3072,4096,'compact','auto'].includes(p.quality)&&['sample-aligned-190','centered-190','raw-canon'].includes(p.lensProfile))prefs=p;}catch(_){}

  if(prefs.defaultsVersion!==27){prefs.quality='compact';prefs.blackRim=true;prefs.defaultsVersion=27;}

  if(prefs.vignetteDefaultsVersion!==55){prefs.desktopVignette=true;prefs.immersiveVignette=false;prefs.vignetteDefaultsVersion=55;}

  function remember(){try{localStorage.setItem(savedKey,JSON.stringify(prefs));}catch(_){}}

  const runtime=()=>window.__stashFisheyeVRPRuntime,engine=()=>window.__stashFisheyeXR;

  let qualitySelect,lensSelect,rim,status,arSelect,keyInput,thresholdInput,softnessInput,opacityInput,alphaViewSelect,controllerSelect,maskSelect,advanced,help,alignment,desktopZoom,immersiveZoom;

  function remove(){window.__sfvrpQueueHandoff?.hide?.();button?.remove();settingsButton?.remove();panel?.remove();button=settingsButton=panel=host=null;}

  function create(root){

    host=root;

    const control=(text,title)=>{const b=document.createElement('button');b.type='button';b.className='vjs-control vjs-button';b.style.cssText='width:3em;min-width:3em;max-width:3em;flex:0 0 3em;margin:0;padding:0;display:flex;align-items:center;justify-content:center';b.textContent=text;b.title=title;b.setAttribute('aria-label',title);root.insertBefore(b,root.querySelector('.vjs-fullscreen-control'));return b;};

    button=control('','Enter immersive');

    const headset='<svg viewBox="0 0 32 24" width="25" height="20" aria-hidden="true"><path d="M5 4h22a3 3 0 013 3v10a3 3 0 01-3 3h-6l-5-4-5 4H5a3 3 0 01-3-3V7a3 3 0 013-3z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="11" r="3" fill="currentColor"/><circle cx="23" cy="11" r="3" fill="currentColor"/></svg>';button.innerHTML=headset;button.dataset.icon=headset;settingsButton=control('⚙','SFVRP settings and diagnostics');

    panel=document.createElement('div');panel.hidden=true;panel.style.cssText='position:absolute;bottom:48px;right:12px;z-index:10000;background:#eff4f7;color:#252b2e;padding:14px;border-radius:12px;max-width:90%;font:14px Arial;display:flex;flex-direction:column;gap:8px';

    // Explicit display switching avoids host CSS overriding the hidden attribute.

    panel.style.display='none';root.parentElement.appendChild(panel);

    const select=(label,values,change)=>{const row=document.createElement('label');row.textContent=label+' ';const s=document.createElement('select');s.setAttribute('aria-label',label);for(const [value,text] of values){const o=document.createElement('option');o.value=String(value);o.textContent=text;s.appendChild(o);}row.appendChild(s);panel.appendChild(row);s.onchange=change;return s;};


    desktopZoom=select('Desktop zoom type',[['radial','Radial angular'],['spherical','Spherical'],['perspective','Perspective (FOV)']],()=>{prefs.desktopZoomType=desktopZoom.value;remember();window.__sfvrpDesktopZoom?.setMode(desktopZoom.value);});desktopZoom.value=['radial','spherical','perspective'].includes(prefs.desktopZoomType)?prefs.desktopZoomType:'radial';desktopZoom.title='Changing type resets desktop zoom to 1×. Immersive zoom is independent.';
    immersiveZoom=select('Immersive zoom type',[['spherical','Spherical'],['radial','Radial angular']],()=>{const native=['180 LR','360 TB'].includes(runtime()?.xrSnapshot?.()?.type);prefs[native?'immersiveNativeZoomType':'immersiveFisheyeZoomType']=immersiveZoom.value;remember();});
    alignment=select('Pointer–laser alignment fix',[[true,'On'],[false,'Off']],()=>{prefs.pointerAlignmentFix=alignment.value==='true';remember();});alignment.value=String(prefs.pointerAlignmentFix!==false);alignment.title='Applies on next immersive entry. Turn off if the correction causes misalignment on your device.';
    controllerSelect=select('Controller',[['right','Right (A)'],['left','Left (X)']],()=>{prefs.controllerHand=controllerSelect.value;remember();});controllerSelect.value=prefs.controllerHand==='left'?'left':'right';
    maskSelect=select('Vignette',[[true,'On'],[false,'Off']],()=>{const value=maskSelect.value==='true';if(supported||arSupported)prefs.immersiveVignette=value;else{prefs.desktopVignette=value;runtime()?.setShoulderProtection?.(value);}remember();});maskSelect.value=String((supported||arSupported)?!!prefs.immersiveVignette:prefs.desktopVignette!==false);runtime()?.setShoulderProtection?.(prefs.desktopVignette!==false);
    help=document.createElement('details');const summary=document.createElement('summary');summary.textContent='Controls';help.appendChild(summary);const guide=document.createElement('div');guide.textContent='Selected controller: trigger opens the timeline, selects buttons and drags scrollbars. Click outside to hide. A (right) / X (left) toggles playback. Timeline hidden: thumbstick left/right seeks 10 seconds; up/down zooms; press stick to reset zoom. Timeline visible: up/down scrolls lists. B (right) / Y (left), or the fullscreen button, exits immersive mode. Use the page entry button to enter. Grip is not required.';help.appendChild(guide);panel.appendChild(help);
    qualitySelect=select('Fisheye quality',[['compact','Source'],[4096,'High'],[3072,'Medium'],[2048,'Low'],['auto','Auto']],()=>{prefs.quality=['auto','compact'].includes(qualitySelect.value)?qualitySelect.value:Number(qualitySelect.value);remember();});

    qualitySelect.value=String(prefs.quality);

    lensSelect=select('RF52 lens', [['sample-aligned-190','Sample-aligned 190°'],['centered-190','Processed centred 190°'],['raw-canon','Raw Canon']],()=>{prefs.lensProfile=lensSelect.value;remember();});lensSelect.value=prefs.lensProfile;

    rim=select('Compact boundary',[[true,'Boundary seam cover'],[false,'Original']],()=>{prefs.blackRim=rim.value==='true';remember();});rim.value=String(!!prefs.blackRim);

    arSelect=select('Passthrough',[['auto','Auto'],['alpha','Alpha'],['chroma','Chroma Key'],['off','Off']],()=>{prefs.passthrough=arSelect.value;remember();tick();});arSelect.value=prefs.passthrough||'auto';

    alphaViewSelect=select('Alpha edge check',[['normal','Normal playback'],['matte','Show mask (diagnostic)']],()=>{prefs.alphaView=alphaViewSelect.value;remember();});alphaViewSelect.value=prefs.alphaView||'normal';
    advanced=document.createElement('details');const advancedTitle=document.createElement('summary');advancedTitle.textContent='Advanced diagnostics';advanced.appendChild(advancedTitle);advanced.appendChild(alphaViewSelect.parentElement);panel.appendChild(advanced);
    const input=(label,type,value,key,min,max,step)=>{const row=document.createElement('label');row.textContent=label+' ';const i=document.createElement('input');i.type=type;i.value=value;i.setAttribute('aria-label',label);if(min!==undefined){i.min=min;i.max=max;i.step=step;}const out=document.createElement('output');out.textContent=type==='range'?String(value):'';i.oninput=i.onchange=()=>{prefs[key]=['number','range'].includes(type)?Number(i.value):i.value;out.textContent=type==='range'?i.value:'';remember();};row.append(i,out);panel.appendChild(row);return i;};

    keyInput=input('Key color','color',prefs.keyColor||'#2be640','keyColor');

    thresholdInput=input('Color Range','range',prefs.colorRange??35,'colorRange',0,100,1);

    opacityInput=input('Layer Opacity','range',prefs.layerOpacity??100,'layerOpacity',0,100,1);
    softnessInput=input('Fall off','range',prefs.falloff??25,'falloff',0,100,1);
    thresholdInput.title='Higher values remove a wider range of hues around the key color.';
    opacityInput.title='Opacity of the entire foreground; 100 is fully opaque.';
    softnessInput.title='Chroma Key: softens the key transition. Alpha: smooths the packed matte edge; 0 disables smoothing.';

    const auto=select('Open next scene when playback ends',[[false,'Off'],[true,'On']],()=>{prefs.autoContinue=auto.value==='true';remember();});auto.value=String(!!prefs.autoContinue);

    const download=document.createElement('button');download.type='button';download.textContent='Download diagnostics';download.onclick=()=>engine()?.download();panel.prepend(download);download.style.cssText='font-weight:bold;padding:8px';

    status=document.createElement('div');panel.appendChild(status);status.hidden=true;
    const setup=document.createElement('details'),setupTitle=document.createElement('summary'),setupText=document.createElement('div');
    setupTitle.textContent='Setup requirements';setupText.textContent='Use Stash with a VR tag and the appropriate projection tags. VR Quality Tags is recommended for automatic tagging; manual tags also work. Headset playback requires HTTPS trusted by the headset and WebXR Layers support. Passthrough also requires immersive AR support. Video codecs and resolutions must be supported by the device. Keep only one SFVRP version enabled.';
    setup.append(setupTitle,setupText);panel.append(setup);
    // Always finish the settings list with Controller, then Controls.
    panel.append(controllerSelect.parentElement,help);

    settingsButton.onclick=()=>{panel.hidden=!panel.hidden;panel.style.display=panel.hidden?'none':'flex';};

    button.onclick=()=>{preparePageFocus();panel.hidden=true;panel.style.display='none';void window.__sfvrpQueueHandoff.enter(resume=>engine()?.enter({...prefs,queueResume:resume,shoulderProtection:!!prefs.immersiveVignette,quality:qualitySelect.value==='compact'?'compact':qualitySelect.value==='auto'?'auto':Number(qualitySelect.value)||4096}));};

  }

  function tick(){

    if(disposed)return;

    runtime()?.prepareXRScene?.()?.catch?.(()=>{});

    const s=runtime()?.xrSnapshot?.();

    const tagged=s?.tagStatus==='ready'&&window.__sfvrpAR.tagged(s.tags);

    const root=s?.player?.el?.()?.querySelector?.('.vjs-control-bar');

    if(!tagged||!root){remove();return;}

    if(host!==root||!button?.isConnected){if(!root.querySelector('.vjs-autostart-button')){if(!awaitingStock.has(root))awaitingStock.set(root,performance.now());if(performance.now()-awaitingStock.get(root)<1500)return;}remove();create(root);}

    const report=engine()?.diagnostics(),busy=!!report?.ui?.busy||!!report?.active;

    const ar=window.__sfvrpAR.plan(s.tags,prefs),wantsAR=ar.mode!=='off';

    window.__sfvrpQueueHandoff?.update(button,s,busy);
    const xrAvailable=supported||arSupported;help.hidden=!xrAvailable;
    button.style.display=xrAvailable?'flex':'none';
    for(const el of [qualitySelect,lensSelect,rim,arSelect,controllerSelect,alignment])el.parentElement.hidden=!xrAvailable;
    controllerSelect.disabled=busy;desktopZoom.parentElement.hidden=xrAvailable||busy;immersiveZoom.parentElement.hidden=!xrAvailable;immersiveZoom.disabled=busy;const nativeZoomScene=['180 LR','360 TB'].includes(s.type);immersiveZoom.value=prefs[nativeZoomScene?'immersiveNativeZoomType':'immersiveFisheyeZoomType']||(nativeZoomScene?'spherical':'radial');immersiveZoom.querySelector('option[value=radial]').textContent=nativeZoomScene?'Radial angular (experimental)':'Radial angular';immersiveZoom.querySelector('option[value=spherical]').textContent=nativeZoomScene?'Spherical':'Spherical (experimental)';immersiveZoom.title='Saved separately for native and fisheye scenes. Applies on next immersive entry; changing scenes uses that projection family’s saved choice.';
    maskSelect.parentElement.hidden=s.type!=='190 LR RF52';maskSelect.disabled=busy;maskSelect.value=String(xrAvailable?!!prefs.immersiveVignette:prefs.desktopVignette!==false);

    arSelect.disabled=busy;alphaViewSelect.disabled=busy;alphaViewSelect.parentElement.hidden=!xrAvailable||ar.mode!=='alpha';advanced.hidden=!xrAvailable||ar.mode!=='alpha';

    for(const el of [keyInput,thresholdInput]){el.parentElement.hidden=!xrAvailable||ar.mode!=='chroma';el.disabled=busy;}
    for(const el of [opacityInput,softnessInput]){el.parentElement.hidden=!xrAvailable||ar.mode==='off';el.disabled=busy;}



    const rf52=s.type==='190 LR RF52',native=['180 LR','360 TB'].includes(s.type),compactOption=qualitySelect.querySelector('option[value="compact"]');

    let sourceAvailable=true;

    if(!native&&s.video?.videoWidth>0&&window.__sfvrpRF52Layer){try{const cfg=runtime()?.custom?.[s.type];window.__sfvrpRF52Layer.qualityPlan(s.video.videoWidth,s.video.videoHeight,'compact',cfg?.mode==='generic'?cfg.fov:undefined);}catch(_){sourceAvailable=false;}}

    if(compactOption){compactOption.hidden=!sourceAvailable;compactOption.disabled=!sourceAvailable;}

    qualitySelect.parentElement.hidden=native||!xrAvailable;rim.parentElement.hidden=native||!xrAvailable||prefs.quality!=='compact';rim.disabled=busy;

    qualitySelect.value=String(prefs.quality==='compact'&&!sourceAvailable?4096:prefs.quality);

    for(const el of [qualitySelect,lensSelect])el.disabled=busy;

    button.disabled=busy||(wantsAR?!arSupported:!supported)||!choices.includes(s.type)||!s.video||report?.ui?.reentryDelayMs>0;

    if(button.innerHTML!==button.dataset.icon)button.innerHTML=button.dataset.icon;button.title=busy?'Immersive session active':(wantsAR?'Enter passthrough':'Enter immersive');button.setAttribute('aria-label',button.title);lensSelect.parentElement.hidden=s.type!=='190 LR RF52'||!xrAvailable;

    window.__sfvrpQueueHandoff?.update(button,s,busy);
    status.textContent=report?.error||'';status.hidden=!report?.error;
    if(report?.error&&report.error!==lastError){panel.hidden=false;panel.style.display='flex';}

    lastError=report?.error||'';

  }

  if(window.isSecureContext&&navigator.xr&&typeof XRWebGLBinding==='function'&&typeof XRMediaBinding==='function'){

    navigator.xr.isSessionSupported('immersive-ar').then(ok=>{arSupported=ok;tick();}).catch(()=>{});

    navigator.xr.isSessionSupported('immersive-vr').then(ok=>{supported=ok;tick();}).catch(()=>{});

  }

  const timer=setInterval(tick,1000);window.__sfvrpEntry={focusDiagnostics:()=>entryFocus?{...entryFocus}:null,setAutoContinue(value){prefs.autoContinue=!!value;remember();},setShoulderProtection(enabled){prefs.immersiveVignette=!!enabled;if(maskSelect&&(supported||arSupported))maskSelect.value=String(!!enabled);remember();},dispose(){disposed=true;clearInterval(timer);remove();focusHost?.remove();focusHost=null;}};

})();

