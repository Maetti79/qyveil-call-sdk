import React,{useState} from 'react';
import {Switch,View} from 'react-native';
import {useAppLock} from '@/providers/AppLockProvider';
import {useLanguage} from '@/providers/LanguageProvider';
import {useColors} from '@/hooks/useColors';
import {validAppPin} from '@/lib/app-lock';
import {TextInput} from './LocalizedTextInput';
import {Action,AppText,Card,Notice,layout} from './ui';

export function PanicPinSettings({embedded=false}:{embedded?:boolean}={}){
  const auth=useAppLock(),c=useColors(),{language}=useLanguage();
  const t=(de:string,en:string)=>language==='en'?en:de;
  const [normal,setNormal]=useState(''),[next,setNext]=useState(''),[repeat,setRepeat]=useState('');
  const [ack,setAck]=useState(false),[editing,setEditing]=useState(false),[busy,setBusy]=useState(false);
  const [notice,setNotice]=useState(''),[failed,setFailed]=useState(false);
  const clear=()=>{setNormal('');setNext('');setRepeat('');setAck(false);setEditing(false);};
  const field=(id:string,label:string,value:string,set:(s:string)=>void)=><TextInput testID={id}
    accessibilityLabel={label} placeholder={label} value={value} secureTextEntry maxLength={8}
    keyboardType="number-pad" autoComplete="off" editable={!busy}
    onChangeText={v=>set(v.replace(/\D/g,'').slice(0,8))}
    placeholderTextColor={c.mutedForeground} style={[layout.input,{color:c.foreground,borderColor:c.input}]}/>;
  const save=async(value:string|null)=>{
    setBusy(true);setNotice('');setFailed(false);
    try{
      await auth.setPanicPin(normal,value);clear();
      setNotice(value===null?t('Panik-PIN deaktiviert.','Panic PIN disabled.'):t('Panik-PIN gespeichert.','Panic PIN saved.'));
    }catch{
      setFailed(true);setNotice(t('Änderung fehlgeschlagen. Mit der normalen PIN entsperren und erneut versuchen.','Change failed. Unlock with your normal PIN and try again.'));
    }finally{setBusy(false);setNormal('');setNext('');setRepeat('');}
  };
  const Container=embedded?View:Card;
  return <Container style={{gap:12}}>
    {!embedded&&<AppText literal variant="label">{t('Optionale Panik-PIN','Optional Panic PIN')}</AppText>}
    <AppText literal variant="small">{t('Wenn du gezwungen wirst, Qyveil zu entsperren, kannst du statt deiner normalen PIN die Panik-PIN eingeben. Sie löscht deine lokalen Nachrichten, bevor sich die App öffnet.',
      'If you are forced to unlock Qyveil, you can enter your Panic PIN instead of your normal PIN. It deletes your local messages before the app opens.')}</AppText>
    <AppText literal>{t('Beim Anmelden: alle lokalen Nachrichten endgültig löschen und Kontaktnamen auf „Kontakt 1, 2 …“ zurücksetzen. Danach öffnet sich die App. Kopplungen, Schlüssel und normale PIN bleiben erhalten.',
      'At login: permanently delete all local messages and reset contact names to “Contact 1, 2 …”. Then open the app. Pairings, keys and your normal PIN are preserved.')}</AppText>
    <AppText literal variant="small">{t('Keine Rückfrage beim Verwenden. Lokale Übertragungswarteschlangen werden gelöscht und Push wird getrennt; es kann danach erneut aktiviert werden. Kopien auf anderen Geräten werden nicht gelöscht.',
      'No confirmation when used. Local transfer queues are cleared and Push is disconnected; it can be enabled again afterward. Copies on other devices are not deleted.')}</AppText>
    {!auth.panicAvailable?<Notice>{t('Für diese Funktion ist ein neuer iOS-Build erforderlich.','This feature requires a new iOS build.')}</Notice>:<>
      <AppText literal>{auth.panicEnabled?t('Aktiviert','Enabled'):t('Deaktiviert','Disabled')}</AppText>
      {field('panic-normal-pin',t('Normale PIN','Normal PIN'),normal,setNormal)}
      {editing?<>
        {field('panic-new-pin',t('Panik-PIN · 8 Ziffern','Panic PIN · 8 digits'),next,setNext)}
        {field('panic-repeat-pin',t('Panik-PIN wiederholen','Repeat Panic PIN'),repeat,setRepeat)}
        <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
          <Switch testID="panic-consent" accessibilityLabel={t('Unwiderrufliches Löschen bestätigen','Confirm permanent deletion')}
            value={ack} disabled={busy} onValueChange={setAck}/>
          <AppText literal style={{flex:1}}>{t('Ich verstehe: Die Verwendung löscht meinen lokalen Nachrichtenverlauf unwiderruflich.','I understand: using this PIN permanently deletes my local message history.')}</AppText>
        </View>
        <Action testID="panic-save" label={t('Panik-PIN speichern','Save Panic PIN')} busy={busy}
          disabled={!ack||!validAppPin(normal)||!validAppPin(next)||next!==repeat||next===normal}
          onPress={()=>void save(next)}/>
        <Action label={t('Abbrechen','Cancel')} secondary disabled={busy} onPress={clear}/>
      </>:<Action testID="panic-edit" label={auth.panicEnabled?t('Panik-PIN ändern','Change Panic PIN'):t('Panik-PIN einrichten','Set up Panic PIN')}
        secondary onPress={()=>{setEditing(true);setNotice('');}}/>}
      {auth.panicEnabled&&<Action testID="panic-disable" label={t('Panik-PIN deaktivieren','Disable Panic PIN')}
        secondary disabled={!validAppPin(normal)||busy} onPress={()=>void save(null)}/>}
    </>}
    {!!notice&&<Notice error={failed}>{notice}</Notice>}
  </Container>;
}
