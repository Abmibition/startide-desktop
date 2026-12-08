import {describe,it,expect,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Chat,Provider,ToolActivity} from '../src/types';
import {TeamDialog,validTeam} from '../src/TeamPanel';
import {AutoDebugDialog,AutoDebugPanel,AutoDebugBar} from '../src/AutoDebug';
import {qrMatrix} from '../src/qr';
import {formatSas,countdown,PairQr,PhoneInviteCard} from '../src/PhoneSettings';
import {askFields,validReply,phoneResult,PhoneToolCard} from '../src/PhoneToolCard';
import {ToolActivityGroup,toolTitle} from '../src/ToolActivityGroup';
import {DocumentMode} from '../src/DocumentPanel';
import {extError} from '../src/ext';
import {parseExperiment,sparkPaths} from '../src/extTools';
import {mergeRounds,serialEventLines} from '../src/useHwTask';
import {demoExtChats} from '../src/demo-ext';

vi.hoisted(()=>{vi.stubGlobal('window',{});vi.stubGlobal('document',{body:{}});vi.stubGlobal('location',new URL('https://demo.invalid/'));});
vi.mock('react-dom',async original=>({...await original<Record<string,unknown>>(),createPortal:(child:unknown)=>child}));
const providers:Provider[]=[{id:'api',name:'课堂接入',baseUrl:'',kind:'openai',keyHint:'',models:['板书','推导'],modelSettings:{板书:{vision:true},推导:{vision:false}}}];
const main={provider:'api',model:'推导'},sample=()=>demoExtChats().find((c:Chat)=>c.kind==='autodebug')!,noop=()=>{};
describe('桌面界面',()=>{
 it('搭配可以只用主力，也能多次选用同一个模型',()=>{
  const html=renderToStaticMarkup(<TeamDialog providers={providers} onStart={noop} onClose={noop}/>);
  for(const text of ['协作配置','主模型','可用模型','添加模型','自主分派','优先分派','手动分派','分派前确认','最大并行数','不限','以此配置新建对话'])expect(html).toContain(text);
  expect(html).not.toMatch(/aria-label="(看图|请教)"/);
  expect(validTeam({main,models:[main,main],askBeforeHelp:false,maxConcurrent:null},providers)).toBe(true);
 });
 it('新建任务默认半自动、8 小时，全自动受验证状态限制',()=>{
  const html=renderToStaticMarkup(<AutoDebugDialog current={main} verifiedProjects={[]} workspaces={[]} workspaceId="" providers={providers} onStart={noop} onChooseWorkspace={noop} onClose={noop}/>);
  expect(html).toContain('还没有半自动跑通过一轮');expect(html).toContain('value="8"');expect(html).toContain('不限');expect(html).toContain('从需求开始');
 });
 it('恢复的任务显示状态、成功标准、轮次标记、调试笔记和暂停/继续',()=>{
  const chat=sample(),record=chat.debugRecord!,round=record.rounds[0];
  expect(mergeRounds([round],[{...round,verdict:'更新'}, {...round,n:40}]).map(r=>r.n)).toEqual([1,40]);
  // 后端按批发串口行（{lines:[{at,text}]}），单行 line 也要兼容
  expect(serialEventLines({taskId:'t',kind:'serial',lines:[{at:1,text:'OLED init ok'},{at:2,text:'T=24 H=58'}]})).toEqual(['OLED init ok','T=24 H=58']);
  expect(serialEventLines({taskId:'t',kind:'serial',line:'HardFault'})).toEqual(['HardFault']);
  expect(serialEventLines({taskId:'t',kind:'serial',lines:[null,3,'原样']})).toEqual(['原样']);
  const bar=renderToStaticMarkup(<AutoDebugBar chat={chat} streamId="r" paused rounds={40} panelOpen onStop={noop} onTogglePanel={noop}/>);
  expect(bar).toContain('第 40 轮');expect(bar).toContain('已暂停');expect(bar).toContain('继续');expect(bar).toContain('停止');
  const panel=renderToStaticMarkup(<AutoDebugPanel chat={chat} task={{...record,notes:record.notes,state:record.state,notesError:'',error:'',serial:['hello'],saveNotes:async()=>{}}} onClose={noop}/>);
  for(const label of ['显示验证通过','调试笔记','修改','已满足','hello'])expect(panel).toContain(label);
 });
 it('手机步骤卡在风险提示下面显示打勾、拍摄目标和数值，有动作才提交',()=>{
  const tool:ToolActivity={callId:'c',name:'phone_ask',server:'手机',status:'running',args:{title:'读取屏幕',steps:['打开屏幕'],safety:'先关掉电机',capture:{kind:'photo',target:'屏幕第二行',mustShow:['湿度']},inputs:[{label:'湿度',type:'number',unit:'%'},{label:'颜色',type:'choice',options:['蓝','白'],optional:true}]}};
  const html=renderToStaticMarkup(<ToolActivityGroup tools={[tool]} live onAnswer={noop}/>);
  for(const label of ['先关掉电机','打开屏幕','屏幕第二行','做好了','做不了','从电脑上传图片代替'])expect(html).toContain(label);
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>做好了/);const {fields}=askFields(tool.args);
  expect(validReply(fields,{湿度:'0'})).toBe(true);expect(validReply(fields,{湿度:'Infinity'})).toBe(false);expect(validReply(fields,{湿度:'20',颜色:'紫'})).toBe(false);
 });
 it('捕获卡、请教模型名、编译烧录串口和实验数字及折线都有内容',()=>{
  const tool:ToolActivity={callId:'c',name:'phone_capture',server:'手机',status:'running',args:{request:'拍下读数'}};
  expect(renderToStaticMarkup(<ToolActivityGroup tools={[tool]} live onAnswer={noop}/>)).toContain('提交照片');
  expect(toolTitle({...tool,name:'ask_helper',status:'done',args:{role:'expert',task:'核对地址'}},{main,expert:{provider:'c',model:'claude'},askBeforeHelp:false,maxExpert:5})).toBe('分派子任务给 Claude · 核对地址');
  const tools=sample().messages.at(-1)!.tools!,html=renderToStaticMarkup(<ToolActivityGroup tools={tools} live onAnswer={noop}/>);
  for(const label of ['编译','烧录','串口','超调量','8.2%','<path'])expect(html).toContain(label);
  expect(parseExperiment('不是 JSON')).toBeNull();expect(sparkPaths([[3,3]],100,50)[0]).not.toContain('NaN');
 });
 it('手机回传后恢复实际读数、勾选的步骤和照片',()=>{
  const preview=JSON.stringify({status:'done',checkedSteps:[0],inputs:{电压:3.28},files:['data:image/jpeg;base64,AA'],note:'稳定'});
  const tool:ToolActivity={callId:'phone-1',server:'手机',name:'phone_ask',args:{inputs:[{label:'电压',type:'number'}],steps:['测量']},status:'done',preview};
  const html=renderToStaticMarkup(<PhoneToolCard tool={tool} live={false} onAnswer={noop}/>);
  expect(html).toContain('3.28');expect(html).toContain('提交的照片 1');expect(html).toContain('稳定');expect(html).toContain('checked=""');
  expect(phoneResult('普通输出')).toBeUndefined();
 });
 it('配对保留数字的前导零、倒计时归零，缺席接口显示可理解的错误',()=>{
  // 低纠错级别减少格子，四周各留 4 格白边
  const qrHtml=renderToStaticMarkup(<PairQr code={'STL1-'+'A2'.repeat(358)}/>);
  expect(qrHtml).toContain('aria-label="配对二维码"');const side=qrMatrix('STL1-'+'A2'.repeat(358),'L').length+8;
  expect(qrHtml).toContain(`viewBox="0 0 ${side} ${side}"`);expect(qrHtml).toContain('M4 4h1');expect(qrHtml).toContain('460px');expect(qrHtml).toContain('fill="#fff"');
  const invite={pairingId:'p',code:'STL1-'+'A2'.repeat(358),shortCode:'STL-ABCD-2345',expiresAt:120000};
  const card=(now:number)=>renderToStaticMarkup(<PhoneInviteCard invite={invite} now={now} busy={false} refresh={noop} copy={noop}/>);
  const active=card(0);expect(active).toContain(qrHtml);
  for(const s of [invite.shortCode,'刷新二维码','复制配对码','查看完整配对码','约 2 分钟有效，过期后可刷新','只把二维码或配对码交给你要授权的手机'])expect(active).toContain(s);
  expect(card(120000)).not.toContain(invite.code);expect(card(120000)).toContain('配对码已过期');
  expect(formatSas('000123')).toBe('000 123');expect(countdown(10000,1100)).toBe('0:09');expect(countdown(1000,1200)).toBe('0:00');expect(extError(new Error('操作未授权。'))).toContain('还在开发');
 });
 it('文档卡显示可切换的读法与页数',()=>{
  const file=demoExtChats().find(c=>c.id==='doc-1')!.messages[0].attachments![0];
  expect(renderToStaticMarkup(<DocumentMode file={file} disabled={false} onChange={noop} onPreview={noop}/>)).toContain('按需翻页');
 });
});
