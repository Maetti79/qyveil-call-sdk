import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Image, Keyboard, Modal, Platform, Pressable, RefreshControl, Share, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Feather } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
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
import { loadContactAvatar, removeContactAvatar, saveContactAvatar } from '@/lib/contact-avatars';
import { watchInboxImported } from '@/lib/transport/inbox-events';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';
import { labAvailable as previewAvailable, ratchetAvailable, labLink as makeLink, labRequest as request, messageOptionsAvailable, MAX_LAB_LINK, isPersonalNotes, PERSONAL_NOTES_LIMIT, type LabPeer } from '@/lib/ratchet-lab';
import { isUnreadMessage, unreadMessageCount, unreadDescription } from '@/lib/unread-messages';
import { UnreadIndicator } from './UnreadIndicator';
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
import { ScheduledMessageStatus } from '@/components/ScheduledMessageStatus';
import { useScheduledMessages } from '@/hooks/useScheduledMessages';
import { scheduledRemindersAvailable } from '@/lib/transport/background';
import { LocationAttachment } from '@/components/LocationAttachment';
import { AutoGrowInput, COMPOSER_CONTROL_HEIGHT, COMPOSER_ROW_GAP } from '@/components/AutoGrowInput';
import { ComposerAttachment } from '@/components/ComposerAttachment';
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
import { securityProfiles, useSecurityProfile } from '@/lib/security-profile';
import { transportService } from '@/lib/transport/service';
import { clearContactMessages } from '@/lib/clear-contact-messages';
import { ClearContactMessagesAction } from '@/components/ClearContactMessagesAction';
import { pairingPreferences } from '@/lib/pairing-preferences';
import { RequestPaymentModal } from '@/components/wallet/RequestPaymentModal';
import { useChatPaymentSender } from '@/components/wallet/chat-payment-draft';
import { parseChatPayment } from '@/lib/wallet/chat-payment';
import { walletNetwork } from '@/lib/wallet/stellar';
import { useNativeChatScope } from '@/lib/wallet/chat-wallet';
import { useWalletAvailability } from '@/hooks/useWalletAvailability';
import { MessageSearchControls } from '@/components/MessageSearchControls';
import { cleanMessageSearch, EMPTY_MESSAGE_SEARCH, matchesMessageSearch, messageSearchActive,
  type MessageSearchFilter, type SearchableMessage } from '@/lib/message-search';

type Remove = { operation: 'Retire' | 'DeleteMessage'; id?: string; message?: string };
type Step = 'gate' | 'home' | 'add' | 'qr' | 'join' | 'nearby' | 'show' | 'reply' | 'old' | 'chat' | 'manage';

