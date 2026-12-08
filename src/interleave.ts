import type {ToolActivity} from './types';
// 按时间顺序把正文和工具调用穿插显示：工具记下出现时正文写到第几个字（at），据此把正文切段。旧消息没有 at，工具整体放在正文前
export type MsgPart={kind:'text';text:string}|{kind:'tools';tools:ToolActivity[]};
export function interleave(content:string,tools:ToolActivity[]=[]):MsgPart[]{
 if(!tools.length)return [{kind:'text',text:content}];
 if(tools.every(tool=>tool.at===undefined))return [{kind:'tools',tools},{kind:'text',text:content}];
 const parts:MsgPart[]=[];let pos=0;
 for(const tool of tools){const at=Math.min(content.length,Math.max(pos,tool.at??0));if(at>pos){parts.push({kind:'text',text:content.slice(pos,at)});pos=at;}const last=parts[parts.length-1];if(last?.kind==='tools')last.tools.push(tool);else parts.push({kind:'tools',tools:[tool]});}
 if(pos<content.length)parts.push({kind:'text',text:content.slice(pos)});
 return parts;
}
