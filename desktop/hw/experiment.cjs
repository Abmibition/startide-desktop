const fs = require('node:fs');
const {finished} = require('node:stream/promises');
const {until} = require('./control.cjs');
const {analyze} = require('./analysis.cjs');
const {payload} = require('./task.cjs');
const {stopsOnly,checkParameters} = require('./policy.cjs');
const {legacyPhoto} = require('./plan.cjs');

function commands(value) {
  if (value === undefined) return [];
  const list=Array.isArray(value)?value:[value];
  if (list.some(data=>typeof data!=='string' || !data.trim() || Buffer.byteLength(data)>65536)) throw new Error('实验命令需要是串口文本。');
  return list;
}
function capturePlan(value) {
  if (typeof value==='string') value=value.split('+');
  const plan=Array.isArray(value)?Object.fromEntries(value.map(k=>[k,true])):value;
  if (!plan || typeof plan!=='object' || Object.keys(plan).some(key=>!['serial','photo','video'].includes(key)) || !['serial','photo','video'].some(key=>plan[key])) throw new Error('请指定实验采集项 serial、photo 或 video。');
  return plan;
}
async function experiment(task,args,ctx,capturePhone) {
  const {signal}=ctx, plan=capturePlan(args.capture);
  const change=commands(args.change), stimulus=commands(args.stimulus);
  checkParameters([...change,...stimulus],task.limits);
  if (typeof args.seconds!=='number' || !Number.isFinite(args.seconds) || args.seconds<=0) throw new Error('请指定本次实验的采样秒数。');
  // 单次实验时长默认最多 10 分钟，项目配置 experimentMaxSeconds 可改，设成 null 表示不限；更长的观察分成几次做
  const maxSeconds=task.config?.experimentMaxSeconds===undefined?600:task.config.experimentMaxSeconds;
  if (maxSeconds!==null && args.seconds>maxSeconds) throw new Error('单次实验最多 '+maxSeconds+' 秒（项目配置 experimentMaxSeconds），请分几次做。');
  const serial=change.length || stimulus.length || plan.serial;
  if (serial && !task.observe.methods.includes('serial')) throw new Error('本任务未选择串口，不能通过串口采集或发送命令。');
  if (serial && !task.serial.handle) throw new Error('请先打开串口。');
  const full=task.options.mode==='full',legacy=legacyPhoto(task.context.hwObserve);
  const auto=task.autoCapture && (!legacy || task.options.observe==='serial+autophoto');
  for (const kind of ['photo','video']) if (plan[kind] && (!task.observe.methods.includes(kind) ||
      legacy && task.options.observe==='serial' || full && !auto)) throw new Error('本任务没有授权这项拍摄。');
  const drive=!stopsOnly([...change,...stimulus]);
  if (drive && task.options.mode==='full' && !task.options.fixedDevice) throw new Error('全自动驱动前必须确认设备已固定。');
  const raw=await task.asset('.jsonl');
  const sink=fs.createWriteStream(raw.file,{flags:'wx',mode:0o600});
  const stopping=new AbortController(), captureSignal=AbortSignal.any([signal,stopping.signal]);
  const finish=finished(sink); finish.catch(error=>stopping.abort(error));
  const put=entry=>{
    if (sink.destroyed) return;
    if (sink.writableLength>4*1024*1024) {stopping.abort(new Error('磁盘写入跟不上串口，已停止采集。'));return;}
    sink.write(JSON.stringify(entry)+'\n');
  };
  const onLine=({at,text})=>put({at,text});
  const onLost=error=>stopping.abort(error);
  const media=[],warnings=[],observations=[],experimentRound=task.current || null;
  let driving=false, interrupted='';
  // 按暂停：立刻结束采样、停负载，已采到的数据照常保存和分析，然后在工具边界暂停
  const pause=ctx.context?.pauseSignal;
  try {
    signal.throwIfAborted();
    if (plan.serial) {task.serial.on('line',onLine);task.serial.on('disconnect',onLost);}
    try {
      driving=drive;
      for (const data of change) {captureSignal.throwIfAborted();await task.serial.write(data);}
      for (const kind of ['photo','video']) if (plan[kind]) {
        const spec=typeof plan[kind]==='object'?plan[kind]:{};
        const round=task.evidenceRound();
        const request={kind,request:spec.request || '请记录这次实验的现象',...(kind==='video'?{seconds:Math.min(60,args.seconds)}:{}),...(spec.fps?{fps:spec.fps}:{}),...(spec.question?{question:spec.question}:{}),mode:full && auto?'auto':'manual'};
        const pending=capturePhone(request,{...ctx,signal:captureSignal}).then(async result=>{
          const data=payload(result);
          if (result.isError) throw new Error(result.content?.find(part=>part.type==='text')?.text || '手机未完成实验拍摄。');
          if (data.status && data.status!=='done') throw new Error('手机未完成实验拍摄。');
          const extension=kind==='video'?/\.(?:mp4|mov|webm)$/i:/\.(?:png|jpe?g|webp)$/i;
          const refs=[data.files,data.photos].filter(Array.isArray).flat();
          const mime=kind==='video'?'video/':'image/';
          // 手机已识别的媒体类型优先，只有旧版的纯路径才用扩展名判断。核对通过后再挂到本轮。
          const matches=refs.some(f=>{
            const name=typeof f==='string'?f:f?.path || f?.uri;
            return name && (f.mime?f.mime.startsWith(mime):extension.test(name));
          });
          if (!matches && (refs.length || kind!=='photo' || !result.content?.some(p=>p.type==='image' && p.data))) throw new Error('手机没有交回所选类型的拍摄文件。');
          const files=await task.recordMedia(result,experimentRound);
          if (!files.length) throw new Error('手机没有交回可保存的拍摄文件。');
          const observation={kind,files,answer:data.answer || data.note || ''};
          observations.push(observation);
          put({at:Date.now(),...observation,media:await task.sampleMedia(result,files)});
          await task.verify(kind,round);
          return files;
        }).catch(error=>{
          if (!plan.serial || captureSignal.aborted) throw error;
          const detail='手机采集未完成，继续记录串口：'+error.message;
          warnings.push(detail);put({at:Date.now(),kind,detail});return [];
        });
        pending.catch(error=>stopping.abort(error)); media.push(pending);
      }
      for (const data of stimulus) {captureSignal.throwIfAborted();await task.serial.write(data);}
      try { await until(Date.now()+args.seconds*1000,pause?AbortSignal.any([captureSignal,pause]):captureSignal); }
      catch (error) { if (captureSignal.aborted || !pause?.aborted) throw error; interrupted='用户暂停，实验提前结束'; }
    } finally {
      // 在分析、等手机或处理取消之前先停负载，固件侧仍需独立的限速、堵转和超时保护。
      task.serial.off('line',onLine);task.serial.off('disconnect',onLost);
      if (driving) await task.serial.write('STOP');
    }
    const photos=(await Promise.all(media)).flat();
    sink.end(); await finish;
    // 单独拍摄时没有阶跃曲线，只在用户选择串口或提出分析要求时才启动数值分析。
    const analysis=args.analysis || plan.serial?await analyze(raw.file,args.analysis,signal,task.root):{};
    const report=await task.asset('-experiment.json');
    if (interrupted) warnings.push(interrupted);
    await fs.promises.writeFile(report.file,JSON.stringify({change,stimulus,capture:plan,seconds:args.seconds,analysis:args.analysis ?? (plan.serial?'step_response':undefined),raw:raw.relative,photos,observations,warnings,...analysis}),{flag:'wx',mode:0o600});
    if (experimentRound) { (experimentRound.experiments ||= []).push(report.relative); await task.persist(experimentRound); }
    return {raw:raw.relative,report:report.relative,photos,observations,warnings,...analysis};
  } catch (error) {
    throw new Error('实验未完成（原始数据 '+raw.relative+'）：'+(captureSignal.reason?.message || error.message),{cause:error});
  } finally {
    stopping.abort(); await Promise.allSettled(media);
    if (!sink.writableEnded) sink.end();
    await finish;
  }
}
module.exports={experiment,commands};
