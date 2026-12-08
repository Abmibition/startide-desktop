const fs = require('node:fs/promises');

const maxElfBytes=64*1024*1024;
const invalid=()=>new Error('ELF 文件无效或符号表不完整，请选择本次固件的 ELF 或 Keil AXF。');

function findSymbol(data,name) {
  if (data.length<16 || !data.subarray(0,4).equals(Buffer.from([0x7f,69,76,70])) ||
      ![1,2].includes(data[4]) || ![1,2].includes(data[5]) || data[6]!==1) throw invalid();
  const wide=data[4]===2, little=data[5]===1;
  const u16=p=>little?data.readUInt16LE(p):data.readUInt16BE(p);
  const u32=p=>little?data.readUInt32LE(p):data.readUInt32BE(p);
  const word=p=>wide?Number(little?data.readBigUInt64LE(p):data.readBigUInt64BE(p)):u32(p);
  const fits=(offset,length)=>Number.isSafeInteger(offset) && Number.isSafeInteger(length) && offset>=0 && length>=0 && offset<=data.length-length;
  if (data.length<(wide?64:52) || u16(16)!==2 || u32(20)!==1) throw invalid();
  const table=word(wide?40:32),stride=u16(wide?58:46);
  if (table<(wide?64:52) || stride<(wide?64:40) || !fits(table,stride)) throw invalid();
  const sections=u16(wide?60:48) || word(table+(wide?32:20));
  if (!sections || !fits(table,sections*stride)) throw invalid();
  const section=i=>{
    if (i>=sections) throw invalid();
    const p=table+i*stride;
    return {type:u32(p+4),flags:word(p+8),address:word(p+(wide?16:12)),offset:word(p+(wide?24:16)),
      size:word(p+(wide?32:20)),link:u32(p+(wide?40:24)),entry:word(p+(wide?56:36))};
  };
  const needle=Buffer.from(name+'\0');
  let found,hasSymbols=false,symbolBytes=0;
  for (let i=1;i<sections;i++) {
    const symbols=section(i);
    if (symbols.type!==2 && symbols.type!==11) continue;
    hasSymbols=true;
    const strings=section(symbols.link);
    symbolBytes+=symbols.size;
    if (symbolBytes>data.length || strings.type!==3 || !fits(strings.offset,strings.size) || !fits(symbols.offset,symbols.size) ||
        symbols.entry<(wide?24:16) || symbols.size%symbols.entry) throw invalid();
    for (let p=symbols.offset;p<symbols.offset+symbols.size;p+=symbols.entry) {
      const index=u32(p);
      if (index>=strings.size) throw invalid();
      const start=strings.offset+index;
      if (needle.length>strings.size-index || !needle.equals(data.subarray(start,start+needle.length))) continue;
      const kind=data[p+(wide?4:12)]&15,owner=u16(p+(wide?6:14));
      // 未链接的声明、函数和 TLS 偏移都不能用作运行中板子的变量地址。
      if (![0,1].includes(kind) || !owner || owner>=0xff00) continue;
      const target=section(owner),address=word(p+(wide?8:4)),size=word(p+(wide?16:8));
      if (!(target.flags&2) || ![1,8].includes(target.type) || address<target.address || address>=target.address+target.size) continue;
      if (kind===0 && (target.flags&4)) continue;
      if (target.type===1 && !fits(target.offset,target.size)) throw invalid();
      const remaining=target.size-(address-target.address);
      if (!Number.isSafeInteger(remaining) || !Number.isSafeInteger(size) || size>remaining) throw invalid();
      if (found && found.address!==address) throw new Error('ELF 中有多个同名变量，请核对后使用明确的地址。');
      const available=size || remaining;
      found={address,available:Math.min(found?.available ?? available,available),little};
    }
  }
  if (!found) throw new Error(hasSymbols?'ELF 中没有找到已定义的数据变量 '+name+'。':'ELF 没有符号表，请使用保留符号的固件或填写地址。');
  return found;
}

async function loadSymbol(file,name) {
  const handle=await fs.open(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    const stat=await handle.stat();
    if (!stat.isFile() || stat.size>maxElfBytes) throw new Error('请选择 64 MB 以内的普通 ELF 或 AXF 文件。');
    // 固件可能正在重新链接，按打开时的大小读取，不能跟着增长的文件不断分配内存。
    const data=Buffer.alloc(stat.size);
    let offset=0;
    while (offset<data.length) {
      const {bytesRead}=await handle.read(data,offset,data.length-offset,offset);
      if (!bytesRead) throw invalid();
      offset+=bytesRead;
    }
    return findSymbol(data,name);
  } finally {await handle.close();}
}
module.exports={loadSymbol,findSymbol};
