const photoModes={never:'serial',ask:'serial+photo',auto:'serial+autophoto'};
const methods=['video','photo','confirm','probe','serial'];
const uses={video:'录像可以看清动作和灯效的变化。',photo:'照片可以核对显示内容和静态位置。',confirm:'请人确认现象或填写带单位的实测值。',probe:'现象与预期不符时，用已确认的调试器只读查看相关变量。',serial:'用固件的串口打印核对读数。'};
const observeReason=selected=>selected.map(m=>uses[m]).join('') || '尚未选择本轮取证的方式。';
function checkedText(value,label,empty=false) {
  if (typeof value!=='string' || (!empty && !value.trim()) || value.length>8192 || value.includes('\0')) throw new Error(label+'无效。');
  return value.trim();
}
function portName(port) {
  const com=typeof port==='string' && /^(?:\\\\\.\\)?(COM\d+)$/i.exec(port.trim());
  return com?com[1].toUpperCase():port;
}
function serialSettings(value,required=false) {
  const {port,baud}=value || {};
  if (!Number.isInteger(baud) || baud<=0 || baud>4000000 || port!==undefined && (typeof port!=='string' || /[\0\r\n]/.test(port))) throw new Error('串口配置无效。');
  const name=portName(port?.trim());
  if (required && !name) throw new Error('请选择监听串口。');
  return {...(name?{port:name}:{}),baud};
}
function cleanListen(list,primary) {
  if (!Array.isArray(list)) throw new Error('监听串口需要列成清单。');
  const seen=new Set([portName(primary)]);
  return list.map(item=>{
    const settings=serialSettings(item,true);
    if (seen.has(settings.port)) throw new Error('主串口和各监听串口必须分开。');
    seen.add(settings.port);
    return {...settings,purpose:checkedText(item.purpose ?? '','监听用途',true)};
  });
}
function legacyPhoto(value) {
  if (value?.methods!==undefined) return;
  if (value?.serial===true && typeof value.photo==='string' && Object.hasOwn(photoModes,value.photo)) return value.photo;
  const photo=Object.keys(photoModes).find(key=>photoModes[key]===(value ?? 'serial'));
  if (!photo) throw new Error('观察方式无效。');
  return photo;
}
function cleanObserve(value) {
  const photo=legacyPhoto(value);
  // 旧版的拍摄授权同时覆盖照片和视频，原来分开确认的自动拍摄权限仍按任务检查。
  const selected=photo?(photo==='never'?['serial']:['serial','photo','video']):value.methods;
  if (!Array.isArray(selected) || selected.some(method=>!methods.includes(method))) throw new Error('请选择有效的观察方式。');
  const notes=checkedText(value?.notes ?? '','观察说明',true);
  return {methods:methods.filter(m=>selected.includes(m)),...(notes?{notes}:{})};
}
function chatObserve(value) {
  const legacy=legacyPhoto(value);
  if (legacy) return photoModes[legacy];
  // 聊天入口用 serial 隐藏拍摄工具；只要授权过一种拍摄，就保留原方案供手机按种类核对。
  return value.methods.some(m=>m==='photo' || m==='video')?value:'serial';
}
const projectObserve=config=>config?.observe ?? (config?.serial || config?.listen?.length?'serial':{methods:['confirm']});
function cleanCriteria(list,legacy=false) {
  if (!Array.isArray(list)) throw new Error('成功标准需要列成清单。');
  const seen=new Set();
  return list.map((entry,i)=>{
    const item=legacy && typeof entry==='string'?{id:'S'+(i+1),text:entry,how:''}:entry;
    const id=checkedText(item?.id,'标准编号');
    if (seen.has(id)) throw new Error('成功标准编号重复：'+id);
    seen.add(id);
    return {id,text:checkedText(item.text,'成功标准'),how:checkedText(item.how,'验证方法',legacy),status:'untested'};
  });
}
module.exports={checkedText,serialSettings,portName,cleanListen,cleanObserve,chatObserve,cleanCriteria,projectObserve,legacyPhoto,photoModes,methods,observeReason};
