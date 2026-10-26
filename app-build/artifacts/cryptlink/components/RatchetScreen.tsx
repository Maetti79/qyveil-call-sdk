import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Modal, Platform, Pressable, RefreshControl, Share, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Feather } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { TextInput } from '@/components/LocalizedTextInput';
import { KeyboardAwareScrollViewCompat as ScrollView } from '@/components/KeyboardAwareScrollViewCompat';
import { Action, AppText, Card, Notice, Screen, layout } from '@/components/ui';
import { LabReader } from '@/components/LabReader';
import { Chip, Details, Hint, LinkIn, LinkOut, OpStatus, PairScanner, QrOnly, StepHead, readLink, type Op } from '@/components/pairing/kit';
import { MessageCardIcon } from '@/components/TappableMessageCard';
import { ConversationDock } from '@/components/ConversationDock';
import { chronologicalMessageIds, shortMessageTime } from '@/lib/message-time';
import { contactInitials } from '@/lib/contact-initials';
import { watchInboxImported } from '@/lib/transport/inbox-events';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';
import { labAvailable as previewAvailable, ratchetAvailable, labLink as makeLink, labRequest as request, messageOptionsAvailable, MAX_LAB_LINK, type LabPeer } from '@/lib/ratchet-lab';
import { acceptScannedPairing } from '@/lib/qr-pairing';
import { hideRead } from '@/lib/reading';
import { NearbyPairingWizard } from '@/components/NearbyPairingWizard';
import { nearbyPairingAvailable } from '@/lib/nearby';
import { transferPreferences } from '@/lib/transfer-preferences';
import { verifyNearbyPairing, type StagedNearbyPairing } from '@/lib/nearby-pairing';
import { useAutomaticMessageImport } from '@/hooks/useAutomaticMessageImport';
import { useVault } from '@/providers/VaultProvider';
import { useAppLock } from '@/providers/AppLockProvider';
import { useConversationTabs } from '@/providers/ConversationTabsProvider';
import { browserFailureReason } from '@/lib/browser-ratchet';
import { MessageOptionsModal } from '@/components/MessageOptionsModal';
import { LocationAttachment } from '@/components/LocationAttachment';
import { pickImage } from '@/lib/image-attachments/picker';
import { pickFile, type PickedFile } from '@/lib/file-attachments/picker';
import { prepareFile } from '@/lib/file-attachments/message';
import { VoiceRecordingModal } from '@/components/VoiceRecordingModal';
import type { PickedVoice } from '@/lib/voice-messages/recording';
import { prepareImage } from '@/lib/image-attachments/message';
import { base64 } from '@scure/base';
import { NO_OPTIONS, optionsActive, optionsKey, sendFields, type MessageOptions } from '@/lib/message-options';
import { PushMessageAction, PushTransportPanel, usePushTransport, pushFailure } from '@/components/PushTransportPanel';
import { MessageTransferActions } from '@/components/MessageTransferActions';
import { liveCalls } from '@/lib/live-calls/controller';
import { transportService } from '@/lib/transport/service';

type Remove = { operation: 'Retire' | 'DeleteMessage'; id?: string; message?: string };
type Step = 'gate' | 'home' | 'add' | 'join' | 'nearby' | 'show' | 'reply' | 'old' | 'chat' | 'manage';

