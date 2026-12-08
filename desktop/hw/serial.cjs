const fs = require('node:fs/promises');
const {constants} = require('node:fs');
const {StringDecoder} = require('node:string_decoder');
const {EventEmitter, once} = require('node:events');
const {until} = require('./control.cjs');
const {portName} = require('./plan.cjs');
const {createInterface} = require('node:readline');
const {spawn} = require('node:child_process');
const {windows, startPowerShell, run} = require('./process.cjs');

// COM 口只在这个常驻进程中打开。接收线程只传原始字节，半个汉字或半行都由两端共用的解码器拼接。
const PORT_SCRIPT = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
Add-Type -TypeDefinition @'
using System;
using System.IO.Ports;
using System.Threading;
public static class PortReader {
 public static Thread Start(SerialPort port) {
  var thread=new Thread(() => {
   var bytes=new byte[8192];
   try {
    while(port.IsOpen) {
     try { int n=port.Read(bytes,0,bytes.Length); if(n>0) Console.WriteLine("D "+Convert.ToBase64String(bytes,0,n)); }
     catch(TimeoutException) {}
    }
   } catch(Exception ex) { Console.WriteLine("E "+ex.Message); }
  });
  thread.IsBackground=true; thread.Start(); return thread;
 }
}
'@
$p=New-Object System.IO.Ports.SerialPort($env:STARTIDE_PORT,[int]$env:STARTIDE_BAUD)
$p.ReadTimeout=100
$p.WriteTimeout=3000
try {
 $p.Open()
 $reader=[PortReader]::Start($p)
 [Console]::WriteLine("READY")
 while($null -ne ($line=[Console]::ReadLine())) {
  if ($env:STARTIDE_LISTEN -eq "1") { throw "此串口仅供监听。" }
  $bytes=[Convert]::FromBase64String($line)
  $p.Write($bytes,0,$bytes.Length)
  [Console]::WriteLine("OK")
 }
} finally { $p.Dispose() }
`;
async function windowsPort(port, baud, onData, onLost, launch=spawn, readOnly=false) {
  port=portName(port);
  if (!/^COM[1-9]\d*$/i.test(port)) throw new Error('请选择有效的 COM 串口。');
  const child=startPowerShell(PORT_SCRIPT,{...process.env,STARTIDE_PORT:port,STARTIDE_BAUD:String(baud),STARTIDE_LISTEN:readOnly?'1':'0'},launch);
  const ready=Promise.withResolvers(), closed=Promise.withResolvers(), writes=[];
  let closing=false, stderr='';
  const fail=error => { ready.reject(error); for (const w of writes.splice(0)) w.reject(error); if (!closing) onLost(error); };
  child.stderr.setEncoding('utf8').on('data',chunk=>{stderr=(stderr+chunk).slice(-2000);});
  createInterface({input:child.stdout}).on('line',line=>{
    if (line === 'READY') ready.resolve();
    else if (line === 'OK') writes.shift()?.resolve();
    else if (line.startsWith('D ')) onData(Buffer.from(line.slice(2),'base64'));
    else if (line.startsWith('E ') && !closing) { fail(new Error(line.slice(2))); child.kill(); }
  });
  child.stdin.on('error',fail);
  child.once('error',fail);
  child.once('close',()=>{fail(new Error(stderr.trim() || '串口进程已退出。')); closed.resolve();});
  try { await ready.promise; } catch (error) { child.kill(); throw error; }
  return {
    write(bytes) { const done=Promise.withResolvers(); writes.push(done); child.stdin.write(bytes.toString('base64')+'\n'); return done.promise; },
    async close() { closing=true; child.stdin.end(); await closed.promise; },
  };
}
async function linuxPort(port, baud, onData, onLost, launch, readOnly=false) {
  const real=await fs.realpath(port);
  if (!/^\/dev\/(?:pts\/\d+|tty(?:USB|ACM|S|AMA|THS)\d+|rfcomm\d+)$/.test(real) || !(await fs.stat(real)).isCharacterDevice()) throw new Error('只能打开串口字符设备。');
  const handle=await fs.open(real,(readOnly?constants.O_RDONLY:constants.O_RDWR)|constants.O_NOCTTY|constants.O_NONBLOCK);
  try {
    const mode=await run('stty',['-F',real,String(baud),'raw','-echo']);
    if (!mode.ok) throw new Error(mode.output.trim() || '设置串口波特率失败。');
  } catch (error) { await handle.close(); throw error; }
  const buf=Buffer.alloc(32768);
  let timer, closing=false, pending;
  const poll=async()=>{
    try {
      const {bytesRead}=await handle.read(buf,0,buf.length,null);
      if (!bytesRead) throw new Error('串口已断开。');
      onData(buf.subarray(0,bytesRead));
    } catch (error) {
      if (error.code !== 'EAGAIN' && error.code !== 'EWOULDBLOCK') { if (!closing) onLost(error); return; }
    }
    if (!closing) { timer=setTimeout(()=>{pending=poll();},8); timer.unref(); }
  };
  pending=poll();
  return {
    async write(bytes) {
      let offset=0;
      while (offset < bytes.length) {
        try { const {bytesWritten}=await handle.write(bytes,offset,bytes.length-offset,null); if (!bytesWritten) throw new Error('串口写入没有进展。'); offset+=bytesWritten; }
        catch (error) {
          if (error.code !== 'EAGAIN') throw error;
          await new Promise(resolve=>setTimeout(resolve,10));
          if (closing) throw new Error('串口已关闭。');
        }
      }
    },
    async close() { closing=true; clearTimeout(timer); await pending; await handle.close(); },
  };
}
const openPort = windows ? windowsPort : linuxPort;
class Serial extends EventEmitter {
  constructor(onLost, open = openPort, readOnly=false) {
    super();
    this.openPort=open; this.readOnly=readOnly; this.byteCount=0;
    this.onLost=onLost;
    this.ring=new Array(2048);
    this.sequence=0; this.firstSeq=1; this.lastRead=0; this.lastFlash=0;
  }
  async open(port, baud) {
    port=portName(port);
    if (typeof port !== 'string' || !port || !Number.isInteger(baud) || baud <= 0 || baud > 4000000) throw new Error('请指定有效的串口和波特率。');
    if (this.handle && !this.lost && this.settings.port === port && this.settings.baud === baud) return;
    await this.close();
    if (this.settings && (port!==this.settings.port || baud!==this.settings.baud)) {
      // 切换设备或波特率后，点名读这个串口不能把先前设备的输出当作本次证据。
      this.firstSeq=this.sequence+1;this.markFlash();this.postFlashRead=false;this.byteCount=0;
    }
    this.settings={port,baud};
    this.lost=null;
    const decoder=new StringDecoder('utf8');
    let tail='';
    this.handle=await this.openPort(port,baud,bytes=>{
      this.byteCount+=bytes.length;
      const parts=(tail+decoder.write(bytes)).split(/\r?\n/);
      tail=parts.pop().slice(-8192);
      for (const part of parts) {
        const line={seq:++this.sequence,at:Date.now(),text:part.slice(-8192)};
        this.ring[(line.seq-1)%this.ring.length]=line;
        this.emit('line',line);
      }
    },error=>{this.lost=error; this.emit('disconnect',error); this.onLost?.(error);},undefined,this.readOnly);
  }
  markFlash() { this.lastFlash=this.sequence; this.lastRead=this.sequence; }
  async close() {
    const handle=this.handle; this.handle=null;
    if (handle) {this.emit('portClosed');await handle.close();}
  }
  async write(data) {
    if (this.readOnly) throw new Error('此串口仅供监听。');
    if (!this.handle || this.lost) throw this.lost || new Error('请先打开串口。');
    if (typeof data !== 'string' || !data || Buffer.byteLength(data)>65536) throw new Error('串口数据无效或过长。');
    await this.handle.write(Buffer.from(data.endsWith('\n') ? data : data+'\n'));
  }
  async read({since='last_read',lines=100,waitMs=350}={}, signal) {
    if (!Number.isSafeInteger(lines) || lines < 1 || waitMs!==null && (!Number.isFinite(waitMs) || waitMs < 0)) throw new Error('串口读取参数无效。');
    const cursor=since === 'last_read' ? this.lastRead : since === 'last_flash' ? this.lastFlash : 0;
    if (!this.handle && !this.sequence) throw this.lost || new Error('请先打开串口。');
    const after=since === 'last_read' || since === 'last_flash' ? -Infinity : typeof since === 'number' ? since : Date.parse(since);
    if (Number.isNaN(after)) throw new Error('since 需要时间戳、ISO 时间、last_flash 或 last_read。');
    const select=()=>{
      const found=[];
      for (let n=Math.max(this.firstSeq,this.sequence-this.ring.length+1,cursor+1);n<=this.sequence;n++) {
        const line=this.ring[(n-1)%this.ring.length]; if (line.at>=after) found.push(line);
      }
      return since === 'last_read' ? found.slice(0,lines) : found.slice(-lines);
    };
    let result=select();
    if (!result.length && this.handle && !this.lost && waitMs!==0) {
      const stop=new AbortController();
      const combined=signal ? AbortSignal.any([stop.signal,signal]) : stop.signal;
      if (waitMs!==null) void until(Date.now()+waitMs,stop.signal).then(()=>stop.abort(),()=>{});
      try { await Promise.race(['line','disconnect','portClosed'].map(event=>once(this,event,{signal:combined}))); }
      catch (error) { if (!stop.signal.aborted) throw error; }
      finally { stop.abort(); }
      result=select();
    }
    signal?.throwIfAborted();
    if (!result.length && this.lost) throw this.lost;
    this.postFlashRead=result.some(line=>line.seq>this.lastFlash && line.text.trim());
    if (result.length) this.lastRead=Math.max(this.lastRead,result.at(-1).seq);
    return result.map(({at,text})=>({at,text}));
  }
}
module.exports={Serial,openPort,windowsPort};
