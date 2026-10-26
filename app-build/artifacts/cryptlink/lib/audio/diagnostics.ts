import type {AudioGeometry,AudioProfileId} from './profiles';
export interface AudioRun {
  profile:AudioProfileId; direction:'send'|'receive'; status:'running'|'stopped'|'complete';
  elapsed:number; count:number; received:number; duplicates:number; geometry?:AudioGeometry;
}
// Session-local, payload-free metrics survive the receive component closing.
// No ciphertext, contact IDs, microphone data or message content is retained.
const last:Partial<Record<AudioRun['direction'],AudioRun>>={};
export function lastAudioRun(direction:AudioRun['direction']) {return last[direction];}
export function rememberAudioRun(run:AudioRun) {last[run.direction]={...run};}
