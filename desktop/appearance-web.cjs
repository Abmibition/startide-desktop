const WEB_MIME={'.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.wasm':'application/wasm','.gltf':'model/gltf+json','.glb':'model/gltf-binary','.bin':'application/octet-stream','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.m4a':'audio/mp4'};
const HTML=/\.html?$/i;
const CSP="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' startide: https: blob:; style-src 'unsafe-inline' startide: https:; img-src startide: https: data: blob:; media-src startide: https: data: blob:; font-src startide: https: data:; connect-src startide://app/__appearance/ https:; worker-src blob: startide:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts";
// Runs before the author's scripts. It controls HTMLMediaElement and Web Audio together.
const AUDIO_GATE=`((options)=>{
 let muted=true;const media=new Set(),gains=new Set(),contexts=new Set(),originalMute=new WeakMap();
 const watch=element=>{if(!media.has(element)){originalMute.set(element,element.muted);media.add(element);}element.muted=muted||originalMute.get(element);};
 const apply=value=>{muted=!!value;for(const element of media)element.muted=muted||originalMute.get(element);for(const gain of gains)gain.gain.value=muted?0:1;if(!muted)for(const context of contexts)void context.resume().catch(()=>{});window.dispatchEvent(new CustomEvent('startide:audio-change',{detail:{muted}}));};
 const play=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(...args){watch(this);return play.apply(this,args);};
 document.addEventListener('play',event=>{if(event.target instanceof HTMLMediaElement)watch(event.target);},true);
 new MutationObserver(()=>document.querySelectorAll('audio,video').forEach(watch)).observe(document,{childList:true,subtree:true});
 if(window.AudioNode&&window.BaseAudioContext){const connect=AudioNode.prototype.connect,destination=Object.getOwnPropertyDescriptor(BaseAudioContext.prototype,'destination')?.get,byContext=new WeakMap();
  AudioNode.prototype.connect=function(target,...rest){if(destination&&target===destination.call(this.context)){let gate=byContext.get(this.context);if(!gate){gate=this.context.createGain();gate.gain.value=muted?0:1;connect.call(gate,target);byContext.set(this.context,gate);gains.add(gate);contexts.add(this.context);}target=gate;}return connect.call(this,target,...rest);};
 }
 Object.defineProperty(window,'startideAppearance',{value:Object.freeze({get muted(){return muted;},finish(){parent.postMessage({type:'startide:appearance-ended'},'*');},reveal(){parent.postMessage({type:'startide:appearance-reveal'},'*');},options:Object.freeze({...options})})});
 addEventListener('message',event=>{if(event.source!==parent)return;if(event.data?.type==='startide:appearance-audio')apply(event.data.muted);if(event.data?.type==='startide:appearance-key'){const d=event.data,target=document.activeElement||document.body||document;target.dispatchEvent(new KeyboardEvent(d.phase==='keyup'?'keyup':'keydown',{key:String(d.key||''),code:String(d.code||''),shiftKey:!!d.shiftKey,repeat:!!d.repeat,bubbles:true,cancelable:true}));}if(event.data?.type==='startide:appearance-skip'){const skip=new CustomEvent('startide:skip',{cancelable:true});window.dispatchEvent(skip);if(!skip.defaultPrevented)parent.postMessage({type:'startide:appearance-ended'},'*');}});
 parent.postMessage({type:'startide:appearance-ready'},'*');
})(__STARTIDE_OPTIONS__);`;
const safeJson=value=>JSON.stringify(value||{}).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
function webDocument(html,options={}){const bootstrap='<script>'+AUDIO_GATE.replace('__STARTIDE_OPTIONS__',()=>safeJson(options))+'</script>';return /<head\b[^>]*>/i.test(html)?html.replace(/<head\b[^>]*>/i,match=>match+bootstrap):bootstrap+html;}
module.exports={WEB_MIME,HTML,CSP,webDocument};
