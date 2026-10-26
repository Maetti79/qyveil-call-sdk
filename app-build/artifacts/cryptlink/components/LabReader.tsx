import React, { useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { AppState, Platform, View } from 'react-native';
import { MessageProtectionBadges } from './MessageProtectionBadges';
import { useMessageProtection } from '@/hooks/useMessageProtection';
import { BrowserLabReader } from './BrowserLabReader';
import { requireNativeView } from 'expo';
import { nativePrivacy, requirePrivacy, parallelPrivacyAvailable } from '@/lib/guard';
import { beginRead, currentRead, hideRead, watchRead } from '@/lib/reading';
import { labRead, labReadAutomatic, automaticReadingAvailable, mediaViewingAvailable } from '@/lib/ratchet-lab';
import { ratchetReadDetails } from '@/lib/ratchet-read-text';
import { Action, AppText, Notice, type Tone } from './ui';
import { TappableMessageCard, type MessageActions } from './TappableMessageCard';
import { usePasswordPrompt } from './MessageOptionsModal';
import { readWithPassword } from '@/lib/read-with-password';
import { useReaderVisibility } from '@/hooks/useReaderVisibility';
import { OpenLocation } from './OpenLocation';
import { locationMapUrl } from '@/lib/location-message';
import { isImageMessage, readImage } from '@/lib/image-attachments/message';
import { isFileMessage, readFileMessage } from '@/lib/file-attachments/message';
import { FileExportAction } from './FileExportAction';
import { imageForMessage, removeImages } from '@/lib/image-attachments/store';

const PrivacyView = nativePrivacy ? requireNativeView<{
  privacyID: string; style: object;
  onVisibility: (event: { nativeEvent: { visible: boolean } }) => void;
  onLayout: () => void;
  onContentHeight: (event: { nativeEvent: { height: number } }) => void;
  onMediaConsumed: (event: { nativeEvent: { connection: string; receipt: string } }) => void;
  headerCopy?: boolean;
  zoomLabel: string;
  zoomCloseLabel: string;
}>('CryptLinkPrivacy') : null;

type ReaderProps = {
  connection: string; receipt: string; english: boolean; onRead: () => void; production?: boolean; seconds?: number;
  onVisibilityChange?: (visible: boolean) => void; tone?: Tone; actions?: MessageActions; localTime?: string; transferActions?: React.ReactNode;
};
export function LabReader(props: ReaderProps) {
  return Platform.OS === 'web' && __DEV__ ? <BrowserLabReader {...props} /> : <NativeLabReader {...props} />;
}
function NativeLabReader({ connection, receipt, english, onRead, onVisibilityChange, tone, actions, localTime, transferActions, production = false, seconds = 15 }: ReaderProps) {
  const [visible, setVisible] = useState(false);
  const [laidOut, setLaidOut] = useState(false);
  // Never reserve a large empty box while waiting for the native sizing event.
  const [contentHeight, setContentHeight] = useState(24);
  const [details, setDetails] = useState('');
  const [infoVisible, setInfoVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [oneTime, setOneTime] = useState(false);
  const [hasLocation, setHasLocation] = useState(false);
  const [imageVisible, setImageVisible] = useState(false);
  const [passwordProtected, setPasswordProtected] = useState(false);
  const { protection, inspectionFailed, inspectionPending } = useMessageProtection(connection, receipt, production);
  const [fileVisible, setFileVisible] = useState(false);
  const [voiceVisible, setVoiceVisible] = useState(false);
  const mediaMessage = useRef<string | null>(null);
  const prompt = usePasswordPrompt(english);
  const [error, setError] = useState(false);
  const opening = useRef(false);
  const mounted = useRef(true);
  const reload = useRef(false);
  const notify = useRef(onRead);
  notify.current = onRead;
  const privacyID = `${production ? 'message' : 'lab'}-${connection}-${receipt}`;
  const [focused, setFocused] = useState(false);
  useFocusEffect(React.useCallback(() => {
    setFocused(true);
    return () => {
      setFocused(false);
      if (seconds === 0) void nativePrivacy?.hideOne?.(privacyID); else hideRead();
    };
  }, [privacyID, seconds]));
  useReaderVisibility(visible, privacyID, onVisibilityChange);
  useEffect(() => {
    mounted.current = true;
    const stop = watchRead(() => {
      setVisible(false); setBusy(false); setDetails(''); setInfoVisible(false); setOneTime(false); setHasLocation(false);
      if (reload.current) { reload.current = false; notify.current(); }
    });
    return () => { mounted.current = false; stop(); if (seconds === 0) void nativePrivacy?.hideOne?.(privacyID); else hideRead(); };
  }, [privacyID]);
  useEffect(() => {
    if (seconds === 0 && laidOut && focused && (!production || protection?.tap_required === false)) void open(true);
  }, [privacyID, seconds, laidOut, focused, protection, production]);
  async function open(automatic = false) {
    if (production && (!protection || (automatic && protection.tap_required))) return;
    if (opening.current) return;
    opening.current = true;
    const current = seconds === 0 ? currentRead() : beginRead(); setBusy(true); setError(false);
    let raw = '';
    let text = '';
    let consumed = false;
    try {
      await requirePrivacy();
      if (production && protection?.one_time && (!mediaViewingAvailable || nativePrivacy?.mediaViewVersion?.() !== 1)) {
        throw new Error('New iPhone media-viewing build required');
      }
      if (await imageForMessage(connection, receipt) && nativePrivacy?.imageReadingVersion?.() !== 1) throw new Error('New iOS image reader required');
      if (seconds === 0 && (!parallelPrivacyAvailable || !automaticReadingAvailable)) throw new Error('New iPhone build required');
      if (!current() || !mounted.current) return;
      let payload = seconds === 0 ? JSON.parse(await labReadAutomatic(connection, receipt, english, production)) : null;
      const untimed = seconds === 0 && payload?.tap_required !== true && payload?.password_required !== true;
      if (automatic && !untimed) return;
      if (!untimed) payload = await readWithPassword(pw => labRead(connection, receipt, english, production, pw), retry => {
        if (mounted.current && current()) setPasswordProtected(true);
        return prompt.ask(retry);
      },
        () => current() && mounted.current && AppState.currentState === 'active');
      if (!payload) return;
      if (payload.tap_required === true || payload.password_required === true) return;
      if (typeof payload.text !== 'string' || (automatic && payload.one_time === true)) throw new Error('Unsafe automatic response');
      consumed = payload.one_time === true && payload.media_pending !== true;
      if (!current() || !mounted.current || AppState.currentState !== 'active') return;
      const once = payload.one_time === true;
      const metadata = [localTime, ratchetReadDetails(payload, english)].filter(Boolean).join('\n');
      text = payload.text;
      const picture = isImageMessage(text);
      const file = isFileMessage(text);
      let voice = false;
      if (file) {
        if (nativePrivacy?.fileReadingVersion?.() !== 1) throw new Error('New file reader required');
        const value = await readFileMessage(text, payload);
        voice = value.type === 'audio/mp4';
        if (voice && nativePrivacy?.voiceVersion?.() !== 1) throw new Error('New voice reader required');
        text = (voice ? 'QVVOICE:' : 'QVFILE:') + JSON.stringify(value);
        if (once && payload.media_pending !== true) await removeImages(connection, payload.id);
      } else if (picture) {
        if (nativePrivacy?.imageReadingVersion?.() !== 1) throw new Error('Image reader unavailable');
        const image = await readImage(text, payload);
        text = 'QVIMAGE:' + (nativePrivacy?.imageFilenameVersion?.() === 1
          ? JSON.stringify({ base64: image.base64, name: image.name }) : image.base64);
        if (once && payload.media_pending !== true) await removeImages(connection, payload.id);
      }
      setImageVisible(picture);
      setFileVisible(file);
      setVoiceVisible(voice);
      const token = seconds === 0 ? await nativePrivacy!.prepareParallel!(privacyID) : await nativePrivacy!.prepare(privacyID);
      if (!current() || !mounted.current) return;
      // One-time text must never be copyable: plain secure view only.
      const shown = seconds === 0
        ? await nativePrivacy!.showParallel!(token, text, untimed ? 0 : 15, once || picture || file ? '' : payload.text, english ? 'Copy message text' : 'Nachrichtentext kopieren')
        : !once && !picture && !file && nativePrivacy!.showCopyable
        ? await nativePrivacy!.showCopyable(token, text, seconds, payload.text, english ? 'Copy message text' : 'Nachrichtentext kopieren')
        : await nativePrivacy!.show(token, text, seconds);
      if (!shown) throw new Error('Native reader rejected');
      if (once && (picture || voice)) {
        if (payload.media_pending !== true) throw new Error('Unsafe media consumption policy');
        mediaMessage.current = payload.id;
        if (!await nativePrivacy!.armMedia?.(privacyID, connection, receipt)) { hideRead(); throw new Error('Media policy unavailable'); }
      }
      if (!current() || !mounted.current) { hideRead(); return; }
      // The event can arrive before React commits visibility. Also query the
      // native layout directly; only dimensions cross this boundary.
      if (nativePrivacy?.measureContentHeight) {
        const height = await nativePrivacy.measureContentHeight(privacyID);
        if (!current() || !mounted.current) { hideRead(); return; }
        if (Number.isFinite(height) && height > 0) setContentHeight(Math.max(24, height));
      }
      setVisible(true);
      setHasLocation(locationMapUrl(text, 'apple') !== null);
      setDetails(metadata); setInfoVisible(false); setOneTime(once);
      reload.current = true; consumed = false;
    } catch { if (mounted.current && current()) setError(true); }
    finally { opening.current = false; raw = ''; text = '';
      // Already consumed by the core: refresh history even if display was interrupted.
      if (consumed && !reload.current && mounted.current) notify.current(); if (mounted.current && current()) setBusy(false); }
  }
  return <TappableMessageCard receipt={receipt} visible={visible} busy={busy || inspectionPending} english={english} tone={tone}
    exportAction={visible && !oneTime && (fileVisible || imageVisible) ? <FileExportAction english={english} onExport={async () => {
      if (!nativePrivacy?.exportFile || !await nativePrivacy.exportFile(privacyID)) throw new Error('Attachment no longer visible');
    }} /> : undefined}
    transferActions={oneTime ? null : transferActions}
    onCopy={!oneTime && !imageVisible && !fileVisible && nativePrivacy?.copyText ? () => { void nativePrivacy!.copyText!(privacyID).catch(() => setError(true)); } : undefined}
    actions={oneTime ? (info => info) : actions} onInfo={() => setInfoVisible(value => !value)} infoVisible={infoVisible}
    onToggle={() => visible ? (seconds === 0 ? void nativePrivacy?.hideOne?.(privacyID) : hideRead()) : void open()}>
    <MessageProtectionBadges oneTime={production ? protection?.one_time === true : oneTime} password={production ? protection?.password_protected === true : passwordProtected} english={english} />
    {inspectionFailed && <Notice error>{english ? 'Protection could not be verified. Message remains closed; reopen this conversation or update the app.'
      : 'Schutz konnte nicht bestätigt werden. Nachricht bleibt geschlossen; Gespräch erneut öffnen oder App aktualisieren.'}</Notice>}
    <View style={{ position: 'relative' }}>
    {PrivacyView && <PrivacyView privacyID={privacyID} style={{ height: visible ? contentHeight : 1, width: '100%', backgroundColor: 'transparent' }}
      zoomLabel={english ? 'Enlarge image' : 'Bild vergrößern'}
      zoomCloseLabel={english ? 'Close image' : 'Bild schließen'}
      {...(nativePrivacy?.copyText ? { headerCopy: true } : {})}
      onLayout={() => setLaidOut(true)}
      onContentHeight={({ nativeEvent }) => {
        if (Number.isFinite(nativeEvent.height) && nativeEvent.height > 0) setContentHeight(Math.max(24, nativeEvent.height));
      }}
      onMediaConsumed={({ nativeEvent }) => {
        if (nativeEvent.connection !== connection || nativeEvent.receipt !== receipt) return;
        const message = mediaMessage.current; mediaMessage.current = null;
        reload.current = true;
        if (message) void removeImages(connection, message).catch(() => {});
      }}
      onVisibility={({ nativeEvent }) => {
        setVisible(nativeEvent.visible);
        if (!nativeEvent.visible) { setDetails(''); setInfoVisible(false); setOneTime(false); setPasswordProtected(false); setHasLocation(false); }
        if (!nativeEvent.visible && reload.current) { reload.current = false; notify.current(); }
      }} />}
    </View>
    {visible && voiceVisible && <Action testID="voice-playback-open" icon="play" secondary
      label={english ? 'Play voice message' : 'Sprachnachricht anhören'} onPress={() => {
        void nativePrivacy?.playVoice?.(privacyID, english ? 'Close' : 'Schließen', tone === 'receive').then(ok => { if (!ok) setError(true); }).catch(() => setError(true));
      }} />}
    {visible && hasLocation && <OpenLocation english={english} oneTime={oneTime} tone={tone} onOpen={async () => {
      if (!nativePrivacy?.openMap || !await nativePrivacy.openMap(privacyID)) throw new Error('Native map action unavailable');
    }} />}
    {visible && infoVisible ? <AppText literal testID="message-reader-details" variant="small">{details}</AppText> : null}
    {error && <Notice error>{english ? 'Read cancelled or rejected. No state reset or unsafe fallback.'
      : 'Lesen abgebrochen oder abgelehnt. Kein Zurücksetzen und kein unsicherer Ersatzmodus.'}</Notice>}
    {prompt.element}
  </TappableMessageCard>;
}
