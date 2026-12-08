import {describe,expect,it} from 'vitest';
import {buildExt,chatKind,chatSubtitle,normalizeChat,teamLocked,updateTeamConfig} from '../src/chatKind';
import {toMarkdown} from '../src/exportMd';
import {parseChatMarkdown} from '../src/importMd';
import {fullAutoBlock,fullAutoReady,hasVerifiedRound,movingHint,observeNeedsVision,projectKey,projectInput,withObservation} from '../src/autodebugRules';
import type {Chat} from '../src/types';
import type {AutoDebugSetup,ObserveMethod,ReportRecord,TeamSetup} from '../src/ext';

const old:Chat={id:'旧任务',title:'读温度',model:'deepseek-chat',updatedAt:1000,messages:[{id:'m',role:'user',content:'读温度',createdAt:1000}]};
const team:TeamSetup={main:{provider:'p',model:'deepseek-chat'},vision:{provider:'v',model:'gemini'},expert:{provider:'e',model:'claude'},askBeforeHelp:true,maxExpert:7,preset:'板子'};
const setup:AutoDebugSetup={taskId:'t',goal:'读温度',criteria:['温度与串口一致'],mode:'semi',observe:'serial+photo',hoursLimit:null,fixedDevice:false,startedAt:123};

describe('会话迁移、搭配和备份',()=>{
 it('手机派来的多选观察任务在保存、重开和导入后仍使用原方式与备注',()=>{
  const observe={methods:['video','confirm'],notes:'拍下转向并填写角度'};
  const incoming=JSON.parse(JSON.stringify({...old,kind:'autodebug',ext:{autodebug:{...setup,observe}}}));
  const saved=normalizeChat(incoming),reopened=normalizeChat(JSON.parse(JSON.stringify(saved)));
  for(const c of [saved,reopened,parseChatMarkdown(toMarkdown(saved,'我'))!]){
   expect(c.ext?.autodebug?.observe).toEqual(observe);
   expect(buildExt(c,[])?.autodebug).toMatchObject({observe});
  }
  incoming.ext.autodebug.observe={methods:['probe','unknown','probe'],notes:42};
  expect(normalizeChat(incoming).ext?.autodebug?.observe).toEqual({methods:['probe']});
  incoming.ext.autodebug.observe={methods:[]};
  expect(normalizeChat(incoming).ext?.autodebug?.observe).toEqual({methods:[]});
  for(const legacy of ['serial','serial+photo','serial+autophoto']){
   incoming.ext.autodebug.observe=legacy;expect(normalizeChat(incoming).ext?.autodebug?.observe).toBe(legacy);
  }
 });
 it('旧会话保留消息、标题与权限，发送时沿用普通请求',()=>{
  const migrated=normalizeChat(old);expect(migrated.kind).toBe('chat');expect(migrated.messages).toBe(old.messages);
  expect(normalizeChat(migrated)).toBe(migrated);expect(chatSubtitle(migrated)).toBe('');expect(buildExt(migrated,migrated.messages)).toBeUndefined();
 });
 it('残缺的导入搭配可以打开，无法用作主力的引用会被丢弃',()=>{
  const migrated=normalizeChat({...old,kind:'team',ext:{team:{main:null} as unknown as TeamSetup}});
  expect(chatKind(migrated)).toBe('chat');expect(migrated.ext).toBeUndefined();
 });
 it.each([false,true])('旧帮手卡片容忍残缺引用，迁移有效模型和逐次审批（显式空 models=%s）',explicit=>{
  const legacy={...team,askBeforeHelp:false,maxExpert:0,vision:{provider:'损坏接入'},...(explicit?{models:undefined}:{})};
  const steps=['vision','expert'].map(role=>({name:'ask_helper',callId:role,args:{role},status:'done' as const,server:'多模型协作'}));
  const migrated=normalizeChat({...old,ext:{team:legacy as TeamSetup},messages:[{...old.messages[0],role:'assistant',tools:steps}]});
  expect(migrated.ext?.team).toMatchObject({models:[team.expert],askBeforeHelp:true});
  const tools=migrated.messages[0].tools!;
  expect(tools[0]).toEqual(steps[0]);expect(tools[1].args.helper).toBe('Claude');
  expect(normalizeChat(migrated)).toBe(migrated);
 });
 it('普通协作和多模型调试分栏，单模型调试显示原模型名',()=>{
  const c={...old,ext:{team,autodebug:setup}};expect(chatKind(normalizeChat(c))).toBe('autodebug');
  expect(chatSubtitle(normalizeChat(c))).toBe('主模型 DeepSeek · 可用模型 Gemini、Claude');
  expect(chatSubtitle(normalizeChat({...old,ext:{autodebug:setup}}))).toBe(old.model);
 });
 it('第一条用户消息锁定搭配，空会话和未发出的消息不锁',()=>{
  expect(teamLocked({messages:[]})).toBe(false);expect(teamLocked({messages:[{...old.messages[0],role:'assistant'}]})).toBe(false);expect(teamLocked(old)).toBe(true);
 });
 it('发给后端的扩展只含合同字段，保留不限时长',()=>{
  const ext=buildExt({ext:{team,autodebug:setup}},[]);
  expect(ext).toEqual({team:{main:team.main,models:[team.vision,team.expert],dispatch:'auto',askBeforeHelp:true,maxConcurrent:null},autodebug:{taskId:'t',goal:'读温度',criteria:setup.criteria,mode:'semi',observe:'serial+photo',hoursLimit:null,fixedDevice:false}});
 });
 it('新搭配保留重复模型与并发设置，只转交最近一条用户消息的原图',()=>{
  const a=team.main,t={main:a,models:[a,a],dispatch:'prefer' as const,askBeforeHelp:false,maxConcurrent:3};
  expect(normalizeChat({...old,ext:{team:t}}).ext?.team?.models).toEqual([a,a]);
  const photo={id:'新图',name:'线路.png',kind:'image' as const,mime:'image/png',size:8,data:'data:image/png;base64,iVBORw0KGgo='};
  const messages=[{...old.messages[0],attachments:[{...photo,id:'旧图'}]},{...old.messages[0],attachments:[photo]},{...old.messages[0],role:'assistant' as const}];
  expect(buildExt({ext:{team:t}},messages)).toEqual({team:t,teamImages:[{id:photo.id,name:photo.name,data:photo.data}]});
  expect(buildExt({},messages)).toBeUndefined();
  expect(buildExt({ext:{team:t}},[...messages,old.messages[0]])).toEqual({team:t});
 });
 it('锁定后按当前会话合并，只保存分派方式；导入和下一次请求沿用该方式',()=>{
  const current=normalizeChat({...old,ext:{team,autodebug:setup}});
  const proposal={main:team.expert!,models:[],dispatch:'manual' as const,maxConcurrent:1,askBeforeHelp:false};
  const saved=updateTeamConfig(current,proposal);
  expect(saved).toEqual({...current,ext:{...current.ext,team:{...current.ext!.team,dispatch:'manual'}}});
  expect(current.ext?.team?.dispatch).toBe('auto');
  expect(buildExt(saved,[])?.team).toMatchObject({dispatch:'manual',main:team.main,askBeforeHelp:true,maxConcurrent:null});
  expect(parseChatMarkdown(toMarkdown(saved,'我'))?.ext?.team).toMatchObject({dispatch:'manual'});
  expect(updateTeamConfig({...current,messages:[]},proposal).ext?.team).toEqual(proposal);
 });
 it('新建后尚未发言的协作会话也可恢复，零次免确认请教继续有效',()=>{
  const c:Chat={...old,messages:[],kind:'team',ext:{team:{...team,maxExpert:0,askBeforeHelp:false}},provider:'p'};
  const restored=parseChatMarkdown(toMarkdown(c,'我'))!;
  expect(restored.ext?.team).toMatchObject({models:[team.vision,team.expert],askBeforeHelp:true,maxConcurrent:null});expect(restored.kind).toBe('team');expect(restored.updatedAt).toBe(c.updatedAt);expect(teamLocked(restored)).toBe(false);
 });
 it('普通旧版 Markdown 仍可导入；带搭配、时间线和笔记的 Markdown 可往返',()=>{
  expect(toMarkdown(old,'我')).not.toContain('StarTide-session');expect(parseChatMarkdown(toMarkdown(old,'我'))?.messages[0].content).toBe('读温度');
  const record={rounds:[{n:22,at:1000,changes:['oled.c'],build:{ok:true,summary:'OK'},flash:{ok:true},serial:'23 C',photos:[],verdict:'与串口一致',criteria:[true],milestone:'显示调通'}],notes:'判断中 --> 记录',state:'done'};
  const c:Chat={...old,kind:'autodebug',workspaceId:'old-machine',provider:'p',ext:{team,autodebug:setup},debugRecord:record};
  const md=toMarkdown(c,'我'),copy=parseChatMarkdown(md)!;
  expect(md).toContain('第 22 轮');expect(copy.kind).toBe('autodebug');expect(copy.debugRecord).toEqual(record);expect(copy.ext?.team).toEqual({...buildExt({ext:{team}},[])!.team as object,preset:'板子'});
  expect(copy.ext?.autodebug?.taskId).not.toBe('t');expect(copy.ext?.autodebug?.hoursLimit).toBeNull();expect(copy.workspaceId).toBeUndefined();
 });
});
describe('调试配置',()=>{
 const cfg={kind:'PIO',build:'pio run',flash:'pio run -t upload',verified:true,serial:{port:'COM5',baud:115200}};
 it('旧后端缺少验证标记时，按同一半自动轮次的录像、实测值和探针读数恢复资格',()=>{
  const round={n:1,at:1,build:{ok:true,summary:'完成'},flash:{ok:true},serial:'',photos:[],changes:[],verdict:''};
  const video={...round,photos:['转向.mp4']},measured={...video,inputs:{角度:0}},probe={...round,probe:{values:[0]}};
  const verified=(methods:ObserveMethod[],record:ReportRecord)=>hasVerifiedRound({...old,ext:{autodebug:withObservation(setup,{methods})},debugRecord:record});
  expect(verified(['video','confirm'],{rounds:[measured]})).toBe(true);
  expect(verified(['confirm'],{rounds:[round],criteria:[{id:'S1',text:'电压',how:'实测',status:'pass',round:1,evidence:'0 V'}]})).toBe(true);
  expect(verified(['probe'],{rounds:[probe]})).toBe(true);
  expect(verified(['photo'],{rounds:[{...round,photos:['屏幕.jpg']}]})).toBe(true);
  expect(verified(['video','confirm'],{rounds:[video,{...round,n:2,observation:'已核对'}]})).toBe(false);
  expect(verified(['probe'],{rounds:[{...probe,flash:{ok:false}}]})).toBe(false);
  expect(verified(['serial'],{rounds:[measured]})).toBe(false);
  expect(hasVerifiedRound({...old,ext:{autodebug:setup},debugRecord:{rounds:[{...round,serial:'温度 25'}]}})).toBe(true);
 });
 it('需求起步、未验证配置和人工烧录都只可半自动',()=>{
  expect(fullAutoBlock({fromIdea:true,config:cfg})).toContain('半自动');expect(fullAutoBlock({fromIdea:false,config:{}})).toContain('一轮');
  expect(fullAutoBlock({fromIdea:false,config:{...cfg,humanSteps:['断电再上电']}})).toContain('断电');expect(fullAutoBlock({fromIdea:false,config:cfg})).toBe('');
 });
 it('需要固定的设备不能通过取消手动标识忽略识别结果',()=>{
  expect(movingHint({...cfg,moving:false},['板子连接了舵机'])).toBe(true);expect(fullAutoReady({block:'',moving:true,fixed:false})).toBe(false);expect(fullAutoReady({block:'',moving:true,fixed:true})).toBe(true);
 });
 it('照片需要视觉模型，修改编译、串口配置会使原验证失效',()=>{
  expect(observeNeedsVision('serial+photo',false,false)).toBe(true);expect(observeNeedsVision('serial+autophoto',false,true)).toBe(false);
  expect(projectKey(cfg)).not.toEqual(projectKey({...cfg,serial:{port:'COM6',baud:9600}}));expect(projectInput(cfg,['温度正确'])).not.toHaveProperty('verified');
 });
});
