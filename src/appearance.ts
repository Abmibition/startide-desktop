import {useEffect,useState} from 'react';
import {desktop} from './desktop';
export interface AppearanceSettings{strength:number;blur:number;panelOpacity:number;watermark:string;watermarkOpacity:number;introEnabled:boolean;introDuration:number;sound:boolean;introGlass?:boolean;introControls?:boolean;veil?:number;textAdapt?:boolean}
export type AppearanceOptionValue=string|number|boolean;
export interface AppearanceOption{key:string;type:'text'|'number'|'boolean'|'select'|'color';label:string;group?:string;help?:string;min?:number;max?:number;step?:number;unit?:string;maxLength?:number;choices?:{value:string;label:string}[];default:AppearanceOptionValue}
export interface AppearancePlugin{id:string;name:string;description:string;version:string;author?:string;builtin?:boolean}
export interface AppearanceMedia{url:string;kind:'image'|'video'|'html'}
export interface AppearanceState{enabled:boolean;activeId:string;plugins:AppearancePlugin[];settings:AppearanceSettings;options?:AppearanceOption[];optionValues?:Record<string,AppearanceOptionValue>;background?:AppearanceMedia;intro?:AppearanceMedia}
export function useAppearance(){
 const [state,setState]=useState<AppearanceState|null>(()=>(desktop?.appearance as AppearanceState)||null);
 useEffect(()=>{if(!desktop)return;let alive=true;void desktop.invoke<AppearanceState>('appearance.state').then(value=>{if(alive)setState(value);}).catch(()=>{});const remove=desktop.listen('appearance',setState);return()=>{alive=false;remove();};},[]);
 return state;
}
