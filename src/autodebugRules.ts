// 自动调试新建面板里的几条判断（设计 3.1、3.1.1 第 5/7 条、3.5）。纯逻辑，便于测试。
import type {Chat} from './types';
import type {AutoDebugSetup,MethodObservation,ObserveConfig,ObserveMethod,ObserveRecommendation,ObserveRecord,ProjectConfig,ReportCriterion,ReportPort,SavedObservation} from './ext';

/** 全自动不可选的原因；返回空字符串表示可以选 */
export function fullAutoBlock({fromIdea,config}:{fromIdea:boolean;config:Pick<ProjectConfig,'verified'|'humanSteps'>}):string{
 if(fromIdea)return '新项目要先用半自动完成一次编译、烧录和现象验证，之后才能全自动';
 if(config.humanSteps?.some(s=>s.trim()))return `这个项目每次烧录都要人动手（${config.humanSteps.slice(0,2).join('、')}），只能半自动`;
 if(!config.verified)return '这个项目还没有半自动跑通过一轮「编译 → 烧录 → 验证现象」，完成一轮后才能全自动';
 return '';
}
const MOVING=/电机|马达|舵机|步进|加热|发热|motor|servo|stepper|heater|pwm.*(电机|motor)/i;
/** 项目里有没有会动、会发热的设备：后端给了 moving 就用，否则从配置和识别说明里猜（只是默认勾选，用户可改） */
export function movingHint(config:Pick<ProjectConfig,'moving'|'dangerous'|'kind'|'board'>,notes:string[]=[]){
 if(config.moving===true)return true;
 return [...(config.dangerous||[]),config.kind,config.board||'',...notes].some(text=>MOVING.test(text));
}
export const observationLabels={video:'录像',photo:'拍照',confirm:'请我确认',probe:'调试器读变量',serial:'串口'} satisfies Record<ObserveMethod,string>;
export const observeMethods=Object.keys(observationLabels) as ObserveMethod[];
export function methodObservation(value:SavedObservation):MethodObservation{
 if(typeof value==='string')return {methods:value==='serial'?['serial']:['photo','serial']};
 const methods='methods' in value?observeMethods.filter(m=>value.methods.includes(m)):
  observeMethods.filter(m=>m==='serial'&&(value.serial||!!value.listen?.length)||m==='photo'&&value.photo!=='never');
 return value.notes?{methods,notes:value.notes}:{methods};
}
export const observationLabel=({methods}:MethodObservation)=>methods.map(m=>observationLabels[m]).join('、')||'未选择';
export function observeNeedsVision(observe:SavedObservation,mainVision:boolean,hasVisionHelper:boolean){
 return !mainVision&&!hasVisionHelper&&methodObservation(observe).methods.some(m=>m==='photo'||m==='video');
}

