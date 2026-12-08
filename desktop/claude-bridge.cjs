const {createServer}=require('node:http');
const crypto=require('node:crypto');

// 本机 MCP 入口只转发本次已启用的 StarTide 工具，执行和授权仍由 McpManager 负责。
// permission 存在时额外提供 permission_prompt，供官方客户端 --permission-prompt-tool 把内置工具的权限确认交给 StarTide。
const PERMISSION_TOOL='permission_prompt';
class ClaudeBridge {
 constructor({tools,call,permission}){this.tools=tools;this.call=call;this.permission=permission;this.token=crypto.randomBytes(32).toString('hex');}
 async start(){
  this.server=createServer((request,response)=>void this.handle(request,response));
  await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(0,'127.0.0.1',resolve);});
  this.url='http://127.0.0.1:'+this.server.address().port+'/mcp';return this;
 }
 config(){return {mcpServers:{startide:{type:'http',url:this.url,headers:{Authorization:'Bearer '+this.token}}}};}
 async handle(request,response){
  const send=(status,value)=>{if(response.destroyed)return;response.writeHead(status,{'content-type':'application/json'});response.end(value===undefined?'':JSON.stringify(value));};
  if(request.url!=='/mcp'){send(404);return;}
  if(request.headers.authorization!=='Bearer '+this.token||request.headers.origin){send(403);return;}
  if(request.method!=='POST'){send(405);return;}
  let message;
  try{const parts=[];let size=0;for await(const part of request){size+=part.length;if(size>16*1024*1024){send(413);return;}parts.push(part);}message=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{send(400,{error:'Invalid MCP request'});return;}
  if(!message||typeof message!=='object'||Array.isArray(message)||message.jsonrpc!=='2.0'){send(400,{error:'Invalid MCP protocol'});return;}
  if(message.id===undefined){send(202);return;}
  const success=result=>send(200,{jsonrpc:'2.0',id:message.id,result});
  try{
   if(message.method==='initialize'){success({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'StarTide',version:'1.0.0'}});return;}
   if(message.method==='ping'){success({});return;}
   if(message.method==='tools/list'){const list=this.tools().map(tool=>({name:tool.alias,description:(tool.serverName+' · '+(tool.description||'')).slice(0,10000),inputSchema:tool.inputSchema,annotations:tool.annotations}));if(this.permission)list.push({name:PERMISSION_TOOL,description:'StarTide 内部权限确认入口，由客户端自动调用；不要直接调用。',inputSchema:{type:'object',properties:{tool_name:{type:'string'},input:{type:'object'},tool_use_id:{type:'string'}},required:['tool_name','input']}});success({tools:list});return;}
   if(message.method==='tools/call'&&this.permission&&message.params?.name===PERMISSION_TOOL){
    const args=message.params?.arguments||{};let result;
    try{result=await this.permission(args);}catch(error){result={behavior:'deny',message:error.message||'权限确认失败。'};}
    success({content:[{type:'text',text:JSON.stringify(result.behavior==='allow'?{behavior:'allow',updatedInput:args.input||{}}:{behavior:'deny',message:result.message||'此操作未获允许。'})}]});return;
   }
   if(message.method==='tools/call'){
    const tool=this.tools().find(tool=>tool.alias===message.params?.name),args=message.params?.arguments===undefined?{}:message.params.arguments;
    if(!tool||!args||typeof args!=='object'||Array.isArray(args)){success({isError:true,content:[{type:'text',text:'此工具未启用，或参数无效。'}]});return;}
    try{success(await this.call(tool,args,message.id));}catch(error){success({isError:true,content:[{type:'text',text:error.message||'工具执行失败。'}]});}return;
   }
   send(200,{jsonrpc:'2.0',id:message.id,error:{code:-32601,message:'Method not supported'}});
  }catch{send(500,{jsonrpc:'2.0',id:message.id,error:{code:-32603,message:'MCP bridge error'}});}
 }
 async close(){if(!this.server)return;this.server.closeAllConnections();await new Promise(resolve=>this.server.close(resolve));this.server=undefined;}
}
module.exports={ClaudeBridge,PERMISSION_TOOL};
