import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { base64 } from '@scure/base';
import { inspectPacket } from '@/lib/ratchet-packet';

const HEADER=48, MAX=32768;
export type AudioChannel = 'message' | 'pairing';
function validLink(link:string,channel:AudioChannel) {
  if(!link || utf8ToBytes(link).length>MAX)throw Error('Audio packet too large');
  const url=new URL(link);
  if(url.protocol!=='cryptlink:' || url.hostname!=='message' || url.username || url.password || url.port || url.hash)throw Error('Invalid audio packet');
  const packet=url.searchParams.get('packet');
  if(!packet)throw Error('Invalid audio packet');
  const kind=inspectPacket(packet).kind;
  if(channel==='message' ? kind!=='message' : !['offer','answer'].includes(kind))throw Error('Wrong audio channel');
}
export function audioFrames(link:string,channel:AudioChannel,capacity:number):string[] {
  validLink(link,channel);
  if(!Number.isInteger(capacity)||capacity<HEADER+64||capacity>8192)throw Error('Unsupported audio codec');
  const data=utf8ToBytes(link), hash=sha256(data), chunk=capacity-HEADER, count=Math.ceil(data.length/chunk);
  return Array.from({length:count},(_,index)=>{
    const out=new Uint8Array(capacity), v=new DataView(out.buffer), part=data.subarray(index*chunk,(index+1)*chunk);
    out.set([81,89,65,49,channel==='message'?1:2,0]);
    v.setUint16(6,index);v.setUint16(8,count);v.setUint16(10,part.length);v.setUint32(12,data.length);
    out.set(hash,16);out.set(part,HEADER);return base64.encode(out);
  });
}
/** Framing/hash verify completeness only; identity/authentication remains in MLS or QR verification. */
export class AudioCollector {
  private parts=new Map<number,Uint8Array>();
  private id=''; private started=0; private total=0;
  received=0; count=0; duplicates=0;
  completed:{received:number;count:number;duplicates:number}|undefined;
  constructor(readonly channel:AudioChannel,readonly capacity:number) {}
  clear(){this.parts.clear();this.id='';this.received=0;this.count=0;this.duplicates=0;this.completed=undefined;this.total=0;this.started=0;}
  accept(encoded:string,now=performance.now()):string|null {
    if(encoded.length>12000)return null;
    let data:Uint8Array;try{data=base64.decode(encoded);}catch{return null;}
    if(data.length!==this.capacity||data[0]!==81||data[1]!==89||data[2]!==65||data[3]!==49
      ||data[4] !== (this.channel==='message'?1:2)||data[5]!==0)return null;
    const v=new DataView(data.buffer,data.byteOffset,data.byteLength), chunk=this.capacity-HEADER;
    const i=v.getUint16(6), count=v.getUint16(8), len=v.getUint16(10), total=v.getUint32(12);
    if(total<1||total>MAX||count!==Math.ceil(total/chunk)||i>=count||len!==Math.min(chunk,total-i*chunk))return null;
    if(this.id && (now<this.started || now-this.started>180000))this.clear();
    const hash=bytesToHex(data.subarray(16,48));
    if(this.id && hash!==this.id)return null;
    if(!this.id){this.id=hash;this.started=now;this.count=count;this.total=total;}
    if(this.total!==total || this.count!==count)return null;
    const part=data.slice(HEADER,HEADER+len), previous=this.parts.get(i);
    if(previous && bytesToHex(previous)!==bytesToHex(part)){this.clear();return null;}
    if(previous){this.duplicates++;return null;}
    this.parts.set(i,part);this.received=this.parts.size;
    if(this.received!==this.count)return null;
    const all=new Uint8Array(total);for(let n=0;n<count;n++)all.set(this.parts.get(n)!,n*chunk);
    if(bytesToHex(sha256(all))!==this.id){this.clear();return null;}
    const text=new TextDecoder('utf-8',{fatal:true}).decode(all);
    const completed={received:this.received,count:this.count,duplicates:this.duplicates};
    this.clear();validLink(text,this.channel);this.completed=completed;return text;
  }
}
