/* Spatial ray only. Timeline text and cursor stay on the native quad. */
(() => {
  'use strict';
  const transform=(m,p)=>[0,1,2,3].map(i=>m[i]*p[0]+m[i+4]*p[1]+m[i+8]*p[2]+m[i+12]);
  function segment(ray,view){
    if(!ray)return null;
    let a=transform(view,ray.slice(0,3)).slice(0,3),b=transform(view,ray.slice(3)).slice(0,3);
    const near=-.03;
    if(a[2]>=near&&b[2]>=near)return null;
    if(a[2]>=near){const t=(near-a[2])/(b[2]-a[2]);a=a.map((v,i)=>v+t*(b[i]-v));}
    if(b[2]>=near){const t=(near-b[2])/(a[2]-b[2]);b=b.map((v,i)=>v+t*(a[i]-v));}
    return [a,b];
  }
  window.__sfvrpSpatialBeam={segment,transform};
  window.__sfvrpCreateSpatialBeam=(session,gl,space)=>{
    let layer,program,buffer,disposed=false;const shaders=[];
    function dispose(){if(disposed)return;disposed=true;for(const s of shaders)gl.deleteShader(s);if(program)gl.deleteProgram(program);if(buffer)gl.deleteBuffer(buffer);}
    try{
      program=gl.createProgram();
      const sources=[`attribute vec2 corner;uniform vec3 start,end;uniform mat4 projection;uniform vec2 viewport;uniform float widthPixels;varying highp float side;varying highp float remaining;
        void main(){vec4 a=projection*vec4(start,1.),b=projection*vec4(end,1.);vec2 d=(b.xy/b.w-a.xy/a.w)*viewport;
          vec2 n=length(d)>.001?normalize(vec2(-d.y,d.x)):vec2(1.,0.);vec3 ndc=mix(a.xyz/a.w,b.xyz/b.w,corner.x);
          gl_Position=vec4(ndc,1.);
          // Maintain angular width after perspective projection, including peripheral rays.
          vec3 q=vec3((gl_Position.x+projection[2][0])/projection[0][0],(gl_Position.y+projection[2][1])/projection[1][1],-1.);
          vec3 axis=vec3(n/(viewport*vec2(projection[0][0],projection[1][1])),0.),dir=normalize(q);
          float angularScale=length(q)*length(axis)/max(length(axis-dir*dot(axis,dir)),.0000001);
          gl_Position.xy+=n*corner.y*widthPixels/viewport*min(angularScale,8.);side=corner.y;remaining=(1.-corner.x)*length(d)*.5;}`,
        `precision highp float;varying highp float side;varying highp float remaining;uniform vec3 color;void main(){float a=(1.-smoothstep(.65,1.,abs(side)))*smoothstep(8.,32.,remaining);gl_FragColor=vec4(color*a,a);}`];
      for(let i=0;i<2;i++){const sh=gl.createShader(i?gl.FRAGMENT_SHADER:gl.VERTEX_SHADER);shaders.push(sh);gl.shaderSource(sh,sources[i]);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));gl.attachShader(program,sh);}
      gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
      const loc=Object.fromEntries(['start','end','projection','viewport','widthPixels','color'].map(n=>[n,gl.getUniformLocation(program,n)])),corner=gl.getAttribLocation(program,'corner');
      buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(Array.from({length:32},(_,i)=>{const a=i/32,b=(i+1)/32;return [a,-1,b,-1,a,1,a,1,b,-1,b,1];}).flat()),gl.STATIC_DRAW);
      // Use the browser-owned eye framebuffer. Never attach/detach its opaque attachments.
      // Include this layer in renderState.layers; do not also set baseLayer.
      layer=new XRWebGLLayer(session,gl,{alpha:true,depth:false,stencil:false,antialias:true,framebufferScaleFactor:1});
      try{layer.fixedFoveation=0;}catch(_){}
      return {layer,dispose,render(frame,ray,color,surface,point){
        const report={mode:'native panel with browser framebuffer beam',origin:ray?.slice(0,3)||null,end:ray?.slice(3)||null,viewports:{},eyes:{},beamWidthPixels:2.4,widthMode:'constant angular width; perspective compensated',backend:'XRWebGLLayer',headMotion:'native panel geometry; independently projected 3D controller ray'};
        if(disposed)return report;
        try{
          const pose=frame.getViewerPose(space);
          report.framebuffer={width:layer.framebufferWidth,height:layer.framebufferHeight,antialias:layer.antialias};
          gl.bindFramebuffer(gl.FRAMEBUFFER,layer.framebuffer);
          for(const view of pose?.views||[]){
            const v=layer.getViewport(view);if(!v)continue;
            const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);if(status!==gl.FRAMEBUFFER_COMPLETE)throw Error('Spatial beam framebuffer incomplete: '+status);
            gl.enable(gl.SCISSOR_TEST);gl.scissor(v.x,v.y,v.width,v.height);gl.viewport(v.x,v.y,v.width,v.height);gl.colorMask(true,true,true,true);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.disable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
            report.viewports[view.eye]={x:v.x,y:v.y,width:v.width,height:v.height};
            const pair=segment(ray,view.transform.inverse.matrix);
            if(pair){
              gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(corner);gl.vertexAttribPointer(corner,2,gl.FLOAT,false,0,0);
              gl.uniform3fv(loc.start,pair[0]);gl.uniform3fv(loc.end,pair[1]);gl.uniformMatrix4fv(loc.projection,false,view.projectionMatrix);gl.uniform2f(loc.viewport,v.width,v.height);gl.uniform1f(loc.widthPixels,2.4);gl.uniform3fv(loc.color,color);gl.drawArrays(gl.TRIANGLES,0,192);
              const project=p=>{const c=transform(view.projectionMatrix,p);return c.slice(0,2).map(x=>x/c[3]);};
              const tip=project(pair[1]);let panelPoint=null;
              if(point){const world=surface.center.map((x,i)=>x+surface.right[i]*(point.u-.5)*surface.width+surface.up[i]*(.5-point.v)*surface.height);panelPoint=project(transform(view.transform.inverse.matrix,world).slice(0,3));}
              report.eyes[view.eye]={startView:pair[0],endView:pair[1],tipNDC:tip,panelPointNDC:panelPoint,endpointErrorPixels:panelPoint?Math.hypot((tip[0]-panelPoint[0])*v.width/2,(tip[1]-panelPoint[1])*v.height/2):null};
            }

          }
        }catch(e){report.error=String(e.message||e);report.mode='spatial beam rendering error';}
        finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.disable(gl.SCISSOR_TEST);}
        return report;
      }};
    }catch(e){dispose();throw e;}
  };
})();