type StoredSetup=Omit<AutoDebugSetup,'observe'>&{observe:SavedObservation;config?:{observe?:MethodObservation}};
function storedObservation(setup:StoredSetup){
 return typeof setup.observe==='string'?setup.config?.observe??setup.observe:setup.observe;
}
export function setupObservation(setup:StoredSetup){
 return methodObservation(storedObservation(setup));
}
export function taskObservation(chat:Chat,record:ObserveRecord|undefined=chat.debugRecord){
 const plan=record?.plan,confirmed=plan?.observe??plan?.config.observe;
 return confirmed?methodObservation(confirmed):setupObservation(chat.ext!.autodebug!);
}
type ObservedRound=ObserveRecord['rounds'][number]&{inputs?:Record<string,unknown>;probe?:{values?:unknown[]}};
export function hasVerifiedRound(chat:Chat){
 const setup=chat.ext?.autodebug,record:ObserveRecord|undefined=chat.debugRecord;
 if(setup?.mode!=='semi'||!record)return false;
 const observe=record.plan?.observe??record.plan?.config.observe??storedObservation(setup);
 // 旧版串口方案只用串口作证。多选方案的证据须来自同一次成功的编译和烧录。
 const methods=typeof observe==='object'&&'methods' in observe?observe.methods:['serial'] as const;
 return methods.length>0&&record.rounds.some((r:ObservedRound)=>r.build?.ok&&r.flash?.ok&&methods.every(method=>{
  switch(method){
   case 'serial':return !!r.serial?.trim();
   case 'video':return r.photos?.some(p=>/^data:video\/|\.(?:mp4|mov|webm)(?:$|[?#])/i.test(p));
   case 'photo':return r.photos?.some(p=>/^data:image\/|\.(?:png|jpe?g|webp)(?:$|[?#])/i.test(p));
   case 'probe':return !!r.probe?.values?.length;
   case 'confirm':return !!(Object.keys(r.inputs??{}).length||(!r.photos?.length&&r.observation?.trim())||
    r.criteria?.some(v=>typeof v==='boolean')||record.criteria?.some(c=>c.round===r.n&&c.status!=='untested'&&c.evidence?.trim()));
  }
 }));
}
export function withObservation(setup:Omit<StoredSetup,'observe'>,observe:MethodObservation):AutoDebugSetup{
 // 新会话直接保存多选方案。已有旧版备份时同步它，以便旧客户端也能读回同一选择。
 return {...setup,...(setup.config?.observe&&{config:{...setup.config,observe}}),observe} as unknown as AutoDebugSetup;
}
export function restoreTaskObservation(setup:StoredSetup){
 if(typeof setup.observe==='string'&&setup.config?.observe)return withObservation(setup,setupObservation(setup));
}
/** 全自动时是否满足开跑条件：有会动的设备必须勾「设备已固定」 */
export function fullAutoReady({block,moving,fixed}:{block:string;moving:boolean;fixed:boolean}){return !block&&(!moving||fixed);}

/** 编译、部署目标或串口改变后，之前那一轮不能为新配置作证。只在会话里记录。 */
export function projectKey(config:ObserveConfig){
 return JSON.stringify([config.kind.trim(),config.build.trim(),config.flash.trim(),config.board||'',config.serial?.port||'',config.serial?.baud||0,...(config.listen?.length?[config.listen]:[]),...(config.observe?[methodObservation(config.observe)]:[]),...(config.probe?[config.probe]:[])]);
}
export function projectInput(config:ObserveConfig,criteria:string[]):ObserveConfig{
 const {verified:_verified,moving:_moving,...saved}=config;
 return {...saved,kind:saved.kind.trim(),build:saved.build.trim(),flash:saved.flash.trim(),humanSteps:saved.humanSteps?.map(s=>s.trim()).filter(Boolean),criteria};
}

export const statusText={pass:'通过',fail:'未通过',untested:'待测'};
// 实时串口随会话保存，完整实验采样由采集器写在工作区。
export const SERIAL_HISTORY_LIMIT=2000;

export function reportCriteria(chat:Chat,record:ObserveRecord|undefined=chat.debugRecord):ReportCriterion[]{
 if(record?.criteria?.length)return record.criteria;
 const rounds=[...(record?.rounds||[])].reverse();
 const texts=record?.plan?.config.criteria??chat.ext?.autodebug?.criteria??[];
 return texts.map((text,i)=>{
  const round=rounds.find(r=>typeof r.criteria?.[i]==='boolean');
  return {id:'legacy-'+i,text,how:'',status:round?(round.criteria![i]?'pass':'fail'):'untested',round:round?.n};
 });
}

export function serialKind(port:ReportPort){
 if(port.kind)return port.kind;
 if(/蓝牙|bluetooth/i.test(port.label))return 'bluetooth';
 if(/ST-?Link|J-?Link|DAPLink/i.test(port.label))return 'probe-vcp';
 if(/CH34|CP210|FTDI|PL2303|USB.*串口/i.test(port.label))return 'usb-serial';
 return 'other';
}
export function recommendedObservation(goal:string,config:ObserveConfig,notes:string[]=[]):ObserveRecommendation{
 const text=[goal,config.kind,config.board,...(config.criteria||[]),...notes].join('。');
 const motion=/小车|舵机|电机|转动|运动|抖动|灯效|灯带|流水灯|闪烁|闪灯|呼吸灯|servo|motor|blink/i.test(text);
 const image=/拍照|屏幕|显示|颜色|亮灭|指示灯|OLED|LCD|LED\b/i.test(text);
 const mismatch=/现象不对|不符合预期|异常|不正常|不亮|不动|不转|错误|读变量|调试器读|抖动/.test(text.replace(/(?:无|没有|未见)(?:异常|错误)/g,''));
 // 枚举到 COM 口或识别出波特率都不能说明固件真的有日志。
 const output=text.split(/[。；，,;\n]/).some(part=>!/无串口|(?:没有|没|无|不)(?:启用|开启|使用|接|用)?串口|(?:串口|UART).{0,4}(?:没有|无|未|不)(?:打印|输出|日志)/i.test(part)&&
  /(?:串口|UART).{0,8}(?:打印|输出|日志|上报)|(?:打印|输出|日志).{0,6}(?:串口|UART)|Serial\.print(?:ln)?\s*\(/i.test(part));
 const methods:ObserveMethod[]=motion?['video','confirm']:image?['photo','confirm']:output&&!mismatch?[]:['confirm'];
 if(mismatch)methods.push('probe');
 if(output)methods.push('serial');
 const why=motion?'录像能看清动作和节奏，请你确认实际表现':image?'照片能留下画面，便于你核对显示效果':methods.includes('confirm')?'请你核对实物表现或填入测量值':'用已有的串口打印核对读数';
 return {methods,reason:why+(mismatch?'，读变量可帮助定位异常':'')+(output&&methods.length>1?'，已有的串口打印也可作对照':'')+'。'};
}
export function validRecommendation(value:unknown):value is ObserveRecommendation{
 if(!value||typeof value!=='object'||!('methods' in value)||!('reason' in value))return false;
 return Array.isArray(value.methods)&&value.methods.every(m=>observeMethods.includes(m))&&typeof value.reason==='string'&&!!value.reason.trim();
}
export function observationConfig(config:ObserveConfig,observe:MethodObservation):ObserveConfig{
 return {...config,...(observe.methods.includes('serial')&&!config.serial?{serial:{baud:115200}}:{}),observe};
}

export function debugFirstPrompt(setup:Pick<AutoDebugSetup,'goal'|'fromIdea'|'observe'>,hasFiles:boolean){
 const parts=[setup.goal];
 if(setup.fromIdea)parts.push('从需求开始。请先确认硬件，提出工具链、接线表、分步计划和成功标准，等我确认后再建工程。');
 if(hasFiles)parts.push('从文件里拆出逐条可判定的成功标准，注明出处页码。图片注明文件名，表格注明工作表；无法定位的页码请标明待核实。');
 parts.push('本任务选择的观察方式：'+observationLabel(methodObservation(setup.observe))+'。请用 project_propose 提交工程配置、成功标准和观察方案，等我在方案卡上确认。');
 return parts.join('\n');
}

export const envState=(item:{state?:'ok'|'fail'|'later';ok:boolean})=>item.state??(item.ok?'ok':'fail');
export function withoutHumanStep(config:ObserveConfig,index:number):ObserveConfig{
 return {...config,humanSteps:(config.humanSteps||[]).filter((_,i)=>i!==index)};
}

export function planSummary({config,observe}:NonNullable<ObserveRecord['plan']>):[string,string][]{
 const rows:[string,string][]=[['编译',config.build],['烧录',config.flash]];
 const selected=observe??config.observe,plan=selected&&methodObservation(selected);
 if(!plan||plan.methods.includes('serial')){
  if(config.serial)rows.push(['主串口',(config.serial.port||'自动选择')+' · '+config.serial.baud]);
  for(const p of config.listen??(selected&&typeof selected==='object'&&'listen' in selected?selected.listen:[]))rows.push(['监听串口',p.port+' · '+p.baud+(p.purpose?' · '+p.purpose:'')]);
 }
 if(plan){rows.push(['观察方式',observationLabel(plan)]);if(plan.notes)rows.push(['观察说明',plan.notes]);}
 return rows;
}

export function serialHighlights(serial:string){
 const lines=serial.trimEnd().split('\n');
 if(lines.length<=6)return serial.trimEnd();
 const errors=lines.flatMap((line,i)=>/error|failed|fault|timeout|warn|异常|失败|超时|报错/i.test(line)?[i]:[]);
 // 长时间采样的原文随备份带走，报告保留首尾和异常的上下文。
 const indices=new Set([0,1,lines.length-2,lines.length-1,...errors.slice(0,1),...errors.slice(-1)]);
 let previous=-1;
 return [...indices].sort((a,b)=>a-b).map(i=>{const gap=i-previous>1?'…（中间 '+(i-previous-1)+' 行）\n':'';previous=i;return gap+lines[i];}).join('\n');
}
