import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { BrowserAudio, type AudioEvent } from './browser';
import {audioProfile,checkAudioGeometry,type AudioGeometry,type AudioProfileId} from './profiles';
interface NativeAudio {
  version:number;
  capacity():Promise<number>;
  profileInfo(profile:number):Promise<AudioGeometry>;
  playProfile(frames:string[],profile:number):Promise<void>;
  listenProfile(profile:number):Promise<void>;
  play(frames:string[]):Promise<void>;
  listen():Promise<void>;
  stop():Promise<void>;
  addListener(name:'change',fn:(event:AudioEvent)=>void):{remove():void};
}
const native=Platform.OS==='ios'?requireOptionalNativeModule<NativeAudio>('QyveilAudio'):null;
export const audioAvailable=Platform.OS==='web' || native?.version===1 || native?.version===2;
export const audioProfilesAvailable=Platform.OS==='web' || native?.version===2;
let owner=0;
let interrupt:(()=>void)|undefined;
export function audioDevice(event:(e:AudioEvent)=>void) {
  interrupt?.();
  const ticket=++owner;
  if(Platform.OS==='web'){
    const device=new BrowserAudio(e=>{if(ticket===owner)event(e);});
    const stop=async()=>{if(ticket===owner){owner++;interrupt=undefined;}await device.stop();};
    interrupt=()=>{void stop();event({kind:'stopped'});};
    return {prepare:(profile:AudioProfileId=0)=>device.prepare(profile),info:()=>device.geometry,
      play:(frames:string[])=>device.play(frames),listen:()=>device.listen(),stop};
  }
  if(!native || ![1,2].includes(native.version))throw Error('New native audio build required');
  let profile:AudioProfileId=0, geometry:AudioGeometry|undefined;
  const listener=native.addListener('change',e=>{if(ticket===owner)event(e);});
  const stop=async()=>{listener.remove();if(ticket===owner){owner++;interrupt=undefined;await native.stop();}};
  interrupt=()=>{void stop();event({kind:'stopped'});};
  return {
    prepare:async(id:AudioProfileId=0)=>{
      audioProfile(id);
      if(ticket!==owner)throw Error('stopped');
      if(native.version===1 && id!==0)throw Error('New native audio build required');
      await native.stop();
      if(ticket!==owner)throw Error('stopped');
      const info=native.version===2 ? await native.profileInfo(id)
        : {capacity:await native.capacity(),samples:56832,low:600,high:10000};
      if(ticket!==owner)throw Error('stopped');
      geometry=checkAudioGeometry(id,info);profile=id;
      return geometry.capacity;
    },
    info:()=>geometry,
    play:(frames:string[])=>{if(ticket!==owner)throw Error('stopped');return native.version===2 ? native.playProfile(frames,profile) : native.play(frames);},
    listen:()=>{if(ticket!==owner)throw Error('stopped');return native.version===2 ? native.listenProfile(profile) : native.listen();},
    stop,
  };
}
