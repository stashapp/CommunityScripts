/* Stash-style fields; optional Meta WebXR system keyboard. */
(() => {
  'use strict';
  const tagFields='id name sort_name aliases',markerFields=`id title seconds end_seconds primary_tag{${tagFields}} tags{${tagFields}}`;
  const fields=`id title tags{${tagFields}} scene_markers{${markerFields}}`;
  const sorted=tags=>[...(tags||[])].sort((a,b)=>(a.sort_name||a.name||'').localeCompare(b.sort_name||b.name||''));
  function formatTime(value){
    if(value===null||value===undefined||value==='')return '';
    const n=Number(value);if(!Number.isFinite(n)||n<0)return '';
    const ms=Math.round((n%1)*1000),whole=Math.trunc(n),fraction=ms>0?'.'+String(ms).padStart(3,'0'):'';
    return (whole>=3600?`${Math.floor(whole/3600)}:${String(Math.floor(whole/60)%60).padStart(2,'0')}`:String(Math.floor(whole/60)))+`:${String(whole%60).padStart(2,'0')}`+fraction;
  }
  function parseTime(value,optional=false){
    const v=String(value??'').trim();if(!v&&optional)return null;
    if(!/^\d+(?::\d+){0,2}(?:\.\d+)?$/.test(v))throw Error('Enter Time as mm:ss or hh:mm:ss');
    // Stash v0.32 DurationInput treats digits following the dot as milliseconds.
    const [whole,fraction]=v.split('.');const parts=whole.split(':').map(Number);
    const n=parts.reduce((a,b)=>a*60+b,0)+(fraction===undefined?0:parseInt(fraction,10)/1000);
    if(!Number.isFinite(n))throw Error('Invalid Time');return n;
  }
  async function query(query,variables){
    const r=await fetch('/graphql',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,variables})});
    if(!r.ok)throw Error('Stash request failed');const j=await r.json();if(j.errors?.length)throw Error('Stash could not save or load this change');return j.data;
  }
  const api={
    async scene(id){const d=await query(`query($id:ID!){findScene(id:$id){${fields}}}`,{id:String(id)});if(!d.findScene)throw Error('Scene unavailable');return d.findScene;},
    async titles(){const d=await query('query SFVRPMarkerTitles{markerStrings{title}}',{});return [...new Set((d.markerStrings||[]).map(r=>r.title).filter(Boolean))].sort((a,b)=>a.localeCompare(b));},
    async tags(q,page){return (await query(`query($filter:FindFilterType!){findTags(filter:$filter){count tags{${tagFields}}}}`,{filter:{q,page,per_page:20,sort:'name',direction:'ASC'}})).findTags;},
    async save(id,draft){
      if(!draft.primary_tag?.id)throw Error('Select a Primary Tag');
      let seconds=parseTime(draft.time);const end=draft.endTouched&&Number.isFinite(draft.end_seconds)?draft.end_seconds:parseTime(draft.endTime,true);
      
      let latest;
      if(draft.id){const scene=await api.scene(id);latest=scene.scene_markers.find(m=>String(m.id)===String(draft.id));if(!latest)throw Error('Marker no longer belongs to this scene');}
      // Preserve server precision (and concurrent edits) when only metadata was edited.
      if(draft.timeTouched===false&&Number.isFinite(latest?.seconds))seconds=latest.seconds;
      else if(Number.isFinite(draft.seconds))seconds=draft.seconds;
      const input={title:String(draft.title??''),seconds,primary_tag_id:String(draft.primary_tag.id)};
      if(!draft.id||draft.endTouched){if(end!==null&&end<seconds)throw Error('End Time must not be before Time');input.end_seconds=end;}
      else if(latest.end_seconds!=null&&latest.end_seconds<seconds)throw Error('End Time must not be before Time');
      // Preserve another plugin's tags unless the user explicitly edits them.
      if(draft.tagsTouched){
        const original=new Set((draft.originalTags||[]).map(t=>String(t.id))),desired=new Set((draft.tags||[]).map(t=>String(t.id)));
        const removed=new Set([...original].filter(id=>!desired.has(id)));
        input.tag_ids=[...new Set([...(latest?.tags||[]).map(t=>String(t.id)).filter(id=>!removed.has(id)),...[...desired].filter(id=>!original.has(id))])];
      }
      if(draft.id)input.id=String(draft.id);else input.scene_id=String(id);
      const name=draft.id?'sceneMarkerUpdate':'sceneMarkerCreate',type=draft.id?'SceneMarkerUpdateInput':'SceneMarkerCreateInput';
      const d=await query(`mutation($input:${type}!){${name}(input:$input){${markerFields}}}`,{input});if(!d[name])throw Error('Marker was not saved');return d[name];
    },
    async remove(id,marker){const scene=await api.scene(id);if(!scene.scene_markers.some(m=>String(m.id)===String(marker)))throw Error('Marker no longer belongs to this scene');const d=await query('mutation($id:ID!){sceneMarkerDestroy(id:$id)}',{id:String(marker)});if(!d.sceneMarkerDestroy)throw Error('Marker was not deleted');},
    async saveTags(id,original,desired){
      const latest=await api.scene(id),before=new Set(original.map(t=>String(t.id))),after=new Set(desired.map(t=>String(t.id)));
      const removed=new Set([...before].filter(id=>!after.has(id)));
      const ids=[...new Set([...(latest.tags||[]).map(t=>String(t.id)).filter(id=>!removed.has(id)),...[...after].filter(id=>!before.has(id))])];
      const d=await query(`mutation($input:SceneUpdateInput!){sceneUpdate(input:$input){id tags{${tagFields}}}}`,{input:{id:String(id),tag_ids:ids}});
      if(!d.sceneUpdate)throw Error('Scene tags were not saved');return d.sceneUpdate;
    },
    async assign(id,tag,add){const d=await query(`mutation($input:BulkSceneUpdateInput!){bulkSceneUpdate(input:$input){id tags{${tagFields}}}}`,{input:{ids:[String(id)],tag_ids:{ids:[String(tag)],mode:add?'ADD':'REMOVE'}}});if(!d.bulkSceneUpdate?.length)throw Error('Scene tags were not saved');}
  };
  window.__sfvrpMetadataAPI=api;window.__sfvrpMetadataTime={format:formatTime,parse:parseTime,sortTags:sorted};
  window.__sfvrpCreateMetadataEditor=(context,video,dirty,session,inputActivation={})=>{
    if(!context)return null;
    const s={active:false,busy:false,error:'',screen:'',page:1,chipPage:0,q:'',scrollChips:0,scrollResults:0,chipMax:0,resultMax:0,tags:[],count:0,scene:null,draft:null};const keyboardReport={opens:0,focusConfirmed:false,inputEvents:0,blurEvents:0,valueChanges:0,fieldFocusEvents:0,windowFocusRequests:0,error:''};let keyboardTimer=null,keyboardBlurTimer=null,keyboardFinish=null,pendingFocus=null,preparedInput=null,disposed=false,serial=0,buttons=[],input=null,scrollbars=[],drag=null,searchSerial=0,pendingSearch=Promise.resolve();
    const focusTrace=[],traceStart=Date.now(),entryFocus=window.__sfvrpEntry?.focusDiagnostics?.()||null;
    function traceFocus(phase){
      // Different phases must remain separate: hasFocus may be false while the
      // system overlay owns focus. Never record text, IDs, classes or field values.
      if(typeof document==='undefined')return;
      const active=document.activeElement;
      focusTrace.push({phase,open:keyboardReport.opens,elapsedMs:Date.now()-traceStart,
        visibility:session?.visibilityState||'unknown',documentFocused:document.hasFocus?.()??null,
        fieldFocused:!!input&&active===input,fieldConnected:input?.isConnected??null,
        activeElement:active===input&&input?'native field':active?.tagName||null});
      if(focusTrace.length>32)focusTrace.shift();
    }
    const documentFocus=e=>{if(input&&s.keyboard?.native)traceFocus('document '+e.type);};
    if(typeof document!=='undefined'){document.addEventListener?.('focusin',documentFocus,true);document.addEventListener?.('focusout',documentFocus,true);}
    // Only the browser system keyboard is offered.
    const keyboardMode='system';
    const valid=()=>s.active&&String(context.sceneId())===s.id;
    function prepareInput(){
      if(disposed||!session?.isSystemKeyboardSupported||typeof document==='undefined')return null;
      if(!preparedInput){preparedInput=document.createElement('input');preparedInput.type='text';preparedInput.autocomplete='off';
        Object.assign(preparedInput.style,{position:'fixed',left:'20px',top:'20px',width:'360px',height:'44px',opacity:'0',pointerEvents:'none',zIndex:'2147483647',fontSize:'20px'});
        (document.fullscreenElement||document.body).appendChild(preparedInput);preparedInput.getBoundingClientRect?.();
      }return preparedInput;
    }
    function removeInput(){pendingFocus=null;keyboardReport.focusDeferred=false;keyboardFinish=null;if(keyboardBlurTimer!==null){clearTimeout(keyboardBlurTimer);keyboardBlurTimer=null;}if(keyboardTimer!==null){clearInterval(keyboardTimer);keyboardTimer=null;}if(input){const old=input;input=null;old.onfocus=old.oninput=old.onchange=old.oncompositionend=old.onblur=old.onkeydown=null;old.blur();old.style.opacity='0';old.style.pointerEvents='none';}}
    function close(){serial++;removeInput();drag=null;s.keyboard=null;s.active=false;buttons=[];dirty();}
    async function run(fn){if(s.busy)return;s.busy=true;s.error='';const token=serial;dirty();try{await fn({id:s.id,token,valid:()=>token===serial&&valid()});}catch(e){if(token===serial)s.error=e.message||'Request failed';}finally{if(token===serial){s.busy=false;dirty();}}}
    async function refresh(scope={id:s.id,token:serial}){const scene=await api.scene(scope.id);if(scope.token===serial&&valid()){s.scene=scene;context.changed?.(scene);}}
    async function search(scope={id:s.id,token:serial},append=false){
      if(!s.dropdown){s.tags=[];s.count=0;return;}
      const request=++searchSerial,q=s.q,page=s.page;let r;if(s.pick==='title'){const names=await (s.titleNames||(s.titleNames=api.titles()));const matches=names.filter(t=>t.toLocaleLowerCase().includes(q.toLocaleLowerCase()));r={tags:matches.map(t=>({id:t,name:t})),count:matches.length};}else r=await api.tags(q,page);
      if(request===searchSerial&&scope.token===serial&&valid()&&q===s.q){s.tags=append?[...s.tags,...r.tags]:r.tags;s.count=r.count;}
    }
    function scroll(delta,point){
      if(!valid()||s.screen==='keyboard'||s.screen==='marker')return;
      if(s.tags.length&&(!point||point.y>=(s.resultTop||384))){
        s.scrollResults=Math.max(0,Math.min(s.resultMax,s.scrollResults+delta));
        if(delta>0&&s.scrollResults>=s.resultMax-40&&s.tags.length<s.count&&!s.busy){s.page++;run(scope=>search(scope,true));}
      }else s.scrollChips=Math.max(0,Math.min(s.chipMax,s.scrollChips+delta));
      dirty();
    }
    function begin(screen){serial++;removeInput();s.id=String(context.sceneId()||'');s.active=true;s.busy=false;s.error='';s.screen=screen;s.titleNames=null;s.page=1;s.chipPage=0;s.scrollChips=0;s.scrollResults=0;s.q='';s.dropdown=false;s.tags=[];s.count=0;s.scene=null;s.confirmDelete=false;dirty();}
    function draftFrom(row){return {...row,time:formatTime(row.seconds),endTime:formatTime(row.end_seconds),tags:sorted(row.tags),originalTags:[...(row.tags||[])],tagsTouched:false,timeTouched:false,endTouched:false};}
    function openMarker(row){
      const clickedAt=video().currentTime;begin('marker');s.draft=row?draftFrom(row):draftFrom({title:'',seconds:clickedAt,end_seconds:null,primary_tag:null,tags:[]});
      run(async scope=>{await refresh(scope);if(row&&scope.valid()){const current=s.scene.scene_markers.find(m=>String(m.id)===String(row.id));if(!current)throw Error('Marker no longer exists');s.draft=draftFrom(current);}});
    }
    function openTags(){begin('tags');s.pick='scene';s.sceneTags=[];s.originalSceneTags=[];run(async scope=>{await refresh(scope);if(scope.valid()){s.sceneTags=sorted(s.scene.tags);s.originalSceneTags=[...s.sceneTags];}});}
    function finishKeyboard(commit){const k=s.keyboard;if(!k)return;const value=input?.value??k.value;removeInput();s.keyboard=null;s.screen=k.back;if(commit){try{k.done(value);}catch(e){s.error=e.message;}}dirty();}
    function showNative(){
      if(!session?.isSystemKeyboardSupported||typeof document==='undefined')return false;
      const k=s.keyboard,token=serial;
      try{
        input=prepareInput();if(!input)throw Error('Keyboard input unavailable');input.value=k.value;input.setAttribute('aria-label',k.label);
        Object.assign(input.style,{position:'fixed',left:'20px',top:'20px',width:'360px',height:'44px',opacity:'1',pointerEvents:'auto',zIndex:'2147483647',fontSize:'20px'});
        const host=document.fullscreenElement||document.body;if(input.parentNode!==host)host.appendChild(input);input.getBoundingClientRect?.();k.native=true;keyboardReport.opens++;keyboardReport.error='';
        // Meta system keyboard may update value without an input event.
        // Poll only while this editing session owns the DOM field, including XR blur.
        const syncValue=()=>{
          if(token!==serial||s.keyboard!==k||!input)return;
          const value=input.value;if(value===k.value)return;
          keyboardReport.valueChanges++;k.value=value;traceFocus('value changed');
          if(k.inline)updateQuery(value);dirty();
        };
        input.onfocus=()=>{keyboardReport.fieldFocusEvents++;traceFocus('field focus');};
        input.oninput=()=>{keyboardReport.inputEvents++;traceFocus('input');syncValue();};
        if(typeof setInterval==='function')keyboardTimer=setInterval(syncValue,100);
        input.onchange=()=>{traceFocus('change');syncValue();};input.oncompositionend=()=>{traceFocus('compositionend');syncValue();};
        input.onkeydown=e=>{syncValue();e.stopPropagation?.();if(e.key==='Enter'&&!e.isComposing){e.preventDefault?.();if(k.inline)acceptFirst();else finishKeyboard(true);}};
        input.onblur=()=>{
          keyboardReport.blurEvents++;traceFocus('field blur');
          const field=input;
          const finish=()=>{
            keyboardBlurTimer=null;
            if(token!==serial||s.keyboard!==k||input!==field||!valid())return;
            if(session.visibilityState==='visible-blurred'||session.visibilityState==='hidden'){keyboardFinish=finish;return;}
            syncValue();
            // Do not discard a final native commit or leave tag search on its old query.
            if(k.inline){if(s.pick==='title')s.draft.title=k.value;removeInput();s.keyboard=null;dirty();}
            else finishKeyboard(true);
          };
          if(keyboardBlurTimer!==null)clearTimeout(keyboardBlurTimer);
          keyboardFinish=finish;
          // Keyboard dismissal and final native value delivery can straddle XR visibility.
          if(session.visibilityState!=='visible-blurred'&&session.visibilityState!=='hidden')keyboardBlurTimer=setTimeout(finish,0);
        };
        const field=input;
        const focus=reason=>{
          pendingFocus=null;keyboardReport.focusDeferred=false;
          if(disposed||token!==serial||s.keyboard!==k||input!==field||!valid())return false;
          if(session.visibilityState==='visible-blurred'||session.visibilityState==='hidden')return false;
          keyboardReport.focusStartedBy=reason;
          try{
            // activeElement alone is insufficient: in the failing session it
            // changed without any native focus/input events. Request document-view
            // focus once, during the user's keyboard action, before field focus.
            // hasFocus is also false in working XR sessions; this is a best-effort
            // request, never a success test or a reason to withhold the keyboard.
            if(document.hasFocus?.()===false&&typeof window.focus==='function'){
              keyboardReport.windowFocusRequests++;keyboardReport.windowFocusError='';
              traceFocus('before window focus');
              try{window.focus();}catch(_){keyboardReport.windowFocusError='Window focus request failed';}
              traceFocus('after window focus');
              // Focus callbacks may close the editor or interrupt XR synchronously.
              if(disposed||token!==serial||s.keyboard!==k||input!==field||!valid()||
                session.visibilityState==='visible-blurred'||session.visibilityState==='hidden')return false;
            }
            traceFocus('before field focus');
            field.focus({preventScroll:true});traceFocus('after field focus');keyboardReport.focusConfirmed=document.activeElement===field;
            keyboardReport.documentFocused=document.hasFocus?.()??null;
            keyboardReport.fieldConnected=field.isConnected??null;
            if('activeElement' in document&&!keyboardReport.focusConfirmed){keyboardReport.error='Input did not receive focus';removeInput();k.native=false;dirty();return false;}
            dirty();return true;
          }catch(e){keyboardReport.error=e?.message||'Keyboard focus failed';removeInput();k.native=false;dirty();return false;}
        };
        // A trigger-down action may open an editor, but must not transfer focus
        // to the system keyboard until that controller selection has completed.
        if(inputActivation.isTriggerHeld?.()){pendingFocus=focus;keyboardReport.focusDeferred=true;return true;}
        return focus('completed selection');
      }catch(e){keyboardReport.error=e?.message||'Keyboard focus failed';removeInput();k.native=false;return false;}
    }
    function releaseKeyboard(reason){const focus=pendingFocus;if(!focus)return false;focus(reason);return true;}
    function keyboardVisibility(){
      if(input&&s.keyboard?.native)traceFocus('XR visibility');
      keyboardReport.visibility=session.visibilityState||'unknown';
      keyboardReport.documentFocused=document.hasFocus?.()??null;
      keyboardReport.fieldFocused=!!input&&document.activeElement===input;
      if(session.visibilityState==='visible-blurred'||session.visibilityState==='hidden'){pendingFocus=null;keyboardReport.focusDeferred=false;}
      if(session.visibilityState==='visible'&&keyboardFinish){if(keyboardBlurTimer!==null)clearTimeout(keyboardBlurTimer);keyboardBlurTimer=setTimeout(keyboardFinish,0);}
    }
    function dispose(){if(disposed)return;close();disposed=true;if(typeof document!=='undefined'){document.removeEventListener?.('focusin',documentFocus,true);document.removeEventListener?.('focusout',documentFocus,true);}session?.removeEventListener?.('visibilitychange',keyboardVisibility);session?.removeEventListener?.('end',dispose);preparedInput?.remove();preparedInput=null;}
    try{prepareInput();}catch(e){keyboardReport.error=e?.message||'Input preparation failed';}
    session?.addEventListener?.('visibilitychange',keyboardVisibility);session?.addEventListener?.('end',dispose);
    function keyboard(value,done,numeric=false,label=''){removeInput();s.keyboard={value:String(value??''),done,numeric,label,upper:false,symbols:false,back:s.screen,native:false};s.screen='keyboard';if(keyboardMode==='system')showNative();dirty();}
    function picker(kind){s.screen='pick';s.pick=kind;s.page=1;s.chipPage=0;s.scrollChips=0;s.scrollResults=0;s.q=kind==='title'?s.draft.title:'';openDropdown();}
    function updateQuery(value){
      s.q=String(value);s.page=1;s.scrollResults=0;s.tags=[];s.count=0;const token=serial;
      pendingSearch=search().catch(e=>{if(token===serial&&valid()){s.error=e.message;dirty();}}).then(()=>dirty());dirty();
    }
    function openDropdown(){
      s.dropdown=true;removeInput();s.keyboard={value:s.q,done:value=>{if(s.pick==='title'){s.draft.title=value;s.screen='marker';}},inline:true,label:s.pick==='title'?'Title':'Tags',back:s.screen,native:false};
      if(keyboardMode==='system')showNative();updateQuery(s.q);dirty();
    }
    async function acceptFirst(){
      const token=serial,q=s.q;await pendingSearch;if(token!==serial||!valid()||q!==s.q||!s.dropdown)return;
      const selected=new Set(chosen().map(t=>String(t.id))),tag=s.tags.find(t=>!selected.has(String(t.id)));
      if(tag)selectOption(tag);else if(s.pick==='title')selectOption({id:q,name:q});
    }
    function selectOption(tag){
      if(chosen().some(t=>String(t.id)===String(tag.id)))return;
      choose(tag);removeInput();s.keyboard=null;s.dropdown=false;s.tags=[];s.q='';dirty();
    }
    function chosen(){if(s.pick==='title')return [];return s.pick==='scene'?(s.sceneTags||[]):s.pick==='primary'?(s.draft.primary_tag?[s.draft.primary_tag]:[]):s.draft.tags;}
    function choose(tag,remove=false){
      if(s.pick==='title'){s.draft.title=tag.name;s.screen='marker';}
      else if(s.pick==='scene')s.sceneTags=remove?s.sceneTags.filter(t=>String(t.id)!==String(tag.id)):[...s.sceneTags,tag];
      else if(s.pick==='primary'){s.draft.primary_tag=remove?null:tag;if(!remove)s.screen='marker';}
      else {s.draft.tags=remove?s.draft.tags.filter(t=>String(t.id)!==String(tag.id)):[...s.draft.tags,tag];s.draft.tagsTouched=true;}
      dirty();
    }
    function recoveryDraft(){
      if(!valid())throw Error('Editor no longer belongs to this scene');
      const k=s.keyboard,value=input?.value??k?.value;
      const draft=s.draft?JSON.parse(JSON.stringify(s.draft)):null;
      if(k?.inline&&s.pick==='title'&&draft)draft.title=String(value??s.q);
      if(k?.numeric&&draft){
        const key=k.label==='End Time'?'endTime':'time';
        if(value!==draft[key]){draft[key]=String(value??'');draft[key==='time'?'timeTouched':'endTouched']=true;
          try{draft[key==='time'?'seconds':'end_seconds']=parseTime(draft[key],key==='endTime');}catch(_){draft[key==='time'?'seconds':'end_seconds']=null;}}
      }
      // Store only the editor draft, never callbacks, server scene data or diagnostics.
      return JSON.parse(JSON.stringify({version:1,sceneId:s.id,screen:s.screen==='keyboard'?k.back:s.screen,
        pick:s.pick,q:k?.inline?String(value??s.q):s.q,dropdown:!!s.dropdown,draft,
        sceneTags:s.sceneTags,originalSceneTags:s.originalSceneTags}));
    }
    function restoreDraft(saved){
      if(!saved||saved.version!==1||saved.sceneId!==String(context.sceneId())||!['marker','pick','tags'].includes(saved.screen))return false;
      const copy=JSON.parse(JSON.stringify(saved));
      if(copy.screen!=='tags'&&!copy.draft)return false;
      if(copy.screen!=='marker'&&!['scene','title','primary','marker'].includes(copy.pick))return false;
      if(copy.screen==='tags'&&(!Array.isArray(copy.sceneTags)||!Array.isArray(copy.originalSceneTags)))return false;
      begin(copy.screen);s.keyboard=null;s.draft=copy.draft;s.pick=copy.pick;s.q=String(copy.q||'');s.dropdown=!!copy.dropdown;
      s.sceneTags=copy.sceneTags;s.originalSceneTags=copy.originalSceneTags;
      run(async scope=>{await refresh(scope);if(scope.valid()&&s.dropdown)await search(scope);});
      // Reopen the draft without summoning the system keyboard automatically.
      return true;
    }
    function click(p){if(!s.active)return false;if(!valid()){close();return true;}const b=buttons.find(b=>p&&p.x>=b.x&&p.x<=b.x+b.w&&p.y>=b.y&&p.y<=b.y+b.h);if(b&&(!s.busy||b.close))b.fn();dirty();return true;}
    function paint({ctx,box,text,line,base,button,ink,theme}){
      const styledBox=(style,x,y,w,h,r,color)=>{if(!style){box(x,y,w,h,r,color);return;}ctx.beginPath();ctx.roundRect(x,y,w,h,style.radius*1.5);ctx.fillStyle=style.background;ctx.fill();if(style.borderWidth){ctx.strokeStyle=style.border;ctx.lineWidth=style.borderWidth;ctx.stroke();}};
      const rawText=text;text=(value,x,y,size=24,align='left',color=ink,max,style)=>{
        if(!style){rawText(value,x,y,size,align,color,max);return;}value=String(value);ctx.font=`${style.fontWeight} ${size}px ${style.fontFamily}`;ctx.textAlign=align;ctx.fillStyle=color;
        if(max&&ctx.measureText(value).width>max){while(value.length&&ctx.measureText(value+'…').width>max)value=value.slice(0,-1);value+='…';}ctx.fillText(value,x,y);
      };
      if(!valid()){close();return;}buttons=[];scrollbars=[];
      let clip=null;
      const register=(x,y,w,h,fn,closing=false)=>{const lo=clip?Math.max(y,clip[0]):y,hi=clip?Math.min(y+h,clip[1]):y+h;if(hi>lo)buttons.push({x,y:lo,w,h:hi-lo,fn,close:closing});};
      const clipped=(top,height,fn)=>{ctx.save();ctx.beginPath();ctx.rect(280,top,928,height);ctx.clip();clip=[top,top+height];fn();clip=null;ctx.restore();};
      const bar=(x,y,height,max,value)=>{if(max>0){const h=height*height/(height+max);box(x-4,y,12,height,5,theme?.scroll.track||button);box(x-4,y+value/max*(height-h),12,h,5,theme?.scroll.thumb||ink);scrollbars.push({x:x-16,y,w:32,height,max,value,h,key:y===(s.resultTop||384)?'scrollResults':'scrollChips'});}};
      const chevron=(x,y,up=false)=>{line(x-7,y+(up?4:-4),x,y+(up?-3:3),ink,2);line(x,y+(up?-3:3),x+7,y+(up?4:-4),ink,2);};
      const btn=(label,x,y,w,h,fn,closing=false)=>{const style=label==='Save'?theme?.primary:label.includes('Delete')?theme?.danger:theme?.button;styledBox(style,x,y,w,h,8,button);text(label,x+w/2,y+h/2+9,24,'center',style?.color||ink,w-16,style);register(x,y,w,h,fn,closing);};
      const field=(label,value,y,fn,w=880,style=theme?.field)=>{text(label,60,y+34,25);styledBox(style,300,y,w,48,6,button);text(value,316,y+33,25,'left',style?.color||ink,w-32,style);register(300,y,w,48,fn);};
      const chips=(tags,x,y,w,height,onRemove,scrollValue=0)=>{
        let cx=0,row=0;const placed=[];for(const tag of tags){ctx.font=theme?`${theme.chip.fontWeight} 23px ${theme.chip.fontFamily}`:'600 23px Arial, sans-serif';const width=Math.min(w,Math.max(100,ctx.measureText(tag.name).width+62));if(cx&&cx+width>w){cx=0;row++;}placed.push({tag,x:cx,row,w:width});cx+=width+10;}
        const max=Math.max(0,(row+1)*46-height),offset=Math.min(scrollValue,max);
        clipped(y,height,()=>{for(const item of placed){const px=x+item.x,py=y+item.row*46-offset;if(py+38<y||py>y+height)continue;
          styledBox(theme?.chip,px,py,item.w,38,6,base);text(item.tag.name,px+12,py+27,23,'left',theme?.chip.color||ink,item.w-58,theme?.chip);
          line(px+item.w-28,py+12,px+item.w-14,py+26,theme?.chip.color||ink,2);line(px+item.w-14,py+12,px+item.w-28,py+26,theme?.chip.color||ink,2);
          register(px+item.w-42,py,42,38,()=>onRemove(item.tag));
        }});bar(x+w+8,y,height,max,offset);return max;
      };
      const timeField=(label,key,y)=>{
        const d=s.draft,changed=v=>{d[key]=v;d[key==='time'?'seconds':'end_seconds']=parseTime(v,true);if(key==='endTime')d.endTouched=true;else if(key==='time')d.timeTouched=true;};
        field(label,d[key],y,()=>keyboard(d[key],v=>changed(v?formatTime(parseTime(v)):''),true,label),742,theme?.field);
        styledBox(theme?.field,1048,y,60,48,6,button);ctx.beginPath();ctx.arc(1078,y+24,13,0,Math.PI*2);ctx.strokeStyle=ink;ctx.lineWidth=2;ctx.stroke();line(1078,y+15,1078,y+24,ink,2);line(1078,y+24,1086,y+28,ink,2);
        register(1048,y,60,48,()=>{const n=video().currentTime;changed(formatTime(n));d[key==='time'?'seconds':'end_seconds']=n;});
        for(const [dy,delta] of [[0,1],[24,-1]]){styledBox(theme?.field,1114,y+dy,66,24,4,button);chevron(1147,y+dy+12,delta>0);register(1114,y+dy,66,24,()=>{try{const prop=key==='time'?'seconds':'end_seconds',n=Math.max(0,(Number.isFinite(d[prop])?d[prop]:parseTime(d[key]||'0'))+delta);changed(formatTime(n));d[prop]=n;}catch(e){s.error=e.message;}});}
      };
      styledBox(theme?.panel,32,8,1216,630,18,base);
      text(s.screen==='marker'?(s.draft.id?'Edit Marker':'Create Marker'):s.screen==='keyboard'?s.keyboard.label||'Keyboard':s.pick==='title'?'Title':s.pick==='primary'?'Primary Tag':s.pick==='scene'?'Edit':'Tags',60,49,29);
      btn('X',1164,16,64,54,close,true);
      if(s.screen==='marker'){
        const d=s.draft;
        field('Title',d.title,80,()=>picker('title'),880,theme?.select);
        field('Primary Tag',d.primary_tag?.name||'',144,()=>picker('primary'),880,theme?.select);chevron(1150,168);
        timeField('Time','time',208);
        timeField('End Time','endTime',272);
        text('Tags',60,367,25);styledBox(theme?.select,288,330,908,92,6,button);chips(d.tags,300,338,790,82,tag=>{d.tags=d.tags.filter(t=>t.id!==tag.id);d.tagsTouched=true;});
        chevron(1150,362);register(1120,338,60,48,()=>picker('marker'));
        if(!d.tags.length){register(300,338,790,48,()=>picker('marker'));}
        btn('Save',60,442,220,58,()=>run(async scope=>{const saved=await api.save(scope.id,d);if(scope.valid()){s.draft=draftFrom(saved);await refresh(scope);if(scope.valid())close();}}));
        btn('Cancel',300,442,220,58,close,true);
        if(d.id)btn(s.confirmDelete?'Confirm Delete':'Delete',900,442,280,58,()=>{if(!s.confirmDelete){s.confirmDelete=true;return;}run(async scope=>{await api.remove(scope.id,d.id);if(scope.valid()){s.draft=draftFrom({title:'',seconds:video().currentTime,tags:[]});await refresh(scope);if(scope.valid())close();}});});
      }else if(s.screen==='keyboard'){
        const k=s.keyboard;box(60,80,1120,54,24,button);text(k.value||' ',78,116,26,'left',ink,1080);
        text(k.native?'System keyboard':'Select the field again to open the system keyboard',60,193,25);
        btn('Done',60,360,250,58,()=>finishKeyboard(true));btn('Cancel',330,360,250,58,()=>finishKeyboard(false));
      }else{
        const fallback=false,fieldHeight=s.pick==='title'?104:fallback?(s.pick==='scene'?178:104):(s.pick==='scene'&&!s.dropdown?500:312);
        const sceneField=s.pick==='scene',fieldTop=sceneField?150:76;
        text(s.pick==='title'?'Title':s.pick==='primary'?'Primary Tag':'Tags',60,sceneField?190:116,25);
        styledBox(theme?.select,288,fieldTop,720,sceneField?fieldHeight-74:fieldHeight,6,button);
        s.chipMax=chips(chosen(),300,fieldTop+12,616,fallback?46:sceneField?(s.dropdown?164:416):210,tag=>choose(tag,true),s.scrollChips);s.scrollChips=Math.min(s.scrollChips,s.chipMax);
        if(s.q)text(s.q,304,(fallback||s.pick==='title')?(sceneField?239:165):364,25,'left',theme?.select.color||ink,630);chevron(980,fieldTop+(sceneField?fieldHeight-74:fieldHeight)/2);
        register(288,fieldTop,720,sceneField?fieldHeight-74:fieldHeight,openDropdown);
        const available=s.tags.filter(tag=>!chosen().some(t=>String(t.id)===String(tag.id)));
        const resultTop=s.pick==='title'?214:fallback?(sceneField?264:190):398,resultHeight=fallback?(sceneField?110:160):180;s.resultTop=resultTop;
        s.resultMax=Math.max(0,available.length*40-resultHeight);s.scrollResults=Math.min(s.scrollResults,s.resultMax);
        if(s.dropdown){
          if(s.pick==='title')text('PREVIOUSLY USED TITLES',304,204,18);
          clipped(resultTop,resultHeight,()=>{available.forEach((tag,i)=>{const y=resultTop+i*40-s.scrollResults;if(y+38<resultTop||y>resultTop+resultHeight)return;
            styledBox(theme?.option,288,y,720,38,2,button);text(tag.name,304,y+27,24,'left',theme?.option.color||ink,688,theme?.option);register(288,y,720,38,()=>selectOption(tag));
          });});bar(1016,resultTop,resultHeight,s.resultMax,s.scrollResults);
          if(s.q&&!available.length&&s.pick!=='title')text('No tags found',304,resultTop+30,24);
        }
        if(s.pick==='scene'){
          const original=(s.originalSceneTags||[]).map(t=>String(t.id)).sort().join(','),desired=(s.sceneTags||[]).map(t=>String(t.id)).sort().join(','),changed=original!==desired;
          ctx.globalAlpha=changed?1:.65;
          btn('Save',60,70,180,54,()=>{if(changed)run(async scope=>{const saved=await api.saveTags(scope.id,s.originalSceneTags,s.sceneTags);if(scope.valid()){s.sceneTags=sorted(saved.tags);s.originalSceneTags=[...s.sceneTags];await refresh(scope);}});});ctx.globalAlpha=1;
        }else btn('Done',1010,590,170,40,()=>{if(s.pick==='title')s.draft.title=input?.value??s.q;removeInput();s.keyboard=null;s.dropdown=false;s.screen='marker';},true);
      }
      if(context.reconnectKeyboard&&session?.isSystemKeyboardSupported){
        btn('Recover Keyboard',60,584,420,46,()=>run(async()=>context.reconnectKeyboard(recoveryDraft())));
        text('Reload this scene, then Continue in VR',500,615,18,'left',ink,480);
      }
      if(s.busy)text('Saving...',60,s.screen==='marker'?520:430,20);else if(s.error)text(s.error,60,s.screen==='marker'?520:430,20,'left',ink,1120);
    }
    function startDrag(p){const b=scrollbars.find(b=>p&&p.x>=b.x&&p.x<=b.x+b.w&&p.y>=b.y&&p.y<=b.y+b.height);if(!b)return false;const top=b.y+b.value/b.max*(b.height-b.h);drag={...b,offset:p.y>=top&&p.y<=top+b.h?p.y-top:b.h/2};dragTo(p,true);return true;}
    function dragTo(p,held){if(!held||!valid()){drag=null;return;}if(!drag||!p)return;s[drag.key]=Math.max(0,Math.min(drag.max,(p.y-drag.y-drag.offset)/(drag.height-drag.h)*drag.max));if(drag.key==='scrollResults'&&s.scrollResults>=s.resultMax-10&&s.tags.length<s.count&&!s.busy){s.page++;run(scope=>search(scope,true));}dirty();}
    function suspend(){if(s.keyboard)finishKeyboard(true);drag=null;}
    if(context.resumeDraft)restoreDraft(context.resumeDraft);
    return {recoveryDraft,restoreDraft,diagnostics:()=>({...keyboardReport,entryFocus:entryFocus?{...entryFocus}:null,focusTrace:focusTrace.map(item=>({...item})),mode:keyboardMode,active:!!s.keyboard,native:!!s.keyboard?.native,focused:!!input&&document.activeElement===input}),get active(){return s.active;},get height(){return 630;},openMarker,openTags,close,dispose,releaseKeyboard,click,paint,scroll,startDrag,dragTo,suspend};
  };
})();
