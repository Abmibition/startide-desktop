export type TeamDispatch='auto'|'prefer'|'manual';
export const dispatchModes:Record<TeamDispatch,string>;
export function dispatchMode(value:unknown):TeamDispatch;
export function dispatchRequested(messages:unknown,models?:{model:string}[],previous?:boolean):boolean;
