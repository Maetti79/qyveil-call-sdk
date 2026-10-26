import makeCodec from './codec.mjs?profiles=2';
const ready=makeCodec();
let generation=0, busy=false, profile=0;
self.onmessage=async({data})=>{
  const epoch=generation;
  if(data.type==='stop'){generation++;return;}
  if(busy)return;
  busy=true;
  let input=0,output=0;
  try{
    const m=await ready;if(epoch!==generation)return;
    if(data.type==='init'){
      if(!Number.isInteger(data.profile)||data.profile<0||data.profile>2)throw Error('profile');
      profile=data.profile;
    }
    const capacity=m._qaudio_profile_capacity(profile),samples=m._qaudio_profile_samples(profile);
    if(capacity<112||samples<4800)throw Error('profile');
    if(data.type==='init'){postMessage({type:'ready',capacity,samples,low:m._qaudio_profile_low(profile),high:m._qaudio_profile_high(profile)});return;}
    if(data.type==='encode'){
      if(!Array.isArray(data.frames)||!data.frames.length||data.frames.length>128)throw Error('frames');
      // One loop, bounded to less than two minutes; never an unbounded PCM queue.
      const gap=12000,pcm=new Float32Array(data.frames.length*(samples+gap));
      if(pcm.length>48000*120)throw Error('size');
      input=m._malloc(capacity);output=m._malloc(samples*4);
      if(!input||!output)throw Error('memory');
      for(let n=0;n<data.frames.length;n++){
        const bytes=Uint8Array.from(atob(data.frames[n]),c=>c.charCodeAt(0));
        if(bytes.length!==capacity)throw Error('frame');
        m.HEAPU8.set(bytes,input);
        if(m._qaudio_profile_encode(profile,input,capacity,output,samples)!==samples)throw Error('encode');
        pcm.set(m.HEAPF32.subarray(output/4,output/4+samples),n*(samples+gap));
      }
      postMessage({type:'encoded',pcm},[pcm.buffer]);
    }else if(data.type==='decode'){
      const pcm=data.pcm;
      if(!(pcm instanceof Float32Array)||pcm.length<samples||pcm.length>samples*3)throw Error('capture');
      input=m._malloc(pcm.byteLength);output=m._malloc(capacity);if(!input||!output)throw Error('memory');
      m.HEAPF32.set(pcm,input/4);
      const n=m._qaudio_profile_decode(profile,input,pcm.length,output,capacity);
      if(n===capacity)postMessage({type:'frame',frame:btoa(String.fromCharCode(...m.HEAPU8.subarray(output,output+capacity)))});
      postMessage({type:'decoded'});
    }
  }catch{postMessage({type:'error'});}
  finally{const m=await ready;if(input)m._free(input);if(output)m._free(output);busy=false;}
};
