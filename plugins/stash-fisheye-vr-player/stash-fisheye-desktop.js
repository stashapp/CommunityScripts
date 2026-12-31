/* Desktop-only projection. Reuses the thumbnail mapping, never the XR session. */
(() => {
  'use strict';
  window.__sfvrpDesktopZoom?.dispose();
  const key='sfvrp-compositor-preferences',types=['180 LR','360 TB','190 LR','190 LR RF52','200 LR','220 LR MKX220','220 LR VRCA220'];
  const runtime=()=>window.__stashFisheyeVRPRuntime,api=()=>window.__sfvrpThumbnails;
  const preferences=()=>{try{return JSON.parse(localStorage.getItem(key)||'{}');}catch(_){return {};}};
  const validMode=m=>['radial','spherical','perspective'].includes(m)?m:'radial';
  let mode=validMode(preferences().desktopZoomType),zoom=1,binding=null,gpu=null,disposed=false,error='',draws=0,uploads=0;
  let identity=null,failures=0,retryAt=0,lastError='',rebindings=0,status='waiting for player';
  function sameSource(a,b){return a&&b&&a.video===b.video&&a.sceneId===b.sceneId&&a.type===b.type&&a.source===b.source;}
  function source(c){return {video:c.s.video,sceneId:c.s.sceneId,type:c.s.type,source:c.s.video.currentSrc||c.s.video.src||''};}
  function makeGPU(){
    const canvas=document.createElement('canvas');canvas.dataset.sfvrpDesktopZoom='';canvas.style.cssText='position:absolute;pointer-events:none;z-index:0';
    const gl=canvas.getContext('webgl',{alpha:false,depth:false,antialias:false});if(!gl)throw Error('Desktop zoom requires WebGL');
    const shaders=[];let program,buffer,texture;
    try{
      const compile=(kind,source)=>{const sh=gl.createShader(kind);shaders.push(sh);gl.shaderSource(sh,source);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error('Desktop projection shader failed');return sh;};
      program=gl.createProgram();gl.attachShader(program,compile(gl.VERTEX_SHADER,api().shader.vertex));gl.attachShader(program,compile(gl.FRAGMENT_SHADER,api().shader.fragment));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Desktop projection initialization failed');
      gl.useProgram(program);buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
      const a=gl.getAttribLocation(program,'position');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
      texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);for(const n of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,n,gl.LINEAR);for(const n of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,n,gl.CLAMP_TO_EDGE);
      const names=['source','mode','center','radius','halfFov','basis','span','zoom','sphere','eyeOrigin','radialMapping','lensMask'];const u=Object.fromEntries(names.map(n=>[n,gl.getUniformLocation(program,n)]));
      const resource={canvas,gl,program,buffer,texture,shaders,u,width:0,height:0,video:null};
      resource.lost=e=>{e.preventDefault();if(gpu===resource)fail(Error('Desktop projection context lost'));};
      canvas.addEventListener('webglcontextlost',resource.lost);return resource;
    }catch(e){for(const sh of shaders)gl.deleteShader(sh);if(program)gl.deleteProgram(program);if(buffer)gl.deleteBuffer(buffer);if(texture)gl.deleteTexture(texture);throw e;}
  }
  function context(){
    if(disposed||!api()?.shader)return null;
    const s=runtime()?.xrSnapshot?.(),ctx=runtime()?.desktopContext?.();
    if(!s||!types.includes(s.type)||!ctx?.vr?.renderer?.domElement||typeof ctx.vr.renderer.render!=='function'||!ctx.player?.el?.()||!s.video)return null;
    return {...ctx,s};
  }
  function view(b){
    const camera=b.vr.camera;if(!camera)return null;camera.updateMatrixWorld?.();const m=camera.matrixWorld?.elements;
    if(!m||m.length!==16||![...m].every(Number.isFinite))return null;
    const w=b.canvas.clientWidth||b.canvas.width,h=b.canvas.clientHeight||b.canvas.height;
    if(!(w>0&&h>0))return null;
    const v=Math.tan(75*Math.PI/360)/(mode==='perspective'?zoom:1);
    return {basis:[m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]],span:[v*w/h,v],zoom,kind:'desktop',desktopZoomType:mode,origin:mode==='spherical'?[0,0,-(1-1/zoom)]:[0,0,0]};
  }
  function suspended(b){return !!b.renderer.xr?.isPresenting||!!window.__stashFisheyeXR?.diagnostics?.()?.active;}
  function unbind(){
    const b=binding;if(!b)return;binding=null;
    if(b.renderer.render===b.wrapper)b.renderer.render=b.original;
    b.canvas.style.opacity=b.opacity;b.root.removeEventListener('wheel',b.wheel,true);b.root.removeEventListener('mousedown',b.middle,true);
    b.video.removeEventListener('seeked',b.seeked);b.video.removeEventListener('loadeddata',b.seeked);
    if(b.callback!==null)b.video.cancelVideoFrameCallback?.(b.callback);if(gpu){gpu.canvas.remove();gpu.video=null;}
  }
  function releaseGPU(){
    const g=gpu;if(!g)return;gpu=null;g.canvas.removeEventListener('webglcontextlost',g.lost);g.canvas.remove();
    if(!g.gl.isContextLost()){for(const sh of g.shaders)g.gl.deleteShader(sh);g.gl.deleteProgram(g.program);g.gl.deleteTexture(g.texture);g.gl.deleteBuffer(g.buffer);}
  }
  function fail(e){
    error=e?.message||String(e);lastError=error;failures++;retryAt=performance.now()+Math.min(3000,failures*500);
    status=failures<=3?'retrying':'unavailable';unbind();if(gpu?.gl.isContextLost())releaseGPU();console.warn('SFVRP desktop zoom: '+error);
  }
  function draw(b){
    const v=b.video,w=v.videoWidth||v.width,h=v.videoHeight||v.height;
    if(!(w>0&&h>0)||v.readyState<2||v.seeking){status='waiting for decoded frame';return false;}
    const captured=view(b);if(!captured){status='waiting for camera or layout';return false;}
    gpu||=makeGPU();const g=gpu,{gl,u}=g;if(gl.isContextLost())throw Error('Desktop projection context lost');
    if(Math.max(w,h)>gl.getParameter(gl.MAX_TEXTURE_SIZE))throw Error('Video exceeds desktop texture size limit');
    const cw=b.canvas.clientWidth||b.canvas.width,ch=b.canvas.clientHeight||b.canvas.height,ratio=Math.min(window.devicePixelRatio||1,2);
    if(!(cw>0&&ch>0))return false;
    const ow=Math.round(cw*ratio),oh=Math.round(ch*ratio);
    if(g.canvas.width!==ow||g.canvas.height!==oh){g.canvas.width=ow;g.canvas.height=oh;}
    g.canvas.style.left=b.canvas.offsetLeft+'px';g.canvas.style.top=b.canvas.offsetTop+'px';g.canvas.style.width=cw+'px';g.canvas.style.height=ch+'px';
    if(g.canvas.parentNode!==b.canvas.parentNode)b.canvas.parentNode.insertBefore(g.canvas,b.canvas);
    const now=performance.now();
    gl.useProgram(g.program);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,g.texture);
    if(g.video!==v||g.width!==w||g.height!==h||b.dirty||(!v.requestVideoFrameCallback&&b.time!==v.currentTime)||(v.paused&&now<b.seekUntil&&now-b.lastUpload>=100)){
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
      if(g.video!==v||g.width!==w||g.height!==h)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,v);else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGB,gl.UNSIGNED_BYTE,v);
      const err=gl.getError();if(err!==gl.NO_ERROR)throw Error('Desktop video upload failed ('+err+')');
      g.video=v;g.width=w;g.height=h;b.dirty=false;b.time=v.currentTime;b.lastUpload=now;uploads++;
    }
    const prefs=preferences(),o=api().optics(b.type,w,h,prefs,captured),mapping=api().shaderView(captured);
    gl.uniform1i(u.source,0);gl.uniform1i(u.mode,o.mode);gl.uniform2fv(u.center,o.center);gl.uniform2fv(u.radius,o.radius);gl.uniform1f(u.halfFov,o.halfFov);
    gl.uniformMatrix3fv(u.basis,false,captured.basis);gl.uniform2fv(u.span,captured.span);gl.uniform1f(u.zoom,mapping.zoom);gl.uniform1f(u.sphere,mapping.sphere);gl.uniform1f(u.radialMapping,mapping.radial);gl.uniform3fv(u.eyeOrigin,captured.origin);
    const cfg=runtime()?.custom?.[b.type];gl.uniform2fv(u.lensMask,b.type==='190 LR RF52'&&w===8000&&h===4000&&prefs.desktopVignette!==false?[cfg?.lensMask8000x4000Start??.970,cfg?.lensMask8000x4000End??.995]:[0,0]);
    gl.viewport(0,0,ow,oh);gl.drawArrays(gl.TRIANGLES,0,6);b.canvas.style.opacity='0';g.canvas.hidden=false;draws++;status='active';return true;
  }
  function tick(){
    if(disposed)return;
    const c=context();if(!c){unbind();status='waiting for player';return;}
    const next=source(c),changed=!sameSource(identity,next);
    if(changed){identity=next;error='';failures=0;retryAt=0;zoom=1;}
    if(error){if(failures>3||performance.now()<retryAt)return;error='';}
    const renderer=c.vr.renderer,root=c.player.el();
    if(binding&&binding.vr===c.vr&&binding.renderer===renderer&&binding.canvas===renderer.domElement&&binding.root===root&&renderer.render===binding.wrapper&&!changed)return;
    unbind();rebindings++;status='attached';
    const b=binding={vr:c.vr,renderer,root,canvas:renderer.domElement,video:c.s.video,type:c.s.type,sceneId:c.s.sceneId,original:renderer.render,opacity:renderer.domElement.style.opacity,callback:null,dirty:true,time:-1,lastUpload:0,seekUntil:0};
    const allowed=e=>binding===b&&!suspended(b)&&!e.target.closest?.('.sfvrp-thumbnail-dialog,.vjs-menu-content,select,input,textarea,[contenteditable=true]');
    b.wheel=e=>{if(!allowed(e))return;e.preventDefault();e.stopImmediatePropagation();if(mode==='perspective'){const base=Math.tan(75*Math.PI/360),fov=2*Math.atan(base/zoom)*180/Math.PI;const next=Math.max(5,Math.min(175,Math.round(fov*1e8)/1e8+Math.sign(e.deltaY)*5));zoom=base/Math.tan(next*Math.PI/360);}else zoom=Math.max(mode==='spherical'?.6:.5,Math.min(2,zoom*Math.exp(-Math.sign(e.deltaY)*.08)));};
    b.middle=e=>{if((e.button===1||e.buttons===4)&&allowed(e)){e.preventDefault();e.stopImmediatePropagation();zoom=1;}};
    b.seeked=()=>{b.dirty=true;b.seekUntil=performance.now()+300;};
    b.root.addEventListener('wheel',b.wheel,{capture:true,passive:false});b.root.addEventListener('mousedown',b.middle,true);
    b.video.addEventListener('seeked',b.seeked);b.video.addEventListener('loadeddata',b.seeked);
    if(b.video.requestVideoFrameCallback){const frame=()=>{if(binding!==b)return;b.dirty=true;b.callback=b.video.requestVideoFrameCallback(frame);};b.callback=b.video.requestVideoFrameCallback(frame);}
    b.wrapper=function(...args){
      if(binding===b&&b.vr.renderer!==b.renderer){tick();return b.original.apply(this,args);}
      if(binding!==b||suspended(b)){if(gpu)gpu.canvas.hidden=true;b.canvas.style.opacity=b.opacity;return b.original.apply(this,args);}
      const s=runtime()?.xrSnapshot?.();if(s?.type!==b.type||s?.video!==b.video||s?.sceneId!==b.sceneId){unbind();return b.original.apply(this,args);}
      try{if(draw(b))return;}catch(e){fail(e);}
      return b.original.apply(this,args);
    };
    b.renderer.render=b.wrapper;
  }
  const timer=setInterval(tick,200);
  window.__sfvrpDesktopZoom={
    tick,setMode(m){mode=validMode(m);zoom=1;const p=preferences();p.desktopZoomType=mode;try{localStorage.setItem(key,JSON.stringify(p));}catch(_){}},
    capture(){tick();if(error)throw Error('Desktop zoom failed: '+error);if(!binding||suspended(binding))return null;const b=binding;try{if(!draw(b))throw Error('Wait for the desktop frame and camera to finish loading before capturing.');return view(b);}catch(e){if(!String(e.message).startsWith('Wait for'))fail(e);throw e;}},
    diagnostics:()=>({mode,zoom,active:!!binding,error,lastError,status,failures,retryLimit:3,rebindings,draws,uploads}),
    dispose(){disposed=true;clearInterval(timer);unbind();releaseGPU();}
  };
  tick();
})();
