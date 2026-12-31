/* Bridge detached immersive playback to the existing Stash activity owner.
 * Never synthesize desktop play events or run a second decoder for tracking. */
(() => {
  'use strict';
  window.__sfvrpWatchActivity=(player,video,report)=>{
    const state=report.watchActivity={status:'unavailable',seconds:0,saves:0,error:''};
    let owner;try{owner=player?.trackActivity?.();}catch(_){}
    // These ordinary JS fields belong to Stash's track-activity plugin. Fail
    // visibly rather than bypassing the user's tracking preference if it changes.
    if(!owner||typeof owner.enabled!=='boolean'||typeof owner.saveActivity!=='function'||typeof owner.incrementPlayCount!=='function'||!Number.isFinite(owner.totalPlayDuration))return null;
    state.status=owner.enabled?'tracking':'disabled in Stash';
    const save=owner.saveActivity.bind(owner),count=owner.incrementPlayCount.bind(owner);
    let stopped=false,running=!video.paused&&!video.seeking&&video.readyState>=3,last=performance.now(),unsent=0,chain=Promise.resolve();
    function sample(){
      const now=performance.now(),elapsed=Math.max(0,now-last)/1000;last=now;
      if(running&&owner.enabled){unsent+=elapsed;state.seconds+=elapsed;owner.totalPlayDuration+=elapsed;}
    }
    function flush(){
      if(!owner.enabled||unsent<=0)return chain;
      const seconds=unsent;unsent=0;
      const duration=video.duration,time=video.currentTime;
      const resume=Number.isFinite(duration)&&duration>0&&time/duration>=.98?0:time;
      const addCount=!owner.playCountIncremented&&Number.isFinite(duration)&&duration>0&&100*owner.totalPlayDuration/duration>=owner.minimumPlayPercent;
      if(addCount)owner.playCountIncremented=true;
      // Serialize requests. Do not blindly retry additive writes after an
      // ambiguous network failure: the server may already have applied them.
      chain=chain.then(async()=>{
        if(addCount)try{await count();}catch(e){state.error='Play count: '+String(e.message||e);}
        try{await save(Number.isFinite(resume)?resume:0,seconds);state.saves++;}
        catch(e){state.error='Watch duration: '+String(e.message||e);}
      });return chain;
    }
    function playing(){sample();running=!video.paused&&!video.seeking;}
    function halt(){sample();running=false;void flush();}
    const events=[['playing',playing],['pause',halt],['waiting',halt],['stalled',halt],['seeking',halt],['ended',halt]];
    for(const [name,fn]of events)video.addEventListener(name,fn);
    const timer=setInterval(()=>{sample();if(unsent>=10)void flush();},1000);
    return {dispose(){
      if(stopped)return chain;stopped=true;sample();running=false;clearInterval(timer);
      for(const [name,fn]of events)video.removeEventListener(name,fn);
      const pending=flush();state.status=owner.enabled?'stopped':'disabled in Stash';
      return new Promise(resolve=>{const timeout=setTimeout(()=>{state.error=state.error||'Final activity save timed out';resolve();},5000);pending.finally(()=>{clearTimeout(timeout);resolve();});});
    }};
  };
})();
