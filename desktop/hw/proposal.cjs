const crypto = require('node:crypto');
const {cleanConfig,saveProject,fingerprint} = require('./project.cjs');
const {checkedText,cleanCriteria,cleanObserve,cleanListen,methods,observeReason} = require('./plan.cjs');
const {adapters} = require('./probe.cjs');

const str={type:'string'},strings={type:'array',items:str};
const channel={type:'object',properties:{port:str,baud:{type:'integer',minimum:1},purpose:str},required:['port','baud','purpose'],additionalProperties:false};
const listen={type:'array',items:channel};
const observe={type:'object',properties:{methods:{type:'array',items:{enum:methods},uniqueItems:true},notes:str},required:['methods'],additionalProperties:false};
const probe={type:'object',properties:{tool:{enum:Object.keys(adapters)},elf:str},required:['tool'],additionalProperties:false};
const config={type:'object',properties:{kind:str,board:str,build:str,flash:str,observe,probe,serial:{type:'object',properties:{port:str,baud:{type:'integer',minimum:1}},required:['baud']},listen,humanSteps:{...strings,description:'只写每次烧录都必须有人动手才能完成的操作，例如按住 BOOT 再按 RST、断电再上电。一次性的接线和上电检查、拍照、确认现象都不要写在这里：拍照和确认属于观察方式，写进去会让项目永远不能全自动。'},dangerous:strings,criteria:strings,experimentMaxSeconds:{type:['number','null']}},required:['kind','build','flash'],additionalProperties:false};
const criteria={type:'array',items:{type:'object',properties:{id:str,text:str,how:str},required:['id','text','how'],additionalProperties:false}};
const proposalSchema={config,criteria,observe:{...observe,properties:{...observe.properties,reason:str}}};
function proposalData(input,previous={}) {
  const config=cleanConfig(input.config ?? previous.config);
  const criteria=cleanCriteria(input.criteria ?? previous.criteria);
  const offered=input.observe ?? input.config?.observe ?? previous.observe ?? config.observe;
  let observe=cleanObserve(offered);
  const offeredMethods=JSON.stringify(observe.methods);
  // 推荐理由与人的备注分别保留。界面可以直接把推荐结果放进方案卡，只在明确编辑时替换备注。
  if (input.observe?.methods && input.observe.notes===undefined && config.observe?.notes &&
      JSON.stringify(config.observe.methods)===JSON.stringify(observe.methods)) observe.notes=config.observe.notes;
  if (input.observe && input.config?.observe && JSON.stringify(observe)!==JSON.stringify(config.observe)) {
    const original=JSON.stringify(previous.config?.observe);
    if (original===JSON.stringify(observe)) observe=config.observe;
    else if (original!==JSON.stringify(config.observe)) throw new Error('项目配置和观察方案中的观察方式不一致。');
  }
  // 编辑配置卡或观察卡都能改变监听口，两处同时填写时必须指向同一组设备。
  if (input.observe?.listen!==undefined) {
    const next=cleanListen(input.observe.listen,config.serial?.port);
    const original=JSON.stringify(previous.config?.listen || []);
    if (input.config?.listen===undefined || original===JSON.stringify(config.listen)) config.listen=next;
    else if (JSON.stringify(next)!==JSON.stringify(config.listen) && (!previous.config || original!==JSON.stringify(next))) throw new Error('项目配置和观察方案中的监听串口不一致。');
  }
  config.observe=observe;
  config.criteria=criteria.map(c=>c.text);
  const selectedMethods=JSON.stringify(observe.methods),sameAsPrevious=selectedMethods===JSON.stringify(previous.observe?.methods);
  const offeredReason=offeredMethods===selectedMethods && (sameAsPrevious || offered?.reason!==previous.observe?.reason)?offered?.reason:undefined;
  const previousReason=sameAsPrevious?previous.observe?.reason:undefined;
  const reason=checkedText(offeredReason ?? previousReason ?? observe.notes ?? observeReason(observe.methods),'观察理由');
  return {config:cleanConfig(config),criteria:criteria.map(({id,text,how})=>({id,text,how})),observe:{...observe,reason}};
}
async function propose(task,args,signal) {
  if (task.options.mode==='full' || task.context.mode==='readonly') throw new Error('请在半自动任务中确认工程方案。');
  if (task.closing) throw new Error('调试任务正在结束。');
  if (task.proposal || task.proposalSaving) throw new Error('上一份方案还在等待确认。');
  const data=proposalData(args,{observe:task.observe});
  const gate=Promise.withResolvers(),proposalId=crypto.randomUUID();
  const pending={proposalId,data,gate,cancel:()=>{
    if (task.proposal===pending) task.proposal=null;
    gate.resolve({accepted:false});
  }};
  task.proposal=pending;
  signal.addEventListener('abort',pending.cancel,{once:true});
  try {
    signal.throwIfAborted();task.event('proposal',{proposalId,...data});
    const result=await gate.promise;signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener('abort',pending.cancel);
    if (task.proposal===pending) task.proposal=null;
  }
}
async function answerProposal(task,input,closePorts,scanDevices) {
  const pending=task?.proposal;
  if (!pending || pending.proposalId!==input.proposalId || task.closing || task.proposalSaving) throw new Error('这份方案已失效，请查看当前待确认的方案。');
  if (typeof input.accept!=='boolean') throw new Error('请确认是否采用这份方案。');
  if (!input.accept) {pending.cancel();return {};}
  const {config,criteria,observe}=proposalData(input,pending.data);
  const key=fingerprint(config);
  const checkActive=()=>{
    if (task.closing || task.proposal!==pending) throw new Error('方案确认已取消。');
  };
  const save=async()=>{
    checkActive();
    const changed=task.initialKey!==key;
    if (changed) await closePorts();
    await saveProject({...task.deps,scanDevices},task.workspace,config,{taskId:task.id,criteria:cleanCriteria(criteria),observe},checkActive);
    const record=(await task.deps.vault.read('hw-projects',{}))[task.workspace.id];
    checkActive();
    if (record?.key!==key) throw new Error('项目配置刚被修改，请重新确认。');
    if (changed) {task.build=null;task.verifying=false;task.verifiedPort=undefined;}
    task.useProject(config,record);
    task.criteria=task.savedPlan(record).criteria;task.setObservation(observe);
    task.proposal=null;
    pending.gate.resolve({accepted:true,config,criteria:task.criteria,observe});
    task.event('criteria',{criteria:task.criteria});
  };
  // 取消会立即撤下确认卡，但已进入的写盘事务仍须由任务收尾等待。
  task.proposalSaving=Promise.resolve().then(save);
  try {await task.proposalSaving;return {};}
  finally {task.proposalSaving=null;}
}
module.exports={proposalSchema,propose,answerProposal};
