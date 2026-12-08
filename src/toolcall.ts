// 有些中转（例如 Claude Code 渠道）会在上游注入工具调用说明，模型偶尔把「写文件」写成 <invoke> 标记直接输出成文字。
// 这里把这类标记还原成普通的 Markdown：文件名做小标题，文件内容放进代码块；流式输出时没闭合的也照样转换。
const EXT:Record<string,string>={html:'html',htm:'html',js:'javascript',mjs:'javascript',ts:'typescript',tsx:'tsx',jsx:'jsx',py:'python',css:'css',json:'json',md:'markdown',sh:'bash',java:'java',c:'c',cpp:'cpp',go:'go',rs:'rust',sql:'sql',yaml:'yaml',yml:'yaml',xml:'xml',svg:'xml',kt:'kotlin',swift:'swift',php:'php',rb:'ruby'};
const langOf=(path:string)=>EXT[(path.split('.').pop()||'').toLowerCase()]||'';
const fence=(code:string)=>{let f='```';while(code.includes(f))f+='`';return f;};
function param(body:string,name:string){const re=new RegExp(`<parameter name="${name}">([\\s\\S]*?)(?:</parameter>|$)`);const m=re.exec(body);return m?m[1]:undefined;}
export function fixToolCalls(text:string):string{
 if(!text.includes('<invoke name='))return text;
 const out=text.replace(/<\/?(?:antml:)?function_calls>/g,'').replace(/<invoke name="([^"]+)">([\s\S]*?)(?:<\/invoke>|$)/g,(_,tool:string,body:string)=>{
  const path=param(body,'file_path')??param(body,'path')??param(body,'filename');
  const content=param(body,'content')??param(body,'new_string')??param(body,'code')??param(body,'command');
  if(content===undefined){const rest=body.replace(/<parameter name="([^"]+)">([\s\S]*?)(?:<\/parameter>|$)/g,'- $1：$2\n').trim();return `\n\n> 模型尝试调用工具「${tool}」${rest?'\n\n'+rest:''}\n\n`;}
  const code=content.replace(/^\n+|\s+$/g,'');const lang=path?langOf(path):tool==='Bash'?'bash':'';const f=fence(code);
  return `\n\n${path?`**${path.split('/').pop()}**\n\n`:''}${f}${lang}\n${code}\n${f}\n\n`;
 });
 return out.replace(/\n{3,}/g,'\n\n').trim();
}
