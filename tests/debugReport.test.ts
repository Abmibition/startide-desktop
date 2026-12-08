import JSZip from 'jszip';
import {describe,expect,it} from 'vitest';
import type {Chat} from '../src/types';
import type {MethodObservation,ReportRecord} from '../src/ext';
import {prepareReportMarkdown,safeName,toMarkdown,writeChatArchiveEntry} from '../src/exportMd';
import {chatKey,parseChatMarkdown,readChatArchiveEntry,resolvePath} from '../src/importMd';
import {methodObservation,planSummary,recommendedObservation,reportCriteria,serialHighlights,serialKind,taskObservation,withObservation} from '../src/autodebugRules';

const photo='data:image/png;base64,AQID';
const path='.startide/runs/task/photo.png',experiment='.startide/runs/task/sample-experiment.json',raw='.startide/runs/task/sample.jsonl';
const curve={columns:['t','湿度'],points:[[0,56],[1,57]]};
const rounds:ReportRecord['rounds']=[{n:4,at:1000,changes:['oled.c'],build:{ok:true,summary:'0 warning'},flash:{ok:true,summary:'校验通过'},serial:'T=25\nH=57',photos:[path],verdict:'显示稳定',experiments:[experiment]}];
const notes='## 本轮结论\n根因是连续写入。\n## 最终修复\n改为逐字节写入。\n## 已排除（有证据）\n排除了时钟漂移。\n## 接线表\n| 模块 | 引脚 |\n|---|---|\n| OLED | PB8 |\n## 硬件现状\n屏幕已连接。\n## 下一步\n接入传感器。';
const record:ReportRecord={rounds,plan:{config:{kind:'Keil',build:'build',flash:'flash'},observe:{serial:true,listen:[],photo:'ask',notes:'每轮核对屏幕'}},criteria:[
 {id:'C1',text:'湿度 | 刷新',how:'对照屏幕',status:'pass',evidence:'照片\nH=57',round:4},
 {id:'C2',text:'校验和',how:'读串口',status:'fail',evidence:'CRC mismatch',round:4},
 {id:'C3',text:'startide-photo-1',how:'运行十分钟',status:'untested'},
],notes,serialLog:[{at:1,port:'COM5',text:'T=25'},{at:2,port:'COM7',text:'H=57'}]};
const setup={taskId:'task',goal:'读温湿度',criteria:['早期描述'],mode:'semi' as const,observe:'serial+photo' as const,hoursLimit:null,fixedDevice:false,elapsedMs:65000};
const c:Chat={id:'c',kind:'autodebug',workspaceId:'w',title:'板子记录',model:'模型甲',ext:{autodebug:setup},debugRecord:record,updatedAt:4000,messages:[
 {id:'m1',role:'user',createdAt:1300,content:'第一句\n\n## 我  ·  2026/12/1 05:55:28\n仍是正文\n<!-- StarTide-message-v1 {} -->',attachments:[{id:'a',name:'板卡.png',kind:'image',mime:'image/png',size:3,data:photo}]},
 {id:'m2',role:'assistant',createdAt:1800,content:'',model:'模型甲',tools:[
  {callId:'e',server:'__hw__',name:'experiment',args:{analysis:'稳态'},status:'done',preview:JSON.stringify({chart:curve,raw,report:experiment})},
  {callId:'p',server:'__phone__',name:'phone_capture',args:{},status:'done',preview:JSON.stringify({status:'done',files:[photo]})},
 ]},
 {id:'m3',role:'assistant',createdAt:3300,content:'已记录。'},
],summary:{upto:'m1',text:'有照片',at:3000}};
const rawText='{"at":0,"text":"0,56"}\n{"at":1,"text":"1,57"}\n';
const archiveText=JSON.stringify({raw,chart:curve});
const read=async(id:string,p:string)=>{
 expect(id).toBe('w');
 if(p===path)return new Uint8Array([1,2,3]);
 if(p===experiment||p===raw)return new TextEncoder().encode(p===raw?rawText:archiveText);
 throw new Error('文件不存在');
};

