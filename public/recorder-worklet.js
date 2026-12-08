class StarTideRecorder extends AudioWorkletProcessor {
  constructor(){super();this.buffer=[];this.position=0;this.finished=false;this.port.onmessage=event=>{if(event.data==='flush'){this.finished=true;this.flush();this.port.postMessage({flushed:true});}};}
  flush(){if(this.buffer.length){const chunk=new Float32Array(this.buffer);this.buffer=[];this.port.postMessage(chunk,[chunk.buffer]);}}
  process(inputs,outputs){
    // 只采集，输出始终静音，避免扬声器回放录音。
    for(const output of outputs)for(const channel of output)channel.fill(0);
    const source=inputs[0]?.[0];if(!source||this.finished)return true;
    const ratio=sampleRate/16000;
    for(let i=0;i<source.length;i++){
      this.position++;
      if(this.position>=ratio){this.position-=ratio;this.buffer.push(source[i]);}
    }
    if(this.buffer.length>=2048)this.flush();
    return true;
  }
}
registerProcessor('startide-recorder',StarTideRecorder);
