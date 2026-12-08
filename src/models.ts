// 这些模型不出文字回答，不放进聊天模型列表（仍可在接入里勾选，用于画图等）
const NON_CHAT=/(^|\/)(gpt-image|dall-e|imagen|sora|whisper|tts|flux|stable-diffusion|sdxl|seedream|seedance|cogview|cogvideo|kolors|wanx|veo)([-.]|$)|embedding|rerank|moderation|(^|[-_/])(image|video|audio|transcribe)(-\d|$)/i;
export function isChatModel(name:string){return !NON_CHAT.test(name);}
const IMAGE=/(gpt-image|dall-e|imagen|flux|stable-diffusion|sdxl|seedream|cogview|kolors|wanx|image)/i;
export function isImageModel(name:string){return IMAGE.test(name)&&!/vision|vl\b/i.test(name);}
import type {ModelCaps,Provider} from './types';
import profiles from '../desktop/reasoning-profiles.json';
export function reasoningProfile(model:string){return profiles.find(profile=>new RegExp(profile.pattern,'i').test(model));}
export const EFFORTS=[{id:'none',label:'关闭'},{id:'enabled',label:'开启'},{id:'minimal',label:'极低'},{id:'low',label:'低'},{id:'medium',label:'中'},{id:'high',label:'高'},{id:'xhigh',label:'极高'},{id:'max',label:'最高'}];
export const effortLabel=(e:string)=>EFFORTS.find(x=>x.id===e)?.label||e;
export const CONTEXTS=[32_000,64_000,128_000,200_000,256_000,1_000_000];
export const ctxLabel=(n:number)=>n>=1_000_000?(n/1_000_000)+'M':Math.round(n/1000)+'K';
/** 按模型名推测能力：只是默认值，用户在接入里改过的以用户为准 */
export function guessCaps(name:string):Required<Pick<ModelCaps,'vision'|'reasoning'|'efforts'|'context'>>{
 const n=name.toLowerCase();
 const profile=reasoningProfile(n);
 const reasoning=profile?profile.reasoning!==false:/reasoner|thinking|qwq/.test(n);
 const textOnly=/deepseek-(chat|reasoner|v3|r1|coder)|deepseek-v4-pro|(^|[/-])o1-mini|(^|[/-])o3-mini|qwq|qwen[^/]*-(coder|math)|glm-(?:5|4\.?\d?-?(air|flash)?$)|kimi-k2(?:$|-thinking|-turbo)/.test(n)&&!/vl|vision|omni/.test(n);
 const context=/gemini|1m|-1m|qwen-long|gpt-4\.1|deepseek-v4/.test(n)?1_000_000:/claude/.test(n)?200_000:/deepseek|glm|qwen/.test(n)?128_000:/gpt-5|o3|o4/.test(n)?256_000:128_000;
 const efforts=profile?.efforts||['low','medium','high'];
 return {vision:!textOnly,reasoning,efforts,context};
}
export function capsOf(p:Provider|undefined,model:string){const g=guessCaps(model);const u=p?.modelSettings?.[model]||{};return {vision:u.vision??g.vision,reasoning:u.reasoning??g.reasoning,efforts:u.efforts?.length?u.efforts:g.efforts,context:u.context||g.context,maxOutput:u.maxOutput||0};}
