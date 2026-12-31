/* Stash's documented ScenePage patch supplies the live queue and navigation. */

(() => {

  'use strict';

  const old=window.__sfvrpSceneBridge;old?.dispose();

  let props=null,disposed=false,markerId=null,markerRows=[],loading=null;

  const current=()=>!disposed && props && String(props.scene?.id)===location.pathname.match(/\/scenes\/(\d+)/)?.[1]?props:null;

  const hook=p=>{if(!disposed)props=p;return [p];};

  window.PluginApi?.patch?.before('ScenePage',hook);

  window.__sfvrpSceneBridge={

    current,

    markers:()=>markerId===current()?.scene?.id?markerRows:(current()?.scene?.scene_markers||[]),

    async refreshMarkers(){

      const id=current()?.scene?.id;if(!id||loading===id)return;

      loading=id;

      try{

        const response=await fetch('/graphql',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},

          body:JSON.stringify({query:'query SFVRPMarkers($id: ID!){findScene(id:$id){scene_markers{id title seconds end_seconds primary_tag{id name} tags{id name}}}}',variables:{id}})});

        if(!response.ok)throw Error('Marker request failed');

        const data=await response.json();if(data.errors)throw Error('Marker query failed');

        if(!disposed&&current()?.scene?.id===id){markerId=id;markerRows=data.data?.findScene?.scene_markers||[];}

      }catch(_){/* Existing fragment markers remain usable if request fails. */}

      finally{if(loading===id)loading=null;}

    },

    queue:()=>current()?.queueScenes||[],

    async loadScene(id,signal){

      const response=await fetch('/graphql',{method:'POST',credentials:'same-origin',signal,headers:{'Content-Type':'application/json'},

        body:JSON.stringify({query:'query SFVRPPlaybackScene($id: ID!){findScene(id:$id){id title tags{name} paths{stream} sceneStreams{url mime_type label} scene_markers{id title seconds end_seconds primary_tag{id name} tags{id name}}}}',variables:{id:String(id)}})});

      if(!response.ok)throw Error('Scene request failed: HTTP '+response.status);

      const result=await response.json();if(result.errors||!result.data?.findScene)throw Error('Could not load the queued scene');

      return result.data.findScene;

    },

    canStep(id,d){const p=current(),rows=p?.queueScenes||[],i=rows.findIndex(s=>String(s.id)===String(id));

      return d==='next'?(i>=0&&i<rows.length-1)||!!p?.queueHasMoreScenes:i>0||p?.queueStart>1;},

    async neighbor(id,d,signal){

      const p=current();if(!p)throw Error('Stash queue unavailable');

      const before=p.queueScenes||[],i=before.findIndex(s=>String(s.id)===String(id)),step=d==='next'?1:-1;

      if(i>=0&&before[i+step])return before[i+step].id;

      if(!(d==='next'?p.queueHasMoreScenes:p.queueStart>1))return null;

      const seen=new Set(before.map(s=>String(s.id)));const start=Date.now();

      await p[d==='next'?'onQueueMoreScenes':'onQueueLessScenes']?.();

      while(Date.now()-start<8000){

        if(signal?.aborted||disposed)throw Error('Queue request cancelled');

        const rows=current()?.queueScenes||[],at=rows.findIndex(s=>String(s.id)===String(id));

        if(at>=0&&rows[at+step])return rows[at+step].id;

        const added=rows.filter(s=>!seen.has(String(s.id)));if(added.length)return (d==='next'?added[0]:added.at(-1)).id;

        await new Promise(resolve=>setTimeout(resolve,100));

      }

      throw Error('Stash did not load more queue entries');

    },

    canNavigate(d){const p=current(),i=p?.queueScenes?.findIndex(s=>s.id===p.scene.id)??-1;

      return !!p && typeof p[d==='next'?'onQueueNext':'onQueuePrevious']==='function' && !!(d==='next'?(i>=0&&i<p.queueScenes.length-1)||p.queueHasMoreScenes:i>0||p.queueStart>1);},

    navigate(d){const p=current();if(!p)throw Error('Stash queue unavailable');return p[d==='next'?'onQueueNext':'onQueuePrevious']?.();},

    choose(id){const p=current();if(!p)throw Error('Stash queue unavailable');return p.onQueueSceneClicked?.(id);},

    more(){return current()?.onQueueMoreScenes?.();},

    less(){return current()?.onQueueLessScenes?.();},

    dispose(){disposed=true;props=null;}

  };

})();