describe('调试报告与证据备份',()=>{
 it('长任务的串口样本在 ZIP 中只写入 JSONL，导入仍可查看最近的读数',async()=>{
  const serialLog=Array.from({length:10000},(_,at)=>({at,text:'CH340-'+at,port:'COM5'}));
  const chat:Chat={...c,debugRecord:{...record,serialLog} as ReportRecord};
  const zip=new JSZip();await writeChatArchiveEntry(zip,chat,'我','记录.md',true,new Set(),read);
  const md=await zip.file('记录.md')!.async('string');
  const metadata=md.split('\n').find(line=>line.startsWith('<!-- StarTide-session-v1'))!;
  expect(metadata.includes('serialLog')).toBe(false);
  const log=await zip.file('调试数据/记录/串口接收.jsonl')!.async('string');
  expect(log.trimEnd().split('\n')).toHaveLength(serialLog.length);
  const restored=await readChatArchiveEntry(zip,'记录.md',md);
  expect((restored?.debugRecord as ReportRecord).serialLog).toEqual(serialLog.slice(-2000));
 });
 it('单篇导出旧历史的大串口记录时仅携带可回看的尾部',async()=>{
  const serialLog=Array.from({length:6000},(_,at)=>({at,text:'原始读数-'+at}));
  const chat:Chat={...c,debugRecord:{...record,serialLog} as ReportRecord};
  const md=await prepareReportMarkdown(chat,'我',read);
  const restored=parseChatMarkdown(md)?.debugRecord as ReportRecord;
  expect(restored.serialLog?.length).toBe(2000);
  expect(md.includes('"text":"原始读数-0"')).toBe(false);expect(restored.serialLog?.at(-1)).toEqual(serialLog.at(-1));
 });
 it('实验名跨过 60 字边界，旧标题含半个表情时，带图 ZIP 的证据链接仍可读回',async()=>{
  const stem='实验 '+'测'.repeat(56)+'🧪';
  const chat:Chat={...c,title:'旧'.repeat(49)+'\ud83e',messages:[{...c.messages[1],tools:[
   {...c.messages[1].tools![0],args:{change:stem.slice(3)}},
  ]}]};
  const zip=new JSZip();await writeChatArchiveEntry(zip,chat,'我','测试.md',true,new Set(),read);
  expect(safeName(stem+'-曲线',new Set(),'.json')).toBe(stem+'.json');
  const md=await zip.file('测试.md')!.async('string');
  expect(md).toContain(encodeURIComponent('🧪'));
  const restored=await readChatArchiveEntry(zip,'测试.md',md);
  expect((restored?.debugRecord as ReportRecord).photoData?.[path]).toBe(photo);
 });
 it('含裸回车的进度与思考文本内出现同名注释，导入仍能找到下一条真实消息和 ZIP 证据',async()=>{
  const progress='写入中\r'.repeat(30)+'\r<!-- StarTide-message-v1 {} -->\r完成';
  const chat:Chat={...c,messages:[{...c.messages[1],reasoning:progress,tools:[{...c.messages[1].tools![0],preview:progress}]},c.messages[2]]};
  const zip=new JSZip();await writeChatArchiveEntry(zip,chat,'我','进度.md',true,new Set(),read);
  const md=await zip.file('进度.md')!.async('string');
  expect(parseChatMarkdown(md)?.messages.map(m=>m.content)).toEqual(['','已记录。']);
  const restored=await readChatArchiveEntry(zip,'进度.md',md.replace(/\r\n?|\n/g,'\r'));
  expect(restored?.messages[0].tools?.[0].preview).toBe(progress);
  expect((restored?.debugRecord as ReportRecord).dataFiles?.length).toBeGreaterThan(0);
 });
 it('已按旧版行数写出的裸回车进度报告也能完整导入',()=>{
  const progress='写入中\r'.repeat(30)+'<!-- StarTide-message-v1 {} -->\r完成';
  const chat:Chat={...c,messages:[{...c.messages[1],tools:[{...c.messages[1].tools![0],preview:progress}]},c.messages[2]]};
  const md=toMarkdown(chat,'我');
  // 旧版只数 LF，工具输出中的 CR 原样留在文件里。
  const old=md.replace(/^<!-- StarTide-message-v1 (.+) -->$/m,(_,json:string)=>{
   const item=JSON.parse(json);item.after-=progress.split('\r').length-1;
   return '<!-- StarTide-message-v1 '+JSON.stringify(item)+' -->';
  }).replace(progress.replace(/\r/g,'\n'),progress);
  const restored=parseChatMarkdown(old);
  expect(restored?.messages.map(m=>m.content)).toEqual(['','已记录。']);
  expect(restored?.messages[0].tools?.[0].preview).toBe(progress);
 });
 it('总结、标准、轮次、根因和排除项、接线和下一步在完整对话之前',async()=>{
  const md=await prepareReportMarkdown(c,'我',read);
  const sections=['调试报告','成功标准表','时间线','根因与修复','已排除假设','接线表','硬件现状','下一步','附录 · 完整对话'].map(s=>md.indexOf('\n## '+s+'\n'));
  expect(sections.every((offset,i)=>offset>=0&&(!i||offset>sections[i-1]))).toBe(true);
  for(const s of ['读温湿度','通过 1/3 条标准','1 分 5 秒','1 轮','模型甲','湿度 \\| 刷新','照片<br>H=57','CRC mismatch','第 4 轮','oled.c','0 warning','校验通过','H=57','逐字节写入','时钟漂移','PB8','接入传感器','<details><summary>工具调用 · experiment'])expect(md).toContain(s);
  expect(md.split(photo)).toHaveLength(2);
  const restored=parseChatMarkdown(md)!;
  expect(chatKey(restored)).toBe(chatKey(c));expect(restored.messages.map(m=>m.content)).toEqual(c.messages.map(m=>m.content));
  expect(restored.messages[1].tools).toEqual(c.messages[1].tools);expect(restored.summary?.upto).toBe(restored.messages[0].id);
  expect(restored.workspaceId).toBeUndefined();expect(restored.ext?.autodebug?.taskId).not.toBe(setup.taskId);
  expect(restored.debugRecord).toMatchObject({...record,photoData:{[path]:photo}});expect(restored.messages[0].attachments?.[0].data).toBe(photo);
 });
 it('空任务不虚报通过或根因；旧版快照逐项追溯到有判断的轮次',()=>{
  const old:Chat={...c,debugRecord:{rounds:[{...rounds[0],criteria:[true,false]},{...rounds[0],n:5,criteria:[null,true]}]},ext:{autodebug:{...setup,criteria:['a','b','c']}}};
  expect(reportCriteria(old).map(r=>[r.status,r.round])).toEqual([['pass',4],['pass',5],['untested',undefined]]);
  const empty=toMarkdown({...old,messages:[],debugRecord:{rounds:[]},ext:{autodebug:{...setup,criteria:[]}}},'我');
  expect(empty).toContain('尚无已确认标准');expect(empty).not.toContain('## 根因与修复');expect(empty).not.toContain('## 已排除假设');
  expect(parseChatMarkdown(empty)?.messages).toEqual([]);
 });
 it('旧需求对话的文字方案保留来源，提议的标准不会成为已通过的证据',()=>{
  const old:Chat={...c,ext:{autodebug:{...setup,criteria:[]}},debugRecord:{rounds:[],notes:'## 硬件现状\n实测接 PB8'},messages:[{id:'m',role:'assistant',createdAt:100,content:'## 三、接线表（默认方案）\n| 信号 | PB6 |\n## 六、成功标准\n- S1 每秒刷新'}]};
  const md=toMarkdown(old,'我');
  expect(md).toContain('对话中提出的标准（待确认）');expect(md).toContain('对话中的方案 · 三、接线表（默认方案）');expect(md).toContain('实测接 PB8');expect(md).toContain('通过 0/0 条标准');
 });
 it('真实 ZIP 单独存放原始采样、曲线与图片，归档路径可读回并再次导出',async()=>{
  const zip=new JSZip();
  await writeChatArchiveEntry(zip.folder('备份')!,{...c,archived:true},'我','同名 (2).md',true,new Set(),read);
  const disk=await JSZip.loadAsync(await zip.generateAsync({type:'uint8array'}));
  const mdPath='备份/已归档/同名 (2).md',md=await disk.file(mdPath)!.async('string');
  expect(md).not.toContain(photo);expect(md).toContain('../images/');expect(md).toContain('### 原始数据');
  const data=Object.values(disk.files).filter(f=>!f.dir&&f.name.includes('/调试数据/'));
  const contents=await Promise.all(data.map(f=>f.async('string')));
  expect(contents).toContain(rawText);expect(contents).toContain(archiveText);expect(contents).toContainEqual(expect.stringContaining('"port":"COM7"'));
  expect(contents.some(f=>f.includes('"points"')&&f.includes('57'))).toBe(true);
  const images=Object.keys(disk.files).filter(p=>p.endsWith('.png'));expect(images).toHaveLength(1);
  const restored=await readChatArchiveEntry(disk,mdPath,md,{archived:true,image:rel=>resolvePath(mdPath,rel)===images[0]?photo:undefined});
  expect(restored?.messages[0].attachments?.[0].data).toBe(photo);expect((restored!.debugRecord as ReportRecord).dataFiles?.map(f=>f.text)).toEqual(contents);
  const next=new JSZip();await writeChatArchiveEntry(next,restored!,'我','复本.md',true,new Set(),async()=>{throw new Error('不该读取旧电脑的文件');});
  expect(Object.values(next.files).filter(f=>!f.dir&&f.name.includes('/调试数据/'))).toHaveLength(data.length);
 });
 it('关闭包含图片后仍可还原有照片的轮次；缺失的原文件留在报告中说明',async()=>{
  const local:Chat={...c,debugRecord:{...record,rounds:[{...rounds[0],photos:[photo]}]} as ReportRecord};
  expect(toMarkdown(local,'我')).toContain(photo);
  expect(toMarkdown(local,'我',undefined)).not.toContain('data:image/');
  const zip=new JSZip();await writeChatArchiveEntry(zip,local,'我','任务.md',false,new Set(),async()=>{throw new Error('文件已移动');});
  const md=await zip.file('任务.md')!.async('string');expect(md).not.toContain('data:image/');expect(Object.keys(zip.files).some(p=>p.startsWith('images/'))).toBe(false);
  expect(parseChatMarkdown(md)?.debugRecord?.rounds[0]).toMatchObject({n:4,photos:[]});expect(md).toContain('以下文件未能读取');
 });
 it('只在报告中节选长串口日志，保留异常行与最后读数',()=>{
  const log=['boot','S1','S2','S3','CRC error','S5','S6','S7','end'].join('\n');
  const summary=serialHighlights(log);expect(summary).toContain('CRC error');expect(summary).toContain('end');expect(summary).not.toContain('S3');
 });
});