export function RatchetScreen({ production, home = false }: { production: boolean; home?: boolean }) {
  const remoteRouter = useRouter();
  const { language } = useLanguage(); const en = language === 'en'; const c = useColors();
  const { settings } = useVault();
  const profile = useSecurityProfile();
  const rawMethods = transferPreferences(settings.transfers);
  const methods = { ...rawMethods,
    audio: profile.rules.audioEncoding && rawMethods.audio };
  const rawPairing = pairingPreferences(settings.pairing);
  const pairing = { ...rawPairing, qr: profile.profile === 'paranoid' || rawPairing.qr };
  const messageMethods = { ...methods, qr: profile.rules.messageQr && methods.qr };
  useEffect(() => { transportService.notePull(methods.pull); }, [methods.pull]);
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
  // Derived from the selected peer only: never a stale global flag.
  const notes = isPersonalNotes(peer);
  const contacts = peers.filter(p => !isPersonalNotes(p));
  const notesRoom = production ? peers.find(p => isPersonalNotes(p)) : undefined;
  const notesCount = peer && notes ? new Set([...peer.pending, ...peer.archives]).size : 0;
  const notesFull = notes && notesCount >= PERSONAL_NOTES_LIMIT;
  const [view, setView] = useState<'home' | 'add' | 'qr' | 'join' | 'nearby'>('home');
  const [done, setDone] = useState<string[]>([]);
  const [again, setAgain] = useState(false);
  const [managing, setManaging] = useState(false);
  const [messageSearch, setMessageSearch] = useState<MessageSearchFilter>(EMPTY_MESSAGE_SEARCH);
  const [searchEntries, setSearchEntries] = useState<Record<string, SearchableMessage>>({});
  const searchContact = useRef(selected);
  searchContact.current = selected;
  const clearSearch = useCallback(() => {
    setMessageSearch(EMPTY_MESSAGE_SEARCH);
    setSearchEntries({});
  }, []);
  useEffect(() => { clearSearch(); }, [selected, clearSearch]);
  useEffect(() => { if (!appLock.unlocked) clearSearch(); }, [appLock.unlocked, clearSearch]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => { if (state !== 'active') clearSearch(); });
    return () => sub.remove();
  }, [clearSearch]);
  useFocusEffect(useCallback(() => () => clearSearch(), [clearSearch]));
  const [oldLink, setOldLink] = useState(false);
  const [input, setInput] = useState('');
  const [text, setText] = useState('');
  const [image, setImage] = useState<({ base64: string; width: number; height: number; name?: never } | ((PickedFile | PickedVoice) & { width?: never; height?: never })) | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const imagePick = useRef(0);
  const unlockedNow = useRef(appLock.unlocked);
  unlockedNow.current = appLock.unlocked;
  useEffect(() => {
    if (!appLock.unlocked) { setImage(null); setVoiceOpen(false); imagePick.current++; }
  }, [appLock.unlocked]);
  useEffect(() => {
    setImage(null); setVoiceOpen(false); imagePick.current++;
    return () => { imagePick.current++; };
  }, [selected]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background') { setImage(null); imagePick.current++; }
    });
    return () => sub.remove();
  }, []);
  const [name, setName] = useState('');
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  useEffect(() => {
    if (!production || !appLock.unlocked) { setAvatars({}); return; }
    let alive = true;
    Promise.all(contacts.map(async contact => [contact.id, await loadContactAvatar(contact.id)] as const))
      .then(rows => { if (alive) setAvatars(Object.fromEntries(rows.filter((row): row is readonly [string, string] => !!row[1]))); })
      .catch(() => { if (alive) setAvatarError(true); });
    return () => { alive = false; };
  }, [production, appLock.unlocked, peers]);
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
  const [requestOpen, setRequestOpen] = useState(false);
  const selectedNow = useRef(selected); selectedNow.current = selected;
  const walletEligible = useWalletAvailability();
  const walletChat = walletEligible && settings.stellarWallet === true;
  const chatNetwork = (() => { try { return walletNetwork(settings.walletNetwork); } catch { return 'testnet' as const; } })();
  useNativeChatScope(notes ? null : selected || null, chatNetwork, walletChat);
  const paymentContextNow = useRef({ network: chatNetwork, enabled: walletChat });
  paymentContextNow.current = { network: chatNetwork, enabled: walletChat };
  useChatPaymentSender(notes ? null : selected || null, sendPaymentMessage);
  useEffect(() => { setRequestOpen(false); }, [selected]);
  const pushOn = (methods.push || methods.pull) && production && !!peer?.confirmed && !notes;
  const push = usePushTransport({ production: production && (methods.push || methods.pull), unlocked: appLock.unlocked, contactId: (pushOn || (methods.pull && !notes)) ? peer?.id : undefined });
  const scheduled = useScheduledMessages(notes ? undefined : peer?.id, appLock.unlocked, production);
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
      if (v.connections.some(p => !isPersonalNotes(p))) { setAccepted(true); setProbe('idle'); } else setProbe('empty');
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
      const match = peers.find(p => p.id === info.connection && p.confirmed && !isPersonalNotes(p));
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
    Keyboard.dismiss(); setMode(null); clearSearch();
    hideRead(); setName(p.name ?? ''); setSelected(p.id); setManaging(false); setText(''); setOpts(NO_OPTIONS); setOptsOpen(false); setAgain(false);
    setRenewalOutput(''); setInput(''); setRemove(null); draft.current = null; setOps({});
  }
  function overview() {
    clearSearch();
    hideRead(); setSelected(''); setManaging(false); setView('home'); setInput(''); setText(''); setRenewalOutput(''); setRemove(null); draft.current = null; setOps({});
  }

  // ---- step from real saved state ----
  let step: Step = !accepted ? 'gate' : view;
  if (accepted && peer && notes) {
    step = managing ? 'manage' : 'chat';
  } else if (accepted && peer) {
    const quiet = !peer.pending.length && !peer.archives.length && !peer.outbox.length;
    step = peer.confirmed ? (peer.role === 'answer' && quiet && !done.includes(peer.id) ? 'reply' : 'chat')
      : peer.role === 'offer' && !peer.code ? 'show' : 'old';
    if (step === 'chat' && managing && !again) step = 'manage';
  }
  const label = (p: LabPeer) => isPersonalNotes(p) ? t('Persönliche Notizen', 'Personal notes') : p.name || `${t('Kontakt', 'Contact')} ${p.id.slice(0, 4).toUpperCase()}`;
  const status = (p: LabPeer) => isPersonalNotes(p) ? t(`${new Set([...p.pending, ...p.archives]).size} von 100 · nur auf diesem Gerät`, `${new Set([...p.pending, ...p.archives]).size} of 100 · this device only`) : p.confirmed ? t('Bereit', 'Ready')
    : p.role === 'offer' && !p.code ? t('Wartet auf deinen Scan', 'Waiting for your scan') : t('Bitte neu hinzufügen', 'Please add again');
  let peerLink = '';
  try { if (peer && !notes) peerLink = labLink(peer.bundle); } catch { peerLink = ''; }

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
    if (kind === 'offer' && contacts.some(p => p.id === info.connection)) throw new Hint(t('Diese Person ist schon in deiner Liste. In der Übersicht öffnen.', 'This person is already in your list. Open them from the overview.'));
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

  const nearbyOk = pairing.local && production && !isBrowser && nearbyPairingAvailable;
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
    return t('Paket per Push → P2P oder Teilen senden. Die andere Person öffnet es und sendet die Bestätigung auf demselben Weg zurück. Diese hier öffnen. Nur eine Person startet.',
      'Send the packet via Push → P2P or Share. The other person opens it and returns the confirmation the same way. Open it here. Only one person starts.');
  }, t('Erneuerung nicht möglich. Erst offene Nachrichten lesen und die vorige Erneuerung abschließen. Bei widersprüchlichen Erneuerungen direkt neu koppeln; keine Daten wurden zurückgesetzt.', 'Cannot renew. Read pending messages and finish the previous renewal first. If renewals conflict, pair directly again; no data was reset.'));
  const send = (p: LabPeer, attachment = image) => run('send', t('Wird vorbereitet …', 'Preparing …'), async () => {
    if (attachment && !securityProfiles.rules().media) throw new Hint(t('Dieses Profil erlaubt nur Textnachrichten.', 'This profile allows text messages only.'));
    if (optionsActive(opts) && !messageOptionsAvailable) throw new Hint(t('Neuer iPhone-Build erforderlich für Nachrichtenoptionen. Nichts wurde gesendet.', 'New iPhone build required for message options. Nothing was sent.'));
    if (!draft.current) {
      const message = Crypto.randomUUID().replaceAll('-', '');
      let body = text;
      if (attachment) {
        const epoch = imagePick.current;
        // Notes bind attachments via NotesBinding; TransportExport is never called for the notes room.
        const binding = await labRequest<{ own: string; peer: string }>({ operation: isPersonalNotes(p) ? 'NotesBinding' : 'TransportExport', id: p.id });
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
    if (attachment && !securityProfiles.rules().media) throw new Hint(t('Dieses Profil erlaubt nur Textnachrichten.', 'This profile allows text messages only.'));
    const operation = draft.current;
    const { opts_key: _k, ...wire } = operation;
    const sendAt = opts.sendAt;
    if (isPersonalNotes(p)) {
      if (sendAt !== undefined) throw new Hint(t('Notizen können nicht geplant werden.', 'Notes cannot be scheduled.'));
      if (new Set([...p.pending, ...p.archives]).size >= PERSONAL_NOTES_LIMIT) throw new Hint(t('Notizen voll (100). Zuerst Notizen löschen.', 'Notes full (100). Delete notes first.'));
    }
    if (sendAt !== undefined) {
      if (!methods.push || !pushOn || !scheduledRemindersAvailable) throw new Hint(t('Später senden ist nur mit Push → P2P verfügbar. Neuer iPhone-Build für Erinnerungen erforderlich.', 'Send later requires Push → P2P and an iPhone build with reminders.'));
      const result = await transportService.schedule(p.id, String(operation.operation_id), sendAt,
        () => labRequest<{ packet: string }>(wire), en);
      if (!result.reminder) setOp(`msg:${operation.operation_id}`, { state: 'error',
        text: t('Nachricht vorgemerkt. Erinnerung nicht eingerichtet – Mitteilungen prüfen und unten erneut versuchen.',
          'Message scheduled. Reminder not set—check notifications and retry below.') });
    } else {
      await labRequest<{ packet: string }>(wire);
    }
    setText(''); setImage(null); setOpts(NO_OPTIONS); draft.current = null;
    // Encryption is already committed. A transport failure must never retry Send.
    if (pushOn && sendAt === undefined) {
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
    if (sendAt !== undefined) return t('Nachricht für später vorgemerkt.', 'Message scheduled for later.');
  }, t('Senden hat nicht geklappt. Dein Text ist noch da – erneut tippen sendet dieselbe Nachricht ohne Doppel. Zu lang? Kürzen.', 'Sending did not work. Your text is still here – tapping again sends the same message without a duplicate. Too long? Shorten it.'));

  async function sendPaymentMessage(body: string) {
    const p = peer, payment = parseChatPayment(body);
    if (isPersonalNotes(p)) throw Error('PAYMENT_SEND_UNAVAILABLE');
    const allowed = () => walletChat && p?.confirmed && p.can_send && selectedNow.current === p.id &&
      paymentContextNow.current.enabled && paymentContextNow.current.network === payment?.network &&
      active.current && unlockedNow.current && AppState.currentState === 'active';
    if (!p || !payment || !allowed() || payment.network !== chatNetwork) throw Error('PAYMENT_SEND_UNAVAILABLE');
    // Opaque, deterministic operation id makes an identical control-message retry
    // idempotent, even after a remount. The random payment id protects the hash.
    const id = (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${p.id}:${p.role}:${body}`)).slice(0, 32);
    if (!allowed()) throw Error('PAYMENT_SEND_UNAVAILABLE');
    let committed = false;
    await run('payment-send', t('Wird gesendet …', 'Sending …'), async () => {
      if (!allowed()) throw Error('PAYMENT_SEND_UNAVAILABLE');
      try { await labRequest({ operation: 'Resend', id: p.id, message: id }); }
      catch {
        if (!allowed()) throw Error('PAYMENT_SEND_UNAVAILABLE');
        // Send still enforces the engine's used-id and input checks. Never
        // regenerate an existing packet with a different creation timestamp.
        await labRequest({ operation: 'Send', id: p.id, operation_id: id, text: body, created_at: Date.now(),
          reply_to: null, ...(messageOptionsAvailable ? sendFields(NO_OPTIONS) : {}) });
      }
      committed = true;
      // Never call Send again because the delivery path failed after encryption.
      if (pushOn) {
        try { await transportService.send(p.id, id); push.reload(); }
        catch (error) { setOp(`msg:${id}`, pushFailure(error, t, t('Gespeichert. Übertragung erneut starten.', 'Saved. Retry delivery.'))); }
      }
    }, t('Zahlungsnachricht konnte nicht gesendet werden.', 'Payment message could not be sent.'));
    if (!committed) throw Error('PAYMENT_SEND_FAILED');
  }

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
  const back = (onPress: () => void, caption = t('Kontakte', 'Contacts')) =>
    <Pressable testID="pair-back" accessibilityRole="button" accessibilityLabel={t('Zurück: ', 'Back: ') + caption} onPress={onPress} disabled={busy} hitSlop={8} style={st.back}>
      <Feather name="arrow-left" size={15} color={c.mutedForeground} />
      <AppText literal variant="small" style={{ color: c.mutedForeground }}>{caption}</AppText>
    </Pressable>;
  const direct = t('Direkt vom Bildschirm der anderen Person scannen – keine weitergeleiteten Fotos oder Screenshots.', 'Scan directly from the other person’s screen – no forwarded photos or screenshots.');

  const chat = step === 'chat' && !again && !!peer;
  const { setHidden: setTabsHidden } = useConversationTabs();
  useFocusEffect(useCallback(() => {
    setTabsHidden(home && chat);
    return () => setTabsHidden(false);
  }, [home, chat, setTabsHidden]));
  const contactHeader = chat || (step === 'manage' && !!peer);
  const searchActive = messageSearchActive(messageSearch);
  const allMessageIds = peer ? chronologicalMessageIds(peer.pending, peer.archives, peer.message_times) : [];
  const filteredMessageIds = allMessageIds.filter(id => matchesMessageSearch(searchEntries[id], messageSearch));
  useEffect(() => {
    // Remove content when the durable message list is pruned or a message is deleted.
    const live = new Set(peer ? [...peer.pending, ...peer.archives] : []);
    setSearchEntries(current => {
      const stale = Object.keys(current).filter(id => !live.has(id));
      if (!stale.length) return current;
      const next = { ...current }; for (const id of stale) delete next[id];
      return next;
    });
  }, [peer]);
  const applyMessageSearch = (value: MessageSearchFilter) => {
    hideRead(); setVisibleMessage(null); setVisibleMessages(new Set()); setRemove(null);
    setMessageSearch(cleanMessageSearch(value)); setManaging(false);
  };
  const canRefresh = accepted && available && appLock.unlocked && !busy;
  const [callNote, setCallNote] = useState('');
  // Opens the explicit audio/video choice only; no network or native media starts here.
  const startCall = (p: LabPeer) => {
    setCallNote('');
    if (!liveCalls.available()) { setCallNote(t('Anrufe sind in diesem Build oder mit dieser Einstellung nicht verfügbar. Es wurde kein Anruf gestartet.', 'Calls are unavailable in this build or with these settings. No call was started.')); return; }
    try { liveCalls.choose(p.id, p.name || `${t('Kontakt', 'Contact')} ${p.id.slice(0, 4).toUpperCase()}`); }
    catch { setCallNote(t('Anruf nicht gestartet. In den Einstellungen Push und diese Anrufart aktivieren.', 'Call not started. Enable Push and this call type in Settings.')); }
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
      {(notes ? ['send'] as const : ['send', 'receive'] as const).map(value => {
        const active = mode === value;
        const accent = value === 'send' ? c.primary : c.receive;
        const color = active ? accent : c.mutedForeground;
        const label = value === 'send' ? (notes ? t('Notiz schreiben', 'Write note') : t('Verschlüsseln', 'Encrypt')) : t('Entschlüsseln', 'Decrypt');
        return <Pressable key={value} testID={`mode-${value}`} accessibilityRole="tab"
          accessibilityLabel={label} accessibilityState={{ selected: active, expanded: active, disabled: busy }}
          accessibilityHint={active ? t('Erneut antippen, um den Eingabebereich einzuklappen.', 'Tap again to collapse the input panel.') : t('Antippen, um den Eingabebereich zu öffnen.', 'Tap to expand the input panel.')}
          disabled={busy} onPress={() => {
            Keyboard.dismiss(); setOptsOpen(false);
            setMode(current => current === value ? null : value);
          }}
          style={({ pressed }) => ({
            flex: 1, minHeight: 52, paddingHorizontal: 8, paddingVertical: 12,
            flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
            borderBottomWidth: 2, borderBottomColor: active ? accent : 'transparent',
            opacity: busy ? .4 : pressed ? .7 : 1,
          })}>
          <Feather name={value === 'send' ? 'lock' : 'unlock'} size={18} color={color} />
          <AppText literal style={{ color, fontWeight: active ? '600' : '400', flexShrink: 1, textAlign: 'center' }}>{label}</AppText>
        </Pressable>;
      })}
    </View>
    {mode === 'send' && <View testID="pair-send-panel" style={{ gap: COMPOSER_ROW_GAP }}>
      {notes && <AppText literal testID="notes-capacity" variant="small" style={{ color: notesFull ? c.destructive : c.mutedForeground }}>
        {notesFull ? t('Notizen voll: 100 von 100. Nichts wird automatisch gelöscht – lösche Notizen, um neue zu speichern. Lesen und Löschen bleiben möglich.',
          'Notes full: 100 of 100. Nothing is deleted automatically – delete notes to save new ones. Reading and deleting still work.')
          : t(`${notesCount} von 100 Notizen · verschlüsselt nur auf diesem Gerät, nie übertragen.`, `${notesCount} of 100 notes · encrypted on this device only, never transmitted.`)}</AppText>}
      {!notes && !peer.can_send && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{peer.recovery_pending
        ? t('Erneuerung läuft: Paket teilen und die Bestätigung der anderen Person mit „Lesen“ öffnen. Bis dahin ist Senden gesperrt.', 'Renewal pending: share the packet and open the other person’s confirmation with “Read”. Sending is blocked until then.')
        : t('Die andere Person schreibt zuerst. Öffne ihre Nachricht oben – danach kannst du antworten.', 'The other person writes first. Open their message above – then you can reply.')}</AppText>}
      <View testID="pair-composer-capsule" style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, paddingHorizontal: 4, paddingVertical: 4,
        minHeight: COMPOSER_CONTROL_HEIGHT + 8, borderRadius: 26, borderWidth: 1, borderColor: c.input, backgroundColor: c.card }}>
        <LocationAttachment key={peer.id} english={en} disabled={busy || !peer.can_send || !appLock.unlocked || !profile.rules.media}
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
        {requestOpen && !notes && <RequestPaymentModal key={`${peer.id}:${chatNetwork}`} network={chatNetwork} connection={peer.id} onClose={() => setRequestOpen(false)} onSend={sendPaymentMessage} />}
        {image ? <ComposerAttachment attachment={image} disabled={busy} english={en} onRemove={() => {
          if (working.current) return;
          imagePick.current++; setImage(null); draft.current = null; setOp('send');
        }} /> : <AutoGrowInput testID="pair-text" accessibilityLabel={t('Nachricht', 'Message')} placeholder={t('Nachricht', 'Message')}
          placeholderTextColor={c.mutedForeground} value={text} onChangeText={v => { setText(v); draft.current = null; setOp('send'); }}
          editable={!busy && peer.can_send} maxLength={700} style={{ color: c.foreground }} />}
        <Pressable testID="pair-send" accessibilityRole="button" accessibilityLabel={t('Verschlüsseln', 'Encrypt')}
          accessibilityState={{ disabled: busy || !peer.can_send || (!text && !image), busy: busyKey === 'send' }}
          disabled={busy || !peer.can_send || (!text && !image)} onPress={() => void send(peer)}
          style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.primary,
            opacity: busy || !peer.can_send || (!text && !image) ? .38 : pressed ? .75 : 1, transform: [{ scale: pressed ? .94 : 1 }] })}>
          {busyKey === 'send' ? <ActivityIndicator color={c.primaryForeground} /> : <Feather name="send" size={19} color={c.primaryForeground} />}
        </Pressable>
      </View>
      <View testID="pair-send-controls" style={[layout.row, { minHeight: COMPOSER_CONTROL_HEIGHT, alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 6 }]}>
        <View testID="pair-send-options-column" style={{ flex: 1, minWidth: 0 }}>
        <Pressable testID="pair-options" accessibilityRole="button" disabled={busy || !peer.can_send}
          accessibilityLabel={t('Nachrichtenoptionen', 'Message options')} onPress={() => setOptsOpen(true)} hitSlop={8}
          style={{ flexShrink: 1, minWidth: 44, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: busy || !peer.can_send ? .4 : 1 }}>
          <Feather name="sliders" size={18} color={optionsActive(opts) ? c.primary : c.mutedForeground} />
          <AppText literal variant="small" numberOfLines={1} style={{ flexShrink: 1, color: optionsActive(opts) ? c.primary : c.mutedForeground }}>
            {optionsActive(opts) ? [opts.oneTime && t('Einmalig', 'One-time'), opts.password && t('Passwort', 'Password'), opts.sendAt && t('Geplant', 'Scheduled')].filter(Boolean).join(' · ') : t('Optionen', 'Options')}</AppText>
        </Pressable>
        </View>
        <View testID="pair-send-payment-column" style={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
        {walletChat && !notes && !image && <Pressable testID="pair-payment-request" accessibilityRole="button" accessibilityLabel={t('Zahlung', 'Payment')}
          disabled={busy || !peer.can_send || !appLock.unlocked} onPress={() => setRequestOpen(true)}
          style={({ pressed }) => ({ minHeight: 44, minWidth: 44, flexShrink: 0, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', opacity: busy || !peer.can_send || !appLock.unlocked ? .38 : pressed ? .6 : 1 })}>
          <Feather name="dollar-sign" size={20} color={c.receive} />
          <AppText literal variant="small" numberOfLines={1} style={{ color: c.mutedForeground }}>{t('Zahlung', 'Payment')}</AppText>
        </Pressable>}
        </View>
        <View testID="pair-send-counter-column" style={{ flex: 1, minWidth: 0, alignItems: 'flex-end' }}>
        {!image && <AppText literal testID="pair-text-remaining"
          accessibilityLabel={t(`${Math.max(0, 700 - text.length)} Zeichen übrig`, `${Math.max(0, 700 - text.length)} characters remaining`)}
          variant="small" style={{ color: c.inputCounter }}>
          {Math.max(0, 700 - text.length)}
        </AppText>}
        </View>
      </View>
      {!messageOptionsAvailable && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Nachrichtenoptionen brauchen einen neuen iPhone-Build.', 'Message options need a new iPhone build.')}</AppText>}
      <MessageOptionsModal visible={optsOpen && messageOptionsAvailable} value={opts} t={t} onClose={() => setOptsOpen(false)}
        scheduleAvailable={production && methods.push && pushOn && scheduled.ready && scheduledRemindersAvailable}
        onApply={v => { setOpts(v); draft.current = null; setOp('send'); setOptsOpen(false); }} />
      <OpStatus op={ops.send} testID="pair-send-status" />
    </View>}
    {mode === 'receive' && <View testID="pair-receive-panel" style={{ gap: COMPOSER_ROW_GAP }}>
      <LinkIn tone="receive" testID="pair-import-link" value={input} onChange={setInput} t={t} disabled={busy} methods={messageMethods} placeholder={t('Nachrichtenlink einfügen', 'Paste message link')}
        onSubmit={() => void openMsg(peer)} submitLabel={t('Entschlüsseln', 'Decrypt')} submitBusy={busyKey === 'import'} />
      {ops.import?.state === 'error' && <Chip tone="receive" testID="pair-import-retry" icon="refresh-cw"
        label={t('Erneut versuchen', 'Retry')} disabled={busy || !input.trim()} onPress={() => void openMsg(peer)} />}
      <OpStatus op={ops.import} testID="pair-import-status" />
    </View>}
  </View> : null;

  return <Screen title={contactHeader && peer ? label(peer) : home ? t('Kontakte', 'Contacts') : t('Verbindungen', 'Connections')} literalTitle back={!home && !contactHeader} bottom={!chat} material={!chat && !notes}
    right={contactHeader && peer ? <View testID="pair-header-avatar" style={[st.avatar, { backgroundColor: c.secondary, overflow: 'hidden' }]}>
      {avatars[peer.id] && !notes ? <Image source={{ uri: avatars[peer.id] }} style={{ width: 36, height: 36 }} />
        : <AppText literal style={{ color: c.primary, fontWeight: '600' }}>{contactInitials(label(peer))}</AppText>}
    </View> : undefined}>
    {chat && <View testID="pair-sticky-navigation" style={[layout.row, { justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 12 }]}>
      <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-start' }}>
        {back(overview)}
      </View>
      {!notes && <Pressable testID="pair-call" accessibilityRole="button" accessibilityLabel={t('Anrufen – Audio oder Video wählen', 'Call – choose audio or video')} disabled={busy} hitSlop={8} onPress={() => startCall(peer!)}
        style={[st.back, { width: 44, justifyContent: 'center' }]}>
        <Feather name="phone" size={22} color={c.receive} />
      </Pressable>}
      <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-end' }}>
        <Pressable testID="pair-connection-manage" accessibilityRole="button" accessibilityLabel={t('Verwalten', 'Manage')} disabled={busy}
          onPress={() => { hideRead(); setVisibleMessage(null); setRemove(null); setManaging(true); }} hitSlop={8} style={[st.back, { maxWidth: '100%', alignSelf: 'flex-end', justifyContent: 'flex-end' }]}>
          <AppText literal variant="small" style={{ color: c.mutedForeground, flexShrink: 1, textAlign: 'right' }}>{t('Verwalten', 'Manage')}</AppText>
          <Feather name="settings" size={15} color={c.mutedForeground} />
        </Pressable>
      </View>
    </View>}
    {chat && <MessageSearchControls key={`search-pills:${peer?.id}`} mode="pills" value={messageSearch}
      onApply={applyMessageSearch} english={en} disabled={busy || !appLock.unlocked} />}
    {chat && !!callNote && <View style={{ paddingHorizontal: 18, paddingBottom: 10 }}><Notice error>{callNote}</Notice></View>}
    {step === 'manage' && peer && <View testID="pair-manage-screen" style={[layout.row, { justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 12 }]}>
      <Pressable testID="pair-manage-back" accessibilityRole="button" accessibilityLabel={t('Zurück zur Unterhaltung', 'Back to conversation')} disabled={busy}
        onPress={() => { setRemove(null); setManaging(false); }} hitSlop={8} style={st.back}>
        <Feather name="arrow-left" size={15} color={c.mutedForeground} />
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Unterhaltung', 'Conversation')}</AppText>
      </Pressable>
      <AppText literal variant="small" accessibilityRole="header" style={{ color: c.mutedForeground }}>{t('Verwalten', 'Manage')}</AppText>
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
            {notesRoom && <Pressable testID="pair-personal-notes" accessibilityRole="button" accessibilityLabel={`${label(notesRoom)}, ${status(notesRoom)}`}
              disabled={busy} onPress={() => choose(notesRoom)} style={({ pressed }) => [st.peer, { borderColor: c.sendBorder, backgroundColor: c.sendSurface, opacity: pressed ? .7 : 1 }]}>
              <View style={[st.avatarLg, { backgroundColor: c.secondary }]}><Feather name="book-open" size={20} color={c.primary} /></View>
              <View style={{ flex: 1 }}>
                <AppText literal style={{ fontWeight: '600' }} numberOfLines={1}>{label(notesRoom)}</AppText>
                <AppText literal variant="small" style={{ color: c.mutedForeground }}>{status(notesRoom)}</AppText>
              </View>
              <Feather name="lock" size={15} color={c.mutedForeground} />
              <Feather name="chevron-right" size={18} color={c.mutedForeground} />
            </Pressable>}
            {contacts.length === 0 && !ops.load && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Noch niemand hinzugefügt.', 'Nobody added yet.')}</AppText>}
            {contacts.map(p => {
              const unread = unreadMessageCount(p);
              return <Pressable key={p.id} testID={`pair-peer-${p.id.slice(0, 8)}`} accessibilityRole="button" accessibilityLabel={`${label(p)}, ${status(p)}${unread ? `, ${unreadDescription(unread, en)}` : ''}`}
              disabled={busy} onPress={() => choose(p)} style={({ pressed }) => [st.peer, { borderColor: c.border, backgroundColor: c.card, opacity: pressed ? .7 : 1 }]}>
              <View style={[st.avatarLg, { backgroundColor: p.confirmed ? c.receive : c.secondary, overflow: 'hidden' }]}>
                {avatars[p.id] ? <Image source={{ uri: avatars[p.id] }} style={{ width: 44, height: 44 }} />
                  : <AppText literal variant="label" style={{ color: p.confirmed ? c.receiveForeground : c.mutedForeground }}>{contactInitials(label(p))}</AppText>}
              </View>
              <View style={{ flex: 1 }}>
                <AppText literal style={{ fontWeight: '600' }} numberOfLines={1}>{label(p)}</AppText>
                <AppText literal variant="small" style={{ color: p.confirmed ? c.primary : c.mutedForeground }}>{status(p)}</AppText>
              </View>
              <UnreadIndicator count={unread} english={en} testID={`pair-unread-${p.id.slice(0, 8)}`} />
              <Feather name="chevron-right" size={18} color={c.mutedForeground} />
            </Pressable>;
            })}
          </View>
          <Pressable testID="pair-add" accessibilityRole="button"
            hitSlop={6}
            accessibilityLabel={t('Kontakt hinzufügen', 'Add contact')}
            accessibilityState={{ disabled: busy || !available }}
            disabled={busy || !available}
            onPress={() => { setOps({}); setOldLink(false); setView('add'); }}
            style={({ pressed }) => ({
              width: 56, height: 56, borderRadius: 28, alignSelf: 'center',
              alignItems: 'center', justifyContent: 'center', marginVertical: 12,
              borderWidth: 2, borderColor: c.primary, backgroundColor: c.card,
              opacity: busy || !available ? .4 : pressed ? .65 : 1,
            })}>
            <Feather name="plus" size={24} color={c.primary} />
          </Pressable>
          <Details testID="pair-manage" title={t('Technische Details und Verwaltung', 'Technical details and management')}>
            {technical}
          </Details>
        </>}

        {step === 'add' && <>
          {back(overview)}
          <StepHead title={t('Jemanden hinzufügen', 'Add someone')}
            body={t('Wähle, wie ihr euch koppeln möchtet.', 'Choose how you want to pair.')} />
          {pairing.qr && <Choice testID="pair-qr" icon="maximize" title="QR-Code"
            body={t('Persönlich per QR-Code koppeln.', 'Pair in person using QR codes.')} disabled={busy || !available}
            onPress={() => { setOps({}); setOldLink(false); setView('qr'); }} />}
          {production && available && profile.rules.remote && settings.remotePairingPrototype === true && <Choice testID="pair-remote-prototype" icon="users"
            title={t('Rendezvous Code', 'Rendezvous Code')}
            body={t('Während eines Gesprächs mit gegenseitiger TAN-Prüfung koppeln.', 'Pair during a conversation using mutual TAN verification.')}
            disabled={busy}
            onPress={() => remoteRouter.push('/remote-pairing')} />}
          {!pairing.qr && !nearbyOk && !methods.audio && !(profile.rules.remote && settings.remotePairingPrototype === true) && <Notice>{t('Keine Kopplungsart aktiviert.', 'No pairing method enabled.')}</Notice>}
          {methods.audio && <Choice testID="pair-audio" icon="volume-2" title="Audio · BulkPHY" body={t('0,6–10 kHz · mit QR-Verifikation.','0.6–10 kHz · with QR verification.')} disabled={busy} onPress={()=>{setPairingTransport('audio');setOps({});setView('nearby');}} />}
          {nearbyOk && <Choice testID="pair-nearby" icon="radio" title={t('iPhone zu iPhone', 'iPhone to iPhone')}
            body={t('Pakete per Nähe, bestätigt mit kleinen Codes.', 'Packets nearby, confirmed with small codes.')} disabled={busy} onPress={() => { setPairingTransport('local');setOps({}); setOldLink(false); setView('nearby'); }} />}

        </>}

        {pairing.qr && step === 'qr' && <>
          {back(() => { setOps({}); setView('add'); }, t('Kopplungsart', 'Pairing method'))}
          <StepHead title="QR-Code" body={t('Eine Person sendet, die andere empfängt.', 'One person sends, the other receives.')} />
          <Choice testID="pair-start" icon="send" title={t('Senden', 'Send')}
            body={t('Meinen Code zeigen', 'Show my code')} disabled={busy || !available}
            busy={busyKey === 'offer'} onPress={() => void startShow()} />
          <OpStatus op={ops.offer} testID="pair-start-status" />
          <Choice testID="pair-join" icon="download" title={t('Empfangen', 'Receive')}
            body={t('Ihren Code scannen', 'Scan their code')} disabled={busy}
            onPress={() => { setOps({}); setOldLink(false); setView('join'); }} />
        </>}

        {!pairing.qr && (step==='qr'||step==='join'||step==='show'||step==='reply'||again) && <>
          {back(overview)}
          <Notice>{t('QR-Kopplung ist ausgeschaltet. Unter Einstellungen → Kopplung wieder einschalten.', 'QR pairing is disabled. Enable it under Settings → Pairing.')}</Notice>
        </>}
        {pairing.qr && step === 'join' && <>
          {back(() => { setOps({}); setOldLink(false); setView('qr'); }, 'QR-Code')}
          <StepHead title={t('Ihren Code scannen', 'Scan their code')} body={direct} />
          <PairScanner testID="scan-offer" t={t} label={t('Kamera öffnen', 'Open camera')} disabled={busy} onScan={scanTheirs} />
        </>}

        {step === 'nearby' && <>
          {back(() => setView('add'))}
          {(pairingTransport==='audio'?methods.audio:nearbyOk)
            ? <NearbyPairingWizard transport={pairingTransport} t={t} disabled={busy} createOffer={nearbyOffer} verify={nearbyVerify} onDone={nearbyDone} onCancel={() => setView('add')} />
            : <Notice>{t('Diese Kopplungsart ist ausgeschaltet oder auf diesem Gerät nicht verfügbar.', 'This pairing method is disabled or unavailable on this device.')}</Notice>}
        </>}

        {pairing.qr && step === 'show' && peer && <>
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

        {pairing.qr && (step === 'reply' || (step === 'chat' && again)) && peer && <>
          {back(overview)}
          <StepHead title={t('Jetzt deinen Code zeigen', 'Now let them scan yours')}
            body={t('Auf diesem Telefon ist alles bereit. Die andere Person muss diesen Code noch direkt scannen – erst dann kann sie dir schreiben. Dieses Telefon merkt nicht, wann das passiert ist.', 'Everything is ready on this phone. The other person still has to scan this code directly – only then can they write to you. This phone cannot tell when that has happened.')} />
          <QrOnly testID="pair-return-code" value={peerLink} t={t} />
          <Action testID="pair-reply-done" label={t('Weiter', 'Continue')} icon="arrow-right" disabled={busy} onPress={() => { setDone(d => [...d, peer.id]); setAgain(false); }} />
          <AppText literal variant="small" style={{ color: c.mutedForeground, textAlign: 'center' }}>{t('Den Code findest du später unter „Verwalten“ wieder.', 'You can find this code again under “Manage”.')}</AppText>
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
        </>}

        {step === 'chat' && !again && peer && <>
          <View testID="pair-messages" style={{ gap: 16 }}>
          {!notes && scheduled.error && <>
            <Notice error>{t('Versandtermine konnten nicht geladen werden. Übertragungsaktionen bleiben gesperrt.', 'Send schedules could not be loaded. Transfer actions remain blocked.')}</Notice>
            <Action secondary label={t('Erneut versuchen', 'Retry')} onPress={scheduled.reload} />
          </>}
          {searchActive && !filteredMessageIds.length && <>
            <Notice>{t('Keine passenden Nachrichten. Nur in dieser entsperrten Sitzung geöffnete normale Nachrichten werden berücksichtigt.',
              'No matching messages. Only normal messages opened in this unlocked session are included.')}</Notice>
            <Action secondary label={t('Suche & Filter zurücksetzen', 'Reset search & filters')}
              onPress={() => applyMessageSearch(EMPTY_MESSAGE_SEARCH)} />
          </>}
          {filteredMessageIds.map(message => {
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
            const transferActions = !notes && outgoing && scheduled.ready && (!scheduled.rows[message] || scheduled.rows[message].phase === 'released') ? <MessageTransferActions image={peer.image_messages?.includes(message)} menu contactId={peer.id} messageId={message} production={production}
              methods={messageMethods} disabled={busy || !appLock.unlocked || (!profile.rules.media && !!peer.image_messages?.includes(message))} t={t} onNearbyAcknowledged={acknowledgeNearby} onShared={markShared}>
              {pushOn && <PushMessageAction contactId={peer.id} messageId={message} push={push} t={t} disabled={busy} />}
            </MessageTransferActions> : null;
            const visible = settings.readSeconds === 0 ? visibleMessages.has(`${peer.id}:${message}`) : visibleMessage === `${peer.id}:${message}`;
            const unread = isUnreadMessage(peer, message, visible);
            const origin = notes ? t('Notiz', 'Note') : outgoing ? t('Du · Ausgehend', 'You · Outgoing')
              : t('Andere Seite · Empfangen', 'Other side · Received');
            const time = shortMessageTime(peer.message_times?.[message], en);
            const heading = [time, origin].filter(Boolean).join(' · ');
            const timeKind = notes ? t('Lokal gespeichert', 'Saved locally') : outgoing ? t('Lokal verschlüsselt', 'Encrypted locally') : t('Lokal empfangen', 'Received locally');
            return <View key={message} style={{ gap: 8 }}>
              <View style={{ gap: 4, width: '90%', alignSelf: outgoing ? 'flex-end' : 'flex-start' }}>
              <View testID={`pair-origin-${message}`} accessibilityLabel={heading} accessibilityHint={time ? timeKind : undefined}
                style={[layout.row, { gap: 6, justifyContent: outgoing ? 'flex-end' : 'flex-start' }]}>
                <Feather name={outgoing ? 'arrow-up-right' : 'arrow-down-left'} size={16}
                  color={outgoing ? c.primary : c.receive} />
                <AppText literal variant="small" style={{ color: outgoing ? c.primary : unread ? c.receive : c.receiveMuted, flexShrink: 1 }}>{heading}</AppText>
                {unread && <UnreadIndicator english={en} testID={`message-unread-${message}`} />}
              </View>
              <LabReader tone={outgoing ? undefined : 'receive'} production={production} seconds={settings.readSeconds ?? 15} connection={peer.id} receipt={message} english={en}
                onSearchableContent={(value, archiveId) => {
                  if (!unlockedNow.current || searchContact.current !== peer.id || AppState.currentState !== 'active') return;
                  setSearchEntries(current => {
                    // Incoming receipt IDs become archive IDs after a successful
                    // read. Keep the authenticated alias so refresh retains hits.
                    const ids = [...new Set([message, archiveId])];
                    if (ids.every(id => value
                      ? current[id]?.kind === value.kind && current[id]?.value === value.value
                      : !current[id])) return current;
                    const next = { ...current };
                    for (const id of ids) { if (value) next[id] = value; else delete next[id]; }
                    return next;
                  });
                }}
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
              {!notes && outgoing && (pushDelivered || nearbyReceived || shared) && <AppText literal variant="small" testID={`message-delivery-${message}`}
                style={{ alignSelf: 'flex-end', width: '90%', textAlign: 'right', color: c.mutedForeground }}>
                {pushDelivered || nearbyReceived ? t('Übertragen', 'Transferred') : t('Geteilt', 'Shared')}
              </AppText>}
              {!notes && outgoing && !pushDelivered && scheduled.ready && (!scheduled.rows[message] || scheduled.rows[message].phase === 'released') && <MessageTransferActions image={peer.image_messages?.includes(message)} started={shared || nearbyReceived || !!push.view?.deliveries[message]} contactId={peer.id} messageId={message} production={production} methods={messageMethods} disabled={busy || !appLock.unlocked || (!profile.rules.media && !!peer.image_messages?.includes(message))} t={t} onNearbyAcknowledged={acknowledgeNearby} onShared={markShared}>
                {onStart => pushOn && <PushMessageAction contactId={peer.id} messageId={message} push={push} t={t} disabled={busy} onStart={onStart} onSetup={() => setManaging(true)} />}
              </MessageTransferActions>}
              {!notes && outgoing && scheduled.rows[message] && <ScheduledMessageStatus row={scheduled.rows[message]} english={en}
                disabled={busy || !appLock.unlocked}
                onCancel={async () => { await run(`schedule:${message}`, t('Wird storniert …', 'Cancelling …'), async () => {
                  await transportService.cancelScheduled(peer.id, message);
                  await labRequest({ operation: 'DeleteMessage', id: peer.id, message });
                }, t('Stornierung oder Entfernen fehlgeschlagen. Erneut versuchen.', 'Cancellation or removal failed. Please retry.')); }} />}
              {!notes && outgoing && scheduled.rows[message]?.phase === 'waiting' && scheduled.rows[message]?.reminder !== true && !isBrowser && <>
                <Notice error>{t('Erinnerung nicht eingerichtet. Mitteilungen erlauben und erneut versuchen.', 'Reminder not set. Allow notifications and retry.')}</Notice>
                <Action secondary label={t('Erinnerung erneut einrichten', 'Retry reminder')} disabled={busy || !appLock.unlocked}
                  onPress={() => void run(`schedule:${message}`, t('Erinnerung wird eingerichtet …', 'Setting reminder …'),
                    () => transportService.retryReminder(peer.id, message, en),
                    t('Erinnerung konnte nicht eingerichtet werden. Mitteilungen in iOS prüfen.', 'Could not set reminder. Check iOS notification settings.'))} />
              </>}
              <OpStatus op={ops[`schedule:${message}`]} />
              {!notes && outgoing && !pushDelivered && pushOn && (!scheduled.rows[message] || scheduled.rows[message].phase === 'released') && <PushMessageAction statusOnly contactId={peer.id} messageId={message} push={push} t={t} disabled={busy || !appLock.unlocked} />}
              <OpStatus op={ops[`msg:${message}`]} />
              <OpStatus op={opOf(r)} />
            </View>;
          })}
          </View>
        </>}
      </Animated.View>
    </ScrollView>
    </ConversationDock>
    {chat && peer && <VoiceRecordingModal key={peer.id} visible={voiceOpen && appLock.unlocked && profile.rules.media} t={t}
      useLabel={t('Übernehmen', 'Use recording')}
      onClose={() => { setVoiceOpen(false); }} onUse={value => {
        if (!unlockedNow.current || !peer.can_send || working.current || !securityProfiles.rules().media || AppState.currentState !== 'active') throw new Error('Voice draft cancelled');
        imagePick.current++; draft.current = null; setImage(value); setOp('send');
      }} />}
    {appLock.unlocked && remove?.operation === 'DeleteMessage' && confirmRemove(remove)}
  </Screen>;

  function manage(p: LabPeer, full = false) {
    return <Details testID="pair-connection-manage" title={t('Verwalten', 'Manage')}>{manageBody(p, full)}</Details>;
  }
  function manageBody(p: LabPeer, full = false) {
    const r: Remove = { operation: 'Retire', id: p.id };
    const clearKey = `clear-history:${p.id}`;
    const room = isPersonalNotes(p);
    return <>
      {room && <AppText literal testID="notes-manage-info" variant="small" style={{ color: c.mutedForeground }}>{t('Persönliche Notizen sind dauerhaft und können nicht entfernt werden. Einzelne Notizen oder alle Notizen lassen sich löschen.', 'Personal notes are permanent and cannot be removed. You can delete single notes or all notes.')}</AppText>}
      {full && !room && <>
        <Action testID="pair-avatar-choose" label={t('Kontaktbild auswählen', 'Choose contact photo')} secondary disabled={busy || avatarBusy}
          onPress={() => void (async () => {
            setAvatarBusy(true); setAvatarError(false);
            const epoch = ++imagePick.current;
            try {
              const chosen = await pickImage('library');
              if (!chosen || epoch !== imagePick.current || !unlockedNow.current || selectedNow.current !== p.id) return;
              await saveContactAvatar(p.id, chosen.base64);
              const avatar = await loadContactAvatar(p.id);
              if (avatar && epoch === imagePick.current && unlockedNow.current && selectedNow.current === p.id) setAvatars(current => ({ ...current, [p.id]: avatar }));
            } catch { setAvatarError(true); }
            finally { setAvatarBusy(false); }
          })()} />
        {avatars[p.id] && <Action testID="pair-avatar-remove" label={t('Kontaktbild entfernen', 'Remove contact photo')} secondary disabled={busy || avatarBusy}
          onPress={() => void (async () => {
            setAvatarBusy(true); setAvatarError(false);
            try {
              await removeContactAvatar(p.id);
              setAvatars(current => { const next = { ...current }; delete next[p.id]; return next; });
            } catch { setAvatarError(true); }
            finally { setAvatarBusy(false); }
          })()} />}
        {avatarError && <Notice error>{t('Kontaktbild konnte nicht geladen, gespeichert oder gelöscht werden.', 'Could not load, save or remove contact photo.')}</Notice>}
        <TextInput testID="pair-name" value={name} onChangeText={v => { setName(v); setOp('rename'); }} editable={!busy} maxLength={60}
          placeholder={t('Name (nur auf diesem Gerät)', 'Name (only on this device)')} placeholderTextColor={c.mutedForeground}
          accessibilityLabel={t('Name', 'Name')} style={inputStyle} />
        <Action testID="pair-rename" label={t('Name speichern', 'Save name')} secondary busy={busyKey === 'rename'} disabled={busy || !name.trim()}
          onPress={() => void run('rename', t('Wird gespeichert …', 'Saving …'), async () => {
            await labRequest({ operation: 'Rename', id: p.id, name: name.trim() }); return t('Gespeichert.', 'Saved.');
          }, t('Name nicht gespeichert. 1–60 Zeichen verwenden.', 'Name not saved. Use 1–60 characters.'))} />
        <OpStatus op={ops.rename} testID="pair-rename-status" />
        {pairing.qr && p.role === 'answer' && <Action testID="pair-show-again" label={t('Meinen Code erneut zeigen', 'Show my code again')} secondary disabled={busy} onPress={() => { setManaging(false); setRemove(null); setAgain(true); }} />}
      </>}
      {full && appLock.unlocked && <>
        <MessageSearchControls key={`search-manage:${p.id}`} mode="manage" value={messageSearch}
          onApply={applyMessageSearch} english={en} disabled={busy} />
        <ClearContactMessagesAction key={p.id} english={en} disabled={busy || !(p.pending.length || p.archives.length)}
          onConfirm={() => run(clearKey, t('Wird gelöscht …', 'Deleting …'), async () => {
            hideRead();
            const epoch = probeEpoch.current;
            try {
              const count = await clearContactMessages(p.id, value => labRequest(value),
                () => active.current && probeEpoch.current === epoch && AppState.currentState === 'active');
              return t(`${count} Nachrichten gelöscht.`, `${count} messages deleted.`);
            } catch {
              // Individual deletes may already have committed. Never claim rollback.
              await refresh().catch(() => {});
              throw new Hint(t('Löschen nicht vollständig abgeschlossen. Bereits gelöschte Nachrichten bleiben gelöscht. Erneut versuchen.',
                'Deletion did not finish. Messages already deleted remain deleted. Try again.'));
            }
          }, t('Nachrichten konnten nicht vollständig gelöscht werden.', 'Messages could not be fully deleted.'))} />
        <OpStatus op={ops[clearKey]} testID="contact-clear-messages-status" />
      </>}
      {full && production && !room && <View style={{ gap: 8 }}>
              <Chip testID="pair-renew-keys" icon="refresh-cw" label={p.recovery_ack
                ? t('Bestätigung teilen', 'Share confirmation') : p.recovery_pending
                ? t('Erneuerung erneut teilen', 'Share renewal again') : t('Sitzungsschlüssel erneuern', 'Renew session keys')}
                disabled={busy || (!p.can_send && !p.recovery_pending)} onPress={() => void renewKeys(p)} />
              <OpStatus op={ops.renew} testID="pair-renew-status" />
              {!!(p.recovery_packet || p.recovery_ack) && (methods.push || methods.pull) && p.confirmed && <>
                <AppText literal variant="small">{p.recovery_ack
                  ? t('Bestätigung über Push → P2P senden. STUN/TURN wird automatisch gewählt.',
                    'Send confirmation via Push → P2P. STUN/TURN is selected automatically.')
                  : t('Erneuerung über Push → P2P senden. STUN/TURN wird automatisch gewählt.',
                    'Send renewal via Push → P2P. STUN/TURN is selected automatically.')}</AppText>
                <PushMessageAction key={`${p.id}:${p.recovery_packet || p.recovery_ack}`}
                  contactId={p.id} messageId={(p.recovery_packet || p.recovery_ack)!}
                  push={push} t={t} disabled={busy || !appLock.unlocked} />
              </>}
              {!!renewalOutput && <LinkOut testID="pair-renewal" link={renewalOutput} t={t} browser={preview} methods={methods} />}
            </View>}
      {full && !room && (methods.push || methods.pull) && production && p.confirmed && <PushTransportPanel contactId={p.id} push={push} t={t} disabled={busy} />}
      {!room && p.code && <AppText literal variant="small" selectable style={{ color: c.mutedForeground }}>{`${t('Sicherheitsnummer', 'Safety number')} ${p.code}`}</AppText>}
      {!room && <>
      <Action testID="pair-retire" label={t('Kontakt entfernen', 'Remove contact')} danger secondary disabled={busy} onPress={() => setRemove(r)} />
      {confirmRemove(r)}
      <OpStatus op={opOf(r)} testID="pair-retire-status" />
      </>}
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
  back: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 44, minWidth: 44, justifyContent: 'center' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, minHeight: 72, borderRadius: 18, borderWidth: 1 },
  choiceIcon: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  peer: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, paddingVertical: 12, minHeight: 68, borderRadius: 16, borderWidth: 1 },
  avatarLg: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
