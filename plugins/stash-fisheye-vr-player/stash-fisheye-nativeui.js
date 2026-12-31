/* Native compositor panel plus independent spatial controller beam. */
(() => {
  'use strict';
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  function orientation({right:r,up:u,normal:n}){
    const t=r[0]+u[1]+n[2];let x,y,z,w,s;
    if(t>0){s=Math.sqrt(t+1)*2;w=s/4;x=(u[2]-n[1])/s;y=(n[0]-r[2])/s;z=(r[1]-u[0])/s;}
    else if(r[0]>u[1]&&r[0]>n[2]){s=Math.sqrt(1+r[0]-u[1]-n[2])*2;w=(u[2]-n[1])/s;x=s/4;y=(u[0]+r[1])/s;z=(n[0]+r[2])/s;}
    else if(u[1]>n[2]){s=Math.sqrt(1+u[1]-r[0]-n[2])*2;w=(n[0]-r[2])/s;x=(u[0]+r[1])/s;y=s/4;z=(n[1]+u[2])/s;}
    else{s=Math.sqrt(1+n[2]-r[0]-u[1])*2;w=(r[1]-u[0])/s;x=(n[0]+r[2])/s;y=(n[1]+u[2])/s;z=s/4;}
    return {x,y,z,w};
  }
  // User-selectable registration workaround. Default On; Off uses standard geometry.
  function registrationScale(enabled){return enabled!==false?2:1;}
  function interactionSurface(surface,scale){return {...surface,width:surface.width*scale,height:surface.height*scale};}
  window.__sfvrpNativeUI={orientation,registrationScale,interactionSurface};
  window.__sfvrpCreateTimelineLayer=async(session,space,controls,onFailure,settings={})=>{
    const geometryScale=registrationScale(settings.pointerAlignmentFix);
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
    const gl=canvas.getContext('webgl',{xrCompatible:true,alpha:true,antialias:false,depth:false,stencil:false});if(!gl)throw Error('Timeline WebGL unavailable');
    let layer,laser,texture,buffer,fbo,ended=false,disposed=false,uploaded=false,tw=0,th=0;const shaders=[],programs=[];
    const lost=e=>{e.preventDefault();if(!ended)onFailure(Error('Timeline context lost'));},sessionEnded=()=>{ended=true;};
    canvas.addEventListener('webglcontextlost',lost);session.addEventListener('end',sessionEnded);
    function dispose(){if(disposed)return;disposed=true;ended=true;session.removeEventListener('end',sessionEnded);canvas.removeEventListener('webglcontextlost',lost);try{layer?.destroy();laser?.dispose();}finally{for(const p of programs)gl.deleteProgram(p);for(const s of shaders)gl.deleteShader(s);if(texture)gl.deleteTexture(texture);if(buffer)gl.deleteBuffer(buffer);if(fbo)gl.deleteFramebuffer(fbo);}}
    try{
      if(!gl.getContextAttributes()?.xrCompatible)await gl.makeXRCompatible();
      function program(fragment){const p=gl.createProgram();programs.push(p);for(const [type,source] of [[gl.VERTEX_SHADER,'attribute vec2 p;varying highp vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}'],[gl.FRAGMENT_SHADER,fragment]]){const s=gl.createShader(type);shaders.push(s);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));gl.attachShader(p,s);}gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));return p;}
      const panelProgram=program('precision highp float;varying highp vec2 uv;uniform highp sampler2D image;uniform vec2 pointerUV,logicalSize;uniform vec3 color;uniform float pointerVisible;void main(){vec4 c=texture2D(image,uv);float d=length((uv-pointerUV)*logicalSize);float a=(1.-smoothstep(13.,14.,d))*pointerVisible;vec3 ink=mix(color,vec3(.25),smoothstep(11.,12.5,d));gl_FragColor=vec4(ink*a+c.rgb*(1.-a),a+c.a*(1.-a));}');
      const panelLoc=Object.fromEntries(['image','pointerUV','logicalSize','color','pointerVisible'].map(n=>[n,gl.getUniformLocation(panelProgram,n)]));
      const panelAttrib=gl.getAttribLocation(panelProgram,'p');
      buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
      texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.LINEAR);for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
      fbo=gl.createFramebuffer();const binding=new XRWebGLBinding(session,gl),common={space,layout:'mono',textureType:'texture',colorFormat:gl.RGBA,isStatic:false,mipLevels:1,clearOnAccess:false};
      layer=binding.createQuadLayer({...common,viewPixelWidth:2048,viewPixelHeight:2048,width:controls.panelSize.width,height:controls.panelSize.height});layer.blendTextureSourceAlpha=true;
      laser=window.__sfvrpCreateSpatialBeam(session,gl,space);
      controls.state.compositorPointer=true;controls.state.dirty=true;
      controls.state.textureQuality={renderer:'native compositor quad',sourceTexture:[2048,2048],filter:'linear; final sampling by compositor',samplerPrecision:'highp'};
      function transform(target,a){target.width=a.width;target.height=a.height;target.transform=new XRRigidTransform({x:a.center[0],y:a.center[1],z:a.center[2]},orientation(a));}
      function draw(target,frame,p,attrib,uniforms,eye,segment,provided){
        const sub=provided||binding.getSubImage(target,frame,eye),v=sub.viewport;gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
        try{gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,sub.colorTexture,0);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Native UI framebuffer incomplete');gl.viewport(v.x,v.y,v.width,v.height);gl.enable(gl.SCISSOR_TEST);gl.scissor(v.x,v.y,v.width,v.height);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.colorMask(true,true,true,true);
          gl.useProgram(p);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(attrib);gl.vertexAttribPointer(attrib,2,gl.FLOAT,false,0,0);uniforms();gl.drawArrays(gl.TRIANGLES,0,6);return {x:v.x,y:v.y,width:v.width,height:v.height};}
        finally{gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,null,0);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.disable(gl.SCISSOR_TEST);}
      }
      return {layer,layers:[layer,laser.layer],dispose,render(frame,time){
        if(ended||!controls.state.anchor)return;
        const a=controls.surface?.()||{...controls.state.anchor,...controls.panelSize};transform(layer,a);const m=layer.transform.matrix;
        const nominalSurface=m?{right:[m[0],m[1],m[2]],up:[m[4],m[5],m[6]],normal:[m[8],m[9],m[10]],center:[m[12],m[13],m[14]],width:layer.width,height:layer.height}:a;
        // Do not resize/reposition the rendered quad. Only register its displayed UVs
        // with world-space input and beam endpoints; the centre remains invariant.
        const surface=interactionSurface(nominalSurface,geometryScale);controls.setSurface?.(surface);
        const image=controls.paint(time);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);
        if(image){gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);if(!uploaded||tw!==image.width||th!==image.height)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,image);uploaded=true;tw=image.width;th=image.height;}
        const point=controls.state.visible?controls.state.pointer:null,color=controls.state.triggerHeld?[.153,.518,.78]:[1,1,1];let ray=controls.state.visible?controls.state.ray:null;
        // Beam tip and cursor derive from the same compositor surface, including popup growth.
        if(ray&&point){const end=surface.center.map((v,i)=>v+surface.right[i]*(point.u-.5)*surface.width+surface.up[i]*(.5-point.v)*surface.height);ray=[...ray.slice(0,3),...end];}
        const beamReport=laser.render(frame,ray,color,surface,point);
        let panelViewport=null;
        if(uploaded)panelViewport=draw(layer,frame,panelProgram,panelAttrib,()=>{gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);gl.uniform1i(panelLoc.image,0);gl.uniform2f(panelLoc.pointerUV,point?.u||0,1-(point?.v||0));gl.uniform2f(panelLoc.logicalSize,1280,1280*surface.height/surface.width);gl.uniform3fv(panelLoc.color,color);gl.uniform1f(panelLoc.pointerVisible,point?1:0);});
        controls.state.laserGeometry={...beamReport,panelViewport,panelRegistration:{scale:geometryScale,source:geometryScale===2?'user setting: pointer-laser alignment fix On':'standard quad geometry',submittedSize:[nominalSurface.width,nominalSurface.height],interactionSize:[surface.width,surface.height],visualValidation:geometryScale===2?'confirmed by user on Quest 2; other devices unverified':'standard geometry'},cursorUV:point?{u:point.u,v:point.v}:null};
      }};
    }catch(e){dispose();throw e;}
  };
})();
