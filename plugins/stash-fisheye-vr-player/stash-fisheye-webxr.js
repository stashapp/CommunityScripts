/* SFVRP compositor prototype 1.0.0 — calibrated RF52 plus direct-media reference. */

(() => {

  'use strict';

  const KEY='__stashFisheyeXR', previous=window[KEY];

  let disposed=false, busy=false, active=null, last=null, panel=null, button, status, output, layoutSelect, sourceSelect;

  let layout='stereo-left-right', generation=0, sourceMode='detached', projection='rf52', projectionSelect;

  let qualityWidth=4096,qualitySelect;

  let lensProfile='sample-aligned-190',lensSelect;

  let eyeMode='original',maskMode='shared',eyeSelect,maskSelect;

  let nextEntryAt=0,pendingPageRestore=null;

  const ui={entryClicks:0,pointerDowns:0,entryAttempts:0,ignoredAttempts:0,lastEvent:'Loaded',loadedAt:new Date().toISOString()};

  const storageKey='sfvrp-compositor-last-report';

  let previousPageReport=null,lastLocalSave=-Infinity;

  try{previousPageReport=JSON.parse(window.sessionStorage?.getItem(storageKey)||'null');}catch(_){}

  if(!previousPageReport)try{

    const saved=JSON.parse(window.localStorage?.getItem(storageKey)||'null');

    if(saved?.savedAt && Date.now()-Date.parse(saved.savedAt)<86400000)previousPageReport=saved;

  }catch(_){}

  function persist(force=false){

    if(!last)return;

    const payload=JSON.stringify({...last,savedAt:new Date().toISOString(),ui:{...ui}});

    try{window.sessionStorage?.setItem(storageKey,payload);}catch(_){}

    if(force||!active||performance.now()-lastLocalSave>=2000){

      try{window.localStorage?.setItem(storageKey,payload);lastLocalSave=performance.now();}catch(_){}

    }

  }

  const timers=new Set();

  const later=(fn,ms)=>{const id=setTimeout(()=>{timers.delete(id);fn();},ms);timers.add(id);return id;};

  const cancel=id=>{clearTimeout(id);timers.delete(id);};

  const message=e=>String(e?.message || e).replace(/https?:\/\/\S+/g,'[URL omitted]');

  const videos=()=>Array.from(document.querySelectorAll('video')).filter(v=>v.isConnected && v.readyState>=1 && v.videoWidth>0 && v.videoHeight>0);

  function video(){const vs=videos();return vs.find(v=>!v.paused) || vs[0];}

  function quality(v){try {const q=v.getVideoPlaybackQuality?.();return q?{total:q.totalVideoFrames,dropped:q.droppedVideoFrames}:null;}catch(_){return null;}}

  function conflict(){return !!window.__sfvrpMediaProbe;}

  function snapshot(c){

    const q=quality(c.video), a=c.initialQuality;

    c.report.video={width:c.video.videoWidth,height:c.video.videoHeight,readyState:c.video.readyState,paused:c.video.paused,

      currentTime:c.video.currentTime,mediaTimeDelta:c.video.currentTime-c.initialTime,errorCode:c.video.error?.code || null,errorMessage:c.video.error?.message?message(c.video.error.message):null,

      framesDelta:q&&a&&q.total>=a.total?q.total-a.total:null,droppedDelta:q&&a&&q.dropped>=a.dropped?q.dropped-a.dropped:null};

    c.report.refreshRate=c.session.frameRate ?? null;

    let bufferedAhead=0;try{for(let i=0;i<c.video.buffered.length;i++)if(c.video.buffered.start(i)<=c.video.currentTime&&c.video.buffered.end(i)>=c.video.currentTime)bufferedAhead=c.video.buffered.end(i)-c.video.currentTime;}catch(_){}

    c.report.video.bufferedAheadSeconds=+bufferedAhead.toFixed(2);c.report.video.playbackRate=c.video.playbackRate;

    c.report.video.syncNote='Audio and video share one media element; browser does not expose measured speaker/display skew.';

    c.report.elapsedSeconds=+( (performance.now()-c.started)/1000 ).toFixed(2);

    c.report.layerCommitted=!!c.session.renderState.layers?.includes(c.layer);

    c.report.controls=c.controls?.diagnostics?.()||null;

    const bridge=window.__sfvrpSceneBridge;

    c.report.navigation={sceneBridgeAvailable:!!bridge?.current?.(),queueItems:bridge?.queue?.()?.length||0,markers:(c.markers||bridge?.markers?.()||[]).length,transitioning:!!c.transitioning,autoContinue:!!c.settings.autoContinue};

    return c.report;

  }

  function report(){

    const r=active?snapshot(active):last;persist();

    return {...(r || {version:'1.0.0',stage:'No entry attempt recorded on this page'}),

      ui:{...ui,busy,disposed,layout,sourceMode,projection,qualityWidth,eyeMode,maskMode,lensProfile,reentryDelayMs:Math.max(0,Math.ceil(nextEntryAt-performance.now())),visibility:document.visibilityState || 'unknown',

        secureContext:!!window.isSecureContext,xrAvailable:!!navigator.xr,mediaBindingAvailable:typeof XRMediaBinding==='function',normalSFVRPPresent:conflict()},

      pagePlaybackIntent:(()=>{try{const u=new URL(window.location.href);return {urlAutoplay:u.searchParams.get('autoplay')==='true',urlTimestampStartsPlayback:Number(u.searchParams.get('t'))>0};}catch(_){return null;}})(),
      desktopZoom:window.__sfvrpDesktopZoom?.diagnostics?.()||null,
      previousPageReport:!last?previousPageReport:null};

  }

  function consumeAutoplayURL(c){
    try{const u=new URL(window.location.href);let changed=false;
      if(u.searchParams.get('autoplay')==='true'){u.searchParams.delete('autoplay');changed=true;c.report.restoredAutoplayParameterCleared=true;}
      // Stash treats a positive URL timestamp as explicit play intent, even with Autoplay off.
      // The media element already holds the restored position; don't replay this command on reload.
      if(Number(u.searchParams.get('t'))>0){u.searchParams.delete('t');changed=true;c.report.restoredTimestampParameterCleared=true;}
      if(changed)window.history?.replaceState(window.history.state,'',u.href);
    }catch(_){}
  }

  function pageSourceValid(c){return c.original.currentSrc===(c.pageSource||c.source)||!!c.pageSuspended&&!c.original.currentSrc;}

  function suspendPage(c){

    const v=c.original;if(!v.removeAttribute||!v.load)return;

    c.pageSuspended=true;c.pageSources=Array.from(v.querySelectorAll?.('source')||[]).map(e=>[e,e.getAttribute('src')]);

    v.removeAttribute('src');for(const [e] of c.pageSources)e.removeAttribute('src');v.load();

    c.report.pageDecoderReleased=true;

  }

  function restoreSource(c){

    if(!c.pageSuspended)return;c.pageSuspended=false;

    for(const [e,src] of c.pageSources||[])if(src!=null)e.setAttribute('src',src);

    c.original.src=c.pageSource||c.source;c.original.load();

  }

  function restoreRate(video,rate){
    if(!Number.isFinite(rate)||rate<=0)return;
    video.playbackRate=rate;
    const snapshot=window.__stashFisheyeVRPRuntime?.xrSnapshot?.();
    if(snapshot?.video===video)snapshot.player?.playbackRate?.(rate);
  }

  function cancelPageRestore(){pendingPageRestore?.cancel();}

  // A metadata callback can outlive both the scene and a later XR entry.
  function ownsPageVideo(c){
    if(c.entryGeneration!==generation||!c.original.isConnected)return false;
    const declared=c.original.getAttribute?.('src')||c.original.querySelector?.('source[src]')?.src;
    try{if(declared&&new URL(declared,window.location.href).href!==(c.pageSource||c.source))return false;}catch(_){return false;}
    const current=window.__stashFisheyeVRPRuntime?.xrSnapshot?.();
    return !!current&&current.video===c.original&&String(current.sceneId)===String(c.pageSceneId);
  }

  function restorePagePosition(c,state){
    cancelPageRestore();
    const v=c.original,expected=c.pageSource||c.source;
    const owned=()=>{
      if(!ownsPageVideo(c))return false;
      return !v.currentSrc||v.currentSrc===expected;
    };
    const seek=()=>{if(Number.isFinite(state.time))v.currentTime=state.time;restoreRate(v,state.rate);};
    if(!owned())return;
    if(v.readyState>=1){seek();return;}
    // Establish the default start position even if teardown prevents waiting
    // for metadata. Browsers can defer this assignment until metadata arrives.
    if(Number.isFinite(state.time))try{v.currentTime=state.time;}catch(_){}
    if(disposed)return;
    let timeout;
    const task={cancel(){
      for(const [name,fn] of events)v.removeEventListener(name,fn);
      cancel(timeout);if(pendingPageRestore===task)pendingPageRestore=null;
    }};
    const ready=()=>{
      if(pendingPageRestore!==task)return;
      const valid=owned()&&!disposed;task.cancel();
      if(valid)try{seek();}catch(e){c.report.restoreWarning=message(e);}
    };
    const sourceChanged=()=>{if(!owned())task.cancel();};
    const events=[['loadedmetadata',ready],['loadstart',sourceChanged],['emptied',sourceChanged],['error',()=>task.cancel()]];
    pendingPageRestore=task;for(const [name,fn] of events)v.addEventListener(name,fn);
    timeout=later(()=>task.cancel(),20000);
  }

  function releaseVideo(c){

    if(!c.detached || c.released)return;c.released=true;

    const state=c.videoPrepared?{time:c.video.currentTime,paused:c.video.paused,volume:c.video.volume,muted:c.video.muted,rate:c.video.playbackRate}:c.pageState;

    c.video.pause();c.video.removeAttribute('src');c.video.load();

    if(!c.skipRestore && state && ownsPageVideo(c) && pageSourceValid(c) && c.sceneId===c.pageSceneId){

      try{restoreSource(c);restorePagePosition(c,state);

        if(Number.isFinite(state.volume))c.original.volume=state.volume;c.original.muted=state.muted;restoreRate(c.original,state.rate);

        if(!state.paused)Promise.resolve(c.original.play()).catch(e=>{c.report.restoreWarning=message(e);});
        else c.original.pause();
        consumeAutoplayURL(c);

      }catch(e){c.report.restoreWarning=message(e);}

    }

  }

  async function prepareVideo(c){

    const v=c.video;

    const waitFor=async predicate=>{

      while(true){

        if(c.cleaned || c.stopping || disposed)throw new Error('Video preparation cancelled');

        if(v.error)throw new Error('Separate video load failed (media error '+v.error.code+'): '+message(v.error.message||'No decoder details supplied'));

        if(c.report.detachedPlayError)throw new Error(c.report.detachedPlayError);

        if(predicate())return;

        if(performance.now()-(c.prepareStarted||c.started)>20000)throw new Error('Separate video did not become ready within 20 seconds');

        await new Promise(r=>setTimeout(r,100));

      }

      if(c.cleaned || c.stopping || disposed)throw new Error('Video preparation cancelled');

    };

    await waitFor(()=>v.readyState>=1);

    if(c.initialTime>0)v.currentTime=c.initialTime;

    await waitFor(()=>v.readyState>=2 && !v.seeking && v.videoWidth>0);

    if(c.report.detachedPlayError)throw new Error(c.report.detachedPlayError);

    c.videoPrepared=true;c.initialTime=v.currentTime;c.initialQuality=quality(v);

  }

  function record(c,event,detail={}){

    const history=c.report.lifecycle||(c.report.lifecycle=[]);

    history.push({event,elapsedMs:Math.round(performance.now()-c.started),...detail});

    if(history.length>24)history.shift();

    persist(true);

  }

  function inputDetail(e){

    const src=e.inputSource,b=src?.gamepad?.buttons?.[1];

    return {handedness:src?.handedness||'unknown',targetRayMode:src?.targetRayMode||'unknown',

      gripValue:Number.isFinite(b?.value)?b.value:null,gripPressed:!!b?.pressed};

  }

  function fail(c,e){if(!c.report.error)c.report.error=message(e);last=c.report;record(c,'error',{message:message(e)});}

  function cleanup(c){

    if(c.cleaned)return;c.cleaned=true;c.activityDone=c.activity?.dispose();snapshot(c);c.transitionAbort?.abort();record(c,'cleanup-start');

    cancel(c.watchdog);cancel(c.frameWatchdog);

    if(c.raf!=null)c.session.cancelAnimationFrame(c.raf);

    for(const [name,fn] of c.events)c.session.removeEventListener(name,fn);

    for(const name of ['emptied','loadstart','ended','error'])c.original.removeEventListener(name,c.onSource);

    if(c.detached)for(const name of ['ended','error'])c.video.removeEventListener(name,c.onSource);

    c.space?.removeEventListener?.('reset',c.spaceReset);c.domProbe?.dispose();
    try{c.controls?.dispose();c.timeline?.dispose();}catch(e){c.report.cleanupWarning=message(e);}

    try{c.layer?.destroy();c.retiredLayer?.destroy();c.retiredLayer=null;}catch(e){c.report.cleanupWarning=message(e);}

    void disposeNativeStill(c).catch(e=>{c.report.cleanupWarning=message(e);});
    try{c.renderer?.dispose();}catch(e){c.report.cleanupWarning=message(e);}

    const exitState=c.videoPrepared?{id:c.sceneId,time:c.video.currentTime,paused:c.video.paused,volume:c.video.volume,muted:c.video.muted,rate:c.video.playbackRate}:null;

    releaseVideo(c);c.report.active=false;last=c.report;if(active===c)active=null;busy=false;

    nextEntryAt=performance.now()+3000;record(c,'cleanup-complete');updateUI();const restored=exitState&&c.pageSceneId&&exitState.id!==c.pageSceneId?restorePage(c,exitState):Promise.resolve();if(c.afterExit)Promise.all([restored,c.activityDone]).then(c.afterExit).catch(e=>{c.report.navigationError=message(e);});

  }

  function stop(reason='Exit requested'){

    const c=active;if(!c || c.stopping)return;c.stopping=true;c.report.exitReason=reason;record(c,'exit-requested',{reason});

    cancel(c.watchdog);cancel(c.frameWatchdog);

    // Keep the session locked until its end event: never start a second session

    // merely because an end promise is slow or rejected.

    const rejected=e=>{
      if(c.cleaned||active!==c)return;
      fail(c,e);
      const rollback=c.rollbackHandoff;c.rollbackHandoff=null;c.skipRestore=false;c.afterExit=null;
      try{rollback?.();}catch(error){c.report.navigationError=message(error);}
      if(c.cleaned||active!==c||disposed)return;
      c.stopping=false;
      if(c.controls){c.controls.state.lastError='Could not exit VR. Please try again.';c.controls.state.dirty=true;}
      // end() may reject after the pending one-shot callback has returned.
      // Cancel any unconsumed callback so recovery always has one frame loop.
      if(c.raf!=null)try{
        c.session.cancelAnimationFrame(c.raf);
        c.raf=c.session.requestAnimationFrame((t,f)=>frame(c,t,f));
        c.frameWatchdog=later(()=>{fail(c,new Error('XR callbacks stopped for 10 seconds'));stop('Frame timeout');},10000);
      }catch(error){fail(c,error);}
      updateUI();
    };
    try{Promise.resolve(c.session.end()).then(()=>cleanup(c),rejected);}

    catch(e){Promise.resolve().then(()=>rejected(e));}

  }

  function place(c,pose){

    const m=pose.transform.matrix,o=pose.transform.orientation;

    if(c.projection==='rf52'||['180 LR','360 TB'].includes(c.projection)){

      // Align once to initial yaw. Never add head roll/pitch or update with gaze.

      const yaw=Math.atan2(m[8],m[10]);

      c.layer.transform=new XRRigidTransform({x:m[12],y:m[13],z:m[14]},

        c.renderer?.orientationForYaw?.(yaw)||{x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)});

      c.nativeAnchor={position:{x:m[12],y:m[13],z:m[14]},orientation:{x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)},normal:[Math.sin(yaw),0,Math.cos(yaw)]};
      c.nativeZoomLayer=null;c.report.placed=true;return;

    }

    c.layer.transform=new XRRigidTransform({x:m[12]-1.8*m[8],y:m[13]-1.8*m[9],z:m[14]-1.8*m[10]},

      {x:o.x,y:o.y,z:o.z,w:o.w});

    c.report.placed=true;

  }

  async function createNativePanorama(c,video,type){
    c.renderer=null;
    c.layer=new XRMediaBinding(c.session).createEquirectLayer(video,{
      space:c.space,layout:type==='180 LR'?'stereo-left-right':'stereo-top-bottom',invertStereo:false,
      radius:0,centralHorizontalAngle:type==='180 LR'?Math.PI:2*Math.PI,
      upperVerticalAngle:Math.PI/2,lowerVerticalAngle:-Math.PI/2});
    c.report.path='XRMediaBinding → XREquirectLayer; no application video upload';
    c.report.nativePlayback={baseline:'prototype.69',pausedSeek:'Reusable GPU still layer after paused seek; direct media during playback',zoom:'Bounded sphere translation; original angular mapping'};
    delete c.report.conversion;delete c.report.qualityPlan;installNativeStill(c,video,type);
  }

  function immersiveZoomType(c){const native=['180 LR','360 TB'].includes(c.projection);const value=c.settings[native?'immersiveNativeZoomType':'immersiveFisheyeZoomType'];return ['radial','spherical'].includes(value)?value:(native?'spherical':'radial');}
  function updateImmersiveZoom(c){const mode=immersiveZoomType(c);if(mode==='spherical')c.controls.state.zoom=Math.max(.6,c.controls.state.zoom);c.renderer?.setZoomType?.(mode);c.renderer?.setZoom(c.controls.state.zoom);c.report.immersiveZoomType=mode;}

  function installNativeStill(c,video,type){
    const st=c.nativeStill={video,type,requested:false,cancelled:false,renderer:null,pending:null,error:null};
    const diagnostic=c.report.nativeStill={status:'idle',rendererCreations:0,pausedDrawCalls:0,resumeAttempts:0,resumeSignals:0,resumeSkipped:null};
    st.report={};diagnostic.details=st.report;
    const failed=e=>{if(st.cancelled)return;st.error=message(e);st.requested=false;diagnostic.status='fallback to direct media';diagnostic.error=st.error;};
    st.ensure=()=>{
      if(st.cancelled||c.cleaned||c.stopping||c.transitioning||video.seeking||st.error)return;
      if(st.renderer||st.pending)return;
      diagnostic.status='preparing paused frame';diagnostic.rendererCreations++;
      st.pending=window.__sfvrpRF52Layer.create(c.session,c.space,video,st.report,failed,'auto',
        {nativeType:type,stillOnly:immersiveZoomType(c)!=='radial',eyeMode:'original',maskMode:'off',lensProfile:'centered-190',packing:'top-bottom'})
        .then(renderer=>{
          if(st.cancelled||c.cleaned||c.stopping||c.nativeStill!==st){renderer.layer.destroy();renderer.dispose();return;}
          st.renderer=renderer;diagnostic.status='ready';
        }).catch(failed).finally(()=>{st.pending=null;});
    };
    st.seeked=()=>{if(!video.paused||video.seeking)return;st.requested=true;diagnostic.requestedTime=video.currentTime;st.ensure();};
    st.play=()=>{
      diagnostic.resumeSignals++;
      st.requested=false;
      diagnostic.status='direct playback';
      diagnostic.resumeHoldMs=0;
      diagnostic.resumeRelease='immediate native playback; no frozen-frame hold';
    };
    video.addEventListener('seeked',st.seeked);video.addEventListener('play',st.play);
  }

  async function disposeNativeStill(c){
    const st=c.nativeStill;if(!st)return;c.nativeStill=null;st.cancelled=true;
    st.video.removeEventListener('seeked',st.seeked);st.video.removeEventListener('play',st.play);
    if(st.pending)await st.pending;
    if(st.renderer){st.renderer.layer.destroy();st.renderer.dispose();st.renderer=null;}
  }

  function presentationLayer(c){
    const st=c.nativeStill;
    // paused changes synchronously; the play event is queued and may arrive after this XR frame.
    if(st&&!st.video.paused){if(st.requested)st.play('frame');st.requested=false;}
    const radial=immersiveZoomType(c)==='radial'&&c.controls?.state.zoom!==1;
    const ready=st&&!st.video.seeking&&st.video.readyState>=2;
    // Keep the already submitted still visible during another paused seek.
    // Returning to the media layer here exposes its stale frame and adds two layer swaps.
    const hold=st?.submitted&&st.video.paused&&c.presentedLayer===st.renderer?.layer;
    return !c.transitioning&&st&&!st.error&&(ready||hold)&&(radial||(st.requested&&st.video.paused))&&st.renderer?st.renderer.layer:c.layer;
  }

  function renderNativeStill(c,xrFrame){
    const st=c.nativeStill,layer=presentationLayer(c);
    if(!st?.renderer||layer!==st.renderer.layer||!c.report.placed||!c.session.renderState.layers?.includes(layer))return;
    if(st.video.seeking||st.video.readyState<2){c.report.nativeStill.status='Holding previous paused frame during seek';return;}
    // Copy legacy zoom geometry exactly, avoiding a framing jump on resume.
    for(const key of ['transform','radius','centralHorizontalAngle','upperVerticalAngle','lowerVerticalAngle'])layer[key]=c.layer[key];
    st.renderer.setZoom(immersiveZoomType(c)==='radial'?c.controls.state.zoom:1);
    try{st.renderer.render(xrFrame);}catch(e){
      st.error=message(e);st.requested=false;c.report.nativeStill.error=st.error;
      c.report.nativeStill.status='fallback to direct media';sessionLayers(c,!!c.controls.state.visible);return;
    }
    st.submitted=true;
    c.report.nativeStill.status='paused frame submitted';c.report.nativeStill.pausedDrawCalls++;
    c.report.nativeStill.submittedTime=st.video.currentTime;
  }

  function nativeZoom(c){
    if(c.renderer||!c.nativeAnchor||!['180 LR','360 TB'].includes(c.projection)||c.transitioning)return;
    const radial=immersiveZoomType(c)==='radial';
    const zoom=Math.max(radial?.5:.6,Math.min(2,c.controls.state.zoom));
    if(radial&&zoom!==1)c.nativeStill?.ensure();
    c.controls.state.zoom=zoom;
    if(c.nativeZoomLayer===c.layer&&c.nativeZoom===zoom)return;
    const anchor=c.nativeAnchor,radius=!radial&&zoom!==1?1000:0,offset=radius*(1-1/zoom);
    // Preserve source longitude/latitude in both directions. Keep the viewer
    // strictly inside the sphere (zoom > .5) so rear rays remain well-defined.
    // A large sphere keeps added head/eye translation parallax negligible.
    c.layer.radius=radius;
    c.layer.centralHorizontalAngle=(c.projection==='180 LR'?Math.PI:2*Math.PI);
    c.layer.upperVerticalAngle=Math.PI/2;c.layer.lowerVerticalAngle=-Math.PI/2;
    c.layer.transform=new XRRigidTransform({x:anchor.position.x+anchor.normal[0]*offset,y:anchor.position.y,z:anchor.position.z+anchor.normal[2]*offset},anchor.orientation);
    c.nativeZoom=zoom;c.nativeZoomLayer=c.layer;
    c.report.nativeZoom={zoom,method:radial?'experimental radial GPU sampling':'native sphere translation; unmodified source angles',range:[radial?.5:.6,2],limitation:'Forward-centred magnification, not uniform full-sphere zoom',radiusMeters:c.layer.radius,offsetMeters:offset,angularExtentDegrees:[c.layer.centralHorizontalAngle*180/Math.PI,(c.layer.upperVerticalAngle-c.layer.lowerVerticalAngle)*180/Math.PI]};
  }

  function sessionLayers(c,show){c.timelineShown=show;c.presentedLayer=presentationLayer(c);c.session.updateRenderState({layers:[...(c.layer&&c.nativeStill?.renderer?.layer===c.presentedLayer&&immersiveZoomType(c)!=='radial'?[c.layer]:[]),c.presentedLayer,...(show?(c.timeline?.layers||[c.timeline?.layer]):[])].filter(Boolean)});}

  function frame(c,time,xrFrame){

    if(c.cleaned || c.stopping)return;

    const frameStart=performance.now(),phase=c.transitioning?'transition':c.video.paused?'paused':'playing';
    const timing=c.report.frameTiming||(c.report.frameTiming={note:'CPU callback time and XR callback gaps, not GPU time or measured compositor frame drops'});
    const bucket=timing[phase]||(timing[phase]={samples:0,totalCpuMs:0,maxCpuMs:0,gapSamples:0,totalGapMs:0,maxGapMs:0,gapsOver25Ms:0});
    if(c.previousFramePhase===phase&&c.session.visibilityState!=='visible-blurred'&&c.session.visibilityState!=='hidden'){
      const gap=time-c.previousFrameTime;
      if(gap>0&&gap<1000){bucket.gapSamples++;bucket.totalGapMs+=gap;bucket.maxGapMs=Math.max(bucket.maxGapMs,gap);if(gap>25)bucket.gapsOver25Ms++;}
    }
    c.previousFramePhase=phase;c.previousFrameTime=time;

    try{

      if(!c.transitioning&&(!c.original.isConnected || !pageSourceValid(c)))throw new Error('Video element/source changed; restart on the current scene');

      c.report.callbacks++;const pose=xrFrame.getViewerPose(c.space);if(pose)c.thumbnailPose=pose;

      if(pose && !c.report.placed && c.layer && !c.transitioning)place(c,pose);

      if(pose&&c.controls){c.controls.update(xrFrame,pose,time);updateImmersiveZoom(c);nativeZoom(c);}

      // Input can synchronously request session.end(); never render that same frame afterward.
      if(c.cleaned||c.stopping)return;
      if(presentationLayer(c)!==c.presentedLayer)sessionLayers(c,!!c.controls.state.visible);
      if(c.report.placed&&!c.transitioning)c.renderer?.render(xrFrame);
      renderNativeStill(c,xrFrame);

      if(c.timeline){

        const show=!!c.controls.state.visible;

        if(show!==c.timelineShown){sessionLayers(c,show);}

        if(show&&c.session.renderState.layers?.includes(c.timeline.layer))c.timeline.render(xrFrame,time);

      }

      if(pose)c.report.posedCallbacks++;

      if(c.video.paused)c.report.pausedCallbacks++;else c.report.playingCallbacks++;

      c.report.stage=c.report.placed?'Media layer active (visual result unverified)':'Waiting for tracked pose';

      if(c.report.placed){cancel(c.watchdog);c.watchdog=null;}

      cancel(c.frameWatchdog);c.frameWatchdog=later(()=>{fail(c,new Error('XR callbacks stopped for 10 seconds'));stop('Frame timeout');},10000);

      if(performance.now()-(c.lastCheckpoint||0)>=2000){

        c.lastCheckpoint=performance.now();snapshot(c);persist();

      }

      c.raf=c.session.requestAnimationFrame((t,f)=>frame(c,t,f));

    }catch(e){fail(c,e);stop('Frame failure');}
    finally{
      const cpu=performance.now()-frameStart;bucket.samples++;bucket.totalCpuMs+=cpu;bucket.maxCpuMs=Math.max(bucket.maxCpuMs,cpu);
      bucket.averageCpuMs=bucket.totalCpuMs/bucket.samples;bucket.averageGapMs=bucket.gapSamples?bucket.totalGapMs/bucket.gapSamples:0;
    }

  }



  function chooseStream(scene,previousSource){

    const endpoint=value=>{const u=new URL(value,window.location.href);

      if(!/^https?:$/.test(u.protocol))throw Error('Unsupported queued stream URL');

      // Stash may advertise its HTTP backend behind the HTTPS reverse proxy.

      // Only its generated scene-stream routes are rebased onto this origin.

      if(/^\/scene\/[^/]+\/stream(?:[./]|$)/.test(u.pathname))return new URL(u.pathname+u.search,window.location.origin).href;

      return u.href;

    };

    const streams=(scene.sceneStreams||[]).filter(s=>s.url&&!/\.m(?:3u8|pd)(?:\?|$)/i.test(s.url));

    let suffix='stream';try{suffix=new URL(previousSource).pathname.split('/').pop();}catch(_){}

    const matching=streams.find(s=>new URL(s.url,window.location.href).pathname.split('/').pop()===suffix);

    const selected=matching||streams.find(s=>/\/stream(?:\?|$)/.test(s.url))||(scene.paths?.stream?{url:scene.paths.stream,label:'Direct stream'}:streams[0]);

    if(!selected&&!scene.paths?.stream)throw Error('No directly playable scene stream available');

    return {url:endpoint(selected?.url||scene.paths.stream),label:selected?.label||'Direct stream'};

  }

  async function restorePage(c,state){

    const bridge=window.__sfvrpSceneBridge;

    if(disposed||active||String(bridge?.current?.()?.scene?.id)!==String(c.pageSceneId))return;

    const token=generation;busy=true;

    try{

      await bridge.choose(state.id);

      const started=performance.now();

      while(performance.now()-started<10000){

        if(disposed||active||generation!==token)return;

        const runtime=window.__stashFisheyeVRPRuntime;

        runtime.prepareXRScene?.()?.catch?.(()=>{});

        const next=runtime.xrSnapshot();

        if(String(next.sceneId)===String(state.id)&&next.video?.readyState>=1&&next.video.currentSrc&&next.video.currentSrc!==c.pageSource){

          const v=next.video;v.pause();v.currentTime=state.time;v.volume=state.volume;v.muted=state.muted;restoreRate(v,state.rate||1);

          if(!state.paused)await v.play();else v.pause();
          consumeAutoplayURL(c);
          return;

        }

        await new Promise(resolve=>setTimeout(resolve,100));

      }

      throw Error('Stash page changed but playback position could not be restored in time');

    }catch(e){c.report.restoreWarning=message(e);persist(true);}

    finally{if(generation===token){busy=false;updateUI();}}

  }

  // Resolve queue IDs without routing/unmounting the Stash player inside XR.

  // The original page stays paused until the session has actually ended.

  // A renderState update is asynchronous. Give retirement its own XR frames;
  // do not start decoding the next high-resolution source in the teardown turn.
  function transitionFrame(c,draw){
    return new Promise((resolve,reject)=>{
      let raf,timeout,settled=false;
      const finish=error=>{if(settled)return;settled=true;cancel(timeout);
        c.session.cancelAnimationFrame(raf);c.session.removeEventListener('end',ended);
        c.transitionAbort?.signal.removeEventListener('abort',ended);
        error?reject(error):resolve();};
      const ended=()=>finish(Error('Track change cancelled'));
      c.session.addEventListener('end',ended);
      c.transitionAbort?.signal.addEventListener('abort',ended);
      timeout=later(()=>finish(Error('XR frame handoff timed out')),3000);
      raf=c.session.requestAnimationFrame(function retireFrame(time,frame){
        if(c.cleaned||c.stopping||c.transitionAbort?.signal.aborted){ended();return;}
        try{draw?.(frame);finish();}catch(e){finish(e);}
      });
    });
  }

  async function changeTrack(c,resolveId,autoPlay=false){
    if(c.transitioning||c.cleaned||c.stopping)return;
    const state={paused:!autoPlay&&c.video.paused,rate:c.video.playbackRate,volume:c.video.volume,muted:c.video.muted,autoContinue:!!c.settings.autoContinue};
    c.transitioning=true;c.controls.state.dirty=true;
    const abort=c.transitionAbort=new AbortController();const timeout=later(()=>abort.abort(),25000);
    try{
      const id=await resolveId(abort.signal);if(!id||String(id)===String(c.sceneId))return;
      const scene=await window.__sfvrpSceneBridge.loadScene(id,abort.signal);
      if(c.cleaned||c.stopping||abort.signal.aborted)return;
      const tags=(scene.tags||[]).map(t=>t.name),runtime=window.__stashFisheyeVRPRuntime,type=runtime.inferProjectionFromTags(tags);
      if(!window.__sfvrpAR.tagged(tags)||(!runtime.custom[type]&&!['180 LR','360 TB'].includes(type)))throw Error('Queued scene has no supported VR projection tags');
      const handoff=window.__sfvrpQueueHandoff;if(!handoff)throw Error('Queue handoff module unavailable');
      const target=handoff.prepare(String(id),state);
      c.rollbackHandoff=()=>{c.skipRestore=false;c.afterExit=null;handoff.cancel?.(target);c.rollbackHandoff=null;};
      c.skipRestore=true;
      c.afterExit=()=>handoff.navigate(target);
      c.report.navigationStrategy='End XR, full page navigation, Continue in VR';
      record(c,'queue-page-handoff',{sceneId:String(id),paused:state.paused,rate:state.rate});
      stop('Queue page handoff');
    }catch(e){c.report.navigationError=message(e);c.controls.state.lastError=message(e);c.controls.state.dirty=true;}
    finally{cancel(timeout);c.transitioning=false;}
  }

  function reconnectKeyboard(c,editorDraft){
    if(c.transitioning||c.cleaned||c.stopping)throw Error('Wait for the current transition');
    const handoff=window.__sfvrpQueueHandoff;if(!handoff)throw Error('Page handoff unavailable');
    const state={reason:'keyboard-reconnect',time:c.video.currentTime,zoom:c.controls.state.zoom,
      paused:c.video.paused,rate:c.video.playbackRate,volume:c.video.volume,muted:c.video.muted,
      autoContinue:!!c.settings.autoContinue,editorDraft};
    // Save successfully before ending XR; a storage error must not lose the draft.
    const target=handoff.prepare(String(c.sceneId),state);
    c.rollbackHandoff=()=>{
      c.skipRestore=false;c.afterExit=null;c.rollbackHandoff=null;
      try{handoff.cancel?.(target);}catch(e){c.report.navigationError=message(e);}
      c.controls.state.lastError='Could not exit VR to reconnect the keyboard. Please try again.';c.controls.state.dirty=true;
    };
    c.skipRestore=true;c.afterExit=()=>handoff.navigate(target);
    record(c,'keyboard-page-reconnect');stop('Keyboard recovery');
  }

  async function changeProjection(c,type){

    if(c.transitioning||c.cleaned||c.stopping||type===c.type)return;

    const runtime=window.__stashFisheyeVRPRuntime,cfg=runtime.custom[type],native=['180 LR','360 TB'].includes(type);

    if(!cfg&&!native)throw Error('Unsupported projection');

    const q=c.settings.quality||4096;

    if(c.ar.mode!=='off'&&native)throw Error('Passthrough currently supports SBS fisheye projections only');

    // Reject an allocation before retiring the working layer.

    if(!native)window.__sfvrpRF52Layer.qualityPlan(c.video.videoWidth,c.video.videoHeight,q,cfg.mode==='generic'?cfg.fov:undefined);

    c.transitioning=true;c.controls.state.dirty=true;const wasPaused=c.video.paused;

    try{

      record(c,'projection-change-start',{projection:type});c.video.pause();

      const old=c.layer,oldStill=c.nativeStill?.renderer?.layer;c.retiredLayer=old;c.layer=null;sessionLayers(c,true);

      const start=performance.now();

      while(c.session.renderState.layers?.includes(old)||c.session.renderState.layers?.includes(oldStill)){

        if(c.cleaned||c.stopping)return;

        if(performance.now()-start>5000)throw Error('Projection layer removal timed out');

        await new Promise(r=>setTimeout(r,30));

      }

      if(c.cleaned||c.stopping)return;

      await disposeNativeStill(c);old?.destroy();c.retiredLayer=null;c.renderer?.dispose();c.renderer=null;

      if(native){

        await createNativePanorama(c,c.video,type);

      }else{

        const r=await window.__sfvrpRF52Layer.create(c.session,c.space,c.video,c.report,e=>{fail(c,e);stop('Conversion failure');},q,

          {eyeMode:'original',maskMode:cfg.mode==='generic'||c.settings.shoulderProtection!==true?'off':'shared',lensProfile:cfg.mode==='generic'?'centered-190':c.settings.lensProfile||'sample-aligned-190',ar:c.ar,packing:'top-bottom',blackRim:!!c.settings.blackRim,fov:cfg.mode==='generic'?cfg.fov:undefined});

        if(c.cleaned||c.stopping){r.layer.destroy();r.dispose();return;}c.renderer=r;c.layer=r.layer;c.report.path='Separate video → calibrated GPU panorama → XREquirectLayer';delete c.report.nativePlayback;

      }

      c.type=type;c.projection=native?type:'rf52';c.report.projection=c.projection;c.report.selectedProjection=type;c.report.actualLayout=c.layer.layout;c.report.placed=false;

      c.controls.state.zoom=1;sessionLayers(c,true);

      if(!wasPaused)await c.video.play();record(c,'projection-change-complete',{projection:type});

    }catch(e){if(!c.cleaned&&!c.stopping){fail(c,e);stop('Projection change failed');}}

    finally{c.transitioning=false;c.controls.state.dirty=true;}

  }



  function pagePlaybackTime(selected){
    // Stash applies its resume preference to this player. Video.js can defer
    // that seek until canplay, while the underlying media still reports zero.
    // Read the pending target without changing the player's cache or policy.
    try{const pending=selected.player?.getCache?.()?.initTime;if(Number.isFinite(pending)&&pending>0)return pending;}catch(_){}
    const current=selected.video?.currentTime;
    return Number.isFinite(current)&&current>=0?current:0;
  }

  async function enter(settings={}){

    if(!active&&!busy){qualityWidth=settings.quality||4096;lensProfile=settings.lensProfile||'sample-aligned-190';eyeMode='original';maskMode=settings.shoulderProtection===true?'shared':'off';}

    const selected=window.__stashFisheyeVRPRuntime?.xrSnapshot?.();
    if(settings.queueResume?.reason==='keyboard-reconnect'&&settings.queueResume.id!==String(selected?.sceneId))return;

    const cfg=window.__stashFisheyeVRPRuntime?.custom?.[selected?.type];

    const native=['180 LR','360 TB'].includes(selected?.type);

    if(!window.__sfvrpAR.tagged(selected?.tags)||selected.tagStatus!=='ready'||(!cfg&&!native))return;

    projection=native?selected.type:'rf52';

    if(cfg?.mode==='generic'){lensProfile='centered-190';maskMode='off';}



    ui.entryAttempts++;

    if(busy || active || disposed){ui.ignoredAttempts++;ui.lastEvent='Entry ignored: busy, active or disposed';return;}

    if(performance.now()<nextEntryAt){ui.ignoredAttempts++;ui.lastEvent='Entry delayed after previous session cleanup';updateUI();return;}

    cancelPageRestore();const attempt=++generation;

    last={version:'1.0.0',path:projection==='rf52'?'Separate video → calibrated GPU panorama → XREquirectLayer':'XRMediaBinding → XREquirectLayer; no application video upload',layout,sourceMode,projection,qualityWidth,

      selectedProjection:selected.type,requestedQuality:settings.quality||4096,eyeMode,maskMode,lensProfile,secureContext:!!window.isSecureContext,mediaBindingAvailable:typeof XRMediaBinding==='function',

      userAgent:navigator.userAgent,stage:'Preflight',error:'',active:false,callbacks:0,posedCallbacks:0,playingCallbacks:0,pausedCallbacks:0,

      note:'Callback/video counters do not prove visible compositor output. RF52 uses the selected lens profile; sample alignment is not universal calibration.'};

    persist();

    let c,v,pending,domProbe;

    try{

      const ar=window.__sfvrpAR.plan(selected.tags,settings);last.passthrough=ar;

      if(ar.mode!=='off'&&native)throw Error('Passthrough currently supports SBS fisheye projections only');

      v=selected.video;

      if(conflict())throw new Error('Disable the separate media-layer probe and reopen Stash before using integrated SFVRP');

      if(!v)throw new Error('No scene video is available');
      const entrySource=v.currentSrc||v.src||v.querySelector?.('source[src]')?.src||selected.player?.currentSource?.()?.src;
      const sourceURL=entrySource?new URL(entrySource,window.location.href).href:'';

      if(videos().filter(x=>!x.paused).length>1)throw new Error('More than one video is playing; pause the others');

      if(!window.isSecureContext || !navigator.xr)throw new Error('Trusted HTTPS and WebXR are required');

      

      if(typeof XRWebGLBinding!=='function'||!window.__sfvrpRF52Layer)throw new Error('RF52 compositor renderer or XRWebGLBinding unavailable');

      if(projection==='rf52' && (sourceMode!=='detached'||layout!=='stereo-left-right'))throw new Error('RF52 mode requires Separate video and Stereo LR');

      // Synchronous preflight: reject risky allocations before requesting VR,

      // creating another decoder or pausing the original player.

      if(projection==='rf52'&&v.videoWidth>0&&v.videoHeight>0)last.qualityPlan=window.__sfvrpRF52Layer.qualityPlan(v.videoWidth,v.videoHeight,qualityWidth,cfg?.mode==='generic'?cfg.fov:undefined);

      if(sourceMode==='detached'){

        if(!/^https?:/i.test(sourceURL))throw new Error('Separate-video test needs a direct HTTP(S) source; this scene uses a blob or unsupported source');

        const original=v,pageTime=pagePlaybackTime(selected),detached=document.createElement('video');

        detached.crossOrigin=original.crossOrigin;detached.preload='auto';detached.playsInline=true;

        detached.volume=original.volume;detached.muted=original.muted;
        const rate=settings.queueResume?.rate||original.playbackRate||1;
        detached.defaultPlaybackRate=rate;detached.playbackRate=rate;
        if(settings.queueResume){detached.volume=settings.queueResume.volume;detached.muted=settings.queueResume.muted;}

        // Queue inherits the destination page's position; only same-scene
        // keyboard recovery carries an explicit position from the old session.
        pending={original,video:detached,detached:true,source:sourceURL,initialTime:settings.queueResume?.reason==='keyboard-reconnect'?settings.queueResume.time:pageTime,entryMuted:detached.muted,

          resumeOriginal:settings.queueResume?!settings.queueResume.paused:!original.paused,report:last,
          entryGeneration:attempt,sceneId:selected.sceneId,pageSceneId:selected.sceneId,
          pageState:{time:pageTime,paused:original.paused,rate:original.playbackRate,volume:original.volume,muted:original.muted}};

        // Entry resumes at the saved timestamp. Keep early decoder startup
        // silent until prepareVideo has applied that seek. The default rate
        // above preserves speed across load() for ordinary and Queue entry too.
        if(pending.initialTime>0||settings.queueResume?.reason==='keyboard-reconnect')detached.muted=true;
        original.pause();pending.pageSource=pending.source;suspendPage(pending);detached.src=pending.source;detached.load();v=detached;

        // Initiate playback within the entry click, before awaiting XR permission.

        if(pending.resumeOriginal)Promise.resolve(detached.play()).catch(e=>{if(pending.released||c?.cleaned||c?.stopping||c?.sourceEpoch||c&&c.video!==detached)return;

          pending.report.detachedPlayError=message(e);

          if(c){fail(c,e);stop('Separate video playback failed');}});

      }

      busy=true;last.stage='Requesting immersive session with required layers';persist();updateUI();

      // Preserve user activation. No awaits before requestSession.

      domProbe=window.__sfvrpPrepareDOMProbe?.();
      const session=await navigator.xr.requestSession(ar.sessionMode,{requiredFeatures:['local','layers'],...domProbe?.init});

      if(disposed){await session.end();if(pending)releaseVideo(pending);return;}

      c={original:v,session,video:v,source:v.currentSrc,started:performance.now(),initialTime:v.currentTime,initialQuality:quality(v),events:[],report:last,projection,type:selected.type,player:selected.player,title:selected.title,sceneId:selected.sceneId,pageSceneId:selected.sceneId,pageSource:v.currentSrc,settings:{...settings,...(typeof settings.queueResume?.autoContinue==='boolean'?{autoContinue:settings.queueResume.autoContinue}:{})},ar,...pending};

      c.domProbe=domProbe;c.report.popupUI=domProbe?.report(session)||{requested:false,renderer:'theme-adapted canvas'};c.pageSource=c.source;active=c;c.report.active=true;

      const listen=(name,fn)=>{c.events.push([name,fn]);session.addEventListener(name,fn);};

      c.report.exitControl={policy:'Fullscreen or selected controller B/Y exits; A/X toggles playback; selected thumbstick scrolls with timeline visible and zooms/seeks when hidden'};

      record(c,'session-created');

      listen('end',()=>{

        if(!c.report.exitReason)c.report.exitReason='XR session ended externally';

        record(c,'session-ended',{requestedByPlugin:!!c.stopping,visibility:session.visibilityState||'unknown'});

        cleanup(c);

      });

      listen('visibilitychange',()=>{

        record(c,'visibility-changed',{visibility:session.visibilityState||'unknown'});

      });

      listen('inputsourceschange',e=>{

        record(c,'input-sources-changed',{removed:e.removed?.length||0,added:e.added?.length||0});

      });

      listen('squeezestart',e=>record(c,'grip-start',inputDetail(e)));

      listen('squeeze',e=>{record(c,'grip-click',inputDetail(e));});

      listen('squeezeend',e=>record(c,'grip-release',inputDetail(e)));

      listen('select',e=>{if(c.controls||e.inputSource?.handedness!=='right')return;

        try{if(v.paused)Promise.resolve(v.play()).catch(err=>{c.report.controlError=message(err);});else v.pause();}

        catch(err){c.report.controlError=message(err);}});

      c.onSource=e=>{

        if(c.transitioning)return;

        if(e?.type==='ended'){

          if(e.target!==c.original&&c.settings.autoContinue&&!c.stopping){record(c,'automatic-next');void changeTrack(c,signal=>window.__sfvrpSceneBridge?.neighbor(c.sceneId,'next',signal),true);}

          return;

        }

        if(e?.type==='error'){const v=e.target||c.video;fail(c,Error('Video decode/load failure (media error '+(v.error?.code||'?')+'): '+message(v.error?.message||'No decoder details')));stop('Video decoder error');return;}

        if(c.pageSuspended&&pageSourceValid(c))return;

        stop('Video source changed/error');};

      for(const name of ['emptied','loadstart','ended','error'])c.original.addEventListener(name,c.onSource);

      if(c.detached)for(const name of ['ended','error'])v.addEventListener(name,c.onSource);

      c.watchdog=later(()=>{fail(c,new Error('Media layer startup did not produce a tracked frame within 30 seconds'));stop('Startup timeout');},30000);

      c.report.environmentBlendMode=session.environmentBlendMode||'unknown';

      if(ar.mode!=='off'&&session.environmentBlendMode!=='alpha-blend')throw Error('This browser session does not provide alpha-blend passthrough');

      c.report.stage='Requesting local reference space';c.space=await session.requestReferenceSpace('local');
      c.spaceReset=()=>{c.report.placed=false;c.nativeZoomLayer=null;c.controls?.recenter?.();record(c,'reference-space-reset');};
      c.space.addEventListener?.('reset',c.spaceReset);

      if(c.cleaned || c.stopping || disposed)return;

      if(!c.original.isConnected || !pageSourceValid(c))throw new Error('Video changed during entry');

      if(c.detached){c.report.stage='Loading separate video at scene position';await prepareVideo(c);}
      if(c.detached)v.muted=c.entryMuted;
      if(c.projection==='rf52'&&!c.report.qualityPlan)c.report.qualityPlan=window.__sfvrpRF52Layer.qualityPlan(v.videoWidth,v.videoHeight,qualityWidth,cfg?.mode==='generic'?cfg.fov:undefined);

      if(c.cleaned || c.stopping || disposed)return;

      if(c.projection==='rf52'){

        c.report.stage='Creating calibrated equirectangular compositor layer';

        const renderer=await window.__sfvrpRF52Layer.create(session,c.space,v,c.report,e=>{fail(c,e);stop('Conversion failure');},qualityWidth,{eyeMode,maskMode,lensProfile,ar:c.ar,packing:'top-bottom',blackRim:!!c.settings.blackRim,fov:cfg?.mode==='generic'?cfg.fov:undefined});

        if(c.cleaned||c.stopping||disposed){renderer.layer.destroy();renderer.dispose();return;}

        c.renderer=renderer;c.layer=renderer.layer;c.report.path='Separate video → calibrated GPU panorama → XREquirectLayer';delete c.report.nativePlayback;

      }else{

      c.report.stage='Creating decoded-frame panorama';
      await createNativePanorama(c,v,projection);

      }

      c.report.actualLayout=c.layer.layout || layout;

      const bridge=()=>window.__sfvrpSceneBridge;

      c.controls=window.__sfvrpCreateXRControls(c.video,session,c.space,{

        controllerHand:c.settings.controllerHand==='left'?'left':'right',
        thumbnail:mode=>thumbnailCapture(mode),
        shoulderAvailable:()=>c.type==='190 LR RF52',shoulderProtection:()=>c.settings.shoulderProtection===true,
        setShoulderProtection:enabled=>{c.settings.shoulderProtection=!!enabled;c.renderer?.setShoulderProtection?.(enabled);c.report.maskMode=enabled?'shared':'off';window.__sfvrpEntry?.setShoulderProtection?.(enabled);},
        metadata:{resumeDraft:settings.queueResume?.reason==='keyboard-reconnect'?settings.queueResume.editorDraft:null,reconnectKeyboard:draft=>reconnectKeyboard(c,draft),sceneId:()=>c.sceneId,changed:scene=>{if(String(scene.id)===String(c.sceneId)){c.markers=scene.scene_markers||[];}}},
        title:()=>c.title||'Video',busy:()=>!!c.transitioning,

        markers:()=>c.markers||bridge()?.markers()||[],queue:()=>bridge()?.queue()||[],

        more:()=>bridge()?.more(),less:()=>bridge()?.less(),
        queueStart:()=>bridge()?.current()?.queueStart||1,currentScene:()=>c.sceneId,
        autoContinue:()=>!!c.settings.autoContinue,setAutoContinue:value=>{c.settings.autoContinue=!!value;window.__sfvrpEntry?.setAutoContinue?.(value);},

        choose:id=>String(id)===String(c.sceneId)?undefined:changeTrack(c,()=>id),projection:()=>c.type,canZoom:()=>!!c.renderer||['180 LR','360 TB'].includes(c.projection),

        projections:()=>['180 LR',...Object.keys(window.__stashFisheyeVRPRuntime.custom),'360 TB'].map(type=>({type,enabled:c.ar.mode==='off'||!['180 LR','360 TB'].includes(type)})),

        setProjection:type=>changeProjection(c,type),

        canNavigate:d=>!c.transitioning&&bridge()?.canStep(c.sceneId,d),

        shuffle:()=>{const rows=(bridge()?.queue()||[]).filter(row=>String(row.id)!==String(c.sceneId));if(rows.length)return changeTrack(c,()=>rows[Math.floor(Math.random()*rows.length)].id);},
        navigate:d=>changeTrack(c,signal=>bridge()?.neighbor(c.sceneId,d,signal)),

        exit:()=>stop('Timeline exit')

      });

      if(settings.queueResume?.reason==='keyboard-reconnect')c.controls.state.zoom=settings.queueResume.zoom;
      c.timeline=await window.__sfvrpCreateTimelineLayer(session,c.space,c.controls,e=>{fail(c,e);stop('Timeline failure');},c.settings);

      if(c.cleaned||c.stopping||disposed){c.timeline.dispose();c.controls.dispose();return;}



      window.__sfvrpSceneBridge?.refreshMarkers?.();

      c.report.stage='Committing media layer';session.updateRenderState({layers:[c.layer]});

      c.raf=session.requestAnimationFrame((t,f)=>frame(c,t,f));

      c.report.stage='Waiting for first XR frame';
      c.activity=c.detached?window.__sfvrpWatchActivity?.(c.player,c.video,c.report):null;
      return true;

    }catch(e){if(c){fail(c,e);stop('Startup failure');}else {last.error=message(e);if(pending)releaseVideo(pending);}}

    finally{if(!c)domProbe?.dispose();if(attempt===generation)busy=false;persist();updateUI();}

  }

  function thumbnailCapture(mode){
    const c=active;if(!c||c.transitioning||!c.thumbnailPose||!c.nativeAnchor)throw Error('Wait for the current scene and tracked view.');
    const snapshot={sceneId:String(c.sceneId),type:c.type,title:c.title,video:{currentTime:c.video.currentTime,currentSrc:c.video.currentSrc},tags:[],tagStatus:'ready'};
    const m=c.thumbnailPose.transform.matrix,yaw=Math.atan2(c.nativeAnchor.normal[0],c.nativeAnchor.normal[2]),cs=Math.cos(yaw),sn=Math.sin(yaw);
    const rotate=v=>[cs*v[0]-sn*v[2],v[1],sn*v[0]+cs*v[2]];
    const basis=[...rotate([m[0],m[1],m[2]]),...rotate([m[4],m[5],m[6]]),...rotate([m[8],m[9],m[10]])];
    const proj=c.thumbnailPose.views?.[0]?.projectionMatrix;
    const view={basis,span:proj?[1/proj[0],1/proj[5]]:[1,.5625],zoom:c.controls?.state.zoom||1,kind:'immersive',origin:[0,0,0]};
    if(['180 LR','360 TB'].includes(c.projection)){view.nativeSpatialZoom=true;view.origin=[0,0,-(1-1/view.zoom)];}
    const capture={snapshot,view,preferences:{...c.settings},mode};
    c.afterExit=()=>{void window.__sfvrpThumbnails?.generate(mode,capture);};
    stop('Projected thumbnail preview');
  }

  let lastDownloadAt=-Infinity,downloadSequence=0;
  function download(){
    const now=performance.now();if(now-lastDownloadAt<1500)return;lastDownloadAt=now;downloadSequence++;

    const data=JSON.stringify({...report(),download:{sequence:downloadSequence}},null,2);

    const url=URL.createObjectURL(new Blob([data],{type:'text/plain;charset=utf-8'}));

    const a=document.createElement('a');a.href=url;a.download='SFVRP-media-layer-diagnostics.txt';document.body.appendChild(a);a.click();a.remove();

    later(()=>URL.revokeObjectURL(url),30000);

  }

  function updateUI(){}

  const tick=setInterval(updateUI,1000), pageExit=()=>stop('Page closed');window.addEventListener('pagehide',pageExit);

  window[KEY]={enter,exit:stop,thumbnailCapture,diagnostics:report,download,dispose(){disposed=true;cancelPageRestore();clearInterval(tick);panel?.remove();window.removeEventListener('pagehide',pageExit);stop('Probe reloaded');for(const id of timers)clearTimeout(id);timers.clear();}};

  previous?.dispose();updateUI();

})();



