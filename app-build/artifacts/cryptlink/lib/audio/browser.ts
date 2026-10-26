import {audioProfile,checkAudioGeometry,type AudioGeometry,type AudioProfileId} from './profiles';
export interface AudioEvent { kind:'frame'|'error'|'stopped'|'playing'; frame?:string }
/** Foreground only. DSP runs in a worker, microphone capture in an AudioWorklet. */
export class BrowserAudio {
  private worker:Worker|null=null;
  private context:AudioContext|null=null;
  private stream:MediaStream|null=null;
  private source:AudioBufferSourceNode|null=null;
  private node:AudioWorkletNode|null=null;
  private generation=0;
  capacity=0;
  geometry:AudioGeometry|undefined;
  private samples=0;
  private decoding=false;
  private ring=new Float32Array(0);
  private sinceDecode=0;
  constructor(private event:(e:AudioEvent)=>void) {}
  private base(){return new URL(`${(process.env.EXPO_BASE_URL||'').replace(/\/$/,'')}/audio-codec/`,window.location.origin);}
  async prepare(profile:AudioProfileId=0){
    audioProfile(profile);
    const stopping=this.stop(),epoch=this.generation;
    await stopping;
    if(epoch!==this.generation)throw Error('stopped');
    const context=new AudioContext({sampleRate:48000});this.context=context;
    await context.resume();if(epoch!==this.generation)throw Error('stopped');
    if(context.sampleRate!==48000)throw Error('Audio route must support 48 kHz');
    // Version the Worker and its module together so a cached pre-profile codec
    // cannot be mistaken for a successful profile selection.
    const workerUrl=this.base().href+'worker.js?profiles=2';
    this.worker=new Worker(workerUrl,{type:'module'});
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Audio codec unavailable')),20000);
      this.worker!.onerror=()=>{clearTimeout(timer);reject(Error('Audio codec unavailable'));};
      this.worker!.onmessage=({data})=>{
        if(data.type==='ready'){
          clearTimeout(timer);
          try{this.geometry=checkAudioGeometry(profile,data);this.capacity=data.capacity;this.samples=data.samples;resolve();}
          catch{reject(Error('Audio profile unavailable; reload the web version'));}
        }else if(data.type==='error'){clearTimeout(timer);reject(Error('Audio codec unavailable'));}
      };
      this.worker!.postMessage({type:'init',profile});
    });
    if(epoch!==this.generation)throw Error('stopped');
    return this.capacity;
  }
  async play(frames:string[]){
    const worker=this.worker,context=this.context,epoch=this.generation;
    if(!worker||!context)throw Error('Audio not ready');
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Audio encoding timed out')),60000);
      worker.onerror=()=>{clearTimeout(timer);reject(Error('Audio encoding failed'));};
      worker.onmessage=({data})=>{
        if(epoch!==this.generation){clearTimeout(timer);reject(Error('stopped'));return;}
        if(data.type==='error'){clearTimeout(timer);reject(Error('Audio encoding failed'));}
        if(data.type==='encoded'){
          clearTimeout(timer);
          const buffer=context.createBuffer(1,data.pcm.length,48000);buffer.copyToChannel(data.pcm,0);
          this.source=context.createBufferSource();this.source.buffer=buffer;this.source.loop=true;
          this.source.connect(context.destination);this.source.start();this.event({kind:'playing'});resolve();
        }
      };
      worker.postMessage({type:'encode',frames});
    });
  }
  async listen(){
    const context=this.context,worker=this.worker,epoch=this.generation;
    if(!context||!worker)throw Error('Audio not ready');
    const stream=await navigator.mediaDevices.getUserMedia({audio:{sampleRate:48000,channelCount:1,echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
    if(epoch!==this.generation){stream.getTracks().forEach(t=>t.stop());throw Error('stopped');}
    this.stream=stream;
    await context.audioWorklet.addModule(this.base().href+'capture.js');
    if(epoch!==this.generation)throw Error('stopped');
    this.node=new AudioWorkletNode(context,'qyveil-capture');
    const input=context.createMediaStreamSource(stream);
    input.connect(this.node);this.node.connect(context.destination);
    stream.getAudioTracks().forEach(t=>{t.onended=()=>{if(epoch===this.generation){void this.stop();this.event({kind:'error'});}};});
    worker.onmessage=({data})=>{
      if(epoch!==this.generation)return;
      if(data.type==='frame')this.event({kind:'frame',frame:data.frame});
      if(data.type==='decoded')this.decoding=false;
      if(data.type==='error'){void this.stop();this.event({kind:'error'});}
    };
    worker.onerror=()=>{if(epoch===this.generation){void this.stop();this.event({kind:'error'});}};
    this.node.port.onmessage=({data}:MessageEvent<Float32Array>)=>{
      if(epoch!==this.generation)return;
      const cap=this.samples*2+12000;
      const next=new Float32Array(Math.min(cap,this.ring.length+data.length));
      const keep=Math.min(this.ring.length,next.length-data.length);
      next.set(this.ring.subarray(this.ring.length-keep));next.set(data,keep);this.ring=next;
      this.sinceDecode+=data.length;
      if(!this.decoding && this.ring.length>=this.samples+12000 && this.sinceDecode>=this.samples/2){
        this.decoding=true;this.sinceDecode=0;
        const pcm=this.ring.slice();worker.postMessage({type:'decode',pcm},[pcm.buffer]);
      }
    };
  }
  async stop(){
    this.generation++;
    this.worker?.terminate();this.worker=null;
    try{this.source?.stop();}catch{/* A failed start may leave an unstarted source. */}
    this.source?.disconnect();this.source=null;
    this.node?.disconnect();this.node=null;
    this.stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});this.stream=null;
    const context=this.context;this.context=null;
    if(context && context.state!=='closed')await context.close();
    this.ring=new Float32Array(0);this.decoding=false;this.sinceDecode=0;
  }
}
