import type {Attachment,Chat,Message} from './types';
import {uid} from './types';

/**
 * 导入其他 AI 应用的官方导出：
 * - ChatGPT：设置 → 数据控制 → 导出数据，邮件里的 zip 含 conversations.json（大账号可能拆成 conversations-000.json 等）。
 *   每个对话是一棵消息树（mapping），从 current_node 沿 parent 往上走就是界面上看到的那条分支。
 * - Claude（claude.ai）：Settings → Privacy → Export data，zip 含 conversations.json；每个对话有 chat_messages 数组。
 * 只取用户能看到的文字：系统消息、工具调用的中间结果、隐藏消息跳过；图片在导出里只有占位指针，记为图片占位。
 */
export type ExternalSource='chatgpt'|'claude';

const ms=(value:unknown)=>{if(typeof value==='number')return value<1e12?Math.round(value*1000):value;if(typeof value==='string'){const t=Date.parse(value);if(!Number.isNaN(t))return t;}return 0;};
const str=(value:unknown)=>typeof value==='string'?value:'';
const obj=(value:unknown)=>value&&typeof value==='object'?value as Record<string,unknown>:null;

export function detectSource(data:unknown):ExternalSource|null{
 if(!Array.isArray(data)||!data.length)return null;
 const first=obj(data[0]);if(!first)return null;
 if(obj(first.mapping))return 'chatgpt';
 if(Array.isArray(first.chat_messages))return 'claude';
 return null;
}

function finish(title:string,messages:Message[],updatedAt:number,source:ExternalSource):Chat|null{
 if(!messages.length)return null;
 // 时间缺失的消息沿用前一条的时间，保证有序
 let last=messages[0].createdAt||updatedAt||Date.now();
 for(const m of messages){if(!m.createdAt)m.createdAt=last;last=m.createdAt;}
 const model=[...messages].reverse().find(m=>m.role==='assistant'&&m.model)?.model||(source==='chatgpt'?'ChatGPT':'Claude');
 return {id:uid(),title:title.trim()||'导入的对话',messages,model,updatedAt:updatedAt||messages[messages.length-1].createdAt,titleSource:'manual'};
}
const imagePlaceholder=(name='图片'):Attachment=>({id:uid(),name,kind:'image',mime:'image/jpeg',size:0});

// ===== ChatGPT =====
function chatgptText(content:Record<string,unknown>|null):{text:string;reasoning:string;images:number}{
 if(!content)return {text:'',reasoning:'',images:0};
 const type=str(content.content_type);
 if(type==='text'||type==='multimodal_text'){
  let images=0;const texts:string[]=[];
  for(const part of Array.isArray(content.parts)?content.parts:[]){
   if(typeof part==='string'){if(part.trim())texts.push(part);}
   else{const p=obj(part);if(!p)continue;if(/image/.test(str(p.content_type))||p.asset_pointer)images++;else if(typeof p.text==='string')texts.push(p.text);}
  }
  return {text:texts.join('\n\n'),reasoning:'',images};
 }
 if(type==='code'){const text=str(content.text);return {text:text?'```'+(str(content.language)==='unknown'?'':str(content.language))+'\n'+text+'\n```':'',reasoning:'',images:0};}
 if(type==='thoughts'){const thoughts=Array.isArray(content.thoughts)?content.thoughts:[];return {text:'',reasoning:thoughts.map(t=>{const o=obj(t);return o?[str(o.summary),str(o.content)].filter(Boolean).join('\n'):'';}).filter(Boolean).join('\n\n'),images:0};}
 if(type==='reasoning_recap')return {text:'',reasoning:'',images:0};
 return {text:'',reasoning:'',images:0};
}