export function RatchetScreen({ production, home = false }: { production: boolean; home?: boolean }) {
  const { language } = useLanguage(); const en = language === 'en'; const c = useColors();
  const { settings } = useVault();
  const methods = transferPreferences(settings.transfers);
  const [pairingTransport, setPairingTransport] = useState<'local'|'audio'>('local');
  const appLock = useAppLock();
  const isBrowser = Platform.OS === 'web';
  const preview = !production || isBrowser;
  const t = (de: string, english: string) => en ? english : de;
  const available = Platform.OS === 'web' ? previewAvailable : production ? ratchetAvailable : previewAvailable;
  const labRequest = <T,>(value: Record<string, unknown>) => request<T>(value, production);
  const labLink = (value: string) => makeLink(value, production);
  const params = useLocalSearchParams<{ test?: string; packet?: string; incoming?: string; old?: string }>();

  const [accepted, setAccepted] = useState(false);
  const [peers, setPeers] = useState<LabPeer[]>([]);
  const [selected, setSelected] = useState('');
  const peer = peers.find(p => p.id === selected);
  const [view, setView] = useState<'home' | 'add' | 'join' | 'nearby'>('home');
  const [done, setDone] = useState<string[]>([]);
  const [again, setAgain] = useState(false);
  const [managing, setManaging] = useState(false);
  const [oldLink, setOldLink] = useState(false);
  const [input, setInput] = useState('');
  const [text, setText] = useState('');
  const [image, setImage] = useState<({ base64: string; width: number; height: number; name?: never } | ((PickedFile | PickedVoice) & { width?: never; height?: never })) | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const voiceDraft = useRef<PickedVoice | null>(null);
  const imagePick = useRef(0);
  const unlockedNow = useRef(appLock.unlocked);
  unlockedNow.current = appLock.unlocked;
  useEffect(() => {
    if (!appLock.unlocked) { setImage(null); setVoiceOpen(false); voiceDraft.current = null; imagePick.current++; }
  }, [appLock.unlocked]);
  useEffect(() => {
    setImage(null); setVoiceOpen(false); voiceDraft.current = null; imagePick.current++;
    return () => { imagePick.current++; };
  }, [selected]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background') { setImage(null); voiceDraft.current = null; imagePick.current++; }
    });
    return () => sub.remove();
  }, []);
  const [name, setName] = useState('');
  const [renewalOutput, setRenewalOutput] = useState('');
  const [mode, setMode] = useState<'send' | 'receive' | null>(null);
  const [visibleMessage, setVisibleMessage] = useState<string | null>(null);
  const [visibleMessages, setVisibleMessages] = useState<Set<string>>(new Set());
  // Session-only evidence: do not invent a persistent receipt after reopening.
  const [nearbyAcknowledged, setNearbyAcknowledged] = useState<Set<string>>(new Set());
  const [sharedMessages, setSharedMessages] = useState<Set<string>>(new Set());
  const [remove, setRemove] = useState<Remove | null>(null);
  const [ops, setOps] = useState<Record<string, Op>>({});
  const [busyKey, setBusyKey] = useState('');
  const [probe, setProbe] = useState<'idle' | 'checking' | 'failed' | 'empty'>('idle');
  const probeEpoch = useRef(0);
  const unlockedRef = useRef(appLock.unlocked);
  unlockedRef.current = appLock.unlocked;
  useEffect(() => { probeEpoch.current++; if (!appLock.unlocked) { setManaging(false); setRemove(null); } }, [appLock.unlocked]);
  useFocusEffect(useCallback(() => () => { probeEpoch.current++; }, []));
  const busy = !!busyKey;
  const pushOn = methods.push && production && !!peer?.confirmed;
  const push = usePushTransport({ production: production && methods.push, unlocked: appLock.unlocked, contactId: pushOn ? peer?.id : undefined });
  const browserFailed = Platform.OS === 'web' && !!browserFailureReason();
  const active = useRef(true);
  const working = useRef(false);
  const scrollTop = useRef(0);
  const pullStart = useRef<number | null>(null);
  const draft = useRef<Record<string, unknown> | null>(null);
  const [opts, setOpts] = useState<MessageOptions>(NO_OPTIONS);
  const [optsOpen, setOptsOpen] = useState(false);
  const [incoming, setIncoming] = useState<string | null>(null);
  const inputStyle = [layout.input, { color: c.foreground, borderColor: c.input }];

  const setOp = (key: string, op?: Op) => setOps(o => { const n = { ...o }; if (op) n[key] = op; else delete n[key]; return n; });
  const refresh = useCallback(async () => {
    const value = await request<{ connections: LabPeer[] }>({ operation: 'List' }, production);
    if (active.current) setPeers(value.connections);
  }, [production]);
  useEffect(() => watchInboxImported(() => {
    if (production && active.current && unlockedRef.current) {
      void refresh().catch(() => setOp('load', { state: 'error',
        text: t('Empfang gespeichert. Öffne die Kontakte erneut, um die Liste zu aktualisieren.', 'Received packets stored. Reopen Contacts to refresh the list.') }));
    }
  }), [production, refresh, en]);

  useFocusEffect(useCallback(() => {
    active.current = true;
    if (accepted && available) {
      setOp('load', { state: 'busy', text: t('Wird geladen …', 'Loading …') });
      void refresh().then(() => setOp('load')).catch(() => setOp('load', { state: 'error',
        text: t('Deine Kontakte konnten nicht geladen werden. Öffne die Kontakte erneut – nichts wurde gelöscht.', 'Your contacts could not be loaded. Reopen Contacts—nothing was deleted.') }));
    }
    return () => { active.current = false; hideRead(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accepted, available, refresh, en]));
  // Skip the intro when saved contacts exist; never creates or deletes anything.
  useFocusEffect(useCallback(() => {
    if (accepted || !available || !appLock.unlocked || probe !== 'idle' || working.current) return;
    working.current = true; setProbe('checking'); const mine = probeEpoch.current;
    const stale = () => mine !== probeEpoch.current || !active.current || !unlockedRef.current;
    void request<{ connections: LabPeer[] }>({ operation: 'List' }, production).then(v => {
      if (stale()) { setProbe('idle'); return; }
      setPeers(v.connections);
      if (v.connections.length) { setAccepted(true); setProbe('idle'); } else setProbe('empty');
    }).catch(() => { setProbe(stale() ? 'idle' : 'failed'); }).finally(() => { working.current = false; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accepted, available, appLock.unlocked, probe, busyKey, production]));
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') { hideRead(); setRemove(null); }
      if (state === 'background') { setVoiceOpen(false); setText(''); setOpts(NO_OPTIONS); setOptsOpen(false); draft.current = null; }
    });
    return () => sub.remove();
  }, []);
  useEffect(() => () => setOpts(NO_OPTIONS), []);
  useEffect(() => {
    const value = production ? params.packet : params.test;
    if (typeof value === 'string' && value.length <= MAX_LAB_LINK) setIncoming(value);
    if (params.old || params.incoming) setOldLink(true);
  }, [params.test, params.packet, params.old, params.incoming, production]);
  // Opened links can route to message import, never Read or contact creation.
  useEffect(() => {
    const value = incoming;
    if (!accepted || !value) return;
    setIncoming(null);
    try {
      const { info } = readLink(value, production, t);
      if (info.kind === 'offer' || info.kind === 'answer') { setOldLink(true); return; }
      const match = peers.find(p => p.id === info.connection && p.confirmed);
      if (info.kind === 'message' && match) {
        if (match.id !== selected) choose(match); else hideRead();
        setManaging(false); setRemove(null);
        setMode('receive'); setDone(d => [...d, match.id]); setInput(value);
      }
    } catch { setOldLink(true); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accepted, peers, incoming, selected]);

  async function run(key: string, busyText: string, work: () => Promise<string | void>, fail: string) {
    if (working.current) return false;
    working.current = true; setBusyKey(key); setOp(key, { state: 'busy', text: busyText });
    try {
      const ok = await work();
      if (!active.current) return false;
      let stale = false;
      try { await refresh(); } catch (error) { if (key === 'pull-refresh') throw error; stale = true; }
      const tail = stale ? t(' Liste nicht aktualisiert – Kontakte erneut öffnen.', ' List not updated—reopen Contacts.') : '';
      setOp(key, ok || stale ? { state: 'ok', text: (ok || '') + tail } : undefined);
      return true;
    } catch (e) {
      if (active.current) setOp(key, { state: 'error', text: e instanceof Hint ? e.message : fail });
      return false;
    } finally {
      working.current = false;
      setBusyKey('');
      if (!active.current) setOp(key);
    }
  }
  function choose(p: LabPeer) {
    Keyboard.dismiss(); setMode(null);
    hideRead(); setName(p.name ?? ''); setSelected(p.id); setManaging(false); setText(''); setOpts(NO_OPTIONS); setOptsOpen(false); setAgain(false);
    setRenewalOutput(''); setInput(''); setRemove(null); draft.current = null; setOps({});
  }
  function overview() {
    hideRead(); setSelected(''); setManaging(false); setView('home'); setInput(''); setText(''); setRenewalOutput(''); setRemove(null); draft.current = null; setOps({});
  }

  // ---- step from real saved state ----
  let step: Step = !accepted ? 'gate' : view;
  if (accepted && peer) {
    const quiet = !peer.pending.length && !peer.archives.length && !peer.outbox.length;
    step = peer.confirmed ? (peer.role === 'answer' && quiet && !done.includes(peer.id) ? 'reply' : 'chat')
      : peer.role === 'offer' && !peer.code ? 'show' : 'old';
    if (step === 'chat' && managing && !again) step = 'manage';
  }
  const label = (p: LabPeer) => p.name || `${t('Kontakt', 'Contact')} ${p.id.slice(0, 4).toUpperCase()}`;
  const status = (p: LabPeer) => p.confirmed ? t('Bereit', 'Ready')
    : p.role === 'offer' && !p.code ? t('Wartet auf deinen Scan', 'Waiting for your scan') : t('Bitte neu hinzufügen', 'Please add again');
  let peerLink = '';
  try { if (peer) peerLink = labLink(peer.bundle); } catch { peerLink = ''; }

  // ---- contact codes: only from the camera callback ----
  const notContact = t('Das ist kein Qyveil-Code. Den Code scannen, den Qyveil auf dem Telefon der anderen Person zeigt.', 'That is not a Qyveil code. Scan the code Qyveil shows on the other person’s phone.');
  function checkScan(data: string, kind: 'offer' | 'answer', id?: string) {
    let parsed;
    try { parsed = readLink(data, production, t); } catch (e) { throw e instanceof Hint && /Vorschau|preview|Variante|variant/.test(e.message) ? e : new Hint(notContact); }
    const { raw, info } = parsed;
    if (info.kind === 'message') throw new Hint(t('Das ist eine Nachricht, kein Kontakt-Code.', 'That is a message, not a contact code.'));
    if (info.kind !== 'offer' && info.kind !== 'answer') throw new Hint(notContact);
    if (kind === 'offer' && info.kind === 'answer') throw new Hint(t('Diesen Code braucht die Person, die ihren Code zuerst gezeigt hat. Bitte die andere Person „Meinen Code zeigen“ antippen lassen und dann scannen.', 'This code is for the person who showed theirs first. Ask them to tap “Show my code”, then scan it.'));
    if (kind === 'answer' && info.kind === 'offer') throw new Hint(info.connection === id
      ? t('Das ist dein eigener Code. Scanne den Code auf dem Telefon der anderen Person.', 'That is your own code. Scan the code on the other person’s phone.')
      : t('Die andere Person soll zuerst deinen Code scannen. Danach zeigt sie den Code, den du hier scannst.', 'They need to scan your code first. Then they show the code you scan here.'));
    if (kind === 'answer' && info.connection !== id) throw new Hint(t('Dieser Code gehört zu einer anderen Einladung. Die andere Person soll deinen aktuellen Code neu scannen.', 'This code belongs to a different invite. Ask them to scan your current code again.'));
    if (kind === 'offer' && peers.some(p => p.id === info.connection)) throw new Hint(t('Diese Person ist schon in deiner Liste. In der Übersicht öffnen.', 'This person is already in your list. Open them from the overview.'));
    return raw;
  }
  const scanTheirs = async (data: string) => {
    if (working.current) throw new Hint(t('Einen Moment – vorherige Aktion läuft noch.', 'One moment – the previous action is still running.'));
    const raw = checkScan(data, 'offer');
    working.current = true;
    try {
      const p = await acceptScannedPairing({ raw, kind: 'offer', production }, labRequest);
      await refresh().catch(() => undefined); choose(p);
    } finally { working.current = false; }
  };
  const scanReturn = (p: LabPeer) => async (data: string) => {
    if (working.current) throw new Hint(t('Einen Moment – vorherige Aktion läuft noch.', 'One moment – the previous action is still running.'));
    const raw = checkScan(data, 'answer', p.id);
    working.current = true;
    try {
      const next = await acceptScannedPairing({ raw, kind: 'answer', id: p.id, production }, labRequest);
      await refresh().catch(() => undefined); choose(next);
    } finally { working.current = false; }
  };
  const startShow = () => run('offer', t('Code wird erstellt …', 'Creating your code …'), async () => {
    const p = await labRequest<LabPeer>({ operation: 'Offer' }); choose(p);
  }, t('Dein Code konnte nicht erstellt werden. Bei 8 Kontakten zuerst einen entfernen, sonst erneut versuchen.', 'Your code could not be created. With 8 contacts, remove one first; otherwise try again.'));

  const nearbyOk = methods.local && production && !isBrowser && nearbyPairingAvailable;
  async function nearbyGuard<T>(work: () => Promise<T>): Promise<T> {
    if (working.current) throw new Hint(t('Einen Moment – vorherige Aktion läuft noch.', 'One moment – the previous action is still running.'));
    if (!(pairingTransport==='audio'?methods.audio:nearbyOk) || !available || !unlockedRef.current || !active.current) throw new Hint(t('Gerade nicht möglich. Qyveil entsperren und im Vordergrund lassen.', 'Not possible right now. Unlock Qyveil and keep it in the foreground.'));
    working.current = true; setBusyKey('nearby');
    try { const r = await work(); await refresh().catch(() => undefined); return r; }
    finally { working.current = false; setBusyKey(''); }
  }
  const nearbyOffer = () => nearbyGuard(() => labRequest<LabPeer>({ operation: 'Offer' }));
  const nearbyVerify = (stage: StagedNearbyPairing, qr: string) => nearbyGuard(() => verifyNearbyPairing(stage, qr, labRequest));
  function nearbyDone(p: LabPeer) {
    setPeers(list => [...list.filter(x => x.id !== p.id), p]);
    choose(p); setDone(d => d.includes(p.id) ? d : [...d, p.id]); setView('home');
  }

  // ---- messages ----
  const renewal = useRef<Record<string, string>>({});
  const renewKeys = (p: LabPeer) => run('renew', t('Schlüssel werden erneuert …', 'Renewing keys …'), async () => {
    const saved = p.recovery_packet || p.recovery_ack;
    renewal.current[p.id] ??= Crypto.randomUUID().replaceAll('-', '');
    const result = await labRequest<{ packet: string }>(saved
      ? { operation: 'Resend', id: p.id, message: saved }
      : { operation: 'UpdateKeys', id: p.id, operation_id: renewal.current[p.id] });
    setRenewalOutput(labLink(result.packet));
    delete renewal.current[p.id];
    return t('Paket unten teilen. Die andere Person öffnet es mit „Lesen“ und teilt die Bestätigung zurück. Diese hier öffnen. Nur eine Person startet; bei gleichzeitigem Start neu koppeln.', 'Share the packet below. The other person opens it with “Read” and shares the confirmation back. Open it here. Only one person starts; if both start simultaneously, pair again.');
  }, t('Erneuerung nicht möglich. Erst offene Nachrichten lesen und die vorige Erneuerung abschließen. Bei widersprüchlichen Erneuerungen direkt neu koppeln; keine Daten wurden zurückgesetzt.', 'Cannot renew. Read pending messages and finish the previous renewal first. If renewals conflict, pair directly again; no data was reset.'));
  const send = (p: LabPeer, attachment = image) => run('send', t('Wird vorbereitet …', 'Preparing …'), async () => {
    if (optionsActive(opts) && !messageOptionsAvailable) throw new Hint(t('Neuer iPhone-Build erforderlich für Nachrichtenoptionen. Nichts wurde gesendet.', 'New iPhone build required for message options. Nothing was sent.'));
    if (!draft.current) {
      const message = Crypto.randomUUID().replaceAll('-', '');
      let body = text;
      if (attachment) {
        const epoch = imagePick.current;
        const binding = await labRequest<{ own: string; peer: string }>({ operation: 'TransportExport', id: p.id });
        const bytes = base64.decode(attachment.base64);
        try {
          const bound = { connection: p.id, message, sender: binding.own, recipient: binding.peer };
          body = (await (attachment.name !== undefined ? prepareFile(bytes, attachment.name, bound, 'voice' in attachment && attachment.voice === true)
            : prepareImage(bytes, attachment.width, attachment.height, bound))).text;
        }
        finally { bytes.fill(0); }
        if (!unlockedNow.current || epoch !== imagePick.current || AppState.currentState !== 'active') {
          throw new Error('Image send cancelled after lock or contact change');
        }
      }
      draft.current = { operation: 'Send', id: p.id, operation_id: message, text: body, created_at: Date.now(),
        reply_to: null, ...(messageOptionsAvailable ? sendFields(opts) : {}), opts_key: optionsKey(opts) };
    }
    const operation = draft.current;
    const { opts_key: _k, ...wire } = operation;
    await labRequest<{ packet: string }>(wire);
    setText(''); setImage(null); setOpts(NO_OPTIONS); draft.current = null;
    // Encryption is already committed. A transport failure must never retry Send.
    if (pushOn) {
      const message = String(operation.operation_id);
      try {
        await transportService.send(p.id, message);
        push.reload();
      } catch (e) {
        setOp(`msg:${message}`, pushFailure(e, t, t(
          'Automatischer Push nicht gestartet. Nachricht gespeichert; unten erneut senden oder einen anderen Weg wählen.',
          'Automatic Push did not start. Message saved; retry below or choose another transfer method.')));
      }
    }
  }, t('Senden hat nicht geklappt. Dein Text ist noch da – erneut tippen sendet dieselbe Nachricht ohne Doppel. Zu lang? Kürzen.', 'Sending did not work. Your text is still here – tapping again sends the same message without a duplicate. Too long? Shorten it.'));

  const openMsg = (p: LabPeer, value = input) => run('import', t('Nachricht wird geprüft …', 'Checking message …'), async () => {
    let parsed;
    try { parsed = readLink(value, production, t); } catch (e) { throw e instanceof Hint ? e : new Hint(t('Das ist keine Qyveil-Nachricht.', 'That is not a Qyveil message.')); }
    const { raw, info } = parsed;
    if (info.kind === 'offer' || info.kind === 'answer') throw new Hint(t('Das ist ein Kontakt-Code, keine Nachricht. Kontakte werden nur per Kamera direkt vom anderen Telefon hinzugefügt.', 'That is a contact code, not a message. Contacts are only added by scanning the other phone directly.'));
    if (info.kind !== 'message') throw new Hint(t('Das ist keine Qyveil-Nachricht. Den Nachrichtenlink einfügen, den du bekommen hast.', 'That is not a Qyveil message. Paste the message link you received.'));
    // The envelope selects an existing connection, never a new contact or Read.
    // Import checks the packet; plaintext still requires tapping its card.
    const target = peers.find(x => x.id === info.connection && x.confirmed);
    if (!target) throw new Hint(t('Diese Nachricht gehört zu niemandem in deiner Liste.', 'This message does not belong to anyone in your list.'));
    const result = await labRequest<{ id: string; duplicate: boolean }>({
      operation: 'Import', packet: raw,
      // Older installed iPhone engines reject unknown request fields. Only the
      // updated engine advertises protected timestamp support.
      ...(target.message_time_support === 1 ? { received_at: Date.now() } : {}),
    });
    if (!active.current || !unlockedRef.current) return;
    if (target.id !== p.id) choose(target); else hideRead();
    setManaging(false); setRemove(null); setAgain(false);
    setMode('receive'); setDone(d => d.includes(target.id) ? d : [...d, target.id]);
    setInput(current => current === value ? '' : current);
    return result.duplicate ? t('Diese Nachricht ist schon da.', 'You already have this message.') : t('Erhalten. Zum Lesen die Nachrichtenkarte antippen.', 'Received. Tap the message card to read.');
  }, t('Diese Nachricht lässt sich nicht öffnen. Vielleicht schon gelesen oder unvollständig. Bitte erneut schicken lassen.', 'This message cannot be opened. It may be read already or incomplete. Ask them to send it again.'));

  useAutomaticMessageImport({
    value: input, scope: `${production}:${peer?.id ?? ''}`, busy,
    enabled: accepted && available && appLock.unlocked && step === 'chat' && mode === 'receive' && !!peer?.confirmed,
    onImport: value => {
      if (!peer || !active.current || working.current) return false;
      return openMsg(peer, value).then(() => undefined);
    },
  });

  const doRemove = (r: Remove) => run(`remove:${r.operation}:${r.message ?? ''}`, t('Wird gelöscht …', 'Deleting …'), async () => {
    hideRead();
    await labRequest({ ...r });
    if (r.operation === 'Retire') { setManaging(false); setSelected(''); setView('home'); setRenewalOutput(''); draft.current = null; }
    setRemove(null);
    return r.operation === 'DeleteMessage' ? t('Nachricht gelöscht.', 'Message deleted.') : t('Gelöscht. Zum erneuten Schreiben neu hinzufügen.', 'Deleted. Add them again to write again.');
  }, t('Löschen hat nicht geklappt. Nichts wurde verändert. Erneut versuchen.', 'Deleting did not work. Nothing was changed. Try again.'));

  function confirmRemove(r: Remove) {
    if (!remove || remove.operation !== r.operation || remove.message !== r.message) return null;
    const key = `remove:${r.operation}:${r.message ?? ''}`;
    const content = <>
      <Notice error>{r.operation === 'Retire' ? t('Diese Person und eure Nachrichten auf diesem Gerät endgültig entfernen?', 'Permanently remove this person and your messages on this device?')
          : t('Diese Nachricht endgültig löschen?', 'Permanently delete this message?')}</Notice>
      <View style={layout.row}>
        <View style={{ flex: 1 }}><Action testID={`${key}-confirm`} label={t('Löschen', 'Delete')} danger busy={busyKey === key} disabled={busy} onPress={() => void doRemove(r)} /></View>
        <View style={{ flex: 1 }}><Action testID={`${key}-cancel`} label={t('Abbrechen', 'Cancel')} secondary disabled={busy} onPress={() => setRemove(null)} /></View>
      </View>
    </>;
    if (r.operation !== 'DeleteMessage') return <Animated.View entering={FadeInDown.duration(180)} style={{ gap: 10 }}>{content}</Animated.View>;
    return <Modal visible transparent animationType="fade" onRequestClose={() => { if (!busy) setRemove(null); }}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.65)' }}>
        <View testID="message-delete-modal" accessibilityViewIsModal
          style={{ width: '100%', maxWidth: 480, alignSelf: 'center', backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 16, padding: 20, gap: 16 }}>
          <AppText literal variant="label" accessibilityRole="header">{t('Nachricht löschen?', 'Delete message?')}</AppText>
          {content}
          <OpStatus op={ops[key]} testID="message-delete-status" />
        </View>
      </View>
    </Modal>;
  }
  const opOf = (r: Remove) => ops[`remove:${r.operation}:${r.message ?? ''}`];

  const technical = <>
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Ende-zu-Ende-Verschlüsselung.', 'End-to-end encryption.')}</AppText>
    {production && <AppText literal variant="small" style={{ color: c.mutedForeground }}>
      {t('MLS · ML-KEM-768 + X25519 · ML-DSA-44. Die Post-Quantum-Ciphersuite basiert auf IETF-Entwürfen.', 'MLS · ML-KEM-768 + X25519 · ML-DSA-44. The post-quantum ciphersuite follows IETF drafts.')}
    </AppText>}
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Grenzen: 8 Kontakte, je 100 Nachrichten insgesamt (gesendet und empfangen). Bei neuen Nachrichten werden die ältesten automatisch gelöscht. Gelöschte Nachrichten sind nicht wiederherstellbar.', 'Limits: 8 contacts, 100 messages per contact (sent and received combined). New messages automatically replace the oldest. Deleted messages cannot be recovered.')}</AppText>
  </>;
  const back = (onPress: () => void) =>
    <Pressable testID="pair-back" accessibilityRole="button" accessibilityLabel={t('Zurück zu den Kontakten', 'Back to contacts')} onPress={onPress} disabled={busy} hitSlop={8} style={st.back}>
      <Feather name="arrow-left" size={15} color={c.mutedForeground} />
      <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Kontakte', 'Contacts')}</AppText>
    </Pressable>;
  const direct = t('Direkt vom Bildschirm der anderen Person scannen – keine weitergeleiteten Fotos oder Screenshots.', 'Scan directly from the other person’s screen – no forwarded photos or screenshots.');

  const chat = step === 'chat' && !again && !!peer;
  const { setHidden: setTabsHidden } = useConversationTabs();
  useFocusEffect(useCallback(() => {
    setTabsHidden(home && chat);
    return () => setTabsHidden(false);
  }, [home, chat, setTabsHidden]));
  const contactHeader = chat || (step === 'manage' && !!peer);
  const canRefresh = accepted && available && appLock.unlocked && !busy;
  const [callNote, setCallNote] = useState('');
  const startCall = (p: LabPeer, callMode: 'audio' | 'video') => {
    setCallNote('');
    if (!liveCalls.available()) { setCallNote(t('Anrufe sind in diesem Build oder mit dieser Einstellung nicht verfügbar. Es wurde kein Anruf gestartet.', 'Calls are unavailable in this build or with these settings. No call was started.')); return; }
    void liveCalls.start(p.id, p.name || `${t('Kontakt', 'Contact')} ${p.id.slice(0, 4).toUpperCase()}`, callMode)
      .catch(() => setCallNote(t('Anruf nicht gestartet. In den Einstellungen Push und diese Anrufart aktivieren.', 'Call not started. Enable Push and this call type in Settings.')));
  };
  const pullRefresh = () => {
    if (!canRefresh || working.current) return;
    void run('pull-refresh', t('Wird aktualisiert …', 'Refreshing …'), async () => {
      hideRead();
      // Only reload saved state/status; do not import, Read, reset, or recreate a pairing.
      if (pushOn) push.reload();
    }, t('Aktualisierung fehlgeschlagen. Deine Daten bleiben unverändert. Zum Wiederholen nach unten ziehen.',
      'Refresh failed. Your data is unchanged. Pull down to retry.'));
  };
  const composer = chat && peer ? <View testID="pair-composer" style={{ gap: 12 }}>
    <View testID="pair-mode-tabs" style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: c.border }}>
      {(['send', 'receive'] as const).map(value => {
        const active = mode === value;
        const accent = value === 'send' ? c.primary : c.receive;
        const color = active ? accent : c.mutedForeground;
        const label = value === 'send' ? t('Verschlüsseln', 'Encrypt') : t('Entschlüsseln', 'Decrypt');
        return <Pressable key={value} testID={`mode-${value}`} accessibilityRole="tab"
          accessibilityLabel={label} accessibilityState={{ selected: active, expanded: active, disabled: busy }}
          accessibilityHint={active ? t('Erneut antippen, um den Eingabebereich einzuklappen.', 'Tap again to collapse the input panel.') : t('Antippen, um den Eingabebereich zu öffnen.', 'Tap to expand the input panel.')}
          disabled={busy} onPress={() => {
            Keyboard.dismiss(); setOptsOpen(false);
            setMode(current => current === value ? null : value);
          }}
          style={({ pressed }) => ({
            flex: 1, minHeight: 48, paddingHorizontal: 8, paddingVertical: 12,
            flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
            borderBottomWidth: 2, borderBottomColor: active ? accent : 'transparent',
            opacity: busy ? .4 : pressed ? .7 : 1,
          })}>
          <Feather name={value === 'send' ? 'lock' : 'unlock'} size={18} color={color} />
          <AppText literal style={{ color, fontWeight: active ? '600' : '400', flexShrink: 1, textAlign: 'center' }}>{label}</AppText>
        </Pressable>;
      })}
    </View>
    {mode === 'send' && <View testID="pair-send-panel" style={{ gap: 12 }}>
      {!peer.can_send && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{peer.recovery_pending
        ? t('Erneuerung läuft: Paket teilen und die Bestätigung der anderen Person mit „Lesen“ öffnen. Bis dahin ist Senden gesperrt.', 'Renewal pending: share the packet and open the other person’s confirmation with “Read”. Sending is blocked until then.')
        : t('Die andere Person schreibt zuerst. Öffne ihre Nachricht oben – danach kannst du antworten.', 'The other person writes first. Open their message above – then you can reply.')}</AppText>}
      <View style={{ position: 'relative' }}>
        <TextInput testID="pair-text" accessibilityLabel={t('Nachricht', 'Message')} placeholder={t('Nachricht · max. 700 Zeichen', 'Message · max. 700 characters')}
          placeholderTextColor={c.mutedForeground} multiline value={text} onChangeText={v => { setText(v); draft.current = null; setOp('send'); }}
          editable={!busy && peer.can_send && !image} maxLength={700} style={[inputStyle, { minHeight: 90, paddingBottom: 32 }]} />
        <AppText literal testID="pair-text-remaining" pointerEvents="none"
          accessibilityLabel={t(`${Math.max(0, 700 - text.length)} Zeichen übrig`, `${Math.max(0, 700 - text.length)} characters remaining`)}
          style={{ position: 'absolute', right: 10, bottom: 6, fontSize: 11, lineHeight: 14, color: c.inputCounter }}>
          {Math.max(0, 700 - text.length)}
        </AppText>
      </View>
      {image && <View style={layout.row}>
        <AppText literal variant="small">{image.name ?? `${t('Bild', 'Image')} · ${image.width} × ${image.height}`} · {Math.ceil(image.base64.length * 3 / 4096)} KiB</AppText>
        <Chip icon="x" label={t('Entfernen', 'Remove')} disabled={busy} onPress={() => { setImage(null); draft.current = null; }} />
      </View>}
      <View style={[layout.row, { alignItems: 'center', justifyContent: 'space-between' }]}>
        <LocationAttachment key={peer.id} english={en} disabled={busy || !peer.can_send || !appLock.unlocked}
          text={text} onChange={value => { setImage(null); setText(value); draft.current = null; setOp('send'); }}
          onVoice={() => {
            if (text.trim() || image) {
              setOp('send', { state: 'error', text: t('Sprachnachrichten sind eigene Nachrichten. Den Entwurf zuerst senden oder entfernen.', 'Voice messages are separate messages. Send or remove the draft first.') }); return;
            }
            hideRead(); Keyboard.dismiss(); setVoiceOpen(true);
          }}
          onFile={() => {
            if (text.trim()) { setOp('send', { state: 'error', text: t('Dateien sind eigene Nachrichten. Text zuerst senden oder entfernen.', 'Files are separate messages. Send or remove the text first.') }); return; }
            const mine = ++imagePick.current;
            void pickFile().then(value => {
              if (mine === imagePick.current && active.current && unlockedNow.current && value) { setImage(value); draft.current = null; setOp('send'); }
            }).catch(error => {
              if (mine === imagePick.current) setOp('send', { state: 'error', text:
                String(error).includes('FILE_TOO_LARGE') ? t('Datei zu groß. Maximal 1 MiB; Dateien werden nicht verkleinert.', 'File too large. Maximum 1 MiB; files are not resized.')
                : t('Dateiauswahl fehlgeschlagen. Ein neuer iOS-Build ist erforderlich; versuche es erneut.', 'File selection failed. A new iOS build is required; please retry.') });
            });
          }}
          onImage={source => {
            if (text.trim()) { setOp('send', { state: 'error', text: t('Bild als eigene Nachricht: Text zuerst senden oder entfernen.', 'Images are separate messages: send or remove the text first.') }); return; }
            const mine = ++imagePick.current;
            void pickImage(source).then(value => { if (mine === imagePick.current && active.current && value) { setImage(value); draft.current = null; setOp('send'); } })
              .catch(error => { if (mine === imagePick.current) setOp('send', { state: 'error', text: error instanceof Error && error.message === 'CAMERA_PERMISSION_DENIED'
                ? t('Kamerazugriff nicht erlaubt. Bitte in den iPhone-Einstellungen für Qyveil freigeben.', 'Camera access denied. Allow it for Qyveil in iPhone Settings.')
                : t('Bild nicht verfügbar. Neuer iOS-Build erforderlich; maximal 1 MB nach Verkleinerung.', 'Image unavailable. New iOS build required; maximum 1 MB after resizing.') }); });
          }} />
        <Pressable testID="pair-options" accessibilityRole="button" disabled={busy || !peer.can_send}
          accessibilityLabel={t('Nachrichtenoptionen', 'Message options')} onPress={() => setOptsOpen(true)} hitSlop={8}
          style={{ flex: 1, minWidth: 44, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: busy || !peer.can_send ? .4 : 1 }}>
          <Feather name="sliders" size={18} color={optionsActive(opts) ? c.primary : c.mutedForeground} />
          <AppText literal variant="small" style={{ flexShrink: 1, color: optionsActive(opts) ? c.primary : c.mutedForeground }}>
            {optionsActive(opts) ? [opts.oneTime && t('Einmalig', 'One-time'), opts.password && t('Passwort', 'Password')].filter(Boolean).join(' · ') : t('Optionen', 'Options')}</AppText>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Action testID="pair-send" label={t('Verschlüsseln', 'Encrypt')} icon="lock" busy={busyKey === 'send'} disabled={busy || !peer.can_send || (!text && !image)} onPress={() => void send(peer)} />
        </View>
      </View>
      {!messageOptionsAvailable && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Nachrichtenoptionen brauchen einen neuen iPhone-Build.', 'Message options need a new iPhone build.')}</AppText>}
      <MessageOptionsModal visible={optsOpen && messageOptionsAvailable} value={opts} t={t} onClose={() => setOptsOpen(false)}
        onApply={v => { setOpts(v); draft.current = null; setOp('send'); setOptsOpen(false); }} />
      <OpStatus op={ops.send} testID="pair-send-status" />
    </View>}
    {mode === 'receive' && <View testID="pair-receive-panel" style={{ gap: 12 }}>
      <LinkIn tone="receive" testID="pair-import-link" value={input} onChange={setInput} t={t} disabled={busy} methods={methods} placeholder={t('Nachrichtenlink einfügen', 'Paste message link')} />
      {ops.import?.state === 'error' && <Chip tone="receive" testID="pair-import-retry" icon="refresh-cw"
        label={t('Erneut versuchen', 'Retry')} disabled={busy || !input.trim()} onPress={() => void openMsg(peer)} />}
      <OpStatus op={ops.import} testID="pair-import-status" />
    </View>}
  </View> : null;

  return <Screen title={contactHeader && peer ? `Qyveil · ${label(peer)}` : t('Qyveil · Verbindungen', 'Qyveil · Connections')} literalTitle back={!home && !contactHeader} bottom={!chat}
    right={contactHeader && peer ? <View testID="pair-header-avatar" style={[st.avatar, { backgroundColor: c.secondary }]}>
      <AppText literal style={{ color: c.primary, fontWeight: '600' }}>{contactInitials(label(peer))}</AppText>
    </View> : undefined}>
    {chat && <View testID="pair-sticky-navigation" style={[layout.row, { justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 12 }]}>
      {back(overview)}
      <View style={[layout.row, { gap: 4 }]}>
        <Pressable testID="pair-call-audio" accessibilityRole="button" accessibilityLabel={t('Audioanruf', 'Audio call')} disabled={busy} hitSlop={8} onPress={() => startCall(peer!, 'audio')} style={st.back}>
          <Feather name="phone" size={17} color={c.receive} /></Pressable>
        <Pressable testID="pair-call-video" accessibilityRole="button" accessibilityLabel={t('Videoanruf', 'Video call')} disabled={busy} hitSlop={8} onPress={() => startCall(peer!, 'video')} style={st.back}>
          <Feather name="video" size={17} color={c.receive} /></Pressable>
      </View>
      <Pressable testID="pair-connection-manage" accessibilityRole="button" accessibilityLabel={t('Kontakt verwalten', 'Manage contact')} disabled={busy}
        onPress={() => { hideRead(); setVisibleMessage(null); setRemove(null); setManaging(true); }} hitSlop={8} style={st.back}>
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Kontakt verwalten', 'Manage contact')}</AppText>
        <Feather name="settings" size={15} color={c.mutedForeground} />
      </Pressable>
    </View>}
    {chat && !!callNote && <View style={{ paddingHorizontal: 18, paddingBottom: 10 }}><Notice error>{callNote}</Notice></View>}
    {step === 'manage' && peer && <View testID="pair-manage-screen" style={[layout.row, { justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 12 }]}>
      <Pressable testID="pair-manage-back" accessibilityRole="button" accessibilityLabel={t('Zurück zur Unterhaltung', 'Back to conversation')} disabled={busy}
        onPress={() => { setRemove(null); setManaging(false); }} hitSlop={8} style={st.back}>
        <Feather name="arrow-left" size={15} color={c.mutedForeground} />
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Unterhaltung', 'Conversation')}</AppText>
      </Pressable>
      <AppText literal variant="small" accessibilityRole="header" style={{ color: c.mutedForeground }}>{t('Kontakt verwalten', 'Manage contact')}</AppText>
    </View>}
    <ConversationDock composer={composer} home={home}>
    <ScrollView testID="pair-history-scroll" key={`${step}:${peer?.id ?? ''}:${again}`}
      style={{ flex: 1, minHeight: 0 }} enabled={!chat}
      alwaysBounceVertical
      refreshControl={!isBrowser ? <RefreshControl refreshing={busyKey === 'pull-refresh'} onRefresh={pullRefresh}
        enabled={canRefresh} tintColor={c.primary} colors={[c.primary]} /> : undefined}
      onScroll={event => { scrollTop.current = event.nativeEvent.contentOffset.y; }}
      scrollEventThrottle={16}
      onTouchStart={isBrowser ? event => {
        pullStart.current = canRefresh && scrollTop.current <= 0 ? event.nativeEvent.pageY : null;
      } : undefined}
      onTouchEnd={isBrowser ? event => {
        const start = pullStart.current; pullStart.current = null;
        if (start !== null && event.nativeEvent.pageY - start >= 70 && scrollTop.current <= 0) pullRefresh();
      } : undefined}
      onTouchCancel={isBrowser ? () => { pullStart.current = null; } : undefined}
      contentContainerStyle={[layout.page, { gap: 16, flexGrow: 1 }, home && !chat && { paddingBottom: 120 }]} keyboardShouldPersistTaps="handled">
      <OpStatus op={ops['pull-refresh']} testID="pair-refresh-status" />
      {oldLink && <Notice error>{t('Links zum Verbinden funktionieren nicht mehr. Triff die Person, lass sie ihren Code in Qyveil zeigen und tippe auf „Ihren Code scannen“.', 'Links for connecting no longer work. Meet the person, ask them to show their code in Qyveil, and tap “Scan their code”.')}</Notice>}
      {browserFailed && <>
        <Notice error>{t('Die Browser-Verbindung wurde unterbrochen. Seite neu laden, um gespeicherte Kontakte und Nachrichten wieder zu öffnen. Es wurde nichts automatisch gelöscht.', 'The browser connection was interrupted. Reload the page to reopen saved contacts and messages. Nothing was automatically deleted.')}</Notice>
        <Action label={t('Seite neu laden', 'Reload page')} disabled={busy} onPress={() => window.location.reload()} />
      </>}

      <Animated.View key={step + (peer?.id ?? '') + again} entering={FadeInDown.duration(220)} style={{ gap: 16 }}>
        {step === 'gate' && available && probe !== 'empty' && <>
          <OpStatus op={probe === 'failed' ? { state: 'error', text: t('Deine Kontakte konnten nicht geladen werden. Es wurde nichts gelöscht. „Erneut versuchen“ antippen.', 'Your contacts could not be loaded. Nothing was deleted. Tap “Try again”.') }
            : { state: 'busy', text: t('Kontakte werden geöffnet …', 'Opening contacts …') }} testID="pair-probe-status" />
          {probe === 'failed' && <Action testID="pair-probe-retry" label={t('Erneut versuchen', 'Try again')} icon="refresh-cw" onPress={() => setProbe('idle')} />}
        </>}
        {step === 'gate' && (!available || probe === 'empty') && <>
          <StepHead kicker="Qyveil" title={t('Private Nachrichten mit Menschen, die du triffst', 'Private messages with people you meet')}
            body={t('Ihr scannt einmal gegenseitig eure Codes. Danach könnt ihr schreiben.', 'You scan each other’s codes once. Then you can write.')} />
          {!available && <Notice error>{production && !isBrowser ? t('Diese Funktion braucht die neueste iPhone-Version von Qyveil. Bitte aktualisieren.', 'This needs the latest iPhone version of Qyveil. Please update.')
            : t('Die Vorschau kann in diesem Browser nicht starten. Einen aktuellen Browser verwenden.', 'The preview cannot start in this browser. Use a current browser.')}</Notice>}
          <Details title={t('Technische Details', 'Technical details')}>{technical}</Details>
          <Action testID="pair-accept" label={t('Weiter', 'Continue')} busy={busyKey === 'accept'} disabled={!available || busy} onPress={() => void (async () => {
            if (working.current) return; working.current = true; setBusyKey('accept');
            setOp('accept', { state: 'busy', text: t('Wird geöffnet …', 'Opening …') });
            try { await refresh(); setAccepted(true); setOp('accept'); }
            catch { setOp('accept', { state: 'error', text: t('Qyveil konnte deine Kontakte nicht öffnen. App schließen und neu öffnen – nichts wurde gelöscht.', 'Qyveil could not open your contacts. Close and reopen the app – nothing was deleted.') }); }
            finally { working.current = false; setBusyKey(''); }
          })()} />
          <OpStatus op={ops.accept} testID="pair-accept-status" />
        </>}

        {step === 'home' && <>
          <View style={{ gap: 8, marginTop: 4 }}>
            <View style={layout.row}>
              <AppText literal variant="small" style={{ flex: 1, color: c.mutedForeground, letterSpacing: 1 }}>{t('KONTAKTE', 'CONTACTS')}</AppText>
            </View>
            <OpStatus op={ops.load} testID="pair-load-status" />
            {peers.length === 0 && !ops.load && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Noch niemand hinzugefügt.', 'Nobody added yet.')}</AppText>}
            {peers.map(p => <Pressable key={p.id} testID={`pair-peer-${p.id.slice(0, 8)}`} accessibilityRole="button" accessibilityLabel={`${label(p)}, ${status(p)}`}
              disabled={busy} onPress={() => choose(p)} style={({ pressed }) => [st.peer, { borderColor: c.border, backgroundColor: c.card, opacity: pressed ? .7 : 1 }]}>
              <View style={[st.avatar, { backgroundColor: c.secondary }]}>
                <AppText literal style={{ color: p.confirmed ? c.primary : c.mutedForeground, fontWeight: '600' }}>{contactInitials(label(p))}</AppText>
              </View>
              <View style={{ flex: 1 }}>
                <AppText literal style={{ fontWeight: '600' }} numberOfLines={1}>{label(p)}</AppText>
                <AppText literal variant="small" style={{ color: p.confirmed ? c.primary : c.mutedForeground }}>{status(p)}</AppText>
              </View>
              <Feather name="chevron-right" size={18} color={c.mutedForeground} />
            </Pressable>)}
          </View>
          <Pressable testID="pair-add" accessibilityRole="button"
            hitSlop={6}
            accessibilityLabel={t('Kontakt hinzufügen', 'Add contact')}
            accessibilityState={{ disabled: busy || !available }}
            disabled={busy || !available}
            onPress={() => { setOps({}); setOldLink(false); setView('add'); }}
            style={({ pressed }) => ({
              width: 38, height: 38, borderRadius: 19, alignSelf: 'center',
              alignItems: 'center', justifyContent: 'center', marginVertical: 12,
              borderWidth: 2, borderColor: c.primary, backgroundColor: c.card,
              opacity: busy || !available ? .4 : pressed ? .65 : 1,
            })}>
            <Feather name="plus" size={18} color={c.primary} />
          </Pressable>
          <Details testID="pair-manage" title={t('Technische Details und Verwaltung', 'Technical details and management')}>
            {technical}
          </Details>
        </>}

        {step === 'add' && <>
          {back(overview)}
          <StepHead title={t('Jemanden hinzufügen', 'Add someone')}
            body={t('Ihr steht zusammen. Eine Person zeigt ihren Code, die andere scannt ihn – dann umgekehrt.', 'Stand together. One shows their code, the other scans it – then the other way round.')} />
          {methods.qr && <Choice testID="pair-start" icon="maximize" title={t('Meinen Code zeigen', 'Show my code')}
            body={t('Die andere Person scannt ihn mit Qyveil.', 'The other person scans it with Qyveil.')} disabled={busy || !available} busy={busyKey === 'offer'} onPress={() => void startShow()} />}
          <OpStatus op={ops.offer} testID="pair-start-status" />
          {methods.qr && <Choice testID="pair-join" icon="camera" title={t('Ihren Code scannen', 'Scan their code')}
            body={t('Die andere Person zeigt schon ihren Code.', 'The other person is already showing their code.')} disabled={busy} onPress={() => { setOps({}); setOldLink(false); setView('join'); }} />}
          {!methods.qr && !nearbyOk && !methods.audio && <Notice>{t('Kein verfügbarer Pairing-Weg aktiviert. QR-Code oder lokales Phone-2-Phone in den Einstellungen einschalten.', 'No available pairing method is enabled. Enable QR code or local Phone-to-Phone in Settings.')}</Notice>}
          {methods.audio && <Choice testID="pair-audio" icon="volume-2" title="Audio · BulkPHY" body={t('0,6–10 kHz · mit QR-Verifikation.','0.6–10 kHz · with QR verification.')} disabled={busy} onPress={()=>{setPairingTransport('audio');setOps({});setView('nearby');}} />}
          {nearbyOk && <Choice testID="pair-nearby" icon="radio" title={t('iPhone zu iPhone', 'iPhone to iPhone')}
            body={t('Pakete per Nähe, bestätigt mit kleinen Codes.', 'Packets nearby, confirmed with small codes.')} disabled={busy} onPress={() => { setPairingTransport('local');setOps({}); setOldLink(false); setView('nearby'); }} />}

        </>}

        {!methods.qr && (step==='join'||step==='show'||step==='reply'||again) && <>
          {back(overview)}
          <Notice>{t('QR-Übertragung ist ausgeschaltet. In den Einstellungen wieder einschalten, um dieses QR-Pairing fortzusetzen.', 'QR transfer is disabled. Enable it in Settings to continue this QR pairing.')}</Notice>
        </>}
        {methods.qr && step === 'join' && <>
          {back(overview)}
          <StepHead title={t('Ihren Code scannen', 'Scan their code')} body={direct} />
          <PairScanner testID="scan-offer" t={t} label={t('Kamera öffnen', 'Open camera')} disabled={busy} onScan={scanTheirs} />
        </>}

        {step === 'nearby' && (pairingTransport==='audio'?methods.audio:nearbyOk) && <>
          {back(() => setView('add'))}
          <NearbyPairingWizard transport={pairingTransport} t={t} disabled={busy} createOffer={nearbyOffer} verify={nearbyVerify} onDone={nearbyDone} onCancel={() => setView('add')} />
        </>}

        {methods.qr && step === 'show' && peer && <>
          {back(overview)}
          <StepHead title={t('Lass sie deinen Code scannen', 'Let them scan your code')}
            body={t('Die andere Person tippt in Qyveil auf „Ihren Code scannen“ und richtet die Kamera auf deinen Bildschirm.', 'The other person taps “Scan their code” in Qyveil and points the camera at your screen.')} />
          <QrOnly testID="pair-my-code" value={peerLink} t={t} />
          <Card>
            <AppText literal variant="label">{t('Danach: ihren Code scannen', 'Then: scan their code')}</AppText>
            <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Nach dem Scan zeigt ihr Telefon einen neuen Code. ', 'After scanning, their phone shows a new code. ') + direct}</AppText>
            <PairScanner testID="scan-answer" t={t} label={t('Ihren Code scannen', 'Scan their code')} disabled={busy} onScan={scanReturn(peer)} />
          </Card>
          {manage(peer)}
        </>}

        {methods.qr && (step === 'reply' || (step === 'chat' && again)) && peer && <>
          {back(overview)}
          <StepHead title={t('Jetzt deinen Code zeigen', 'Now let them scan yours')}
            body={t('Auf diesem Telefon ist alles bereit. Die andere Person muss diesen Code noch direkt scannen – erst dann kann sie dir schreiben. Dieses Telefon merkt nicht, wann das passiert ist.', 'Everything is ready on this phone. The other person still has to scan this code directly – only then can they write to you. This phone cannot tell when that has happened.')} />
          <QrOnly testID="pair-return-code" value={peerLink} t={t} />
          <Action testID="pair-reply-done" label={t('Weiter', 'Continue')} icon="arrow-right" disabled={busy} onPress={() => { setDone(d => [...d, peer.id]); setAgain(false); }} />
          <AppText literal variant="small" style={{ color: c.mutedForeground, textAlign: 'center' }}>{t('Den Code findest du später unter „Kontakt verwalten“ wieder.', 'You can find this code again under “Manage contact”.')}</AppText>
        </>}

        {step === 'old' && peer && <>
          {back(overview)}
          <StepHead title={t('Bitte neu hinzufügen', 'Please add them again')}
            body={t('Dieser Kontakt wurde mit einer älteren Version begonnen und kann nicht fertig verbunden werden. Entferne ihn und füge die Person neu hinzu, indem ihr eure Codes scannt.', 'This contact was started with an older version and cannot be finished. Remove it and add the person again by scanning each other’s codes.')} />
          <Action testID="pair-old-remove" label={t('Entfernen', 'Remove')} danger disabled={busy} onPress={() => setRemove({ operation: 'Retire', id: peer.id })} />
          {confirmRemove({ operation: 'Retire', id: peer.id })}
          <OpStatus op={opOf({ operation: 'Retire', id: peer.id })} testID="pair-old-remove-status" />
        </>}

        {step === 'manage' && peer && <>
          {manageBody(peer, true)}
          <View style={{ gap: 8 }}>{technical}</View>
        </>}

        {step === 'chat' && !again && peer && <>
          <View testID="pair-messages" style={{ gap: 16 }}>
          {chronologicalMessageIds(peer.pending, peer.archives, peer.message_times).map(message => {
            const r: Remove = { operation: 'DeleteMessage', id: peer.id, message };
            // Use local engine-owned lists, never unverified packet sender fields.
            const outgoing = peer.outbox.includes(message);
            const pushDelivered = push.view?.deliveries[message]?.state === 'stored';
            const nearbyReceived = nearbyAcknowledged.has(`${peer.id}:${message}`);
            const shared = sharedMessages.has(`${peer.id}:${message}`);
            const markShared = () => setSharedMessages(current => {
              const key = `${peer.id}:${message}`;
              return current.has(key) ? current : new Set(current).add(key);
            });
            const acknowledgeNearby = () => setNearbyAcknowledged(current => new Set(current).add(`${peer.id}:${message}`));
            const transferActions = outgoing ? <MessageTransferActions image={peer.image_messages?.includes(message)} menu contactId={peer.id} messageId={message} production={production}
              methods={methods} disabled={busy || !appLock.unlocked} t={t} onNearbyAcknowledged={acknowledgeNearby} onShared={markShared}>
              {pushOn && <PushMessageAction contactId={peer.id} messageId={message} push={push} t={t} disabled={busy} />}
            </MessageTransferActions> : null;
            const unopened = peer.pending.includes(message);
            const visible = settings.readSeconds === 0 ? visibleMessages.has(`${peer.id}:${message}`) : visibleMessage === `${peer.id}:${message}`;
            const origin = outgoing ? t('Du · Ausgehend', 'You · Outgoing')
              : unopened && !visible ? t('Eingehend · Ungeöffnet', 'Incoming · Unopened')
                : t('Andere Seite · Empfangen', 'Other side · Received');
            const time = shortMessageTime(peer.message_times?.[message], en);
            const heading = [time, origin].filter(Boolean).join(' · ');
            const timeKind = outgoing ? t('Lokal verschlüsselt', 'Encrypted locally') : t('Lokal empfangen', 'Received locally');
            return <View key={message} style={{ gap: 8 }}>
              <View style={{ gap: 4, width: '90%', alignSelf: outgoing ? 'flex-end' : 'flex-start' }}>
              <View testID={`pair-origin-${message}`} accessibilityLabel={heading} accessibilityHint={time ? timeKind : undefined}
                style={[layout.row, { gap: 6, justifyContent: outgoing ? 'flex-end' : 'flex-start' }]}>
                <Feather name={outgoing ? 'arrow-up-right' : 'arrow-down-left'} size={16}
                  color={outgoing ? c.primary : c.receive} />
                <AppText literal variant="small" style={{ color: outgoing ? c.primary : c.receiveMuted, flexShrink: 1 }}>{heading}</AppText>
              </View>
              <LabReader tone={outgoing ? undefined : 'receive'} production={production} seconds={settings.readSeconds ?? 15} connection={peer.id} receipt={message} english={en}
                transferActions={transferActions}
                localTime={time ? `${timeKind}: ${time}` : undefined}
                onVisibilityChange={shown => {
                  const key = `${peer.id}:${message}`;
                  setVisibleMessages(current => {
                    if (current.has(key) === shown) return current;
                    const next = new Set(current); if (shown) next.add(key); else next.delete(key); return next;
                  });
                  setVisibleMessage(current => shown ? key : current === key ? null : current);
                  if (!shown) setRemove(current => current?.id === peer.id && current.message === message ? null : current);
                }} onRead={() => {
                void refresh().catch(() => { if (active.current) setOp(`msg:${message}`, { state: 'error', text: t('Liste nicht aktualisiert. Öffne die Kontakte erneut.', 'List not updated. Reopen Contacts.') }); });
              }} actions={visible ? info => <>
                {info}
                <MessageCardIcon testID={`pair-delete-${message.slice(0, 6)}`} icon="trash-2" danger label={t('Löschen', 'Delete')} disabled={busy} onPress={() => setRemove(r)} />
              </> : null} />
              </View>
              {outgoing && (pushDelivered || nearbyReceived || shared) && <AppText literal variant="small" testID={`message-delivery-${message}`}
                style={{ alignSelf: 'flex-end', width: '90%', textAlign: 'right', color: c.mutedForeground }}>
                {pushDelivered || nearbyReceived ? t('Übertragen', 'Transferred') : t('Geteilt', 'Shared')}
              </AppText>}
              {outgoing && !pushDelivered && <MessageTransferActions image={peer.image_messages?.includes(message)} started={shared || nearbyReceived || !!push.view?.deliveries[message]} contactId={peer.id} messageId={message} production={production} methods={methods} disabled={busy || !appLock.unlocked} t={t} onNearbyAcknowledged={acknowledgeNearby} onShared={markShared}>
                {onStart => pushOn && <PushMessageAction contactId={peer.id} messageId={message} push={push} t={t} disabled={busy} onStart={onStart} onSetup={() => setManaging(true)} />}
              </MessageTransferActions>}
              {outgoing && !pushDelivered && pushOn && <PushMessageAction statusOnly contactId={peer.id} messageId={message} push={push} t={t} disabled={busy || !appLock.unlocked} />}
              <OpStatus op={ops[`msg:${message}`]} />
              <OpStatus op={opOf(r)} />
            </View>;
          })}
          </View>
        </>}
      </Animated.View>
    </ScrollView>
    </ConversationDock>
    {chat && peer && <VoiceRecordingModal key={peer.id} visible={voiceOpen && appLock.unlocked} t={t}
      onClose={() => { setVoiceOpen(false); voiceDraft.current = null; draft.current = null; }} onUse={async value => {
        if (!unlockedNow.current || !peer.can_send || working.current || AppState.currentState !== 'active') throw new Error('Voice send cancelled');
        // Keep retries idempotent, but never send a discarded older recording.
        if (voiceDraft.current !== value) { draft.current = null; voiceDraft.current = value; }
        if (!await send(peer, value)) throw new Error(t('Verschlüsseln fehlgeschlagen. Aufnahme bleibt zum erneuten Versuch erhalten.', 'Encryption failed. Recording is kept for retry.'));
      }} />}
    {appLock.unlocked && remove?.operation === 'DeleteMessage' && confirmRemove(remove)}
  </Screen>;

  function manage(p: LabPeer, full = false) {
    return <Details testID="pair-connection-manage" title={t('Kontakt verwalten', 'Manage contact')}>{manageBody(p, full)}</Details>;
  }
  function manageBody(p: LabPeer, full = false) {
    const r: Remove = { operation: 'Retire', id: p.id };
    return <>
      {full && <>
        <TextInput testID="pair-name" value={name} onChangeText={v => { setName(v); setOp('rename'); }} editable={!busy} maxLength={60}
          placeholder={t('Name (nur auf diesem Gerät)', 'Name (only on this device)')} placeholderTextColor={c.mutedForeground}
          accessibilityLabel={t('Name', 'Name')} style={inputStyle} />
        <Action testID="pair-rename" label={t('Name speichern', 'Save name')} secondary busy={busyKey === 'rename'} disabled={busy || !name.trim()}
          onPress={() => void run('rename', t('Wird gespeichert …', 'Saving …'), async () => {
            await labRequest({ operation: 'Rename', id: p.id, name: name.trim() }); return t('Gespeichert.', 'Saved.');
          }, t('Name nicht gespeichert. 1–60 Zeichen verwenden.', 'Name not saved. Use 1–60 characters.'))} />
        <OpStatus op={ops.rename} testID="pair-rename-status" />
        {methods.qr && p.role === 'answer' && <Action testID="pair-show-again" label={t('Meinen Code erneut zeigen', 'Show my code again')} secondary disabled={busy} onPress={() => { setManaging(false); setRemove(null); setAgain(true); }} />}
      </>}
      {full && production && <View style={{ gap: 8 }}>
              <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Nur eine Person startet, niemals gleichzeitig. Bei gestohlener Identität oder kompromittiertem Gerät zuerst das Gerät absichern und direkt neu koppeln. Diese Erneuerung ist kein Ersatz dafür.', 'Only one person starts, never both at once. If identity keys were stolen or a device is compromised, secure the device and pair directly again first. This renewal is not a replacement.')}</AppText>
              <Chip testID="pair-renew-keys" icon="refresh-cw" label={p.recovery_ack
                ? t('Bestätigung teilen', 'Share confirmation') : p.recovery_pending
                ? t('Erneuerung erneut teilen', 'Share renewal again') : t('Sitzungsschlüssel erneuern', 'Renew session keys')}
                disabled={busy || (!p.can_send && !p.recovery_pending)} onPress={() => void renewKeys(p)} />
              <OpStatus op={ops.renew} testID="pair-renew-status" />
              {!!renewalOutput && <LinkOut testID="pair-renewal" link={renewalOutput} t={t} browser={preview} methods={methods} />}
            </View>}
      {full && methods.push && production && p.confirmed && <PushTransportPanel contactId={p.id} push={push} t={t} disabled={busy} />}
      {p.code && <AppText literal variant="small" selectable style={{ color: c.mutedForeground }}>{`${t('Sicherheitsnummer', 'Safety number')} ${p.code}`}</AppText>}
      <Action testID="pair-retire" label={t('Kontakt entfernen', 'Remove contact')} danger secondary disabled={busy} onPress={() => setRemove(r)} />
      {confirmRemove(r)}
      <OpStatus op={opOf(r)} testID="pair-retire-status" />
    </>;
  }
}

function Choice({ icon, title, body, onPress, disabled, busy, testID }: {
  icon: React.ComponentProps<typeof Feather>['name']; title: string; body: string; onPress: () => void; disabled?: boolean; busy?: boolean; testID: string;
}) {
  const c = useColors();
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`${title}. ${body}`} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [st.choice, { borderColor: c.border, backgroundColor: c.card, opacity: disabled && !busy ? .45 : pressed ? .75 : 1 }]}>
    <View style={[st.choiceIcon, { backgroundColor: c.secondary }]}><Feather name={busy ? 'loader' : icon} size={22} color={c.primary} /></View>
    <View style={{ flex: 1, gap: 2 }}>
      <AppText literal variant="label">{title}</AppText>
      <AppText literal variant="small" style={{ color: c.mutedForeground }}>{body}</AppText>
    </View>
    <Feather name="arrow-right" size={18} color={c.primary} />
  </Pressable>;
}

const st = StyleSheet.create({
  boundary: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 2 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18, borderRadius: 20, borderWidth: 1 },
  choiceIcon: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  peer: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, borderWidth: 1 },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
