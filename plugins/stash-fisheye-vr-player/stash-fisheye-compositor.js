/* RF52 compositor experiment. Original calibration: SFVRP v0.5.2.

 * WebGL converts source pixels to a head-independent panorama; WebXR presents it.

 * No XRProjectionLayer, texture arrays, eye-camera matrices or depth buffers.

 */

(() => {

  'use strict';

  // Upstream circle constants are used with aperture=180. Keep the existing

  // 95-degree output cap/allocation; test only the source radius-angle scale.

  const HALF_FOV=95*Math.PI/180, RADIUS_HALF_FOV=Math.PI/2;

  function sourceMatchedWidth(width,height){

    if(!(width>0&&height>0))throw Error('Source dimensions unavailable');

    // Match the larger calibrated lens diameter's samples per degree along

    // a radial great circle. This is a sampling target, not lossless mapping.

    const diameter=2*1849*Math.min(width/2,height)/4096;

    return Math.max(2048,Math.ceil(diameter*360/190/256)*256);

  }

  function edgeWidth(width,height){return 2*Math.max(2*Math.PI/width,Math.PI/height)/RADIUS_HALF_FOV;}

  function qualityPlan(width,height,mode,fov){

    const matched=fov?Math.ceil(Math.min(width/2,height)*360/fov/128)*128:sourceMatchedWidth(width,height);

    if(mode==='compact'){

      // Same radial angular sampling target, using only the 95-degree polar

      // cap. Finer allocation increments avoid unnecessary 8K padding.

      const diameter=fov?Math.min(width/2,height):2*1849*Math.min(width/2,height)/4096;

      const cap=fov?fov/2:95;

      let w=Math.max(2048,Math.ceil(diameter*360/(fov||190)/128)*128);

      const requested=w;let h=Math.ceil(w*cap/360/2)*2,miB=w*h*8/1048576;

      if(fov){while(miB>100&&w>2048){w-=128;h=Math.ceil(w*cap/360/2)*2;miB=w*h*8/1048576;}}

      if(miB>100)throw Error('Compact panorama exceeds the 100 MiB experimental output budget; use Auto or High');

      return {mode,sourceMatchedEyeWidth:matched,selectedEyeWidth:w,selectedEyeHeight:h,

        limited:w<requested,reason:w<requested?'100 MiB output budget limits source-matched target':'Lens-axis panorama',

        mapping:'lens-axis polar cap',angularExtentDegrees:[360,cap],

        estimatedOutputColorMiB:miB};

    }

    // Interim ceiling based on Quest 2 reports, not a universal GPU limit.

    // Do not allocate the 8K source-matched target that froze the headset.

    if(mode==='source'&&matched>5120)throw Error('Source matched exceeds the tested 5120-per-eye budget; use Auto or High. Larger targets are disabled after an 8K headset freeze.');

    if(!['auto','source',2048,3072,4096].includes(mode))throw Error('Unsupported panorama quality size');

    const fallback=mode==='auto'&&matched>5120;

    const selected=mode==='auto'?(fallback?4096:matched):mode==='source'?matched:mode;

    return {mode,sourceMatchedEyeWidth:matched,selectedEyeWidth:selected,

      limited:fallback,reason:fallback?'High fallback: larger source-matched allocation disabled after Quest 2 freeze':'',

      estimatedOutputColorMiB:selected*selected*4/1048576};

  }

  function edgeCoverage(r,width,height){

    const t=Math.max(0,Math.min(1,(1-r)/edgeWidth(width,height)));

    return t*t*(3-2*t);

  }

  function compactDirection(u,v){

    const lon=(u-.5)*2*Math.PI,theta=(1-v)*HALF_FOV;

    return [Math.sin(lon)*Math.sin(theta),-Math.cos(lon)*Math.sin(theta),-Math.cos(theta)];

  }

  function compactOrientation(yaw){

    // q_yaw * q_x(-90 degrees): the layer's north pole points forward.

    const s=Math.sin(yaw/2),c=Math.cos(yaw/2),k=Math.SQRT1_2;

    return {x:-c*k,y:s*k,z:s*k,w:c*k};

  }

  function calibration(width,height,eye,profile='raw-canon'){

    if(!['raw-canon','centered-190','sample-aligned-190'].includes(profile))throw Error('Unsupported lens profile');

    if(profile!=='raw-canon'){

      const r=Math.min(width/2,height)/2;

      const aligned=profile==='sample-aligned-190'&&eye==='right';

      return {center:[(eye==='left'?.25:.75)-(aligned?.01*(width/2)/width:0),.5],

        radius:[r*(aligned?1.0045:1)/width,r*(aligned?1.0045:1)/height]};

    }

    const ew=width/2,scale=Math.min(ew,height)/4096;

    const [x,y,r]=eye==='left'?[1955,2037,1845]:[2130,2041,1849];

    // Upstream ImageSharp crop centres are top-origin. Upload is flipped in Y.

    // The lens radius remains positive: upward rays increase texture V.

    return {center:[((eye==='left'?0:ew)+(ew-4096*scale)/2+x*scale)/width,

      1-((height-4096*scale)/2+y*scale)/height],radius:[r*scale/width,r*scale/height]};

  }

  function sourceEye(displayEye,mode='original'){

    if(!['original','swap','left-mono','right-mono'].includes(mode))throw Error('Unsupported XR eye mapping');

    if(mode==='left-mono')return 'left';

    if(mode==='right-mono')return 'right';

    return mode==='swap'?(displayEye==='left'?'right':'left'):displayEye;

  }

  // CPU reference uses source top-origin calibration and bottom-origin GL UV.

  function mapDirection(width,height,eye,x,y,z){

    const n=Math.hypot(x,y,z),theta=Math.acos(Math.max(-1,Math.min(1,-z/n))),r=theta/RADIUS_HALF_FOV;

    const c=calibration(width,height,eye),p=Math.hypot(x,y);

    return {uv:[c.center[0]+(p?x/p:0)*r*c.radius[0],c.center[1]+(p?y/p:0)*r*c.radius[1]],

      mask:r>1?0:width===8000&&height===4000?Math.max(0,Math.min(1,(.995-r)/.025)):1};

  }

  const vertex=`attribute vec2 position; varying vec2 uv;

    void main(){uv=position*.5+.5;gl_Position=vec4(position,0.,1.);}`;

  // Decode the six corner tiles in source coordinates, before lens reprojection.

  // Source top-origin: first-eye upper/lower semicircles are at bottom/top centre;

  // second-eye quadrants are in diagonally opposite frame corners (DeoVR layout).

  const passthroughShader=`

    uniform float alphaDebug; uniform float arMode; uniform vec3 keyColor; uniform float keyThreshold; uniform float keySoftness; uniform float layerOpacity; uniform float matteRadius;

    uniform vec2 sourceSize; uniform highp sampler2D alphaVideo;

    vec4 emptyPixel(){return vec4(0.,0.,0.,arMode>.5?0.:1.);}

    float packedAlpha(vec2 st){

      vec2 p=clamp(vec2((st.x-sourceBounds.x)*2.,1.-st.y),0.,1.);

      vec2 scale=vec2(.4*sourceSize.y/sourceSize.x,.4);

      vec2 base,part;

      if(sourceBounds.x<.25){

        base=vec2(.5-scale.x*.5,p.y<.5?1.-scale.y*.5:0.);

        part=vec2(p.x,p.y<.5?p.y:p.y-.5);

      }else{

        base=vec2(p.x<.5?1.-scale.x*.5:0.,p.y<.5?1.-scale.y*.5:0.);

        part=vec2(p.x<.5?p.x:p.x-.5,p.y<.5?p.y:p.y-.5);

      }

      vec2 extent=vec2(sourceBounds.x<.25?scale.x:scale.x*.5,scale.y*.5);

      vec2 q=clamp(base+part*scale,base+.5/sourceSize,base+extent-.5/sourceSize);

      return texture2D(alphaVideo,vec2(q.x,1.-q.y)).r;

    }

    vec4 cubicWeights(float f){
      float f2=f*f,f3=f2*f;
      return vec4(1.-3.*f+3.*f2-f3,4.-6.*f2+3.*f3,1.+3.*f+3.*f2-3.*f3,f3)/6.;
    }
    float reconstructedAlpha(vec2 st){
      // Cubic B-spline reconstruction using four bilinear lookups. All weights
      // are positive: no ringing/negative opacity around the silhouette.
      // Work in the continuous, unpacked mask grid, not the six packed tiles.
      vec2 p=clamp(vec2((st.x-sourceBounds.x)*2.,1.-st.y),0.,1.);
      float size=.4*sourceSize.y;
      vec2 pixel=p*size-.5,base=floor(pixel),f=fract(pixel);
      vec4 wx=cubicWeights(f.x),wy=cubicWeights(f.y);
      vec2 gx=vec2(wx.x+wx.y,wx.z+wx.w),gy=vec2(wy.x+wy.y,wy.z+wy.w);
      vec2 x=(base.x+vec2(-1.+wx.y/gx.x,1.+wx.w/gx.y)+.5)/size;
      vec2 y=(base.y+vec2(-1.+wy.y/gy.x,1.+wy.w/gy.y)+.5)/size;
      // Each lookup goes through tile selection and its half-texel clamp.
      float a=packedAlpha(vec2(sourceBounds.x+x.x*.5,1.-y.x));
      float b=packedAlpha(vec2(sourceBounds.x+x.y*.5,1.-y.x));
      float c=packedAlpha(vec2(sourceBounds.x+x.x*.5,1.-y.y));
      float d=packedAlpha(vec2(sourceBounds.x+x.y*.5,1.-y.y));
      return dot(vec2(a*gx.x+b*gx.y,c*gx.x+d*gx.y),gy);
    }
    float filteredAlpha(vec2 st){
      if(matteRadius<=0.)return packedAlpha(st);
      float a=reconstructedAlpha(st);
      if(matteRadius<1.)return mix(packedAlpha(st),a,matteRadius);
      if(matteRadius<=1.)return a;
      // Extra softness above the default; default requires only four reads.
      vec2 d=(matteRadius-1.)*vec2(1.25,2.5)/sourceSize.y;
      return .5*a+.125*(reconstructedAlpha(st+vec2(d.x,0.))+reconstructedAlpha(st-vec2(d.x,0.))
        +reconstructedAlpha(st+vec2(0.,d.y))+reconstructedAlpha(st-vec2(0.,d.y)));
    }
    vec4 outputPixel(vec2 st,float mask){

      vec3 rgb=texture2D(video,st).rgb;

      if(arMode<.5)return vec4(rgb*mask,1.);

      float alpha=1.;

      if(arMode<1.5)alpha=filteredAlpha(st);

      else{

        // Hue/chroma direction is stable under lighting and exposure changes.
        // The old absolute chroma distance missed darker green backgrounds.
        vec2 c=vec2(rgb.r-rgb.g,rgb.b-rgb.g);
        vec2 k=vec2(keyColor.r-keyColor.g,keyColor.b-keyColor.g);
        float distance=length(c/max(length(c),.00001)-k/max(length(k),.00001))*.5;
        float hi=max(rgb.r,max(rgb.g,rgb.b)),lo=min(rgb.r,min(rgb.g,rgb.b));
        float saturation=(hi-lo)/max(hi,.00001);
        float chromatic=smoothstep(.06,.18,saturation)*step(.0001,length(k));
        alpha=1.-chromatic*(1.-smoothstep(keyThreshold,keyThreshold+keySoftness,distance));
      }

      if(arMode<1.5&&alphaDebug>.5)return vec4(vec3(alpha*mask),1.);
      alpha*=mask*layerOpacity;return vec4(rgb*alpha,alpha);

    }

  `;

  const fragment=`precision highp float;

    varying vec2 uv; uniform sampler2D video; uniform vec2 center; uniform vec2 radius;

    uniform float capAngle; uniform float zoom; uniform float sphericalZoom; uniform float maskEnabled; uniform float edgeFade; uniform float radiusHalfFov;

    uniform vec2 maskCenter; uniform vec2 maskRadius;

    uniform vec2 sampleRotation; uniform vec2 otherRotation; uniform float sharedMask;

    uniform vec2 otherCenter; uniform vec2 otherRadius;

    uniform vec2 otherMaskCenter; uniform vec2 otherMaskRadius;

    uniform vec2 sourceBounds;

    ${passthroughShader}

    vec2 rotateSource(vec2 d,vec2 rotation){return vec2(rotation.x*d.x-rotation.y*d.y,rotation.y*d.x+rotation.x*d.y);}

    float protectedRadius(vec2 direction,float r,vec2 st){

      float mr=length((st-maskCenter)/maskRadius);

      if(sharedMask>.5){

        vec2 otherST=otherCenter+rotateSource(direction,otherRotation)*r*otherRadius;

        mr=max(mr,length((otherST-otherMaskCenter)/otherMaskRadius));

      }

      return mr;

    }

    float sourceAngle(float angle){
      if(sphericalZoom<.5)return angle/zoom;
      float k=1.-1./zoom,cs=cos(angle),sn=sin(angle);
      float t=-k*cs+sqrt(max(0.,1.-k*k*sn*sn));
      return atan(t*sn,k+t*cs);
    }
    void main(){

      float lon=(uv.x-.5)*6.28318530718;

      float lat=(uv.y-.5)*3.14159265359;

      vec3 d=vec3(sin(lon)*cos(lat),sin(lat),-cos(lon)*cos(lat));

      float r=sourceAngle(acos(clamp(-d.z,-1.,1.)))/radiusHalfFov;

      if(r>1.){gl_FragColor=emptyPixel();return;}

      float p=length(d.xy);vec2 direction=p>0.000001?d.xy/p:vec2(0.);

      vec2 st=center+rotateSource(direction,sampleRotation)*r*radius;

      // Keep protection anchored to original source pixels.

      if(st.x<sourceBounds.x||st.x>sourceBounds.y||st.y<0.||st.y>1.){

        gl_FragColor=emptyPixel();return;

      }

      float maskR=protectedRadius(direction,r,st);

      float mask=maskEnabled>.5?clamp((.995-maskR)/.025,0.,1.):1.;

      if(maskEnabled>1.5)mask=smoothstep(0.,1.,clamp((.995-maskR)/.028125,0.,1.));

      // Fade only inward: never reveal pixels outside the established lens crop.

      mask*=smoothstep(0.,edgeFade,1.-r);

      // Fully masked pixels need no video texture read. Interior/fade unchanged.

      if(mask<=0.){gl_FragColor=emptyPixel();return;}

      gl_FragColor=outputPixel(st,mask);

    }`;

  const compactFragment=`precision highp float;

    varying vec2 uv; uniform sampler2D video; uniform vec2 center; uniform vec2 radius;

    uniform float capAngle; uniform float zoom; uniform float sphericalZoom; uniform float maskEnabled; uniform float edgeFade; uniform float radiusHalfFov;

    uniform vec2 maskCenter; uniform vec2 maskRadius;

    uniform vec2 sampleRotation; uniform vec2 otherRotation; uniform float sharedMask;

    uniform vec2 otherCenter; uniform vec2 otherRadius;

    uniform vec2 otherMaskCenter; uniform vec2 otherMaskRadius;

    uniform vec2 sourceBounds;

    ${passthroughShader}

    vec2 rotateSource(vec2 d,vec2 rotation){return vec2(rotation.x*d.x-rotation.y*d.y,rotation.y*d.x+rotation.x*d.y);}

    float protectedRadius(vec2 direction,float r,vec2 st){

      float mr=length((st-maskCenter)/maskRadius);

      if(sharedMask>.5){

        vec2 otherST=otherCenter+rotateSource(direction,otherRotation)*r*otherRadius;

        mr=max(mr,length((otherST-otherMaskCenter)/otherMaskRadius));

      }

      return mr;

    }

    float sourceAngle(float angle){
      if(sphericalZoom<.5)return angle/zoom;
      float k=1.-1./zoom,cs=cos(angle),sn=sin(angle);
      float t=-k*cs+sqrt(max(0.,1.-k*k*sn*sn));
      return atan(t*sn,k+t*cs);
    }
    void main(){

      float lon=(uv.x-.5)*6.28318530718;

      float r=sourceAngle((1.-uv.y)*capAngle)/radiusHalfFov;

      vec2 direction=vec2(sin(lon),-cos(lon));

      vec2 st=center+rotateSource(direction,sampleRotation)*r*radius;

      if(r>1.){gl_FragColor=emptyPixel();return;}

      // Keep protection anchored to original source pixels.

      if(st.x<sourceBounds.x||st.x>sourceBounds.y||st.y<0.||st.y>1.){

        gl_FragColor=emptyPixel();return;

      }

      float maskR=protectedRadius(direction,r,st);

      float mask=maskEnabled>.5?clamp((.995-maskR)/.025,0.,1.):1.;

      if(maskEnabled>1.5)mask=smoothstep(0.,1.,clamp((.995-maskR)/.028125,0.,1.));

      mask*=smoothstep(0.,edgeFade,1.-r);

      // Fully masked pixels need no video texture read. Interior/fade unchanged.

      if(mask<=0.){gl_FragColor=emptyPixel();return;}

      gl_FragColor=outputPixel(st,mask);

    }`;

  // Equirectangular sources use the same persistent, decoded-frame upload lifecycle
  // as fisheye, with no XRMediaBinding layer recycling or hidden playback pulses.
  function nativePlan(w,h,type){
    const ew=type==='180 LR'?w/2:w,eh=type==='180 LR'?h:h/2;
    if(!(ew>0&&eh>0))throw Error('Source dimensions unavailable');
    const scale=Math.min(1,8192/ew,4096/eh,Math.sqrt(100*1048576/(8*ew*eh)));
    const width=Math.max(2,Math.floor(ew*scale/2)*2),height=Math.max(2,Math.floor(eh*scale/2)*2);
    return {mode:'source-matched equirectangular',sourceMatchedEyeWidth:ew,selectedEyeWidth:width,selectedEyeHeight:height,limited:scale<1,estimatedOutputColorMiB:width*height*8/1048576};
  }
  const nativeFragment=`precision highp float;varying vec2 uv;uniform highp sampler2D video;
    uniform float zoom,nativeHalfTurn,nativeEye;uniform vec2 sourceSize;
    void main(){
      float lon=(uv.x-.5)*nativeHalfTurn*2.,lat=(uv.y-.5)*3.14159265359;
      vec3 d=vec3(sin(lon)*cos(lat),sin(lat),-cos(lon)*cos(lat));
      float theta=acos(clamp(-d.z,-1.,1.)),angle=theta/zoom;
      if(angle>3.14159265359){gl_FragColor=vec4(0.,0.,0.,1.);return;}
      vec2 radial=length(d.xy)>.000001?normalize(d.xy):vec2(0.,1.);
      vec3 q=abs(zoom-1.)<.00001?d:vec3(radial*sin(angle),-cos(angle));
      float slon=atan(q.x,-q.z),slat=asin(clamp(q.y,-1.,1.));
      if(nativeHalfTurn<2.&&abs(slon)>nativeHalfTurn){gl_FragColor=vec4(0.,0.,0.,1.);return;}
      vec2 st=vec2(slon/(nativeHalfTurn*2.)+.5,slat/3.14159265359+.5);
      vec2 lo,hi;
      if(nativeHalfTurn<2.){lo=vec2(nativeEye*.5,0.);hi=lo+vec2(.5,1.);}
      else{lo=vec2(0.,(1.-nativeEye)*.5);hi=lo+vec2(1.,.5);}
      st=clamp(mix(lo,hi,st),lo+.5/sourceSize,hi-.5/sourceSize);
      gl_FragColor=vec4(texture2D(video,st).rgb,1.);
    }`;
  // Exactly one panorama context/binding per XR session. Scene renderers own only
  // their layer, program, source texture and callbacks, never a fresh context.
  const sessionContexts=new WeakMap(),endedSessions=new WeakSet();
  function acquireContext(session,alpha,report){
    if(endedSessions.has(session))throw Error('XR session has already ended');
    let pool=sessionContexts.get(session);
    if(!pool){
      const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
      const gl=canvas.getContext('webgl',{xrCompatible:true,alpha,antialias:false,depth:false,stencil:false});
      if(!gl)throw Error('WebGL unavailable for panorama conversion');
      pool={canvas,gl,alpha,leased:false,closed:false,binding:null,stats:{panoramaContextsCreated:1,rendererCreations:0,rendererDisposals:0,liveRenderers:0,peakLiveRenderers:0,layerCreations:0,sessionEnded:false}};
      sessionContexts.set(session,pool);
      session.addEventListener?.('end',()=>{pool.closed=true;pool.stats.sessionEnded=true;endedSessions.add(session);sessionContexts.delete(session);},{once:true});
    }
    if(pool.closed||pool.gl.isContextLost())throw Error('Panorama context is unavailable');
    if(pool.leased)throw Error('Previous panorama renderer must be disposed before replacement');
    if(pool.alpha!==alpha)throw Error('Panorama transparency mode changed inside one XR session');
    pool.leased=true;pool.stats.rendererCreations++;pool.stats.liveRenderers++;pool.stats.peakLiveRenderers=Math.max(pool.stats.peakLiveRenderers,pool.stats.liveRenderers);
    report.resourceLifecycle=pool.stats;
    return pool;
  }

  async function create(session,space,video,report,onFailure,eyeWidth=2048,options={}){

    const nativeType=options.nativeType;
    const eyeMode=options.eyeMode||'original';let maskMode=options.maskMode||'calibrated';

    const lensProfile=options.lensProfile||'raw-canon';

    const ar=options.ar||{mode:'off'},arEnabled=ar.mode!=='off';

    if(!['off','alpha','chroma'].includes(ar.mode))throw Error('Unsupported passthrough matte');

    if(arEnabled&&session.environmentBlendMode!=='alpha-blend')throw Error('Passthrough needs an alpha-blend immersive AR session');

    if(ar.mode==='alpha'&&Math.abs(video.videoWidth/video.videoHeight-2)>.01)throw Error('Packed alpha requires a 2:1 SBS fisheye source');

    calibration(video.videoWidth,video.videoHeight,'left',lensProfile);

    const radiusHalfFov=options.fov ? options.fov*Math.PI/360 : lensProfile!=='raw-canon'?HALF_FOV:RADIUS_HALF_FOV;

    if(options.fov && ![190,200,220].includes(options.fov))throw Error('Unsupported fisheye FOV');



    sourceEye('left',eyeMode);

    if(!['calibrated','soft','shared','off'].includes(maskMode))throw Error('Unsupported XR mask selection');

    const qualityMode=eyeWidth;

    const plan=nativeType?nativePlan(video.videoWidth,video.videoHeight,nativeType):qualityPlan(video.videoWidth,video.videoHeight,qualityMode,options.fov);

    eyeWidth=plan.selectedEyeWidth;

    const compact=!nativeType&&qualityMode==='compact',eyeHeight=plan.selectedEyeHeight||eyeWidth/2;

    const separateEyes=eyeWidth>4096,layerLayout=options.packing==='top-bottom'?'stereo-top-bottom':separateEyes?'stereo':'stereo-left-right';

    const pool=acquireContext(session,arEnabled,report),{canvas,gl}=pool;

    let zoom=1,zoomType='radial';

    let ended=false,layer,program,buffer,texture,fbo,callback=null,dirty=true,uploaded=false,lastTime=-1,lastUpload=0,seekRefreshUntil=0,stillCallback=null,stillGeneration=0;
    function cancelStillFrame(){stillGeneration++;if(stillCallback!==null)video.cancelVideoFrameCallback?.(stillCallback);stillCallback=null;}
    function armStillFrame(){
      if(!options.stillOnly||!video.paused||!video.requestVideoFrameCallback||ended)return;
      cancelStillFrame();const generation=stillGeneration,target=video.currentTime;
      stillCallback=video.requestVideoFrameCallback((_,metadata)=>{
        if(ended||generation!==stillGeneration)return;stillCallback=null;
        // A queued notification can describe a frame from before this seek even
        // when currentTime already reports the destination. Do not use it to
        // invalidate the held still. The bounded seek refresh remains available.
        if(video.currentTime!==target||(Number.isFinite(metadata?.mediaTime)&&Math.abs(metadata.mediaTime-target)>.1)){
          stats.ignoredStaleStillNotifications=(stats.ignoredStaleStillNotifications||0)+1;return;
        }
        if(video.paused&&!video.seeking){dirty=true;seekRefreshUntil=performance.now()+300;}
      });
    }
    function frameAvailable(){dirty=true;if(video.paused)seekRefreshUntil=performance.now()+300;armStillFrame();}
    video.addEventListener?.('seeking',cancelStillFrame);video.addEventListener?.('play',cancelStillFrame);
    video.addEventListener?.('seeked',frameAvailable);
    video.addEventListener?.('loadeddata',frameAvailable);

    const uniforms=new Map();

    function uniform(name){

      if(!uniforms.has(name))uniforms.set(name,gl.getUniformLocation(program,name));

      return uniforms.get(name);

    }

    const rotations={

      left:[1,0],

      right:lensProfile==='sample-aligned-190'?[Math.cos(.36*Math.PI/180),Math.sin(.36*Math.PI/180)]:[1,0]

    };

    const optical=Object.fromEntries(['left','right'].map(src=>[src,calibration(video.videoWidth,video.videoHeight,src,lensProfile)]));

    const masks=Object.fromEntries(['left','right'].map(src=>[src,calibration(video.videoWidth,video.videoHeight,src,'raw-canon')]));

    const shaders=[];

    const stats=report.conversion={stage:'Context created',passthrough:ar,uploads:0,eyeDraws:0,reusedCallbacks:0,

      requestedEyeSize:[eyeWidth,eyeHeight],qualityMode,qualityPlan:plan,sourceDimensions:[video.videoWidth,video.videoHeight],

      uploadTotalMs:0,averageUploadMs:0,maxUploadMs:0,timingNote:'CPU upload-call duration only; not GPU/compositor timing',

      estimatedOutputColorMiB:eyeWidth*eyeHeight*2*4/1048576,

      conversionOptimization:'CPU-precomputed rotations and calibration; cached uniforms; masked texture reads skipped',

      panoramaMapping:compact?'lens-axis polar cap':'full sphere',

      angularExtentDegrees:compact?[360,options.fov?options.fov/2:95]:[360,180],

      eyeMode,maskMode,lensProfile,calibrationYOrigin:'top-origin source centre converted to bottom-origin UV (UNPACK_FLIP_Y_WEBGL=true)',calibratedDiameterDegrees:lensProfile!=='raw-canon'?190:180,previousDiameterDegrees:190,radiusConvention:lensProfile!=='raw-canon'?'Processed centred circles; 190-degree diameter':'Raw upstream aperture=180 comparison',

      sourceEyeByDisplayEye:Object.fromEntries(['left','right'].map(eye=>[eye,(sourceEye(eye,eyeMode)==='left'?'source half 0':'source half 1')+' / '+lensProfile])),

      sourceCircles:Object.fromEntries(['left','right'].map(eye=>{

        const c=calibration(video.videoWidth,video.videoHeight,sourceEye(eye,eyeMode),lensProfile);

        return [eye,{centerPixels:[c.center[0]*video.videoWidth,(1-c.center[1])*video.videoHeight],radiusPixels:c.radius[1]*video.videoHeight}];

      })),

      calibration:options.fov?`Generic centred equidistant fisheye, ${options.fov} degrees; no lens-specific calibration`:lensProfile==='sample-aligned-190'?'Sample-derived centred190; second-source x shift -1% of half-width, radius x1.0045, inverse sampling roll +0.36 degrees':lensProfile!=='raw-canon'?'Centered circles filling each source half; 190 degrees; original source-space shoulder footprint':'v0.5.2 circles; 180-degree radius test; top-origin conversion',

      shoulderMaskCoordinates:maskMode==='shared'?'Intersection of both original source masks at each output direction':'Original source masks per eye',

      sampleAlignment:lensProfile==='sample-aligned-190'?{scope:'Supplied still frame; not universal Canon calibration',secondHalfXOffsetFraction:-.01,secondRadiusScale:1.0045,secondSamplingRollDegrees:.36}:null,

      presentation:'XRWebGLBinding → XREquirectLayer; '+(separateEyes?'separate 2D eye textures':'2D stereo-left-right'),viewports:{},framebufferStatus:null};

    const lost=e=>{e.preventDefault();if(!ended)onFailure(Error('RF52 conversion graphics context lost'));};

    if(options.fov){stats.calibratedDiameterDegrees=options.fov;stats.radiusConvention='Generic equidistant fisheye';stats.shoulderMaskCoordinates='Disabled for generic fisheye';}

    if(nativeType){
      for(const key of ['lensProfile','sourceCircles','calibratedDiameterDegrees','previousDiameterDegrees','radiusConvention','sampleAlignment'])delete stats[key];
      stats.mapping=nativeType;stats.panoramaMapping='equirectangular';stats.angularExtentDegrees=[nativeType==='180 LR'?180:360,180];
      stats.calibration='Equirectangular; no fisheye calibration';stats.calibrationYOrigin='Source top converted to bottom-origin UV';stats.shoulderMaskCoordinates='Not applicable';
      stats.sourceEyeByDisplayEye=nativeType==='180 LR'?{left:'source left half',right:'source right half'}:{left:'source top half',right:'source bottom half'};
      stats.zoomMapping='radial angular magnification about forward direction';stats.pausedSeek='persistent GPU layer; upload decoded frame on seeked';report.qualityPlan=plan;
    }
    canvas.addEventListener('webglcontextlost',lost);

    function dispose(){

      if(ended)return;ended=true;
      cancelStillFrame();video.removeEventListener?.('seeking',cancelStillFrame);video.removeEventListener?.('play',cancelStillFrame);
      video.removeEventListener?.('seeked',frameAvailable);video.removeEventListener?.('loadeddata',frameAvailable);

      if(callback!==null)video.cancelVideoFrameCallback?.(callback);

      canvas.removeEventListener('webglcontextlost',lost);

      for(const shader of shaders)gl.deleteShader(shader);

      if(program)gl.deleteProgram(program);if(buffer)gl.deleteBuffer(buffer);

      if(texture)gl.deleteTexture(texture);if(fbo)gl.deleteFramebuffer(fbo);

      // The session owner destroys the layer before releasing this context.

      // Delete owned resources; let the unreachable canvas/context be reclaimed.

      // Do not force context loss while the XR compositor is completing teardown.

      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.useProgram(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,null);
      uniforms.clear();pool.leased=false;pool.stats.rendererDisposals++;pool.stats.liveRenderers--;

      stats.disposed=true;stats.forcedContextLoss=false;

    }

    function check(stage){

      stats.stage=stage;

      if(gl.isContextLost())throw Error(stage+': context lost');

      const e=gl.getError();if(e!==gl.NO_ERROR)throw Error(stage+': GL 0x'+e.toString(16));

    }

    function compile(type,source){

      const s=gl.createShader(type);shaders.push(s);gl.shaderSource(s,source);gl.compileShader(s);

      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error('Conversion shader: '+gl.getShaderInfoLog(s));return s;

    }

    try{

      if(!gl.getContextAttributes()?.xrCompatible)await gl.makeXRCompatible();

      if(pool.closed||ended)throw Error('XR session ended during renderer setup');
      if(session.visibilityState==='hidden')stats.initialVisibility='hidden';

      stats.maxTextureSize=gl.getParameter(gl.MAX_TEXTURE_SIZE);
      if(ar.mode==='alpha'){stats.textureSampling='explicit highp alpha sampler; linear source texture';stats.alphaReconstruction='cubic B-spline; four bilinear reads at Fall off 25';}

      if(Math.max(video.videoWidth,video.videoHeight,eyeWidth*(layerLayout==='stereo-left-right'?2:1),eyeHeight*(layerLayout==='stereo-top-bottom'?2:1))>stats.maxTextureSize)throw Error('Source or selected stereo panorama exceeds GPU texture limit; choose a lower quality');

      const precision=gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT);

      if(!precision?.precision)throw Error('High precision fragment shader required');

      program=gl.createProgram();gl.attachShader(program,compile(gl.VERTEX_SHADER,vertex));gl.attachShader(program,compile(gl.FRAGMENT_SHADER,nativeType?nativeFragment:compact?compactFragment:fragment));gl.linkProgram(program);

      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Conversion shader link: '+gl.getProgramInfoLog(program));

      gl.useProgram(program);buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);

      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);

      const attr=gl.getAttribLocation(program,'position');gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0);

      const center=uniform('center'),radius=uniform('radius'),edge=uniform('edgeFade');

      gl.uniform1f(uniform('alphaDebug'),ar.mode==='alpha'&&ar.alphaView==='matte'?1:0);
      gl.uniform1i(uniform('video'),0);gl.uniform1i(uniform('alphaVideo'),0);

      gl.uniform1f(uniform('arMode'),ar.mode==='alpha'?1:ar.mode==='chroma'?2:0);

      gl.uniform2fv(uniform('sourceSize'),[video.videoWidth,video.videoHeight]);

      gl.uniform3fv(uniform('keyColor'),ar.keyColor||[.1686,.902,.251]);

      gl.uniform1f(uniform('keyThreshold'),ar.threshold??.18);gl.uniform1f(uniform('keySoftness'),ar.softness??.125);
      gl.uniform1f(uniform('layerOpacity'),ar.opacity??1);gl.uniform1f(uniform('matteRadius'),ar.matteRadius??1);

      gl.uniform1f(uniform('nativeHalfTurn'),nativeType==='180 LR'?Math.PI/2:Math.PI);
      gl.uniform1f(uniform('radiusHalfFov'),radiusHalfFov);

      gl.uniform1f(uniform('sharedMask'),maskMode==='shared'?1:0);

      gl.uniform1f(uniform('maskEnabled'),maskMode!=='off'&&video.videoWidth===8000&&video.videoHeight===4000?(maskMode==='soft'?2:1):0);

      texture=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);

      for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.LINEAR);

      for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);

      fbo=gl.createFramebuffer();check('Conversion resources');

      const binding=pool.binding||(pool.binding=new XRWebGLBinding(session,gl));

      // Omit depthFormat entirely: non-projection layers need no depth allocation.

      layer=binding.createEquirectLayer({space,textureType:'texture',layout:layerLayout,colorFormat:gl.RGBA,

        viewPixelWidth:eyeWidth,viewPixelHeight:eyeHeight,mipLevels:1,isStatic:false,clearOnAccess:false,

        radius:0,centralHorizontalAngle:nativeType==='180 LR'?Math.PI:2*Math.PI,upperVerticalAngle:Math.PI/2,

        lowerVerticalAngle:compact?Math.PI/2-(options.fov?options.fov*Math.PI/360:HALF_FOV):-Math.PI/2});

      pool.stats.layerCreations++;
      layer.blendTextureSourceAlpha=arEnabled;

      stats.requestedLayout=layerLayout;stats.actualLayout=layer.layout;

      if(!['stereo','stereo-left-right','stereo-top-bottom'].includes(layer.layout))throw Error('Unsupported returned compositor layout: '+layer.layout);

      check('Equirect layer creation');

      let decodeSamples=0,decodeSum=0;

      const onVideo=(now,metadata)=>{if(ended)return;

        if(Number.isFinite(metadata?.processingDuration)){

          const ms=metadata.processingDuration*1000;decodeSamples++;decodeSum+=ms;

          stats.decodeProcessing={samples:decodeSamples,averageMs:decodeSum/decodeSamples,maxMs:Math.max(stats.decodeProcessing?.maxMs||0,ms),note:'Browser-reported decode processing latency, not audio/display skew or GPU duration'};

        }

        if(Number.isFinite(metadata?.presentedFrames))stats.videoPresentedFrames=metadata.presentedFrames;

        dirty=true;callback=video.requestVideoFrameCallback(onVideo);};

      if(options.stillOnly)frameAvailable();
      if(video.requestVideoFrameCallback&&!options.stillOnly)callback=video.requestVideoFrameCallback(onVideo);

      function render(frame){

        if(ended||(options.stillOnly&&!video.paused))return;

        if(video.videoWidth!==stats.sourceDimensions[0]||video.videoHeight!==stats.sourceDimensions[1])throw Error('Video dimensions changed; restart VR for the new source size');

        if(gl.isContextLost())throw Error('RF52 conversion context lost');

        const now=performance.now();

        const changed=video.currentTime!==lastTime;

        const update=!uploaded||dirty||(video.paused&&now<seekRefreshUntil&&now-lastUpload>=100)||changed&&(!video.requestVideoFrameCallback||now-lastUpload>250);

        if(video.readyState<2||video.seeking){stats.reusedCallbacks++;return;}

        if(!update&&!layer.needsRedraw){stats.reusedCallbacks++;return;}

        // Drain and record browser frame-entry errors, separate from our operations.

        for(let i=0;i<8;i++){const e=gl.getError();if(e===gl.NO_ERROR)break;stats.entryWarnings=(stats.entryWarnings||0)+1;stats.lastEntryError=e;}

        gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);

        if(update){

          const start=performance.now();gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);

          if(!uploaded)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,video);

          else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,video);

          check('Separate video upload');stats.uploads++;stats.lastUploadMs=performance.now()-start;

          stats.uploadTotalMs+=stats.lastUploadMs;stats.averageUploadMs=stats.uploadTotalMs/stats.uploads;stats.maxUploadMs=Math.max(stats.maxUploadMs,stats.lastUploadMs);

          uploaded=true;dirty=false;lastTime=video.currentTime;lastUpload=now;

        }

        gl.useProgram(program);gl.uniform1f(uniform('capAngle'),options.fov?options.fov*Math.PI/360:HALF_FOV);gl.uniform1f(uniform('zoom'),zoom);gl.uniform1f(uniform('sphericalZoom'),zoomType==='spherical'?1:0);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.enable(gl.SCISSOR_TEST);

        gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);

        try{

          // "stereo" is a request the browser may resolve to packed LR or TB.

          // Select storage and eye rectangles from the actual returned layout.

          const actualSeparate=layer.layout==='stereo',topBottom=layer.layout==='stereo-top-bottom';

          const sub=binding.getSubImage(layer,frame,actualSeparate?'left':'none');

          const right=actualSeparate?binding.getSubImage(layer,frame,'right'):sub;

          if(actualSeparate&&right.colorTexture===sub.colorTexture)throw Error('Separate eye textures unexpectedly alias; use High quality');

          const width=sub.colorTextureWidth,height=sub.colorTextureHeight;

          stats.packedTextureSize=actualSeparate?null:[width,height];

          stats.eyeTextureSizes={left:[width,height],right:[right.colorTextureWidth,right.colorTextureHeight]};

          stats.subImageViewport={x:sub.viewport.x,y:sub.viewport.y,width:sub.viewport.width,height:sub.viewport.height};

          stats.stereoPacking=actualSeparate?'separate 2D texture per eye':topBottom?'single subimage; left upper / right lower texture halves':'single subimage; explicit left/right texture halves';

          stats.presentation='XRWebGLBinding → XREquirectLayer; '+layer.layout;

          if(!Number.isInteger(width)||width<1||!Number.isInteger(height)||height<1||

            (!actualSeparate&&(topBottom?height%2:width%2)))

            throw Error('Unexpected packed stereo texture layout/dimensions');

          stats.actualEyeSize=[actualSeparate||topBottom?width:width/2,topBottom?height/2:height];

          stats.resolutionAdjustedByBrowser=stats.actualEyeSize[0]!==eyeWidth||stats.actualEyeSize[1]!==eyeHeight;

          for(const eye of ['left','right']){

            const target=eye==='left'?sub:right;

            const vp=actualSeparate?{x:0,y:0,width:target.colorTextureWidth,height:target.colorTextureHeight}:

              topBottom?{x:0,y:eye==='left'?height/2:0,width,height:height/2}:

              {x:eye==='left'?0:width/2,y:0,width:width/2,height};

            if(!Number.isInteger(vp.width)||vp.width<1||!Number.isInteger(vp.height)||vp.height<1)throw Error('Invalid eye texture dimensions');

            if(vp.width!==eyeWidth||vp.height!==eyeHeight)stats.resolutionAdjustedByBrowser=true;

            const fade=compact?(2/vp.height)*((options.fov?options.fov/2:95)/90):edgeWidth(vp.width,vp.height);gl.uniform1f(edge,RADIUS_HALF_FOV/radiusHalfFov*fade);

            stats.edgeSmoothing=nativeType?{method:'half-texel source-eye clamp'}:{method:'inward smoothstep',panoramaTexels:2,normalizedRadiusWidth:fade*RADIUS_HALF_FOV/radiusHalfFov};

            gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target.colorTexture,0);

            stats.framebufferStatus=gl.checkFramebufferStatus(gl.FRAMEBUFFER);

            if(stats.framebufferStatus!==gl.FRAMEBUFFER_COMPLETE)throw Error('Equirect framebuffer incomplete: 0x'+stats.framebufferStatus.toString(16));

            stats.viewports[eye]={x:vp.x,y:vp.y,width:vp.width,height:vp.height};

            gl.viewport(vp.x,vp.y,vp.width,vp.height);gl.scissor(vp.x,vp.y,vp.width,vp.height);

            gl.uniform1f(uniform('nativeEye'),eye==='left'?0:1);
            const source=sourceEye(eye,eyeMode);

            const c=optical[source];

            const maskC=masks[source];

            const otherSource=sourceEye(eye==='left'?'right':'left',eyeMode);

            const other=optical[otherSource];

            const otherMask=masks[otherSource];

            gl.uniform2fv(uniform('sampleRotation'),rotations[source]);

            gl.uniform2fv(uniform('otherRotation'),rotations[otherSource]);

            gl.uniform2fv(uniform('otherCenter'),other.center);

            gl.uniform2fv(uniform('otherRadius'),other.radius);

            gl.uniform2fv(uniform('otherMaskCenter'),otherMask.center);

            gl.uniform2fv(uniform('otherMaskRadius'),otherMask.radius);

            gl.uniform2fv(uniform('sourceBounds'),source==='left'?[0,.5]:[.5,1]);

            gl.uniform2fv(uniform('maskCenter'),maskC.center);

            gl.uniform2fv(uniform('maskRadius'),maskC.radius);gl.uniform2fv(center,c.center);gl.uniform2fv(radius,c.radius);

            gl.drawArrays(gl.TRIANGLES,0,6);stats.eyeDraws++;

            // Opt-in output-only rim: blacken the cap's outermost two texel rows.

            // No angular extension, eye alignment, or shoulder-mask change.

            if(compact&&options.blackRim){gl.scissor(vp.x,vp.y,vp.width,2);gl.clearColor(0,0,0,arEnabled?0:1);gl.clear(gl.COLOR_BUFFER_BIT);}

            stats.blackTextureRim=compact&&options.blackRim?2:0;

          }

          check('Calibrated panorama rendered');

        }finally{

          // Browser-owned textures are valid only in this XR callback.

          gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,null,0);

          gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.disable(gl.SCISSOR_TEST);

        }

      }

      return {layer,render,dispose,setShoulderProtection(enabled){
        maskMode=enabled?'shared':'off';gl.useProgram(program);
        gl.uniform1f(uniform('sharedMask'),enabled?1:0);
        gl.uniform1f(uniform('maskEnabled'),enabled&&video.videoWidth===8000&&video.videoHeight===4000?1:0);
        stats.maskMode=maskMode;dirty=true;
      },setZoomType(value){const next=value==='spherical'?'spherical':'radial';if(next!==zoomType){zoomType=next;dirty=true;}},setZoom(value){const next=Math.max(zoomType==='spherical'?.6:.5,Math.min(2,Number(value)||1));if(next!==zoom){zoom=next;dirty=true;}},orientationForYaw:compact?compactOrientation:null};

    }catch(e){try{layer?.destroy();}finally{dispose();}throw e;}

  }

  window.__sfvrpRF52Layer={nativePlan,create,calibration,mapDirection,edgeCoverage,sourceMatchedWidth,qualityPlan,compactDirection,compactOrientation,sourceEye};

})();