it('本地推荐依据可见现象和打印证据，接着的串口本身不会被推荐',()=>{
 const config={kind:'Keil',build:'build',flash:'flash',serial:{port:'COM7',baud:115200}};
 for(const goal of ['让小车直行','舵机往返','核对灯效'])expect(recommendedObservation(goal,config).methods).toEqual(['video','confirm']);
 expect(recommendedObservation('核对 OLED',config).methods).toEqual(['photo','confirm']);
 expect(recommendedObservation('舵机现象不对，有串口打印',config).methods).toEqual(['video','confirm','probe','serial']);
 expect(recommendedObservation('舵机没有串口打印',config).methods).toEqual(['video','confirm']);
 expect(recommendedObservation('校验测量值',config).methods).toEqual(['confirm']);
 expect(recommendedObservation('核对温度',{...config,criteria:['串口打印温度']}).methods).toContain('serial');
 expect(recommendedObservation('根据串口日志核对读数',config).reason).toContain('读数');
 expect(serialKind({path:'COM3',label:'蓝牙串口'})).toBe('bluetooth');
 expect(serialKind({path:'COM7',label:'ST-Link VCP'})).toBe('probe-vcp');
});

it('新旧方案均能写出观察方式，新格式报告经 Markdown 往返保留选择和备注',()=>{
 expect(methodObservation('serial+autophoto')).toEqual({methods:['photo','serial']});
 expect(planSummary({config:{kind:'',build:'',flash:''},observe:{serial:true,listen:[],photo:'ask',notes:'核对画面'}})).toContainEqual(['观察方式','拍照、串口']);
 const observe:MethodObservation={methods:['video','probe'],notes:'核对运行状态'};
 const config={kind:'Keil',build:'build',flash:'flash',observe};
 const chat={...c,ext:{autodebug:withObservation(setup,observe)},debugRecord:{...record,plan:{config,observe}}};
 const md=toMarkdown(chat,'我');
 expect(md).toContain('| 观察方式 | 录像、调试器读变量 |');
 expect(taskObservation(parseChatMarkdown(md)!)).toEqual(observe);
});

