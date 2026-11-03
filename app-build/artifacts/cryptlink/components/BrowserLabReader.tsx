import React, { useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { beginRead, currentRead, hideRead, readDeadline, watchRead } from '@/lib/reading';
import { captureProtectionHint, captureProtectionRequired } from '@/lib/capture-policy';
import { labRead, labReadAutomatic, labRequest } from '@/lib/ratchet-lab';
import { ratchetReadDetails } from '@/lib/ratchet-read-text';
import { AppText, Notice, type Tone } from './ui';
import { TappableMessageCard, type MessageActions } from './TappableMessageCard';
import { usePasswordPrompt } from './MessageOptionsModal';
import { readWithPassword } from '@/lib/read-with-password';
import { useReaderVisibility } from '@/hooks/useReaderVisibility';
import * as Clipboard from 'expo-clipboard';
import { Image, Linking, Pressable, View } from 'react-native';
import { BrowserImageZoom, MagnifyButton } from './ImageMagnifier';
import { MessageProtectionBadges } from './MessageProtectionBadges';
import { useMessageProtection } from '@/hooks/useMessageProtection';
import { attachmentSummary } from '@/lib/attachment-display';
import { isImageMessage, readImage } from '@/lib/image-attachments/message';
import { isFileMessage, readFileMessage } from '@/lib/file-attachments/message';
import { FileExportAction } from './FileExportAction';
import { base64 } from '@scure/base';
import { removeImages } from '@/lib/image-attachments/store';
import { OpenLocation } from './OpenLocation';
import { locationMapUrl } from '@/lib/location-message';
import { BrowserVoicePlayback } from './BrowserVoicePlayback';
import { imageFullyVisible } from '@/lib/media-viewing';
import { BrowserFilePreview } from './BrowserFilePreview';
import { FileSummary } from './FileSummary';
import { parseChatPayment } from '@/lib/wallet/chat-payment';
import { ChatPaymentCard } from './wallet/ChatPaymentCard';
import { searchableMessage, type SearchableMessage } from '@/lib/message-search';

export function BrowserLabReader({ connection, receipt, english, onRead, onVisibilityChange, onSearchableContent, tone, actions, localTime, transferActions, production = false, seconds = 15 }: {
  connection: string; receipt: string; english: boolean; onRead: () => void; production?: boolean; seconds?: number;
  onVisibilityChange?: (visible: boolean) => void; tone?: Tone; actions?: MessageActions; localTime?: string; transferActions?: React.ReactNode;
  onSearchableContent?: (value: SearchableMessage | null, archiveId: string) => void;
}) {
  const [text, setText] = useState('');
  const [image, setImage] = useState<{ base64: string; width: number; height: number; name: string } | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [file, setFile] = useState<{ base64: string; name: string; size: number; type?: string } | null>(null);
  const voiceStarted = useRef(false);
  const pendingMedia = useRef<string | null>(null);
  const imageElement = useRef<HTMLElement | null>(null);
  const imageLoaded = useRef(false);
  const imageSince = useRef<number | null>(null);
  const zoomVisible = useRef(false);
  zoomVisible.current = zoomOpen;
  async function qualifyMedia() {
    const message = pendingMedia.current;
    if (!message || !read.current || document.hidden || deadlineRef.current?.expired(performance.now(), Date.now())) return;
    pendingMedia.current = null;
    try {
      const result = await labRequest<{ consumed: boolean }>({ operation: 'CompleteMedia', id: connection, receipt }, production);
      if (!result.consumed) throw new Error('Media acknowledgement rejected');
      await removeImages(connection, message);
    } catch { conceal.current(); if (mounted.current) setError(true); }
  }
  const [details, setDetails] = useState('');
  const [infoVisible, setInfoVisible] = useState(false);
  const body = useRef('');
  const deadlineRef = useRef<ReturnType<typeof readDeadline> | null>(null);
  const [copyError, setCopyError] = useState(false);
  const [oneTime, setOneTime] = useState(false);
  const [passwordProtected, setPasswordProtected] = useState(false);
  const { protection, inspectionFailed, inspectionPending } = useMessageProtection(connection, receipt, production);
  const prompt = usePasswordPrompt(english);
  useReaderVisibility(!!text, `${production}:${connection}:${receipt}`, onVisibilityChange);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [captureBlocked, setCaptureBlocked] = useState(false);
  const opening = useRef(false);
  const mounted = useRef(true);
  const notify = useRef(onRead);
  const read = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const conceal = useRef<() => void>(() => {});
  const attempt = useRef(0);
  const [focused, setFocused] = useState(false);
  useFocusEffect(React.useCallback(() => {
    setFocused(true);
    return () => { setFocused(false); conceal.current(); };
  }, []));
  notify.current = onRead;
  useEffect(() => {
    mounted.current = true;
    const hide = () => {
      pendingMedia.current = null; imageLoaded.current = false; imageSince.current = null;
      attempt.current++;
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
      body.current = ''; deadlineRef.current = null; voiceStarted.current = false; setText(''); setImage(null); setZoomOpen(false); setFile(null); setDetails(''); setInfoVisible(false); setBusy(false); setCopyError(false); setOneTime(false);
      setPasswordProtected(false);
      if (read.current) { read.current = false; notify.current(); }
    };
    conceal.current = hide;
    const stop = watchRead(hide);
    const background = () => { if (document.hidden) hideRead(); };
    window.addEventListener('blur', hideRead);
    document.addEventListener('visibilitychange', background);
    return () => {
      mounted.current = false;
      attempt.current++;
      body.current = '';
      deadlineRef.current = null;
      stop();
      if (timer.current) clearInterval(timer.current);
      window.removeEventListener('blur', hideRead);
      document.removeEventListener('visibilitychange', background);
    };
  }, [connection, receipt]);
  useEffect(() => {
    if (seconds === 0 && focused && (!production || protection?.tap_required === false)) void open(true);
    return () => conceal.current();
  }, [connection, receipt, seconds, focused, protection, production]);
  async function open(automatic = false) {
    if (production && (!protection || (automatic && protection.tap_required))) return;
    if (opening.current) return;
    opening.current = true;
    const validGeneration = seconds === 0 ? currentRead() : beginRead();
    const mine = ++attempt.current;
    const current = () => validGeneration() && mine === attempt.current;
    setBusy(true); setError(false); setCaptureBlocked(false);
    let consumed = false;
    try {
      if (production && protection?.one_time) {
        const policy = await labRequest<{ pending_file_version: number }>({ operation: 'FileStatus' }, true);
        if (policy.pending_file_version !== 1) throw new Error('New file consumption core required');
      }
      let payload = seconds === 0 ? JSON.parse(await labReadAutomatic(connection, receipt, english, production)) : null;
      const untimed = seconds === 0 && payload?.tap_required !== true && payload?.password_required !== true;
      if (automatic && !untimed) return;
      if (!untimed) payload = await readWithPassword(pw => labRead(connection, receipt, english, production, pw), retry => {
        if (mounted.current && current()) setPasswordProtected(true);
        return prompt.ask(retry);
      },
        () => mounted.current && current() && !document.hidden);
      if (!payload) return;
      if (payload.tap_required === true || payload.password_required === true) return;
      if (typeof payload.text !== 'string' || (automatic && payload.one_time === true)) throw new Error('Unsafe automatic read response');
      consumed = payload.one_time === true && payload.media_pending !== true;
      if (!mounted.current || !current() || document.hidden) return;
      setOneTime(payload.one_time === true);
      setDetails([localTime, ratchetReadDetails(payload, english)].filter(Boolean).join('\n'));
      setInfoVisible(false);
      let searchKind: SearchableMessage['kind'] = parseChatPayment(payload.text) ? 'payment'
        : locationMapUrl(payload.text, 'apple') ? 'location' : 'text';
      let searchFilename: string | undefined;
      if (isFileMessage(payload.text)) {
        const value = await readFileMessage(payload.text, payload);
        searchKind = value.type === 'audio/mp4' ? 'voice' : 'file'; searchFilename = value.name;
        if (payload.one_time && payload.media_pending !== true) throw new Error('Unsafe file policy');
        if (!mounted.current || !current() || document.hidden) return;
        setFile(value); setImage(null);
        // Voice messages never show their generated filename; generic files keep name + size.
        setText(value.type === 'audio/mp4' ? (english ? 'Voice message' : 'Sprachnachricht') : `${value.name}\n${attachmentSummary(value.name, value.size)}`); body.current = '';
      } else if (isImageMessage(payload.text)) {
        const picture = await readImage(payload.text, payload);
        searchKind = 'image'; searchFilename = picture.name;
        if (payload.one_time && payload.media_pending !== true) throw new Error('Unsafe image policy');
        if (!mounted.current || !current() || document.hidden) return;
        setImage(picture); setText(english ? 'Image' : 'Bild'); body.current = '';
      } else { setImage(null); setText(payload.text); body.current = payload.text; }
      pendingMedia.current = payload.media_pending === true ? payload.id : null;
      read.current = true; consumed = false;
      onSearchableContent?.(searchableMessage(protection, payload, searchKind, searchFilename), payload.id);
      const duration = payload.media_pending === true && isImageMessage(payload.text) ? Math.max(2, seconds || 15) : seconds || 15;
      const deadline = untimed ? null : readDeadline(performance.now(), Date.now(), duration);
      deadlineRef.current = deadline;
      if (deadline) timer.current = setInterval(() => {
        if (pendingMedia.current && imageLoaded.current && !zoomVisible.current && imageFullyVisible(imageElement.current)) {
          if (imageSince.current === null) imageSince.current = performance.now();
          else if (performance.now() - imageSince.current >= 1000) void qualifyMedia();
        } else imageSince.current = null;
        if (deadlineRef.current?.expired(performance.now(), Date.now())) {
          if (seconds === 0) conceal.current(); else hideRead();
        }
      }, 100);
    } catch (error) { if (mounted.current && current()) {
      if (captureProtectionRequired(error)) setCaptureBlocked(true); else setError(true);
    } }
    finally { opening.current = false; if (consumed && mounted.current) notify.current(); if (mounted.current && current()) setBusy(false); }
  }
  function openImageZoom() {
    if (!read.current || document.hidden || deadlineRef.current?.expired(performance.now(), Date.now()) ||
        (!deadlineRef.current && seconds !== 0)) { conceal.current(); return; }
    setZoomOpen(true);
  }
  return <TappableMessageCard receipt={receipt} visible={!!text} busy={busy || inspectionPending} english={english} tone={tone}
    interactiveContent={!!text && (!!image || !!file)}
    exportAction={!!text && !oneTime && (file || image) ? <FileExportAction english={english} onExport={async () => {
      if (!read.current || document.hidden || deadlineRef.current?.expired(performance.now(), Date.now()) ||
          (!deadlineRef.current && seconds !== 0)) throw new Error('Attachment no longer visible');
      const attachment = file || image;
      if (!attachment) throw new Error('No attachment');
      const bytes = base64.decode(attachment.base64);
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: file ? 'application/octet-stream' : 'image/jpeg' }));
      bytes.fill(0);
      const a = document.createElement('a'); a.href = url; a.download = file?.name ?? image!.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }} /> : undefined}
    transferActions={oneTime ? null : transferActions}
    actions={oneTime ? (info => info) : actions} onInfo={() => setInfoVisible(value => !value)} infoVisible={infoVisible} onToggle={() => text ? (seconds === 0 ? conceal.current() : hideRead()) : void open()}
    onCopy={oneTime || image || file ? undefined : () => {
        if (!read.current || !body.current || document.hidden) return;
        if (deadlineRef.current?.expired(performance.now(), Date.now()) || (!deadlineRef.current && seconds !== 0)) { conceal.current(); return; }
        setCopyError(false);
        void Clipboard.setStringAsync(body.current).catch(() => {
          if (mounted.current && read.current) setCopyError(true);
        });
      }}>
    <MessageProtectionBadges oneTime={production ? protection?.one_time === true : oneTime} password={production ? protection?.password_protected === true : passwordProtected} english={english} />
    {inspectionFailed && <Notice error>{english ? 'Protection could not be verified. Message remains closed; reopen this conversation or update the app.'
      : 'Schutz konnte nicht bestätigt werden. Nachricht bleibt geschlossen; Gespräch erneut öffnen oder App aktualisieren.'}</Notice>}
    {text && image ? <View ref={node => { imageElement.current = node as unknown as HTMLElement | null; }} style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', marginVertical: 2 }}>
      <Pressable testID="message-image-open" accessibilityRole="button"
        accessibilityLabel={english ? 'Enlarge image' : 'Bild vergrößern'}
        onPress={event => { event.stopPropagation(); openImageZoom(); }}>
        <Image testID="message-image" source={{ uri: `data:image/jpeg;base64,${image.base64}` }}
          onLoad={() => { imageLoaded.current = true; }}
          resizeMode="contain" style={{ width: '100%', aspectRatio: image.width / image.height, maxHeight: 420, borderRadius: 14 }} />
      </Pressable>
      <MagnifyButton english={english} onPress={openImageZoom} />
      {zoomOpen && <BrowserImageZoom base64={image.base64} english={english} onClose={() => setZoomOpen(false)} onViewed={() => void qualifyMedia()} />}
    </View> :
      text && file ? (file.type === 'audio/mp4' ? null : <FileSummary name={file.name} size={file.size} type={file.type} english={english} tone={tone} />) :
      text && !image && !file && parseChatPayment(text) ? <ChatPaymentCard payment={parseChatPayment(text)!} connection={connection} english={english} outgoing={tone !== 'receive'} /> :
      text ? <AppText literal variant="body" selectable={false} style={{ userSelect: 'none' }}>{text}</AppText> : null}
    {!!text && !!locationMapUrl(text, 'google') && <OpenLocation english={english} oneTime={oneTime} tone={tone} onOpen={async () => {
      if (!read.current || !body.current || document.hidden ||
          deadlineRef.current?.expired(performance.now(), Date.now()) ||
          (!deadlineRef.current && seconds !== 0)) { conceal.current(); return; }
      const url = locationMapUrl(body.current, 'google');
      if (!url) throw new Error('No location');
      await Linking.openURL(url);
    }} />}
    {text && infoVisible ? <AppText literal testID="message-reader-details" variant="small">{details}</AppText> : null}
    {!!text && file && file.type !== 'audio/mp4' && <BrowserFilePreview data={file.base64} english={english}
      onQualified={() => void qualifyMedia()} onClose={() => conceal.current()} />}
    {!!text && file?.type === 'audio/mp4' && <BrowserVoicePlayback data={file.base64} english={english} tone={tone} onClose={() => conceal.current()} onQualified={() => void qualifyMedia()}
      onOpen={() => {
        if (!read.current || document.hidden || voiceStarted.current ||
            deadlineRef.current?.expired(performance.now(), Date.now())) { conceal.current(); return false; }
        voiceStarted.current = true;
        const start = performance.now(), wall = Date.now(), budget = 305000;
        // One explicit, bounded listening lease. It cannot be refreshed by
        // replaying or reopening the modal.
        deadlineRef.current = {
          expired: (now, nextWall) => now - start >= budget || nextWall - wall >= budget || nextWall < wall,
          remaining: (now, nextWall) => Math.max(0, Math.ceil((budget - Math.max(now - start, nextWall - wall)) / 1000)),
        };
        if (!timer.current) timer.current = setInterval(() => {
          if (deadlineRef.current?.expired(performance.now(), Date.now())) conceal.current();
        }, 100);
        return true;
      }} />}
    {copyError && <Notice error>{english ? 'Copy failed.' : 'Kopieren fehlgeschlagen.'}</Notice>}
    {captureBlocked && <Notice error>{captureProtectionHint(english)}</Notice>}
    {error && <Notice error>{english ? 'Test read rejected. No automatic reset.' : 'Testnachricht abgelehnt. Kein automatischer Reset.'}</Notice>}
    {prompt.element}
  </TappableMessageCard>;
}
