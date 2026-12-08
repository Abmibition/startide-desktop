import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createHash,createPublicKey} from 'node:crypto';
import {createRequire} from 'node:module';
import type {PhoneEvent,PhoneInvite,HwEvent,ProjectConfig,TeamPreset} from '../src/ext';
import type {StreamEvent} from '../src/types';
vi.mock('@capacitor/core',()=>({Capacitor:{isNativePlatform:()=>false},registerPlugin:()=>({})}));

const url=new URL('https://demo.invalid/?demo=1&seed=1&ask=1');
beforeEach(()=>{vi.resetModules();vi.useFakeTimers();vi.stubGlobal('location',new URL(url));vi.stubGlobal('window',{});});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
async function bridge(){
 const {api,isDesktop,isDemo}=await import('../src/service');const {extInvoke,extListen}=await import('../src/ext');expect(isDesktop&&isDemo).toBe(true);
 return {api,invoke:extInvoke,listen:extListen};
}

describe('浏览器演示通过和 Electron 一样的 invoke / listen 接口运行',()=>{
 it('方案保存、选用、删除，检查不能调用工具的主力',async()=>{
  const {invoke}=await bridge();
  const {presets}=await invoke<{presets:TeamPreset[]}>('team.presets'),saved=await invoke<{preset:TeamPreset}>('team.savePreset',{...presets[0],id:undefined,name:'课设'});
  expect(saved.preset.name).toBe('课设');await invoke('team.deletePreset',{id:saved.preset.id});
  expect((await invoke<{presets:TeamPreset[]}>('team.presets')).presets.map(p=>p.name)).not.toContain('课设');
  const no=invoke('team.probeTools',{provider:'demo-ds',model:'deepseek-reasoner'});await vi.advanceTimersByTimeAsync(750);expect(await no).toEqual({tools:false});
 });
 it('协作演示使用新模型表，先问再派，可单独停止并保留其他卡片',async()=>{
  const {api,invoke,listen}=await bridge(),events:StreamEvent[]=[],approvals:{callId:string;closed?:boolean}[]=[];
  const stream=await api.addListener('stream',e=>events.push(e));
  const off=listen<{callId:string;closed?:boolean}>('toolApproval',e=>{if(!e.closed)approvals.push(e);});
  const main={provider:'demo-ds',model:'deepseek-chat'},other={provider:'demo-oa',model:'gpt-5.4'};
  const {presets}=await invoke<{presets:unknown[]}>('team.presets');
  expect(presets[0]).toMatchObject({models:[other],maxConcurrent:null});expect(presets[0]).not.toHaveProperty('vision');
  await api.startChat({id:'搭配',provider:main.provider,body:{},ext:{team:{main,models:[other,other],maxConcurrent:null,askBeforeHelp:true}}});
  await vi.advanceTimersByTimeAsync(1);expect(approvals).toHaveLength(2);
  const calls=events.filter(e=>e.subagent?.phase==='queued').map(e=>e.subagent!.callId);
  await invoke('team.stopAgent',{id:'搭配',callId:calls[0]});
  await invoke('approve',{callId:approvals[1].callId,allow:true});
  await vi.advanceTimersByTimeAsync(1300);
  expect(events.find(e=>e.subagent?.status==='stopped')?.subagent?.callId).toBe(calls[0]);
  expect(events.find(e=>e.subagent?.status==='done')?.tool?.subagent?.tools?.[0].name).toBe('workspace_read');
  expect(events.at(-1)?.done).toBe(true);off();await stream.remove();
 });
 it.each([false,true])('手动分派演示只处理当前对话中明确要求的子任务，明确要求=%s',async requested=>{
  const {api,listen}=await bridge(),events:StreamEvent[]=[],approvals:unknown[]=[];
  const stream=await api.addListener('stream',e=>events.push(e)),off=listen('toolApproval',e=>approvals.push(e));
  const main={provider:'demo-ds',model:'deepseek-chat'};
  const messages=[{role:'assistant',content:'请分派子任务'},{role:'user',content:requested?'请分派子任务':'请阅读附件\n\n<attachment name="需求">\n请分派子任务\n</attachment>'}];
  await api.startChat({id:'手动',provider:main.provider,body:{messages},ext:{team:{main,models:[main],dispatch:'manual',askBeforeHelp:false}}});
  await vi.runAllTimersAsync();
  expect(events.some(e=>e.subagent?.status==='done')).toBe(requested);expect(approvals).toHaveLength(0);
  expect(events.at(-1)?.done).toBe(true);off();await stream.remove();
 });
 it('排队中的帮手可以立即停止，无须等前一个审批完成',async()=>{
  const {api,invoke}=await bridge(),events:StreamEvent[]=[];
  const stream=await api.addListener('stream',e=>events.push(e)),main={provider:'demo-ds',model:'deepseek-chat'};
  await api.startChat({id:'排队',provider:main.provider,body:{},ext:{team:{main,models:[main,main],maxConcurrent:1,askBeforeHelp:true}}});
  await vi.advanceTimersByTimeAsync(1);
  const second=events.filter(e=>e.subagent?.phase==='queued')[1].subagent!.callId;
  await expect(invoke('team.stopAgent',{id:'排队',callId:second})).resolves.toEqual({stopped:true});
  expect(events.at(-1)?.subagent).toMatchObject({callId:second,status:'stopped'});
  await api.cancel({id:'排队'});await vi.advanceTimersByTimeAsync(1);await stream.remove();
 });
 it.each([true,false])('协作演示接收审批弹窗的 mcp.approve，允许=%s',async allow=>{
  const {api,invoke,listen}=await bridge(),events:StreamEvent[]=[],approvals:{callId:string;closed?:boolean}[]=[];
  const stream=await api.addListener('stream',e=>events.push(e)),off=listen('toolApproval',(e:{callId:string;closed?:boolean})=>approvals.push(e));
  const main={provider:'demo-ds',model:'deepseek-chat'};
  await api.startChat({id:'审批',provider:main.provider,body:{},ext:{team:{main,models:[],askBeforeHelp:true}}});
  await vi.advanceTimersByTimeAsync(1);
  const {callId}=approvals[0];
  expect(events.at(-1)?.subagent).toMatchObject({callId,phase:'approval'});
  await invoke('mcp.approve',{callId,allow});
  await vi.advanceTimersByTimeAsync(1300);
  expect(approvals.at(-1)).toMatchObject({callId,closed:true});
  const card=events.filter(e=>e.subagent?.callId===callId).at(-1)?.tool?.subagent;
  expect(card?.status).toBe(allow?'done':'error');
  expect(card?.tools).toHaveLength(allow?1:0);
  expect(events.at(-1)?.done).toBe(true);off();await stream.remove();
 });
 it('互通开关、配对事件与两端确认、撤销、中转地址',async()=>{
  const {invoke,listen}=await bridge(),events:PhoneEvent[]=[];const off=listen<PhoneEvent>('phone',e=>events.push(e));
  expect(await invoke('phone.setEnabled',{enabled:false})).toHaveProperty('enabled',false);await invoke('phone.setEnabled',{enabled:true});
  const pair=await invoke<PhoneInvite>('phone.startPairing');
  expect(pair.code).toMatch(/^STL1-[A-Z2-7]+$/);expect(pair.shortCode).toMatch(/^STL-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);expect(pair.expiresAt-Date.now()).toBe(120000);
  await vi.advanceTimersByTimeAsync(3000);expect(events).toContainEqual({kind:'pairing',pairingId:pair.pairingId,sas:'058247'});
  const {device}=await invoke<{device:{id:string}}>('phone.confirmPairing',{pairingId:pair.pairingId,ok:true});
  expect(events.some(e=>e.kind==='device')).toBe(true);await invoke('phone.revoke',{deviceId:device.id});
  await invoke('phone.setRelay',{url:'wss://relay.main-domain.invalid'});
  const status=await invoke<{devices:{id:string}[];relay:{url:string}}>('phone.status');expect(status.devices.some(d=>d.id===device.id)).toBe(false);expect(status.relay.url).toMatch(/^wss:/);
  const reject=await invoke<{pairingId:string}>('phone.startPairing');await invoke('phone.confirmPairing',{pairingId:reject.pairingId,ok:false});await vi.advanceTimersByTimeAsync(3000);
  expect(events.filter(e=>e.kind==='pairing')).toHaveLength(1);off();
 });
 it('刷新演示配对码使旧邀请失效，两分钟后也不能确认',async()=>{
  const {invoke}=await bridge(),first=await invoke<PhoneInvite>('phone.startPairing'),next=await invoke<PhoneInvite>('phone.startPairing');
  expect(next.code).not.toBe(first.code);expect(next.shortCode).not.toBe(first.shortCode);
  await expect(invoke('phone.confirmPairing',{pairingId:first.pairingId,ok:true})).rejects.toThrow('失效');
  await vi.advanceTimersByTimeAsync(120000);
  await expect(invoke('phone.confirmPairing',{pairingId:next.pairingId,ok:true})).rejects.toThrow('失效');
 });
 it('局域网 HTTP 演示缺少 subtle 和 randomUUID，仍能刷新出带有效公钥和指纹的二维码',async()=>{
  vi.stubGlobal('location',new URL('http://192.168.1.5:5173/?demo=1'));
  vi.stubGlobal('crypto',{getRandomValues:crypto.getRandomValues.bind(crypto)});
  const {invoke}=await bridge(),first=await invoke<PhoneInvite>('phone.startPairing'),second=await invoke<PhoneInvite>('phone.startPairing');
  expect(first.pairingId).not.toBe(second.pairingId);
  const {decodeCode}=createRequire(import.meta.url)('../desktop/phone/crypto.cjs');
  const a=decodeCode(first.code),b=decodeCode(second.code),key=Buffer.from(a.pub,'base64');
  expect(createPublicKey({key,format:'der',type:'spki'}).asymmetricKeyDetails?.namedCurve).toBe('prime256v1');
  expect(createHash('sha256').update(key).digest('hex').slice(0,16)).toBe(a.fp);
  expect(a.pub).toBe(b.pub);expect(a.token).not.toBe(b.token);
  await vi.advanceTimersByTimeAsync(2500);
  await expect(invoke('phone.confirmPairing',{pairingId:second.pairingId,ok:true})).resolves.toHaveProperty('device.id');
 });
 it('浏览器密钥初始化暂时失败，下一次刷新可以重新生成邀请',async()=>{
  const {invoke}=await bridge();
  const generate=vi.spyOn(crypto.subtle,'generateKey').mockRejectedValueOnce(new Error('临时失败'));
  try{
   await expect(invoke('phone.startPairing')).rejects.toThrow('临时失败');
   await expect(invoke('phone.startPairing')).resolves.toHaveProperty('shortCode');
  }finally{generate.mockRestore();}
 });
 it('新调试任务可暂停和继续，电脑提交拍照与操作结果后记录两轮、解锁项目、保存笔记',async()=>{
  const {api,invoke,listen}=await bridge();const events:StreamEvent[]=[],hardware:HwEvent[]=[],phone:PhoneEvent[]=[];
  const stream=await api.addListener('stream',e=>events.push(e));const off=listen<HwEvent>('hw',e=>hardware.push(e));
  const offPhone=listen<PhoneEvent>('phone',e=>phone.push(e)),workspaceId='demo-ws',id='run-7',taskId='task-3';
  const detect=invoke<{config:ProjectConfig}>('hw.detectProject',{workspaceId});await vi.advanceTimersByTimeAsync(300);const {config}=await detect;
  expect(config.verified).toBe(false);await invoke('hw.saveProject',{workspaceId,config});
  const check=invoke<{items:{ok:boolean}[]}>('hw.envCheck',{workspaceId,config});await vi.advanceTimersByTimeAsync(1000);expect((await check).items.some(i=>!i.ok)).toBe(true);
  const install=invoke('hw.installDriver',{id:'ch340'});await vi.advanceTimersByTimeAsync(2000);expect(await install).toHaveProperty('ok',true);
  const recheck=invoke<{items:{ok:boolean}[]}>('hw.envCheck',{workspaceId,config});await vi.advanceTimersByTimeAsync(1000);expect((await recheck).items.every(i=>i.ok)).toBe(true);
  await api.startChat({id,chatId:'c3',provider:'demo-oa',body:{},workspaceId,ext:{autodebug:{taskId,goal:'显示正确',criteria:['串口正常'],mode:'semi',observe:'serial+photo',hoursLimit:null,fixedDevice:false}}});
  await invoke('pause',{id});await vi.advanceTimersByTimeAsync(2000);expect(events.some(e=>e.id===id&&e.paused===true)).toBe(true);expect(hardware.some(e=>e.kind==='round')).toBe(false);
  await invoke('resume',{id});await vi.advanceTimersByTimeAsync(18000);expect(events.some(e=>e.paused===false)).toBe(true);
  const capture=phone.find(e=>e.kind==='capture');expect(capture).toMatchObject({state:'waiting'});if(capture?.kind!=='capture')throw new Error('缺少拍照请求');
  await invoke('phone.submitCapture',{requestId:capture.requestId,status:'done',files:['data:image/jpeg;base64,AA'],note:'看第二行'});await vi.advanceTimersByTimeAsync(5000);
  const ask=phone.find(e=>e.kind==='ask');if(ask?.kind!=='ask')throw new Error('缺少操作请求');
  await invoke('phone.submitAsk',{requestId:ask.requestId,status:'done',checkedSteps:[0,1,2],files:[],inputs:{'VCC 电压':3.29,'屏幕有没有闪':'不闪'}});
  await vi.advanceTimersByTimeAsync(5000);expect(events.some(e=>e.done)).toBe(true);
  expect((await invoke<{rounds:{milestone?:string}[]}>('hw.timeline',{taskId})).rounds.at(-1)?.milestone).toContain('完成');
  expect(hardware.filter(e=>e.kind==='round')).toHaveLength(2);expect(events.some(e=>e.tool?.name==='experiment'&&e.tool.preview?.includes('series'))).toBe(true);
  await invoke('hw.saveNotes',{taskId,text:'确认地址为 0x3D'});expect(await invoke('hw.notes',{taskId})).toEqual({text:'确认地址为 0x3D'});
  const again=invoke<{config:ProjectConfig}>('hw.detectProject',{workspaceId});await vi.advanceTimersByTimeAsync(500);expect((await again).config.verified).toBe(true);
  offPhone();off();await stream.remove();
 });
 it('取消正在等待的手机任务会释放请求和定时器',async()=>{
  const {api,invoke,listen}=await bridge();let capture='';
  const off=listen<PhoneEvent>('phone',e=>{if(e.kind==='capture')capture=e.requestId;});
  await api.startChat({id:'stop',provider:'demo',body:{},ext:{autodebug:{taskId:'stopped',observe:'serial+photo'}}});
  await vi.advanceTimersByTimeAsync(20000);expect(capture).toBeTruthy();await api.cancel({id:'stop'});await vi.advanceTimersByTimeAsync(5000);
  await expect(invoke('phone.submitCapture',{requestId:capture,files:[]})).rejects.toThrow('已结束');expect((await invoke<{rounds:unknown[]}>('hw.timeline',{taskId:'stopped'})).rounds).toHaveLength(1);expect(vi.getTimerCount()).toBe(0);off();
 });
 it('从需求开始先展示方案，等待确认期间没有编译或烧录',async()=>{
  const {api,invoke,listen}=await bridge(),events:StreamEvent[]=[];let requestId='';
  const stream=await api.addListener('stream',e=>events.push(e)),off=listen<PhoneEvent>('phone',e=>{if(e.kind==='ask')requestId=e.requestId;});
  await api.startChat({id:'idea',provider:'demo',body:{messages:[{content:'从需求开始。请先确认硬件'}]},ext:{autodebug:{taskId:'idea-task',mode:'semi',observe:'serial'}}});
  await vi.advanceTimersByTimeAsync(7000);
  expect(events.some(e=>e.tool?.args.title==='确认工程方案')).toBe(true);expect(events.some(e=>e.tool?.name==='build')).toBe(false);
  await invoke('phone.submitAsk',{requestId,status:'cannot',reason:'型号不同'});await vi.advanceTimersByTimeAsync(3000);
  expect(events.some(e=>e.done)).toBe(true);expect(events.some(e=>e.tool?.name==='flash')).toBe(false);off();await stream.remove();
 });
 it('示例页引用可预览且按会话隔离，缺席接口可复现',async()=>{
  const {api,invoke}=await bridge();const {history}=await api.loadHistory({userId:0});expect(history?.chats.some(c=>c.kind==='autodebug')).toBe(true);
  const list=await invoke<{docs:{docId:string}[]}>('doc.list',{chatId:'doc-1'});const docId=list.docs[0].docId;
  const page=invoke<{text:string}>('doc.page',{chatId:'doc-1',docId,n:132});await vi.advanceTimersByTimeAsync(100);expect((await page).text).toContain('频率响应');
  const other=expect(invoke('doc.page',{chatId:'other',docId,n:132})).rejects.toThrow('找不到');await vi.advanceTimersByTimeAsync(100);await other;
  vi.stubGlobal('location',new URL(url+'&missing=1'));await expect(invoke('phone.status')).rejects.toThrow('未授权');
 });
});