it('演示宿主接受编辑后方案并维护标准，过期方案不能再次确认',async()=>{
 const {createDemoExt,demoReportInvoke,presentDemoProposal}=await import('../src/demo-ext');
 const {handlers}=createDemoExt(()=>{});
 const invoke=<T,>(method:string,input?:unknown)=>handlers[method](input) as Promise<T>;
 presentDemoProposal('test-report','demo-ws','proposal-1');
 const answer={taskId:'test-report',proposalId:'proposal-1',accept:true,config:{kind:'PIO',build:'pio run',flash:'pio run -t upload'},criteria:[{id:'custom',text:'每秒刷新',how:'看串口时间戳'}]};
 await demoReportInvoke('hw.answerProposal',answer,invoke);
 expect(await demoReportInvoke('hw.timeline',{taskId:'test-report'},invoke)).toMatchObject({criteria:[{...answer.criteria[0],status:'untested'}]});
 expect(await demoReportInvoke('hw.serialPorts',{},invoke)).toMatchObject({ports:expect.arrayContaining([expect.objectContaining({kind:'bluetooth'}),expect.objectContaining({kind:'probe-vcp'})])});
 await expect(demoReportInvoke('hw.answerProposal',answer,invoke)).rejects.toThrow('失效');
});

it('新建演示任务按所选方式生成方案，并在确认后继续同一请求',async()=>{
 const {createDemoExt,demoReportInvoke,presentTaskDemoProposal}=await import('../src/demo-ext');
 const {handlers}=createDemoExt(()=>{}),replies:unknown[]=[];
 const invoke=async<T,>(method:string,input?:unknown):Promise<T>=>{
  if(method==='phone.submitAsk'){replies.push(input);return {} as T;}
  return handlers[method](input) as Promise<T>;
 };
 const observe:MethodObservation={methods:['video','confirm'],notes:'人确认舵机往返'};
 const task=withObservation({...setup,taskId:'servo-demo',criteria:['舵机往返一次']},observe);
 presentTaskDemoProposal(task,'servo-workspace','servo-request');
 await demoReportInvoke('hw.answerProposal',{taskId:task.taskId,proposalId:'servo-request',accept:true},invoke);
 expect(replies).toEqual([{requestId:'servo-request',status:'done',checkedSteps:[0]}]);
 expect(await invoke('hw.detectProject',{workspaceId:'servo-workspace'})).toMatchObject({config:{observe}});
 expect(await demoReportInvoke('hw.timeline',{taskId:task.taskId},invoke)).toMatchObject({criteria:[{text:'舵机往返一次',how:'按选定的方式核对（录像、请我确认）',status:'untested'}]});
});
