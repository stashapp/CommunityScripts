/* A Queue transition owns no replacement decoder: end XR and load a fresh page. */
(() => {
  'use strict';
  window.__sfvrpQueueHandoff?.dispose();
  const key='sfvrp-queue-handoff',ttl=10*60*1000;
  let banner=null,entering=false;
  function read(){
    try{
      const t=JSON.parse(sessionStorage.getItem(key)||'null');
      if(!t)return null;
      if(t.version!==1||!/^\d+$/.test(t.id)||!Number.isFinite(t.created)||Date.now()-t.created>ttl||t.created>Date.now()+1000||typeof t.paused!=='boolean'||!Number.isFinite(t.rate)||t.rate<=0||t.rate>16||!Number.isFinite(t.volume)||t.volume<0||t.volume>1||typeof t.muted!=='boolean'){sessionStorage.removeItem(key);return null;}
      if(t.reason==='keyboard-reconnect'&&(!Number.isFinite(t.time)||t.time<0||!Number.isFinite(t.zoom)||t.zoom<.5||t.zoom>2||t.editorDraft?.sceneId!==t.id)){sessionStorage.removeItem(key);return null;}
      return t;
    }catch(_){return null;}
  }
  function pending(){const t=read();return t&&location.pathname.match(/\/scenes\/(\d+)\/?$/)?.[1]===t.id?t:null;}
  function clear(){sessionStorage.removeItem(key);banner?.remove();banner=null;}
  function guard(e){if(pending()&&!entering&&!window.__stashFisheyeXR?.diagnostics?.()?.active&&!window.__stashFisheyeXR?.diagnostics?.()?.ui?.busy&&e.target?.tagName==='VIDEO')e.target.pause();}
  document.addEventListener('play',guard,true);
  window.__sfvrpQueueHandoff={
    prepare(id,state){
      if(!/^\d+$/.test(id))throw Error('Invalid Queue scene');
      const target=new URL(location.href);if(!/\/scenes\/\d+\/?$/.test(target.pathname))throw Error('Cannot determine scene page URL');
      target.pathname=target.pathname.replace(/\/scenes\/\d+\/?$/,'/scenes/'+id);target.searchParams.delete('t');target.searchParams.set('autoplay','false');target.hash='';
      // Stash serializes filtered queues in 40-scene pages (SceneQueue.fromListFilterModel).
      // Expanded Queue pages must reload on the page containing the selected scene.
      if(target.searchParams.has('qfp')){const queue=window.__sfvrpSceneBridge?.current?.(),index=queue?.queueScenes?.findIndex(s=>String(s.id)===id);if(index>=0&&queue.queueStart>=1)target.searchParams.set('qfp',String(Math.floor((queue.queueStart-1+index)/40)+1));}
      const t={version:1,id,created:Date.now(),paused:!!state.paused,rate:state.rate,volume:state.volume,muted:!!state.muted,autoContinue:!!state.autoContinue};
      if(state.reason==='keyboard-reconnect'){
        if(location.pathname.match(/\/scenes\/(\d+)\/?$/)?.[1]!==id)throw Error('Keyboard recovery must stay on the same scene');
        Object.assign(t,{reason:state.reason,time:state.time,zoom:state.zoom,editorDraft:state.editorDraft});
      }
      sessionStorage.setItem(key,JSON.stringify(t));if(!read())throw Error('Could not save Queue playback state');
      return target.href;
    },
    navigate(target){const url=new URL(target);if(url.origin!==location.origin)throw Error('Queue target must stay on this Stash server');location.assign(url.href);},
    pending,
    cancel(target){if(read()?.id===new URL(target).pathname.split("/").pop())clear();},
    hide(){banner?.remove();banner=null;},
    async enter(start){
      if(entering)return;
      const t=pending();entering=true;
      try{const success=await start(t);if(t&&success===true&&read()?.created===t.created)clear();}
      finally{entering=false;}
    },
    update(button,s,busy){
      const t=pending();if(!button||!s?.tags?.some(tag=>(typeof tag==='string'?tag:tag.name)==='VR')||!t||String(s.sceneId)!==t.id){banner?.remove();banner=null;return;}
      if(!busy&&!entering)s.video?.pause();
      if(!banner){
        banner=document.createElement('div');banner.dataset.sfvrpQueueContinue='';banner.setAttribute('role','region');banner.setAttribute('aria-label',t.reason==='keyboard-reconnect'?'Continue keyboard recovery':'Continue queued scene');
        banner.style.cssText='position:fixed;bottom:80px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:16px;background:#18232e;color:white;border:1px solid #8aa4bb;border-radius:8px;display:flex;gap:12px;align-items:center;font:16px sans-serif';
        const label=document.createElement('span');label.textContent=t.reason==='keyboard-reconnect'?'Keyboard reconnect · return to this scene':t.paused?'Next scene ready · paused':'Next scene ready · resume playback';
        const go=document.createElement('button');go.textContent='Continue in VR';go.style.cssText='padding:12px 20px;font:inherit';
        go.onclick=()=>button.click();const cancel=document.createElement('button');cancel.textContent='Stay on page';cancel.onclick=clear;
        banner.append(label,go,cancel);document.body.append(banner);
      }
      banner.querySelector('button').disabled=busy||button.disabled;
      banner.querySelector('button').onclick=()=>button.click();
    },
    dispose(){document.removeEventListener('play',guard,true);banner?.remove();banner=null;}
  };
})();
