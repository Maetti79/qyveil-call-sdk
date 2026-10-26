class QyveilCapture extends AudioWorkletProcessor {
  constructor(){super();this.buffer=new Float32Array(4096);this.offset=0;}
  process(inputs,outputs){
    const input=inputs[0]?.[0];
    // Output remains silent; never feed microphone audio back to the speakers.
    if(input)for(const x of input){
      this.buffer[this.offset++]=x;
      if(this.offset===4096){this.port.postMessage(this.buffer,[this.buffer.buffer]);this.buffer=new Float32Array(4096);this.offset=0;}
    }
    return true;
  }
registerProcessor('qyveil-capture',QyveilCapture);
