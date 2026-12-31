/* Explicit per-scene projected covers. Never runs during scan or bulk generation. */
(() => {
  'use strict';
  window.__sfvrpThumbnails?.dispose();
  const WIDTH=3840,HEIGHT=2160,HFOV=Math.PI/2;
  function exportPreferences(){let p;try{p=JSON.parse(localStorage.getItem('sfvrp-thumbnail-export')||'{}');}catch(_){p={};}return {aspect:p?.aspect==='current'?'current':'16:9',resolution:p?.resolution===1080?1080:2160,quality:Number.isFinite(p?.quality)?Math.max(50,Math.min(100,Math.round(p.quality))):95};}
  function encode(canvas,settings){
    const h=settings.resolution===1080?1080:2160,w=h*16/9,scale=Math.min(1,w/canvas.width,h/canvas.height);
    let output=canvas;
    if(scale<1){output=document.createElement('canvas');output.width=Math.round(canvas.width*scale);output.height=Math.round(canvas.height*scale);const ctx=output.getContext('2d');ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(canvas,0,0,output.width,output.height);}
    const url=output.toDataURL('image/jpeg',settings.quality/100);if(!url.startsWith('data:image/jpeg'))throw Error('Thumbnail image export failed.');
    return {url,width:output.width,height:output.height};
  }
  let disposed=false,dialog=null,job=null,scheduled=null,releasePreview=null;
  const runtime=()=>window.__stashFisheyeVRPRuntime;
  const sceneId=()=>location.pathname.match(/^\/scenes\/(\d+)(?:\/|$)/)?.[1];
  const supported=t=>['180 LR','360 TB','190 LR','190 LR RF52','200 LR','220 LR MKX220','220 LR VRCA220'].includes(t);
  function selection(){
    const s=runtime()?.xrSnapshot?.();
    if(!s||!sceneId()||String(s.sceneId)!==sceneId())return null;
    const type=supported(s.type)?s.type:runtime().inferProjectionFromTags?.(s.tags||[]);
    return supported(type)?{...s,type}:null;
  }
  function preferences(){try{return JSON.parse(localStorage.getItem('sfvrp-compositor-preferences')||'{}');}catch(_){return {};}}
  const front=()=>({basis:[1,0,0,0,1,0,0,0,1],span:[1,.5625],zoom:1,origin:[0,0,0],kind:'frontal'});
  function aspectView(view,aspect){
    if(!['current','16:9'].includes(aspect))throw Error('Unsupported thumbnail aspect ratio.');
    if(!view?.span||view.span.length!==2||view.span.some(x=>!Number.isFinite(x)||x<=0))throw Error('Invalid captured view span.');
    return {...view,basis:[...view.basis],origin:[...(view.origin||[0,0,0])],span:[aspect==='16:9'?view.span[1]*16/9:view.span[0],view.span[1]]};
  }
  function optics(type,width,height,prefs={},view=front()){
    if(!supported(type)||!(width>0&&height>0))throw Error('Unsupported projection or missing video dimensions.');
    const rf=type==='190 LR RF52',profile=prefs.lensProfile||'sample-aligned-190';
    let c=window.__sfvrpRF52Layer.calibration(width,height,'left',rf?profile:'centered-190');
    if(rf&&view.kind==='desktop'){
      const cfg=runtime().custom[type],crop=Math.min(width/2,height),scale=crop/cfg.calibrationSize,eye=cfg.rightCircle;
      c={center:[((width/2-crop)/2+eye.x*scale)/width,((height-crop)/2+eye.y*scale)/height],radius:[eye.r*scale/width,eye.r*scale/height]};
    }
    return {mode:type==='180 LR'?1:type==='360 TB'?2:0,center:c.center,radius:c.radius,
      halfFov:(rf?(view.kind==='desktop'?190:profile==='raw-canon'?180:190):(runtime()?.custom?.[type]?.fov||190))*Math.PI/360};
  }
  function shaderView(view){
    const managed=!!view.desktopZoomType;
    return {zoom:managed&&view.desktopZoomType!=='radial'?1:view.zoom,
      radial:managed&&view.desktopZoomType==='radial'?1:0,
      sphere:(managed?view.desktopZoomType==='spherical':view.kind==='desktop'||view.nativeSpatialZoom)?1:0};
  }
  const vertex='attribute vec2 position;varying highp vec2 uv;void main(){uv=position*.5+.5;gl_Position=vec4(position,0.,1.);}';
  const fragment=`precision highp float;uniform sampler2D source;uniform int mode;
    uniform vec2 center;uniform vec2 radius;uniform float halfFov;uniform mat3 basis;
    uniform vec2 span;uniform float zoom;uniform float sphere;uniform float radialMapping;uniform vec2 lensMask;uniform vec3 eyeOrigin;varying highp vec2 uv;
    void main(){
      vec3 d=normalize(basis*vec3((uv*2.-1.)*span,-1.));
      if(radialMapping>.5){float a=acos(clamp(-d.z,-1.,1.))/zoom;if(a>3.14159265359){gl_FragColor=vec4(0.,0.,0.,1.);return;}vec2 r=length(d.xy)>.000001?normalize(d.xy):vec2(0.,1.);d=vec3(r*sin(a),-cos(a));}
      else if(sphere>.5){float a=dot(eyeOrigin,d);float t=-a+sqrt(max(0.,a*a+1.-dot(eyeOrigin,eyeOrigin)));d=normalize(eyeOrigin+t*d);}
      else if(mode>0&&zoom>1.){vec3 o=vec3(0.,0.,-(1.-1./zoom));float a=dot(o,d);d=normalize(o+(-a+sqrt(a*a+1.-dot(o,o)))*d);}
      float mask=1.;vec2 st;float lon=atan(d.x,-d.z),lat=asin(clamp(d.y,-1.,1.));
      if(mode>0&&sphere<.5&&radialMapping<.5){lon/=min(1.,zoom);lat/=min(1.,zoom);}
      if(mode==1){if(abs(lon)>1.570796327||abs(lat)>1.570796327){gl_FragColor=vec4(0.,0.,0.,1.);return;}st=vec2((lon/3.14159265359+.5)*.5,lat/3.14159265359+.5);}
      else if(mode==2){if(abs(lat)>1.570796327){gl_FragColor=vec4(0.,0.,0.,1.);return;}st=vec2(fract(lon/6.28318530718+.5),(lat/3.14159265359+.5)*.5+.5);}
      else{float p=length(d.xy);float r=acos(clamp(-d.z,-1.,1.))/halfFov/(radialMapping>.5?1.:zoom);
        if(lensMask.y>lensMask.x)mask=clamp((lensMask.y-r)/(lensMask.y-lensMask.x),0.,1.);
        if(r>1.){gl_FragColor=vec4(0.,0.,0.,1.);return;}
        st=center+(p>.000001?d.xy/p:vec2(0.))*r*radius;}
      if(st.x<0.||st.x>(mode==2?1.:.5)||st.y<0.||st.y>1.){gl_FragColor=vec4(0.,0.,0.,1.);return;}
      gl_FragColor=vec4(texture2D(source,st).rgb*mask,1.);
    }`;
  function render(source,type,prefs={},view=front(),captureCanvas=false){
    const width=source.videoWidth||source.width,height=source.videoHeight||source.height;
    if(!view.basis||view.basis.length!==9||!view.span||view.span.length!==2||![...view.basis,...view.span,...(view.origin||[0,0,0]),view.zoom].every(Number.isFinite)||view.span.some(x=>x<=0)||view.zoom<=0)throw Error('Invalid captured camera.');
    const o=optics(type,width,height,prefs,view),canvas=document.createElement('canvas'),aspect=view.span[0]/view.span[1];
    canvas.width=Math.min(WIDTH,Math.round(HEIGHT*aspect));canvas.height=Math.min(HEIGHT,Math.round(WIDTH/aspect));
    if(canvas.width<32||canvas.height<32)throw Error('Current view aspect ratio is unsupported.');
    const gl=canvas.getContext('webgl',{alpha:false,depth:false,antialias:false,preserveDrawingBuffer:true});
    if(!gl)throw Error('WebGL is unavailable for thumbnail rendering.');
    let program,texture,buffer;const shaders=[];
    try{
      if(Math.max(width,height)>gl.getParameter(gl.MAX_TEXTURE_SIZE))throw Error('This browser cannot upload this video resolution. Try generating on the laptop.');
      const compile=(kind,text)=>{const s=gl.createShader(kind);shaders.push(s);gl.shaderSource(s,text);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error('Thumbnail shader compilation failed.');return s;};
      program=gl.createProgram();gl.attachShader(program,compile(gl.VERTEX_SHADER,vertex));gl.attachShader(program,compile(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Thumbnail renderer initialization failed.');gl.useProgram(program);
      buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
      const a=gl.getAttribLocation(program,'position');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
      texture=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,source);
      gl.uniform1i(gl.getUniformLocation(program,'source'),0);gl.uniform1i(gl.getUniformLocation(program,'mode'),o.mode);
      gl.uniform2fv(gl.getUniformLocation(program,'center'),o.center);gl.uniform2fv(gl.getUniformLocation(program,'radius'),o.radius);gl.uniform1f(gl.getUniformLocation(program,'halfFov'),o.halfFov);
      gl.uniformMatrix3fv(gl.getUniformLocation(program,'basis'),false,view.basis);gl.uniform2fv(gl.getUniformLocation(program,'span'),view.span);
      const mapping=shaderView(view);gl.uniform1f(gl.getUniformLocation(program,'radialMapping'),mapping.radial);gl.uniform2fv(gl.getUniformLocation(program,'lensMask'),[0,0]);gl.uniform1f(gl.getUniformLocation(program,'zoom'),mapping.zoom);gl.uniform1f(gl.getUniformLocation(program,'sphere'),mapping.sphere);gl.uniform3fv(gl.getUniformLocation(program,'eyeOrigin'),view.origin||[0,0,0]);
      gl.viewport(0,0,canvas.width,canvas.height);gl.drawArrays(gl.TRIANGLES,0,6);
      if(gl.getError()!==gl.NO_ERROR||gl.isContextLost())throw Error('The browser could not render this video frame.');
      if(captureCanvas){const frozen=document.createElement('canvas');frozen.width=canvas.width;frozen.height=canvas.height;frozen.getContext('2d').drawImage(canvas,0,0);return frozen;}
      return encode(canvas,exportPreferences()).url;
    }finally{
      if(buffer)gl.deleteBuffer(buffer);if(texture)gl.deleteTexture(texture);if(program)gl.deleteProgram(program);shaders.forEach(s=>gl.deleteShader(s));gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }
  async function query(query,variables,signal){
    const response=await fetch('/graphql',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,variables}),signal});
    if(!response.ok)throw Error('Stash request failed (HTTP '+response.status+').');const result=await response.json();
    if(result.errors?.length)throw Error(result.errors.map(e=>e.message).join('; '));return result.data;
  }
  function sourceURL(snapshot,scene){
    const current=snapshot.video?.currentSrc;
    if(current&&/^https?:/.test(current)&&new URL(current).origin===location.origin&&!/\.m3u8|\.mpd/i.test(current))return current;
    const raw=scene.paths?.stream;if(!raw)throw Error('No directly playable scene stream is available.');
    const u=new URL(raw,location.href);
    if(/^\/scene\/[^/]+\/stream(?:[./]|$)/.test(u.pathname))return new URL(u.pathname+u.search,location.origin).href;
    if(u.origin!==location.origin||!/^https?:$/.test(u.protocol))throw Error('Thumbnail generation needs a same-origin Stash stream.');return u.href;
  }
  function waitVideo(video,ready,signal,action){
    return new Promise((resolve,reject)=>{
      let timer;
      const cleanup=()=>{clearTimeout(timer);for(const n of ['loadedmetadata','loadeddata','canplay','seeked','error'])video.removeEventListener(n,check);signal.removeEventListener('abort',abort);};
      const abort=()=>{cleanup();reject(new DOMException('Cancelled','AbortError'));};
      const check=()=>{if(signal.aborted)return abort();if(video.error){cleanup();reject(Error('Video decoding failed. Try a browser-playable stream on the laptop.'));}else if(ready()){cleanup();resolve();}};
      for(const n of ['loadedmetadata','loadeddata','canplay','seeked','error'])video.addEventListener(n,check);signal.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>{cleanup();reject(Error('Timed out decoding the thumbnail frame. No thumbnail was changed.'));},45000);
      try{action?.();check();}catch(e){cleanup();reject(e);}
    });
  }
  function close(){job?.abort();job=null;releasePreview?.();releasePreview=null;dialog?.remove();dialog=null;}
  function modal(){
    close();const root=document.createElement('div');root.className='sfvrp-thumbnail-dialog';root.style.cssText='position:fixed;inset:0;z-index:20000;background:#000a;display:grid;place-items:center;padding:20px';
    const box=document.createElement('div');box.className='card bg-dark text-white';box.style.cssText='width:min(960px,96vw);max-height:94vh;overflow:auto;padding:20px';root.append(box);
    const heading=document.createElement('h4');heading.textContent='Projected thumbnail';box.append(heading);
    const status=document.createElement('p');status.setAttribute('role','status');status.textContent='Loading frame…';box.append(status);
    const settings=exportPreferences(),fields=document.createElement('div');fields.style.cssText='display:flex;gap:20px;flex-wrap:wrap;margin-bottom:12px';box.append(fields);
    const resolutionLabel=document.createElement('label');resolutionLabel.textContent='Resolution ';const resolution=document.createElement('select');resolution.className='form-control';resolution.setAttribute('aria-label','Thumbnail resolution');
    for(const [value,label] of [[2160,'4K'],[1080,'1080p']]){const option=document.createElement('option');option.value=value;option.textContent=label;resolution.append(option);}resolution.value=settings.resolution;resolution.disabled=true;resolutionLabel.append(resolution);fields.append(resolutionLabel);
    const aspectLabel=document.createElement('label');aspectLabel.textContent='Aspect ratio ';const aspect=document.createElement('select');aspect.className='form-control';aspect.setAttribute('aria-label','Thumbnail aspect ratio');
    for(const [value,label] of [['current','Current view'],['16:9','16:9']]){const option=document.createElement('option');option.value=value;option.textContent=label;aspect.append(option);}aspect.value=settings.aspect;aspect.disabled=true;aspectLabel.append(aspect);fields.append(aspectLabel);
    const framing=document.createElement('p');framing.textContent='16:9 preserves the viewing direction and vertical field of view; it adjusts horizontal coverage without stretching.';box.append(framing);
    const qualityLabel=document.createElement('label');qualityLabel.textContent='JPEG quality ';const qualityValue=document.createElement('span');qualityValue.textContent=settings.quality;qualityLabel.append(qualityValue);const quality=document.createElement('input');quality.type='range';quality.min='50';quality.max='100';quality.step='1';quality.value=settings.quality;quality.disabled=true;quality.setAttribute('aria-label','JPEG quality');quality.style.display='block';qualityLabel.append(quality);fields.append(qualityLabel);
    quality.oninput=()=>{qualityValue.textContent=quality.value;};
    const image=document.createElement('img');image.alt='Projected thumbnail preview';image.hidden=true;image.style.cssText='width:100%;height:auto';box.append(image);
    const row=document.createElement('div');row.style.cssText='display:flex;gap:12px;margin-top:16px';box.append(row);
    const save=document.createElement('button');save.type='button';save.className='btn btn-primary';save.textContent='Save thumbnail';save.disabled=true;
    const cancel=document.createElement('button');cancel.type='button';cancel.className='btn btn-secondary';cancel.textContent='Cancel';cancel.onclick=close;row.append(save,cancel);
    document.body.append(root);dialog=root;cancel.focus();return {root,status,image,save,cancel,resolution,quality,qualityValue,aspect};
  }
  async function generate(mode,captured=null){
    if(!['default','current'].includes(mode))throw Error('Unknown thumbnail action.');
    const s=captured?.snapshot||selection();if(!s)return;
    if(window.__stashFisheyeXR?.diagnostics?.().active)return;
    // Capture immediately: later loading/decoding must not change the requested timestamp.
    const id=String(s.sceneId),page=location.pathname,requested=mode==='current'?Number(s.video?.currentTime):null,prefs=captured?.preferences||preferences();
    const ui=modal(),abort=new AbortController();job=abort;const signal=abort.signal;
    ui.root.dataset.scenePage=page;
    let v,restore;
    const valid=()=>!disposed&&!signal.aborted&&dialog===ui.root&&location.pathname===page;
    try{
      const view=aspectView(mode==='default'?front():captured?.view||runtime()?.thumbnailView?.()||front(),'current');
      const data=await query('query SFVRPThumbnail($id: ID!){findScene(id:$id){id paths{stream} files{duration}}}',{id},signal);
      if(!valid())return;
      const scene=data.findScene;if(!scene)throw Error('Scene not found.');
      const live=runtime()?.xrSnapshot?.();
      if(String(live?.sceneId)!==id||!live.video?.pause)throw Error('Open this scene before generating its thumbnail.');
      v=live.video;const saved={time:v.currentTime,paused:v.paused,source:v.currentSrc||v.src};
      v.pause();restore=saved;
      await waitVideo(v,()=>v.readyState>=1,signal,()=>{if(v.readyState===0)v.load();});
      const duration=Number(v.duration);if(!(Number.isFinite(duration)&&duration>0))throw Error('Video duration is unavailable.');
      const target=mode==='default'?duration*.2:requested;
      if(!Number.isFinite(target)||target<0||target>duration)throw Error('Current player timestamp is unavailable or outside the video.');
      const time=Math.min(target,Math.max(0,duration-.05));
      await waitVideo(v,()=>!v.seeking&&v.readyState>=2&&Math.abs(v.currentTime-time)<.08,signal,()=>{v.currentTime=time;});
      if(!valid())return;
      await new Promise(resolve=>setTimeout(resolve,120));if(!valid())return;
      // Render both framings synchronously from the same paused decoded frame before
      // restoring playback. Preview changes never seek or read the live video again.
      const frozen={};releasePreview=()=>{for(const c of new Set(Object.values(frozen))){c.width=c.height=1;}for(const k of Object.keys(frozen))delete frozen[k];};
      frozen.current=render(v,s.type,prefs,view,true);
      frozen['16:9']=Math.abs(view.span[0]/view.span[1]-16/9)<1e-12?frozen.current:render(v,s.type,prefs,aspectView(view,'16:9'),true);
      if(!valid()){releasePreview?.();return;}
      let image,exportGeneration=0;
      const updateExport=async()=>{
        if(!valid())return;const generation=++exportGeneration;ui.save.disabled=true;
        try{const settings={aspect:ui.aspect.value,resolution:Number(ui.resolution.value),quality:Number(ui.quality.value)},result=encode(frozen[settings.aspect],settings);image=result.url;
          try{localStorage.setItem('sfvrp-thumbnail-export',JSON.stringify(settings));}catch(_){}
          ui.image.src=image;await ui.image.decode();if(!valid()||generation!==exportGeneration)return;ui.image.hidden=false;ui.status.textContent=(s.title||'Scene '+id)+' · '+s.type+' · '+time.toFixed(2)+' s · '+(mode==='default'?'Frontal view, default zoom':view.kind+' view, captured zoom')+' · '+result.width+' × '+result.height+' · '+(settings.aspect==='16:9'?'16:9':'Current view')+' · JPEG '+settings.quality+'. Saving replaces this scene’s thumbnail.';ui.save.disabled=false;
        }catch(e){if(valid()&&generation===exportGeneration)ui.status.textContent='Export failed: '+e.message;}
      };
      ui.aspect.disabled=false;ui.aspect.onchange=updateExport;ui.resolution.disabled=false;ui.quality.disabled=false;ui.resolution.onchange=updateExport;ui.quality.onchange=updateExport;updateExport();
      ui.save.onclick=async()=>{
        if(!valid()||ui.save.disabled)return;ui.save.disabled=true;ui.cancel.disabled=true;ui.aspect.disabled=true;ui.resolution.disabled=true;ui.quality.disabled=true;ui.status.textContent='Saving…';
        try{
          // Do not abort an in-flight write: its outcome must be reported accurately.
          const saved=await query('mutation SFVRPSaveThumbnail($input: SceneUpdateInput!){sceneUpdate(input:$input){id paths{screenshot}}}',{input:{id,cover_image:image}});
          if(String(saved?.sceneUpdate?.id)!==id)throw Error('Stash did not confirm the thumbnail save.');
          ui.status.textContent='Thumbnail saved.';ui.cancel.textContent='Close';
          if(sceneId()===id)try{const refresh=window.__sfvrpSceneBridge?.current?.()?.onRefreshScene;if(refresh)await refresh();else ui.status.textContent='Thumbnail saved. Reload the scene to refresh its displayed cover.';}catch(_){ui.status.textContent='Thumbnail saved. Reload the scene to refresh its displayed cover.';}
        }catch(e){ui.status.textContent='Save failed: '+e.message;ui.save.disabled=false;ui.aspect.disabled=false;ui.resolution.disabled=false;ui.quality.disabled=false;}
        finally{ui.cancel.disabled=false;}
      };
    }catch(e){if(valid()&&e.name!=='AbortError'){ui.status.textContent=e.message;ui.cancel.textContent='Close';}}
    finally{
      if(v&&restore&&location.pathname===page&&(v.currentSrc||v.src)===restore.source){
        try{v.currentTime=restore.time;if(!restore.paused)Promise.resolve(v.play()).catch(()=>{});else v.pause();}catch(_){}
      }
    }
  }
  function mount(){
    if(dialog?.dataset.scenePage&&dialog.dataset.scenePage!==location.pathname)close();
    if(disposed)return;const s=selection(),id=sceneId();
    for(const n of document.querySelectorAll('[data-sfvrp-thumbnail]'))if(!s||n.dataset.sceneId!==id)n.remove();
    const menu=document.querySelector('#operation-menu')?.closest('.dropdown')?.querySelector('.dropdown-menu');
    if(!s||!menu||menu.querySelector('[data-sfvrp-thumbnail]'))return;
    for(const [mode,label] of [['default','Generate projected thumbnail (default)'],['current','Generate projected thumbnail from current']]){
      const b=document.createElement('button');b.type='button';b.className='dropdown-item bg-secondary text-white';b.dataset.sfvrpThumbnail=mode;b.dataset.sceneId=id;b.textContent=label;
      b.onclick=e=>{e.preventDefault();e.stopPropagation();void generate(mode);};menu.append(b);
    }
  }
  const observer=new MutationObserver(()=>{if(!scheduled)scheduled=setTimeout(()=>{scheduled=null;mount();},50);});observer.observe(document.body,{childList:true,subtree:true});
  const timer=setInterval(mount,1000);mount();
  window.__sfvrpThumbnails={shader:{vertex,fragment},shaderView,generate,render,optics,front,aspectView,selection,sourceURL,waitVideo,dispose(){disposed=true;observer.disconnect();clearInterval(timer);clearTimeout(scheduled);close();document.querySelectorAll('[data-sfvrp-thumbnail]').forEach(n=>n.remove());}};
})();
