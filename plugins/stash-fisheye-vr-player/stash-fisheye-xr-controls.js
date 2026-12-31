/* SFVRP 1.0.0 - right-controller transport and in-world timeline. */

(() => {

  "use strict";

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];

  const clock = (seconds, hours=false) => {

    if (!Number.isFinite(seconds)) return "--:--";

    const n = Math.max(0, Math.floor(seconds));

    return hours || n>=3600 ? `${Math.floor(n/3600)}:${String(Math.floor(n/60)%60).padStart(2,"0")}:${String(n%60).padStart(2,"0")}` : `${Math.floor(n/60)}:${String(n%60).padStart(2,"0")}`;

  };

  window.__sfvrpCreateXRControls = (video, session, space, actions = {}) => {

    const controlHand=actions.controllerHand==='left'?'left':'right';
    const state = { zoom: 1, visible: false, seeks: 0, lastError: "", anchor: null,

      pointer: null, viewer: null, dirty: true, lastPaint: -Infinity, lastTime: null,

      seekDirection: 0, nextSeek: 0, stickPressed: false, disposed: false };

    let aSource=null,aHeld=false,bHeld=false;
    let polledPressed=false, pressConsumed=false, gripEventHeld=false;

    let canvas, ctx, pendingSelect=null, latestRay=null, latestSource=null, lastActivationAt=-Infinity, suppressEventUntil=-Infinity;

    // Keep the accepted texture and physical size; place the transport below the gaze on each opening.

    const W=1280, panelWidth=1.4, panelHeight=.84;
    let H=768, extra=0;

    // Right-aligned, append-only order. New actions extend the row leftwards.

    const customActions=['back10','forward10','speed','queue','markers','tags'];

    const speeds=[2,1.75,1.5,1.25,1,.75,.5];
    const customX=i=>1068-(customActions.length-1-i)*84;

    const customLeft=customX(0)-56;

    state.page = 0; state.menu = null; state.ray = null; state.triggerHeld = false;

    const stashTheme=window.__sfvrpCreateStashTheme?.(()=>{state.dirty=true;});
    const editor=window.__sfvrpCreateMetadataEditor?.(actions.metadata,()=>video,()=>{state.dirty=true;},session,{isTriggerHeld:()=>!!state.triggerHeld});

    let reopenRecoveredDraft=!!actions.metadata?.resumeDraft&&!!editor?.active;

    const themeQuery = window.matchMedia?.("(prefers-color-scheme: dark)");

    const themeChanged = () => { state.dirty = true; };

    themeQuery?.addEventListener?.("change",themeChanged);

    const isDark = () => !!themeQuery?.matches;

    const options = () => actions.projections?.() || [];

    const px = point => point ? { x:point.u*W,y:point.v*H-extra } : null;

    const inside = (p,x,y,w,h) => p && p.x>=x && p.x<=x+w && p.y>=y && p.y<=y+h;

    let menuHits=[],scrollDrag=null;const thumbnails=new Map();
    function thumbnail(url){
      if(!url||typeof Image==='undefined')return null;
      if(!thumbnails.has(url)){if(thumbnails.size>=80)thumbnails.delete(thumbnails.keys().next().value);const img=new Image();img.crossOrigin='anonymous';img.onload=()=>{if(!state.disposed)state.dirty=true;};img.onerror=()=>{};img.src=url;thumbnails.set(url,img);}
      const img=thumbnails.get(url);return img.complete&&img.naturalWidth?img:null;
    }
    function menuLayout(){
      extra=(editor?.active||['markers','queue'].includes(state.menu))?200:0;H=768+extra;
      const items=[];let bottom=0;
      if(state.menu==='markers'){
        const groups=new Map();
        for(const row of actions.markers?.()||[]){const tag=row.primary_tag,key=tag?.id||tag?.name||'none';if(!groups.has(key))groups.set(key,{title:tag?.name||'Uncategorized',rows:[]});groups.get(key).rows.push(row);}
        const cards=[...groups.values()];
        for(let i=0;i<cards.length;i+=2){
          let height=0;
          for(let j=0;j<2&&cards[i+j];j++){const g=cards[i+j],x=60+j*588;items.push({title:g.title,x,y:bottom,w:564,header:true});
            g.rows.sort((a,b)=>a.seconds-b.seconds).forEach((row,k)=>items.push({row,x,y:bottom+44+k*76,w:564}));height=Math.max(height,44+g.rows.length*76+20);}
          bottom+=height;
        }
      }else if(state.menu==='queue'){
        const rows=actions.queue?.()||[];
        if(state.firstQueueId&&rows[0]?.id!==state.firstQueueId){const shift=rows.findIndex(r=>r.id===state.firstQueueId);if(shift>0)state.scroll=(state.scroll||0)+shift*110;}
        state.firstQueueId=rows[0]?.id;
        rows.forEach((row,i)=>{items.push({row,x:60,y:i*110,w:1152,index:i});bottom=(i+1)*110;});
      }
      const max=Math.max(0,bottom-534);state.scroll=Math.max(0,Math.min(state.scroll||0,max));
      return {items,max,bottom};
    }
    function surface(){
      menuLayout();const a=state.anchor;if(!a)return null;
      const growth=extra*panelHeight/768;
      return {...a,center:a.center.map((v,i)=>v+a.up[i]*growth/2),width:panelWidth,height:panelHeight+growth};
    }
    function invoke(fn) {

      try { Promise.resolve(fn?.()).catch(() => { if (!state.disposed) { state.lastError="Action unavailable"; state.dirty=true; } }); }

      catch (_) { state.lastError="Action unavailable"; }

      state.dirty=true;

    }

    function togglePlay() {

      try {

        if (video.paused) video.play()?.catch(() => { if (!state.disposed) { state.lastError="Playback could not resume"; state.dirty=true; } });

        else video.pause();

        state.lastError="";

      } catch (_) { state.lastError="Playback could not be changed"; }

      state.dirty=true;

    }

    const duration = () => Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;

    function seek(target) {

      const d = duration();

      if (!d || !Number.isFinite(target)) return false;

      target = clamp(target, 0, Math.max(0, d - 0.05));

      // Respect disjoint seekable ranges when the browser supplies them.

      const ranges = video.seekable;

      if (ranges?.length) {

        let nearest = null, distance = Infinity;

        for (let i = 0; i < ranges.length; i++) {

          const value = clamp(target, ranges.start(i), Math.max(ranges.start(i), ranges.end(i) - 0.05));

          if (Math.abs(value - target) < distance) { nearest = value; distance = Math.abs(value - target); }

        }

        target = nearest;

      }

      try { video.currentTime = target; state.seeks++; state.lastError = ""; state.dirty = true; return true; }

      catch (e) { state.lastError = `Seek failed: ${e.name || "Error"}`; return false; }

    }

    function open(show=true) {
      stashTheme?.invalidate();

      if (!state.viewer) return;

      const m = state.viewer;

      const n=Math.hypot(m[8],m[10]);

      const normal=n>1e-5?[m[8]/n,0,m[10]/n]:state.anchor?.normal||[0,0,1];

      const right=[normal[2],0,-normal[0]],up=[0,1,0];

      const gazePitch=Math.asin(clamp(-m[9],-1,1));

      const dockPitch=clamp(gazePitch-25*Math.PI/180,-25*Math.PI/180,Math.PI*.36);

      const distance=4.5,horizontal=distance*Math.cos(dockPitch);

      state.dockPlacement={distance,belowGazeDegrees:25,dockPitchDegrees:dockPitch*180/Math.PI};

      // Keep the panel level. Its painted transport, not its transparent canvas

      // centre, sits on the gaze-relative lower dock position.

      state.anchor={right,up,normal,center:[m[12]-horizontal*normal[0],m[13]+distance*Math.sin(dockPitch)+(626/768-.5)*panelHeight,m[14]-horizontal*normal[2]]};

      state.surface=null;

      state.visible = show; state.dirty = true;

    }

    function hit(matrix) {

      state.aimPoint=null;

      if (!state.visible || !state.anchor || !matrix) return null;

      const a = state.surface||surface(), origin = [matrix[12],matrix[13],matrix[14]], dir = [-matrix[8],-matrix[9],-matrix[10]];

      const denom = dot(dir, a.normal);

      if (denom >= -0.0001){state.lastRayMiss='back-facing or parallel';return null;}

      const delta = a.center.map((v,i) => v - origin[i]);

      const t = dot(delta, a.normal) / denom;

      if (t <= 0){state.lastRayMiss='surface behind controller';return null;}

      const p = origin.map((v,i) => v + t*dir[i] - a.center[i]);

      const u = dot(p,a.right)/(a.width||panelWidth) + .5, v = .5 - dot(p,a.up)/(a.height||panelHeight);

      state.aimPoint={u,v};state.lastRayUV={u,v};state.lastRayMiss=u>=0&&u<=1&&v>=0&&v<=1?null:'outside panel';

      return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? { u, v } : null;

    }

    function select(event) {
      if(session.visibilityState==='visible-blurred'||session.visibilityState==='hidden')return;

      if (state.disposed || event.inputSource?.handedness !== controlHand) return;

      if(!event.polled&&editor?.releaseKeyboard?.('select')){pressConsumed=true;pendingSelect=null;suppressEventUntil=(state.lastTime??0)+150;return;}
      if(!event.polled && pressConsumed)return;

      if(!event.polled && (state.lastTime??0)<suppressEventUntil)return;

      if (!state.visible) { lastActivationAt=state.lastTime??0;open(); return; }



      state.inputEvents=(state.inputEvents||0)+1;

      let matrix=null;

      try{matrix=event.frame?.getPose(event.inputSource.targetRaySpace,space)?.transform.matrix;}catch(_){}

      // A missing input pose is not an outside click; use the next tracked frame.

      if(!matrix){pendingSelect=event.inputSource;return;}

      menuLayout();const point=hit(matrix);state.lastHit=point?{u:point.u,v:point.v}:null;

      lastActivationAt=state.lastTime??0;

      const p=px(point);

      const menu=menuLayout();
      // Global transport exit has priority over every popup and busy editor.
      if(inside(p,1152,588,76,76)){editor?.close();invoke(()=>actions.exit?.());return;}
      const overTransport=inside(p,16,540,1248,172),overCustom=inside(p,customLeft,442,1118-customLeft,88);
      const overPopup=editor?.active?inside(p,32,-192,1216,630):['markers','queue'].includes(state.menu)?inside(p,32,-192,1216,630):state.menu==='projection'?inside(p,32,96,392,420):state.menu==='volume'?inside(p,976,280,280,158):state.menu==='speed'?inside(p,650,8,240,430):false;
      if(!overTransport&&!overCustom&&!overPopup){editor?.suspend?.();state.visible=false;state.pointer=null;state.ray=null;scrollDrag=null;state.dirty=true;return;}
      // Transport stays interactive above every metadata modal, including during Save.
      if(overTransport){
        if(inside(p,126,588,76,76))togglePlay();
        else if(inside(p,312,626,604,50)){const d=duration();if(d)seek((p.x-312)/604*d);}
        else if(inside(p,42,588,76,76)||inside(p,1062,588,76,76)){
          editor?.suspend?.();const target=inside(p,42,588,76,76)?'projection':'volume';
          if(state.menu===target)state.menu=state.returnMenu||null;
          else {if(!['projection','volume'].includes(state.menu))state.returnMenu=state.menu;state.menu=target;}
        }
        state.dirty=true;return;
      }
      if(actions.busy?.())return;
      if(editor?.active&&!overCustom&&!['projection','volume'].includes(state.menu)){if(editor.startDrag?.(p&&{...p,y:p.y+200}))return;editor.click(p&&{...p,y:p.y+200});if(!editor.active&&state.menu==='tags')state.menu=null;state.dirty=true;return;}
      if(['markers','queue'].includes(state.menu)&&inside(p,1216,-116,32,534)&&menu.max){
        const h=534*534/(menu.max+534),top=-116+state.scroll/menu.max*(534-h);
        scrollDrag={offset:p.y>=top&&p.y<=top+h?p.y-top:h/2};return;
      }
      if (['markers','queue'].includes(state.menu) && inside(p,32,-192,1216,630)) {
        if(inside(p,1164,-184,64,54))state.menu=null;
        else if(state.menu==='markers'&&inside(p,60,-184,270,54))editor?.openMarker();
        else if(state.menu==='queue'&&inside(p,250,-184,300,54))invoke(()=>actions.setAutoContinue?.(!actions.autoContinue?.()));
        else if(state.menu==='queue'&&inside(p,900,-184,76,54)){if(actions.canNavigate?.('previous'))invoke(()=>actions.navigate?.('previous'));}
        else if(state.menu==='queue'&&inside(p,984,-184,76,54)){if(actions.canNavigate?.('next'))invoke(()=>actions.navigate?.('next'));}
        else if(state.menu==='queue'&&inside(p,1068,-184,76,54))invoke(()=>actions.shuffle?.());
        else {const item=menuHits.find(h=>inside(p,h.x,h.y,h.w,h.h));if(item){
          if(state.menu==='markers'){if(p.x>item.x+item.w-88)editor?.openMarker(item.row);else seek(item.row.seconds);}
          else invoke(()=>actions.choose?.(item.row.id));
        }}
      } else if(customActions.some((_,i)=>inside(p,customX(i)-38,450,76,76))) {

        const action=customActions.find((_,i)=>inside(p,customX(i)-38,450,76,76));

        if(action==='back10'||action==='forward10')seek(Number(video.currentTime)+(action==='back10'?-10:10));

        else {editor?.close?.();state.menu=state.menu===action?null:action;state.scroll=0;state.firstQueueId=null;state.requestedQueueCount=null;state.requestedQueueStart=null;if(action==='tags'&&state.menu==='tags')editor?.openTags();}

      } else if(state.menu==='speed'&&inside(p,650,8,240,430)){
        const rate=speeds[Math.floor((p.y-48)/54)];if(p.y>=48&&rate){video.playbackRate=rate;state.menu=null;}
      } else if (state.menu === "projection" && inside(p,32,96,392,420)) {

        const item=options()[Math.floor((p.y-112)/54)];

        if (p.y>=112 && item?.enabled) { invoke(()=>actions.setProjection?.(item.type)); state.menu=state.returnMenu||null; }

      } else if (state.menu === "volume" && inside(p,976,280,280,158)) {

        if (inside(p,1012,344,208,48)) { video.volume=clamp((p.x-1012)/208,0,1); video.muted=false; }

        else if (inside(p,1180,292,56,46)) video.muted=!video.muted;

      } else if (inside(p,312,626,604,50)) {

        const d=duration(); if(d) seek((p.x-312)/604*d);

      } else if (inside(p,42,588,76,76)) state.menu=state.menu==="projection"?null:"projection";

      else if (inside(p,126,588,76,76)) togglePlay();

      else if (inside(p,1062,588,76,76)) state.menu=state.menu==="volume"?null:"volume";

      else if (inside(p,1152,588,76,76)) invoke(()=>actions.exit?.());

      else if (!state.menu) { state.visible=false; state.pointer=null; }

      state.dirty=true;

    }

    session.addEventListener("select", select);

    const triggerStart=e=>{if(session.visibilityState==='visible-blurred'||session.visibilityState==='hidden')return;if(e.inputSource?.handedness===controlHand){

      state.triggerHeld=true;state.dirty=true;

      if(!pressConsumed){select({...e,inputSource:e.inputSource,frame:e.frame,polled:true});pressConsumed=true;}

    }};

    const triggerEnd=e=>{if(session.visibilityState==='visible-blurred'||session.visibilityState==='hidden')return;if(e.inputSource?.handedness===controlHand){

      state.triggerHeld=false;state.dirty=true;
      if(editor?.releaseKeyboard?.('selectend')){pressConsumed=false;pendingSelect=null;suppressEventUntil=(state.lastTime??0)+150;return;}

      if(pressConsumed){pressConsumed=false;suppressEventUntil=(state.lastTime??0)+150;return;}

      // Some runtimes deliver selectend but omit select. Queue the same action;

      // a normal preceding select is recognized by its activation timestamp.

      const now=state.lastTime??0;

      if(now-lastActivationAt>150&&!pendingSelect){pendingSelect=e.inputSource;suppressEventUntil=now+150;}

    }};

    session.addEventListener('selectstart',triggerStart);

    session.addEventListener('selectend',triggerEnd);

    const gripStart=e=>{if(e.inputSource?.handedness===controlHand)gripEventHeld=true;};
    const gripEnd=e=>{if(e.inputSource?.handedness===controlHand)gripEventHeld=false;};
    session.addEventListener('squeezestart',gripStart);session.addEventListener('squeezeend',gripEnd);
    function update(frame, pose, time) {
      if(session.visibilityState==='visible-blurred'||session.visibilityState==='hidden'){pendingSelect=null;pressConsumed=false;state.triggerHeld=false;state.pointer=null;state.ray=null;state.lastTime=time;return;}

      if (state.disposed) return;

      if (pose.transform?.matrix) state.viewer = Array.from(pose.transform.matrix);

      if(reopenRecoveredDraft&&state.viewer){reopenRecoveredDraft=false;open();}
      if(state.recenterPending){state.recenterPending=false;open(state.visible);}
      const dt = state.lastTime == null ? 0 : clamp((time-state.lastTime)/1000, 0, .1);

      state.lastTime = time;

      const rightSources=Array.from(session.inputSources||[]).filter(s=>s.handedness===controlHand&&s.targetRaySpace);
      const source=rightSources.find(s=>s.gamepad?.axes?.length>=2)||rightSources[0];
      if(!source)gripEventHeld=false;
      // Quest Touch exposes A at button 4; only act on a released-to-pressed edge.
      const touchProfile=source?.gamepad?.mapping==='xr-standard'&&(source.profiles||[]).some(p=>/^oculus-touch(?:-v[23])?$|^meta-quest-touch-(?:plus|pro)$/.test(p));
      const aDown=touchProfile&&!!source.gamepad.buttons?.[4]?.pressed;
      const bDown=touchProfile&&!!source.gamepad.buttons?.[5]?.pressed;
      if(source!==aSource){aSource=source;aHeld=aDown;bHeld=bDown;}
      else if(bDown&&!bHeld){bHeld=true;invoke(()=>actions.exit?.());return;}
      else if(aDown&&!aHeld)togglePlay();
      bHeld=bDown;aHeld=aDown;state.aButton={available:!!touchProfile,pressed:!!aDown};


      const wasHeld=state.triggerHeld;

      if (!source) state.triggerHeld=false;

      else if (typeof source.gamepad?.buttons?.[0]?.pressed === 'boolean') {

        const held=source.gamepad?.buttons[0].pressed;

        if(held!==state.triggerHeld) {state.triggerHeld=held;state.dirty=true;}

      }

      const axes=source?.gamepad?.axes||[],axisOffset=axes.length>=4?2:0,x=Number(axes[axisOffset])||0,y=Number(axes[axisOffset+1])||0;
      const grip=source?.gamepad?.buttons?.[1];
      state.gripHeld=!!source&&(gripEventHeld||!!grip?.pressed||Number(grip?.value)>.5);
      state.stickInput={handedness:source?.handedness||null,mapping:source?.gamepad?.mapping||null,axes:Array.from(axes),axisOffset,x,y,gripHeld:state.gripHeld,zoomAvailable:actions.canZoom?.()!==false};
      if(state.visible&&Math.abs(y)>.2){
        if(editor?.active&&!['projection','volume'].includes(state.menu))editor.scroll?.(y*dt*960,px(state.pointer)&&{...px(state.pointer),y:px(state.pointer).y+200});
        else if(['markers','queue'].includes(state.menu)){
          const layout=menuLayout();state.scroll=clamp(state.scroll+y*dt*960,0,layout.max);
          const count=(actions.queue?.()||[]).length;
          if(state.menu==='queue'&&y>0&&state.scroll>=layout.max-5&&state.requestedQueueCount!==count){state.requestedQueueCount=count;invoke(()=>actions.more?.());}
          if(state.menu==='queue'&&y<0&&state.scroll<=0&&(actions.queueStart?.()||1)>1&&state.requestedQueueStart!==actions.queueStart()){state.requestedQueueStart=actions.queueStart();invoke(()=>actions.less?.());}
        }state.dirty=true;
      }

      const direction = !state.visible && !actions.busy?.() && Math.abs(x) >= .65 && Math.abs(x) > Math.abs(y) ? Math.sign(x) : 0;

      if (direction && (direction !== state.seekDirection || time >= state.nextSeek)) {

        seek((Number(video.currentTime) || 0) + direction*10); state.nextSeek = time + 500;

      }

      state.seekDirection = direction;

      if (!state.visible && actions.canZoom?.() !== false && Math.abs(y) >= .3 && Math.abs(y) > Math.abs(x)) {

        state.zoom = clamp(state.zoom - y*dt*.6, .5, 2); state.dirty = true;

      }

      const pressed = !!source?.gamepad?.buttons?.[3]?.pressed;

      if (!state.visible && pressed && !state.stickPressed) { state.zoom = 1; state.dirty = true; }

      state.stickPressed = pressed;

      state.pointer = null;state.aimPoint=null;

      state.ray = null;latestRay=null;latestSource=null;

      if (state.visible && source) {

        try {

          const matrix=frame.getPose(source.targetRaySpace, space)?.transform.matrix;

          if(matrix) {

            latestRay=matrix;latestSource=source;state.pointer=hit(matrix);state.lastTrackedRayAt=time;state.trackedRayFrames=(state.trackedRayFrames||0)+1;if(state.pointer)state.pointerHitFrames=(state.pointerHitFrames||0)+1;

            const origin=[matrix[12],matrix[13],matrix[14]], direction=[-matrix[8],-matrix[9],-matrix[10]];

            let length=12;

            if(state.pointer) {

              const a=state.surface||surface(), denominator=dot(direction,a.normal);

              length=dot(a.center.map((v,i)=>v-origin[i]),a.normal)/denominator;

            }

            state.ray=[...origin,...origin.map((v,i)=>v+direction[i]*length)];

          }

        } catch (_) {}

      }

      const dragPoint=px(state.pointer);
      editor?.dragTo?.(dragPoint&&{...dragPoint,y:dragPoint.y+200},state.triggerHeld);
      if(!state.triggerHeld)scrollDrag=null;
      if(scrollDrag&&dragPoint){const layout=menuLayout(),h=534*534/(layout.max+534);
        state.scroll=clamp((dragPoint.y+116-scrollDrag.offset)/(534-h)*layout.max,0,layout.max);state.dirty=true;
        const count=(actions.queue?.()||[]).length;
        if(state.menu==='queue'&&state.scroll>=layout.max-5&&state.requestedQueueCount!==count){state.requestedQueueCount=count;invoke(()=>actions.more?.());}
        if(state.menu==='queue'&&state.scroll<=0&&(actions.queueStart?.()||1)>1&&state.requestedQueueStart!==actions.queueStart()){state.requestedQueueStart=actions.queueStart();invoke(()=>actions.less?.());}
      }
      const trigger=!!source?.gamepad?.buttons?.[0]?.pressed;

      if(trigger&&!polledPressed&&!pressConsumed){pendingSelect=source;pressConsumed=true;}

      if(!trigger&&polledPressed&&pressConsumed){pressConsumed=false;suppressEventUntil=time+150;}

      if(source&&!trigger&&(polledPressed||wasHeld)&&editor?.releaseKeyboard?.('polled release')){pendingSelect=null;pressConsumed=false;suppressEventUntil=time+150;}
      polledPressed=trigger;

      // Fallback for a browser that updates gamepad trigger state without select.

      if(source&&wasHeld&&!state.triggerHeld&&time-lastActivationAt>150&&time>=suppressEventUntil&&!pendingSelect&&!pressConsumed){

        pendingSelect=source;suppressEventUntil=time+150;

      }

      if(pendingSelect){

        const source=pendingSelect;pendingSelect=null;

        if(!state.visible){select({inputSource:source,polled:true});}

        else if(latestRay&&latestSource?.targetRaySpace===source.targetRaySpace){

          select({inputSource:source,polled:true,resolvedPose:true,frame:{getPose:()=>({transform:{matrix:latestRay}})}});

        }

      }

    }

    function paint(time, keepWarm=false) {

      if ((!state.visible && !keepWarm) || (!state.dirty && time-state.lastPaint < 100)) return null;

      if (!canvas) {

        canvas = document.createElement("canvas"); canvas.width = 2048; canvas.height = 2048;

        ctx = canvas.getContext("2d");

        if (!ctx) throw new Error("Could not create XR timeline");

      }

      const dark=isDark();let popupStyle=null;let ink=dark?'#f1f4f6':'#252b2e', base=dark?'#24282e':'#eff4f7', button=dark?'#363d46':'#e5ecef', track=dark?'#58616b':'#dce5e9';

      const pointer=px(state.pointer);

      const box=(x,y,w,h,r,color)=>{const style=popupStyle?(w>1100?popupStyle.panel:popupStyle.button):null;ctx.beginPath();ctx.roundRect(x,y,w,h,style?style.radius*1.5:r);ctx.fillStyle=color;ctx.fill();if(style?.borderWidth){ctx.strokeStyle=style.border;ctx.lineWidth=style.borderWidth;ctx.stroke();}};

      const line=(x,y,x2,y2,color,width=3)=>{ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();};

      const circle=(x,y,r,color)=>{ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();};

      const text=(value,x,y,size=24,align='left',color=ink,max)=>{

        ctx.fillStyle=color;ctx.font=popupStyle?`${popupStyle.panel.fontWeight} ${size}px ${popupStyle.fontFamily}`:`600 ${size}px Arial, sans-serif`;ctx.textAlign=align;

        // Long scene names must not be horizontally squeezed into unreadable text.

        if(max && ctx.measureText(value).width>max) {

          while(value.length && ctx.measureText(value+'\u2026').width>max)value=value.slice(0,-1);

          value+='\u2026';

        }

        ctx.fillText(value,x,y);

      };

      const triangle=(x,y,dir)=>{ctx.beginPath();ctx.moveTo(x-dir*7,y-10);ctx.lineTo(x+dir*9,y);ctx.lineTo(x-dir*7,y+10);ctx.closePath();ctx.fillStyle=ink;ctx.fill();};

      menuLayout();
      const targetHeight=Math.min(4096,2**Math.ceil(Math.log2(H*2)));
      if(canvas.height!==targetHeight)canvas.height=targetHeight;
      ctx.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);

      ctx.clearRect(0,0,W,H);ctx.translate(0,extra); ctx.lineCap='round';

      box(16,540,1248,172,70,base);

      for(const x of [80,164,1100,1190]) circle(x,626,36,inside(pointer,x-36,590,72,72)?track:button);

      // Globe icon: projection format, distinct from headset entry.

      ctx.beginPath();ctx.arc(80,626,17,0,Math.PI*2);ctx.ellipse(80,626,8,17,0,0,Math.PI*2);ctx.strokeStyle=ink;ctx.lineWidth=2.5;ctx.stroke();line(63,626,97,626,ink,2.5);

      box(customLeft,442,1118-customLeft,88,40,base);

      customActions.forEach((action,i)=>{

        const x=customX(i);circle(x,488,36,inside(pointer,x-36,452,72,72)?track:button);

        if(action==='back10'||action==='forward10'){

          const dir=action==='forward10'?1:-1;
          ctx.save();ctx.translate(x,488);ctx.scale(dir,1);ctx.beginPath();ctx.arc(0,0,19,-Math.PI*.3,Math.PI*1.5);ctx.strokeStyle=ink;ctx.lineWidth=2.5;ctx.stroke();
          line(-5,-25,2,-19,ink,2.5);line(2,-19,-5,-13,ink,2.5);ctx.restore();text('10',x,494,16,'center');
        }else if(action==='speed'){text(`${video.playbackRate||1}x`,x,496,23,'center');
        }else if(action==='queue'){

          for(const y of [479,488,497]){circle(x-13,y,2,ink);line(x-6,y,x+13,y,ink,3);}

        }else if(action==='tags'){
          ctx.beginPath();ctx.moveTo(x-17,478);ctx.lineTo(x+2,478);ctx.lineTo(x+18,493);ctx.lineTo(x+4,507);ctx.lineTo(x-17,487);ctx.closePath();ctx.strokeStyle=ink;ctx.lineWidth=3;ctx.stroke();circle(x-9,483,2,ink);
        }else if(action==='markers'){

          line(x-18,491,x+18,491,ink,3);

          for(const [dx,h] of [[-14,8],[0,15],[14,10]])line(x+dx,491-h,x+dx,496,ink,3);

        }

      });

      if(video.paused) triangle(164,626,1); else {ctx.fillStyle=ink;ctx.fillRect(154,614,7,24);ctx.fillRect(167,614,7,24);}

      text(actions.busy?.()?'Loading scene\u2026':state.lastError||actions.title?.()||'Video',614,602,32,'center',ink,604);

      const d=duration(),progress=d?clamp(video.currentTime/d,0,1):0;

      text(clock(video.currentTime,d>=3600),290,660,25,'right');text(clock(d,d>=3600),938,660,25);

      line(312,650,916,650,track,6);circle(312+604*progress,650,8,ink);

      // Speaker and inward fullscreen corners.

      ctx.fillStyle=ink;ctx.fillRect(1084,621,8,10);ctx.beginPath();ctx.moveTo(1092,621);ctx.lineTo(1102,613);ctx.lineTo(1102,639);ctx.lineTo(1092,631);ctx.closePath();ctx.fill();

      if(video.muted) {line(1108,620,1119,632,ink);line(1119,620,1108,632,ink);} else {ctx.beginPath();ctx.arc(1101,626,14,-.7,.7);ctx.strokeStyle=ink;ctx.lineWidth=3;ctx.stroke();}

      for(const [dx,dy] of [[-1,-1],[1,-1],[-1,1],[1,1]]) {line(1190+dx*6,626+dy*15,1190+dx*6,626+dy*6,ink);line(1190+dx*6,626+dy*6,1190+dx*15,626+dy*6,ink);}

      if(state.menu==='speed'){box(650,8,240,430,18,base);text('Playback speed',670,38,23);speeds.forEach((rate,i)=>{const y=48+i*54;if(rate===(video.playbackRate||1)||inside(pointer,662,y,216,50))box(662,y,216,50,8,button);text(`${rate}x`,770,y+34,26,'center');});}
      if(state.menu==='projection') {

        

        box(32,96,392,420,24,base);

        options().forEach((o,i)=>{const y=112+i*54; if(o.type===actions.projection?.()||inside(pointer,44,y,368,50))box(44,y,368,50,12,button);

          text(o.type+(o.enabled?'':' (screen only)'),60,y+33,22,'left',o.enabled?ink:(dark?'#9aa3ac':'#7c858b'),345);});

      }

      const questPalette={ink,base,button,track};
      popupStyle=stashTheme?.get()||null;
      if(popupStyle){ink=popupStyle.panel.color;base=popupStyle.panel.background;button=popupStyle.button.background;track=popupStyle.scroll.track;state.popupTheme={source:popupStyle.source,fontFamily:popupStyle.fontFamily,background:base,text:ink,editColor:popupStyle.edit?.color,chip:popupStyle.chip,chipSource:popupStyle.chipSource};}
      if(!editor?.active&&['markers','queue'].includes(state.menu)) {

        const layout=menuLayout();menuHits=[];
        box(32,-192,1216,630,18,base);ctx.save();ctx.translate(0,-200);if(state.menu==='queue')text('Queue',60,49,29);
        circle(1196,43,27,button);line(1186,33,1206,53,ink,3);line(1206,33,1186,53,ink,3);
        if(state.menu==='queue'){
          const savedQueueInk=ink;ink=popupStyle?.queueAction?.color||ink;
          text((actions.autoContinue?.()?'\u2713  ':'\u25a1  ')+'Continue',400,52,25,'center');
          for(const [x,dir,name] of [[938,-1,'previous'],[1022,1,'next']])if(actions.canNavigate?.(name)){triangle(x-dir*2,43,dir);line(x+dir*12,33,x+dir*12,53,ink,4);}

          line(1084,33,1094,33,ink);line(1094,33,1116,53,ink);line(1116,53,1128,53,ink);
          line(1084,53,1094,53,ink);line(1094,53,1116,33,ink);line(1116,33,1128,33,ink);
          line(1122,27,1128,33,ink);line(1128,33,1122,39,ink);line(1122,47,1128,53,ink);line(1128,53,1122,59,ink);ink=savedQueueInk;
        }
        if(state.menu==='markers'&&editor){const style=popupStyle?.primary;ctx.beginPath();ctx.roundRect(60,16,270,54,style?.radius*1.5||4);ctx.fillStyle=style?.background||button;ctx.fill();if(style?.borderWidth){ctx.strokeStyle=style.border;ctx.lineWidth=style.borderWidth;ctx.stroke();}ctx.font=`${style?.fontWeight||400} 25px ${style?.fontFamily||'Arial'}`;ctx.fillStyle=style?.color||ink;ctx.textAlign='center';ctx.fillText('Create Marker',195,52);}
        ctx.restore();
        ctx.save();ctx.beginPath();ctx.rect(52,-116,1174,534);ctx.clip();
        if(!layout.items.length)text(state.menu==='markers'?'No markers in this scene':'No queued scenes',60,120,25);
        for(const item of layout.items){const y=-116+item.y-state.scroll;if(y>418||y+(item.header?44:110)<-116)continue;
          if(item.header){const heading=popupStyle?.heading;ctx.font=`${heading?.fontWeight||500} ${Math.min(32,Math.max(25,(heading?.fontSize||28)))}px ${heading?.fontFamily||'Arial'}`;ctx.fillStyle=heading?.color||ink;ctx.textAlign='left';ctx.fillText(item.title,item.x+12,y+29,item.w-24);continue;}
          const row=item.row,h=state.menu==='markers'?72:106;
          if(inside(pointer,item.x,y,item.w,h))box(item.x,y,item.w,h,6,button);
          const title=row.title||row.files?.[0]?.basename||row.primary_tag?.name||(state.menu==='queue'?`Scene ${row.id}`:'Marker');
          if(state.menu==='queue'){
            if(String(row.id)===String(actions.currentScene?.()))box(item.x,y,item.w,h,6,button);
            text(String((actions.queueStart?.()||1)+item.index),item.x+8,y+57,20);
            const img=thumbnail(row.paths?.screenshot);if(img)ctx.drawImage(img,item.x+58,y+8,144,90);
            const tx=item.x+218;
            text(title,tx,y+28,24,'left',ink,item.w-230);
            text([row.studio?.name,row.date].filter(Boolean).join(' · '),tx,y+57,20,'left',ink,item.w-230);
            text((row.performers||[]).map(p=>p.name).join(', '),tx,y+85,20,'left',ink,item.w-230);
          }else{
            text(title,item.x+12,y+28,24,'left',ink,item.w-112);
            text(clock(row.seconds)+(row.end_seconds!=null?' \u2013 '+clock(row.end_seconds):''),item.x+12,y+57,20);
          }
          if(state.menu==='markers'&&editor){const savedInk=ink;ink=popupStyle?.edit?.color||'#007bff';text('Edit',item.x+item.w-48,y+40,23,'center');ink=savedInk;}
          line(item.x,y+h,item.x+item.w,y+h,track,1);
          menuHits.push({row,x:item.x,y:Math.max(-116,y),w:item.w,h:Math.max(0,Math.min(y+h,418)-Math.max(-116,y))});
        }ctx.restore();
        if(layout.max){const h=534*534/(layout.max+534);box(1228,-116,12,534,5,track);box(1228,-116+state.scroll/layout.max*(534-h),12,h,5,popupStyle?.scroll.thumb||ink);}
      }

      if(editor?.active&&!['projection','volume'].includes(state.menu)){ctx.save();ctx.translate(0,-200);editor.paint({ctx,box,text,line,circle,base,button,ink,theme:popupStyle});ctx.restore();}

      ({ink,base,button,track}=questPalette);popupStyle=null;
      if(state.menu==='volume') {

        box(976,280,280,158,24,base);text('Volume',1004,323,24);text(video.muted?'Off':'On',1208,322,21,'center');

        line(1012,368,1220,368,track,6);circle(1012+208*clamp(Number(video.volume)||0,0,1),368,8,ink);

        text(`${Math.round((Number(video.volume)||0)*100)}%`,1120,411,20,'center');

      }

      if(pointer && !state.compositorPointer) {

        if(d&&inside(pointer,312,626,604,50)) text(clock((pointer.x-312)/604*d),pointer.x,624,20,'center');

        circle(pointer.x,pointer.y,7,track);

        circle(pointer.x,pointer.y,5,state.triggerHeld?'#2784c7':'#ffffff');

      }

      state.dirty = false; state.lastPaint = time;

      return canvas;

    }

    function positions() {

      const a = state.anchor;

      if (!a) return null;

      return new Float32Array([[-1,-1],[1,-1],[-1,1],[-1,1],[1,-1],[1,1]].map(([x,y])=>[x*panelWidth/2,y*panelHeight/2])

        .flatMap(([x,y]) => a.center.map((v,i) => v+x*a.right[i]+y*a.up[i])));

    }

    return { state, recenter(){state.recenterPending=true;state.pointer=null;state.ray=null;state.surface=null;}, surface, setSurface(surface){state.surface=surface;}, panelSize:{width:panelWidth,get height(){menuLayout();return panelHeight*H/768;}}, update, paint, positions, setVideo(next){editor?.close();video=next;state.zoom=1;state.dirty=true;state.menu=null;state.lastError="";},

      diagnostics: () => ({ keyboard:editor?.diagnostics?.()||null,timelineBaseline:'prototype.53', controllerHand:controlHand, zoom: state.zoom, stickInput:state.stickInput, gripHeld:!!state.gripHeld, timelineVisible: state.visible, paused: !!video.paused, theme:isDark()?"dark":"light", seeks: state.seeks, inputEvents:state.inputEvents||0, dockPlacement:state.dockPlacement,laserGeometry:state.laserGeometry, textureQuality:state.textureQuality,popupTheme:state.popupTheme, pointerRendering:state.compositorPointer?'per-XR-frame shader':'canvas', lastRayUV:state.lastRayUV||null, lastRayMiss:state.lastRayMiss||null, surface:state.surface||surface(), lastHit:state.lastHit||null, controllerTracked:!!latestRay, trackedRayFrames:state.trackedRayFrames||0, pointerHitFrames:state.pointerHitFrames||0, triggerHeld:state.triggerHeld, lastError: state.lastError }),

      dispose: () => { stashTheme?.dispose();if(editor?.dispose)editor.dispose();else editor?.close();state.disposed = true;session.removeEventListener('squeezestart',gripStart);session.removeEventListener('squeezeend',gripEnd); session.removeEventListener("select",select); session.removeEventListener('selectstart',triggerStart); session.removeEventListener('selectend',triggerEnd); themeQuery?.removeEventListener?.("change",themeChanged); thumbnails.clear();canvas = ctx = null; }

    };

  };

})();









