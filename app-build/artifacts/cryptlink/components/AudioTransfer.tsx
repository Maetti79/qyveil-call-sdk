import React,{useCallback,useEffect,useRef,useState} from 'react';
import {AppState,View} from 'react-native';
import {useFocusEffect} from 'expo-router';
import {Action,AppText,Notice,type Tone} from '@/components/ui';
import {audioAvailable,audioProfilesAvailable,audioDevice} from '@/lib/audio/device';
import {AudioCollector,audioFrames} from '@/lib/audio/framing';
import {audioProfiles,audioLoopSeconds,type AudioProfileId} from '@/lib/audio/profiles';
import {lastAudioRun,rememberAudioRun,type AudioRun} from '@/lib/audio/diagnostics';
import {usePairingAwake} from '@/hooks/usePairingAwake';
export function AudioTransfer({link,pairing=false,t,testID,disabled,onReceive,onSent,onPlaying,tone}:{
  link?:string;pairing?:boolean;t:(de:string,en:string)=>string;testID:string;disabled?:boolean;onReceive?:(s:string)=>void;onSent?:()=>void;onPlaying?:()=>void;tone?:Tone;
}) {
  const [state,setState]=useState<'idle'|'starting'|'playing'|'listening'>('idle'),[error,setError]=useState<'general'|'size'|null>(null);
  const [profile,setProfile]=useState<AudioProfileId>(0);
  const [run,setRun]=useState<AudioRun|undefined>(()=>lastAudioRun(link?'send':'receive'));
  const runRef=useRef<AudioRun|undefined>(undefined),started=useRef<number|null>(null);
  const device=useRef<ReturnType<typeof audioDevice>|null>(null),generation=useRef(0);
  usePairingAwake(state!=='idle');
  const stop=useCallback(()=>{
    generation.current++;const d=device.current;device.current=null;void d?.stop().catch(()=>{});
    if(started.current!==null && runRef.current){
      const summary={...runRef.current,elapsed:(performance.now()-started.current)/1000,
        status:runRef.current.status==='complete'?'complete' as const:'stopped' as const};
      runRef.current=summary;rememberAudioRun(summary);setRun(summary);
    }
    started.current=null;setState('idle');
  },[]);
  useEffect(()=>{
    if(state==='idle')return;
    const timer=setInterval(()=>{
      if(started.current!==null && runRef.current)setRun({...runRef.current,elapsed:(performance.now()-started.current)/1000});
    },500);
    return()=>clearInterval(timer);
  },[state]);
  useFocusEffect(useCallback(()=>stop,[stop]));
  useEffect(()=>{const s=AppState.addEventListener('change',v=>{if(v==='background')stop();});return()=>{s.remove();stop();};},[stop]);
  useEffect(()=>{stop();},[link,disabled,profile,stop]);
  function updateRun(values:Partial<AudioRun>){
    if(!runRef.current)return;
    runRef.current={...runRef.current,...values,elapsed:started.current===null?0:(performance.now()-started.current)/1000};
    setRun(runRef.current);
  }
  const decimal=(v:number)=>t(v.toFixed(1).replace('.',','),v.toFixed(1));
  const band=(id:AudioProfileId)=>t(audioProfiles[id].band.replace('.',','),audioProfiles[id].band);
  async function start(){
    stop();const epoch=generation.current;setError(null);setState('starting');
    started.current=performance.now();
    runRef.current={profile,direction:link?'send':'receive',status:'running',elapsed:0,count:0,received:0,duplicates:0};
    setRun(runRef.current);
    let collector:AudioCollector;
    try{
      const d=audioDevice(e=>{
        if(epoch!==generation.current)return;
        if(e.kind==='error'||e.kind==='stopped'){stop();setError('general');}
        if(e.kind==='playing'){setState('playing');if(link)onPlaying?.();}
        if(e.kind==='frame'&&e.frame&&collector){
          try{
            const result=collector.accept(e.frame);
            updateRun({...collector.completed??{received:collector.received,count:collector.count,duplicates:collector.duplicates},
              ...(result?{status:'complete' as const}:{})});
            if(result){stop();onReceive?.(result);}
          }catch{stop();setError('general');}
        }
      });device.current=d;
      const capacity=await d.prepare(profile);if(epoch!==generation.current){await d.stop();return;}
      updateRun({geometry:d.info?.()});
      collector=new AudioCollector(pairing?'pairing':'message',capacity);
      if(link){
        const frames=audioFrames(link,pairing?'pairing':'message',capacity);
        updateRun({count:frames.length});
        if(frames.length>128 || (runRef.current?.geometry && audioLoopSeconds(frames.length,runRef.current.geometry)>120)){
          stop();setError('size');return;
        }
        await d.play(frames);if(epoch!==generation.current)await d.stop();
      }
      else {await d.listen();if(epoch===generation.current)setState('listening');}
    }catch{if(epoch===generation.current){stop();setError('general');}}
  }
  return <View style={{gap:8}}>
    <AppText literal variant="small">{t('Audio-Bandbreite · auf beiden Geräten gleich wählen', 'Audio bandwidth · select the same on both devices')}</AppText>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>
      {audioProfiles.map(p=><Action key={p.id} testID={`${testID}-profile-${p.id}`} secondary={profile!==p.id}
        tone={tone} disabled={disabled||state!=='idle'||(p.id!==0&&!audioProfilesAvailable)}
        icon={profile===p.id?'check-circle':'circle'} label={`${t(p.de,p.en)} · ${band(p.id)}`}
        onPress={()=>{stop();setProfile(p.id);setRun(undefined);}}/>)}
    </View>
    <Action testID={testID} secondary tone={tone} icon={link?'volume-2':'mic'} disabled={disabled||!audioAvailable||state!=='idle'}
      label={state==='idle'?link?'Audio · Play (Loop)':'Audio · Listen':t('Audio läuft …','Audio running …')} onPress={()=>void start()} />
    {state!=='idle'&&<Action testID={`${testID}-stop`} secondary tone={tone} icon="square" label={t('Audio stoppen','Stop audio')} onPress={stop}/>}
    {pairing && !!link && !!onSent && <Action testID={`${testID}-confirm-received`} secondary tone={tone} icon="check"
      disabled={disabled || state!=='playing'}
      label={t('Andere Person hat empfangen – weiter', 'Other person received it – continue')}
      onPress={() => { stop(); onSent(); }} />}
    {pairing && !!link && !!onSent && <AppText literal variant="small">{t(
      'Erst fortfahren, wenn die andere Person den Empfang bestätigt. Abspielen ist keine Zustellbestätigung.',
      'Continue only when the other person confirms receipt. Playback is not a delivery acknowledgement.')}</AppText>}
    {state!=='idle'&&<AppText literal variant="small">{t('BulkPHY. Geräte nah zusammen, moderate Lautstärke.','BulkPHY. Keep devices close, use moderate volume.')}</AppText>}
    {run&&<View testID={`${testID}-statistics`} style={{gap:4}}>
      <AppText literal variant="small">{state==='idle'?t('Letzter Lauf','Last run'):t('Aktueller Lauf','Current run')}{` · ${band(run.profile)} · ${decimal(run.elapsed)} s`}</AppText>
      <AppText literal variant="small">{run.direction==='receive'
        ? `${t('Eindeutige Pakete','Unique packets')}: ${run.received}/${run.count||'–'} · ${t('Duplikate','Duplicates')}: ${run.duplicates}`
        : `${t('Pakete pro Durchlauf','Packets per loop')}: ${run.count||'–'}`}</AppText>
      {!!run.geometry&&!!run.count&&<AppText literal variant="small">{t('Dauer eines vollständigen Durchlaufs','One complete loop duration')}{`: ${decimal(audioLoopSeconds(run.count,run.geometry))} s · ${run.geometry.capacity-48} ${t('Nutzbytes/Paket','payload bytes/packet')}`}</AppText>}
      <AppText literal variant="small">{run.status==='complete'?t('Vollständig empfangen','Fully received')
        :run.status==='stopped'?t('Gestoppt – keine Zustellbestätigung','Stopped — not a delivery confirmation')
          :t('Laufzeit einschließlich Vorbereitung; Abspielen bestätigt keinen Empfang.','Elapsed time includes preparation; playback does not confirm receipt.')}</AppText>
    </View>}
    {!audioProfilesAvailable&&audioAvailable&&<Notice>{t('Weitere Bandbreiten benötigen den neuen iOS-Build. Vollband bleibt verfügbar.','Additional bandwidths require the new iOS build. Full band remains available.')}</Notice>}
    <AppText literal variant="small">{t('Schmalere Bänder übertragen weniger Daten pro Paket und sind nicht automatisch schneller. Die Nachrichtenverschlüsselung bleibt gleich.','Narrower bands carry less data per packet and are not automatically faster. Message encryption stays the same.')}</AppText>
    {!audioAvailable&&<Notice>{t('Audio benötigt einen neuen iOS-Build.','Audio requires a new iOS build.')}</Notice>}
    {error&&<Notice error>{error==='size'
      ?t('Die Nachricht überschreitet mit diesem Profil 128 Pakete oder zwei Minuten pro Durchlauf. Ein breiteres Band oder einen anderen Übertragungsweg wählen.','This message exceeds 128 packets or two minutes per loop with this profile. Choose a wider band or another transfer method.')
      :t('Audio gestoppt oder nicht verfügbar. Mikrofonfreigabe, übereinstimmende Profile und Audioausgabe prüfen, dann erneut versuchen.','Audio stopped or unavailable. Check microphone permission, matching profiles and audio output, then try again.')}</Notice>}
  </View>;
}
