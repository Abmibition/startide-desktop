import {useEffect,useRef} from 'react';
/**
 * 系统返回键的统一处理：每个打开着的层（二级页、弹层、面板、模式）用 useBack 注册自己，
 * 按返回键时只关最上面（最后打开）的那一层。都关完了 handleBack() 返回 false，由调用方决定「再按一次退出」。
 */
type Entry={fn:{current:()=>void}};
const stack:Entry[]=[];
export function useBack(active:boolean,fn:()=>void){
 const ref=useRef(fn);ref.current=fn;
 useEffect(()=>{if(!active)return;const e:Entry={fn:ref};stack.push(e);return()=>{const i=stack.lastIndexOf(e);if(i>=0)stack.splice(i,1);};},[active]);
}
export function handleBack():boolean{const top=stack[stack.length-1];if(!top)return false;top.fn.current();return true;}
export const backDepth=()=>stack.length;
