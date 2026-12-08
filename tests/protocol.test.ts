import {describe,it,expect} from 'vitest';
import {StreamDecoder,toRequestMessages,friendlyError} from '../src/protocol';
import {isChatModel,isImageModel} from '../src/models';
import {validateFile} from '../src/attachments';
import type {Message} from '../src/types';
describe('stream framing',()=>{
 it('handles every possible boundary in Chinese SSE, CRLF, comments and DONE',()=>{
  const raw=': ping\r\ndata: {"choices":[{"delta":{"content":"你好🌍"}}]}\r\n\r\ndata: {"choices":[{"delta":{"reasoning_content":"思考"}}]}\n\ndata: [DONE]\n\n';
  for(let i=0;i<=raw.length;i++){const out:unknown[]=[];const decoder=new StreamDecoder(e=>out.push(e));decoder.push(raw.slice(0,i));decoder.push(raw.slice(i));decoder.finish();expect(out).toEqual([{text:'你好🌍',reasoning:''},{text:'',reasoning:'思考'},{done:true}]);}
 });
 it('surfaces server and malformed errors instead of silent completion',()=>{const out:unknown[]=[];const d=new StreamDecoder(e=>out.push(e));d.push('data: {"error":{"message":"余额不足"}}\n\ndata: not-json\n\n');expect(out).toEqual([{error:'余额不足'},{error:'服务器返回了无法解析的数据，请重试。'}]);});
 it('flushes final JSON without a terminating blank line',()=>{const out:unknown[]=[];const d=new StreamDecoder(e=>out.push(e));d.push('data: {"choices":[{"delta":{"content":"end"}}]}');d.finish();expect(out).toEqual([{text:'end',reasoning:''}]);});
});
describe('attachment submission',()=>{
 it('includes image payload and extracted text in the right message only',()=>{const m:Message[]=[{id:'1',role:'user',content:'分析',createdAt:1,attachments:[{id:'a',kind:'document',name:'a.txt',mime:'text/plain',size:1,text:'文档内容'},{id:'b',kind:'image',name:'b.jpg',mime:'image/jpeg',size:1,data:'data:image/jpeg;base64,abc'}]},{id:'2',role:'assistant',content:'',createdAt:2,error:'401'}];expect(toRequestMessages(m)).toEqual([{role:'user',content:[{type:'text',text:'分析\n\n<attachment name="a.txt">\n文档内容\n</attachment>'},{type:'image_url',image_url:{url:'data:image/jpeg;base64,abc'}}]}]);});
 it('rejects unsafe / unsupported binaries and oversized files',()=>{expect(()=>validateFile({name:'a.exe',type:'application/octet-stream',size:200})).toThrow('不能直接读取文字');expect(()=>validateFile({name:'a.pdf',type:'application/pdf',size:16*1024*1024})).toThrow('15 MB');expect(()=>validateFile({name:'a.docx',type:'',size:0})).toThrow('为空');expect(()=>validateFile({name:'a.docx',type:'',size:200})).not.toThrow();});
 it('translates network failures without exposing request contents',()=>{expect(friendlyError(new Error('Unable to resolve host'))).toContain('网络');});
});

describe('chat model choices',()=>{it('keeps non-chat model endpoints out of the chat list',()=>{const models=['gpt-image-2.5','gpt-6.1-sol','gpt-5.4-mini','text-embedding-3-small','whisper-1','deepseek-chat','qwen-vl-max','flux.1-dev','bge-reranker-v2','claude-sonnet-5-5'];expect(models.filter(isChatModel)).toEqual(['gpt-6.1-sol','gpt-5.4-mini','deepseek-chat','qwen-vl-max','claude-sonnet-5-5']);expect(models.filter(isImageModel)).toEqual(['gpt-image-2.5','flux.1-dev']);});});

import {toRequestMessages as toReq} from '../src/protocol';
describe('context for interrupted replies', () => {
  it('keeps the partial text of a reply that broke mid-stream', () => {
    const msgs = [
      {id: '1', role: 'user', content: '复习现代控制理论', createdAt: 1},
      {id: '2', role: 'assistant', content: '一、状态空间……**注意：模型阶数', error: 'stream closed before response.completed', createdAt: 2},
      {id: '3', role: 'user', content: '继续', createdAt: 3},
    ] as const;
    const out = toReq(msgs as never);
    expect(out.map(m => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(out[1].content).toBe('一、状态空间……**注意：模型阶数');
  });
  it('drops a failed reply that produced nothing', () => {
    const out = toReq([{id: '1', role: 'user', content: 'hi', createdAt: 1}, {id: '2', role: 'assistant', content: '', error: 'x', createdAt: 2}] as never);
    expect(out).toHaveLength(1);
  });
});