export function parseChatGPT(conversation:unknown):Chat|null{
 const c=obj(conversation);const mapping=c&&obj(c.mapping);if(!c||!mapping)return null;
 // 当前分支：current_node → root；没有 current_node 时取最后更新的叶子
 let node=str(c.current_node);
 if(!node||!mapping[node]){const leaves=Object.values(mapping).map(obj).filter(n=>n&&!(Array.isArray(n.children)&&n.children.length));node=str(leaves.sort((a,b)=>ms(obj(b!.message)?.create_time)-ms(obj(a!.message)?.create_time))[0]?.id);}
 const chain:Record<string,unknown>[]=[];const seen=new Set<string>();
 while(node&&mapping[node]&&!seen.has(node)){seen.add(node);const n=obj(mapping[node])!;chain.push(n);node=str(n.parent);}
 chain.reverse();
 const messages:Message[]=[];let reasoning='';
 for(const n of chain){
  const m=obj(n.message);if(!m)continue;
  const role=str(obj(m.author)?.role),meta=obj(m.metadata)||{};
  if(meta.is_visually_hidden_from_conversation||role==='system'||role==='tool')continue;
  if(role!=='user'&&role!=='assistant')continue;
  const {text,reasoning:thought,images}=chatgptText(obj(m.content));
  if(role==='assistant'&&thought){reasoning+=(reasoning?'\n\n':'')+thought;continue;}
  // 助手消息里发给工具的内容（recipient 不是 all）不是给用户看的
  if(role==='assistant'&&str(m.recipient)&&str(m.recipient)!=='all')continue;
  if(!text.trim()&&!images)continue;
  const at=ms(m.create_time);
  const prev=messages[messages.length-1];
  // 同一轮助手连续多段（中间夹着工具调用）合成一条
  if(role==='assistant'&&prev?.role==='assistant'){prev.content+=(prev.content?'\n\n':'')+text;if(reasoning){prev.reasoning=[prev.reasoning,reasoning].filter(Boolean).join('\n\n');reasoning='';}continue;}
  const msg:Message={id:uid(),role,content:text,createdAt:at};
  if(images)msg.attachments=Array.from({length:images},()=>imagePlaceholder());
  if(role==='assistant'){const model=str(meta.model_slug);if(model)msg.model=model;if(reasoning){msg.reasoning=reasoning;reasoning='';}}
  messages.push(msg);
 }
 return finish(str(c.title),messages,ms(c.update_time)||ms(c.create_time),'chatgpt');
}

// ===== Claude =====
export function parseClaude(conversation:unknown):Chat|null{
 const c=obj(conversation);if(!c||!Array.isArray(c.chat_messages))return null;
 const messages:Message[]=[];
 for(const item of c.chat_messages){
  const m=obj(item);if(!m)continue;
  const role=str(m.sender)==='human'?'user':str(m.sender)==='assistant'?'assistant':'';if(!role)continue;
  const texts:string[]=[],thoughts:string[]=[];
  const parts=Array.isArray(m.content)?m.content.map(obj).filter(Boolean) as Record<string,unknown>[]:[];
  for(const part of parts){const type=str(part.type);if(type==='text'&&str(part.text).trim())texts.push(str(part.text));else if(type==='thinking'&&str(part.thinking).trim())thoughts.push(str(part.thinking));}
  if(!parts.length&&str(m.text).trim())texts.push(str(m.text));
  const attachments:Attachment[]=[];
  for(const a of Array.isArray(m.attachments)?m.attachments:[]){const o=obj(a);if(!o)continue;const text=str(o.extracted_content);attachments.push({id:uid(),name:str(o.file_name)||'附件',kind:'document',mime:str(o.file_type)||'text/plain',size:Number(o.file_size)||text.length,...(text?{text}:{})});}
  for(const f of Array.isArray(m.files)?m.files:[]){const o=obj(f);if(o)attachments.push(imagePlaceholder(str(o.file_name)||'图片'));}
  const content=texts.join('\n\n');
  if(!content.trim()&&!attachments.length)continue;
  const msg:Message={id:uid(),role,content,createdAt:ms(m.created_at)};
  if(attachments.length)msg.attachments=attachments;
  if(thoughts.length)msg.reasoning=thoughts.join('\n\n');
  const prev=messages[messages.length-1];
  if(role==='assistant'&&prev?.role==='assistant'){prev.content+=(prev.content&&content?'\n\n':'')+content;if(msg.reasoning)prev.reasoning=[prev.reasoning,msg.reasoning].filter(Boolean).join('\n\n');continue;}
  messages.push(msg);
 }
 return finish(str(c.name),messages,ms(c.updated_at)||ms(c.created_at),'claude');
}

/** 解析一份 conversations.json；不是 ChatGPT / Claude 导出格式时返回 null */
export function parseExternalExport(text:string):{source:ExternalSource;chats:Chat[];skipped:number}|null{
 let data:unknown;try{data=JSON.parse(text.replace(/^﻿/,''));}catch{return null;}
 const source=detectSource(data);if(!source)return null;
 const chats:Chat[]=[];let skipped=0;
 for(const conversation of data as unknown[]){let chat:Chat|null=null;try{chat=source==='chatgpt'?parseChatGPT(conversation):parseClaude(conversation);}catch{chat=null;}if(chat)chats.push(chat);else skipped++;}
 return {source,chats,skipped};
}
