import React, { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform, Share } from 'react-native';
import { bytesToHex } from '@noble/hashes/utils.js';
import { type LockConfig, parseLockConfig, connectionPinVerifier, equalVerifier, nextFailure, validPin } from '@/lib/app-lock';
import { hideRead, validReadingSetting as validReadSeconds } from '@/lib/reading';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from '@/lib/key-storage';
import * as Crypto from 'expo-crypto';
import Constants from 'expo-constants';
import { useSecurityProfile } from '@/lib/security-profile';
import { walletAvailable } from '@/lib/wallet-policy';
import { setBrowserWalletPolicy } from '@/lib/wallet/browser-session';
import {
  type Connection, type LinkMode, decode, encode, publicKeyFor,
  parseQR, sealMessage, messageLink, parseMessageLink, openMessage, sealVault, openVault, fingerprint, normalizeDomain,
} from '@/lib/protocol';
import { lockMessages, requirePrivacy } from '@/lib/guard';
import { useAppLock } from './AppLockProvider';
import { STORE, KEY, legacyStores, secureOptions } from '@/lib/device-storage';
import { type LocalMessage, validateHistory, validateProtectedRecord } from '@/lib/history';
import { pairingPreferences, type PairingPreferences } from '@/lib/pairing-preferences';
export type { LocalMessage } from '@/lib/history';

interface Settings { linkMode: LinkMode; domain: string; readSeconds?: number; transfers?: import('@/lib/transfer-preferences').TransferPreferences; pairing?: PairingPreferences; remotePairingPrototype?: boolean; stellarWallet?: boolean; walletNetwork?: 'testnet' | 'mainnet' }
interface Vault {
  connectionPins?: Record<string, LockConfig>;
  v: 3; contacts: Connection[]; messages: LocalMessage[];
  privateKeys: Record<string, string>; seenIncoming: string[]; seenPackets: string[]; usedOutgoingNonces: string[]; settings: Settings;
}
const emptyVault = (): Vault => ({
  v: 3, contacts: [], messages: [], privateKeys: {}, seenIncoming: [], seenPackets: [], usedOutgoingNonces: [],
  settings: { linkMode: 'custom', domain: Constants.expoConfig?.extra?.httpsDomain ?? '', pairing: pairingPreferences() },
});
type QRResult = { type: 'paired'; id: string } | { type: 'keyChange'; id: string; oldFingerprint: string; newFingerprint: string };
interface VaultAPI {
  hasConnectionPin: (id: string) => boolean;
  connectionBlockedUntil: (id: string) => number;
  connectionUnlocked: (id: string) => boolean;
  lockConnection: (id: string) => void;
  unlockConnection: (id: string, pin: string) => Promise<void>;
  setConnectionPin: (id: string, pin: string | null, currentPin?: string) => Promise<void>;
  contacts: Connection[]; messages: LocalMessage[]; settings: Settings;
  ready: boolean; error: string | null; native: boolean; available: boolean;
  legacyBlocked: boolean; protectionReason: string | null;
  beginStrictVault: () => Promise<void>;
  retry: () => Promise<void>;
  createConnection: (name: string) => Promise<string>;
  acceptQR: (raw: string, confirm?: boolean) => Promise<QRResult>;
  rename: (id: string, name: string) => Promise<void>;
  removeContact: (id: string) => Promise<void>;
  prepareMessage: (id: string, text: string) => Promise<LocalMessage>;
  shareMessage: (id: string) => Promise<void>;
  importMessage: (link: string) => Promise<{ id: string; duplicate: boolean }>;
  readMessage: (id: string) => Promise<string>;
  deleteMessage: (id: string) => Promise<void>;
  saveSettings: (settings: Partial<Settings>) => Promise<void>;
  clearHistory: () => Promise<void>;
  eraseEverything: () => Promise<void>;
}
const VaultContext = createContext<VaultAPI | null>(null);
const errorText = (e: unknown) => e instanceof Error ? e.message : 'Die Aktion ist fehlgeschlagen.';
function validateVault(value: unknown): Vault {
  const v = value as Vault;
  if (!v || v.v !== 3 || !Array.isArray(v.contacts) || !Array.isArray(v.messages) || !Array.isArray(v.seenPackets) ||
    !Array.isArray(v.seenIncoming) || !Array.isArray(v.usedOutgoingNonces) || !v.privateKeys || !v.settings ||
    !['custom', 'https'].includes(v.settings.linkMode) || typeof v.settings.domain !== 'string') {
    throw new Error('Der lokale Datenspeicher hat ein nicht unterstütztes Format.');
  }
  for (const contact of v.contacts) {
    decode(contact.id, 16); decode(contact.publicKey, 32);
    validateProtectedRecord(v.privateKeys[contact.id]);
    if (contact.peerPublicKey) decode(contact.peerPublicKey, 32);
    if (typeof contact.name !== 'string' || contact.name.length > 60) throw new Error('Ungültiger lokaler Kontakt.');
  }
  v.messages.forEach(validateHistory);
  v.settings = { ...v.settings, pairing: pairingPreferences(v.settings.pairing, v.settings.transfers) };
  if (v.settings.readSeconds !== undefined && !validReadSeconds(v.settings.readSeconds)) throw new Error('Bitte 0 bis 300 ganze Sekunden eingeben.');
  if (v.connectionPins !== undefined) {
    if (!v.connectionPins || typeof v.connectionPins !== 'object' || Array.isArray(v.connectionPins)) throw new Error('Ungültige PIN-Daten.');
    for (const [id, config] of Object.entries(v.connectionPins)) {
      if (!v.contacts.some(c => c.id === id)) throw new Error('Ungültige PIN-Daten.');
      parseLockConfig(JSON.stringify(config));
    }
  }
  return v;
}
export function VaultProvider({ children }: { children: ReactNode }) {
  const appLock = useAppLock();
  const walletProfile = useSecurityProfile();
  const [vault, setVault] = useState<Vault>(emptyVault);
  const state = useRef<Vault>(vault);
  const key = useRef<Uint8Array | null>(null);
  const alive = useRef(true);
  const grants = useRef(new Set<string>());
  const grantEpoch = useRef(0);
  const [, refreshGrants] = useState(0);
  const lockConnection = (id: string) => {
    hideRead();
    grantEpoch.current++; grants.current.delete(id);
    refreshGrants(n => n + 1);
  };
  const requireConnection = (id: string) => {
    if (!alive.current || !available || AppState.currentState !== 'active' ||
      (state.current.connectionPins?.[id] && !grants.current.has(id))) throw new Error('Verbindungs-PIN erforderlich.');
  };
  useEffect(() => {
    // Install lifecycle observers before any message is opened, not only on first reveal.
    void requirePrivacy().catch(() => {
      if (alive.current) setProtectionReason('Nativer Leseschutz fehlt. Nachrichten benötigen einen neuen iPhone-Build.');
    });
    const sub = AppState.addEventListener('change', status => {
      if (status !== 'active') { hideRead(); grantEpoch.current++; grants.current.clear(); refreshGrants(n => n + 1); }
    });
    return () => { sub.remove(); grantEpoch.current++; grants.current.clear(); };
  }, []);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [legacyBlocked, setLegacyBlocked] = useState(false);
  const [protectionReason, setProtectionReason] = useState<string | null>(null);
  const native = Platform.OS !== 'web' && appLock.unlocked;
  const available = appLock.unlocked;
  useEffect(() => {
    setBrowserWalletPolicy(Platform.OS === 'web' && walletAvailable({
      ready, available, enabled: vault.settings.stellarWallet,
      profileReady: walletProfile.ready, profileBusy: walletProfile.busy, profile: walletProfile.profile,
    }));
    return () => setBrowserWalletPolicy(false);
  }, [ready, available, vault.settings.stellarWallet, vault.settings.walletNetwork, walletProfile.ready, walletProfile.busy, walletProfile.profile]);
  const publish = (next: Vault) => { state.current = next; setVault(next); };
  const initialize = async (allowNewStrictVault = false) => {
    setReady(false); setError(null);
    if (!available) { publish(emptyVault()); setReady(true); return; }
    try {
      setProtectionReason(null);
      if (Platform.OS !== 'web') {
        // Never open, rewrite or migrate old encrypted archives on native.
        // Only non-secret display preferences live in this new namespace.
        const preferences = await AsyncStorage.getItem('qyveil.display-preferences.v1');
        const next = emptyVault();
        if (preferences) next.settings = JSON.parse(preferences);
        publish(validateVault(next));
        const old = await AsyncStorage.multiGet([STORE, ...legacyStores]);
        setLegacyBlocked(old.some(([, value]) => value !== null));
        return;
      }
      const raw = await AsyncStorage.getItem(STORE);
      const legacy = await AsyncStorage.multiGet(legacyStores);
      if (!raw && legacy.some(([, value]) => value !== null) && !allowNewStrictVault) {
        setLegacyBlocked(true);
        throw new Error('Ein älterer verschlüsselter Datenbestand ist vorhanden. Du kannst in den Einstellungen einen getrennten PIN-Speicher starten; der alte Bestand bleibt unverändert.');
      }
      const storedKey = await SecureStore.getItemAsync(KEY);
      if (raw && !storedKey) throw new Error('Der geschützte Geräteschlüssel fehlt. Die gespeicherten Daten werden nicht überschrieben.');
      const master = storedKey ? decode(storedKey, 32) : await Crypto.getRandomBytesAsync(32);
      if (!storedKey) await SecureStore.setItemAsync(KEY, encode(master), secureOptions);
      if (!alive.current) { master.fill(0); return; }
      key.current?.fill(0); key.current = master;
      publish(raw ? validateVault(openVault(raw, master)) : emptyVault());
      if (!raw && allowNewStrictVault) await AsyncStorage.setItem(STORE, sealVault(emptyVault(), master, await Crypto.getRandomBytesAsync(12)));
      setLegacyBlocked(false);
    } catch (e) { setError(errorText(e)); }
    finally { setReady(true); }
  };
  const retry = () => initialize();
  const beginStrictVault = () => serialized(() => initialize(true));
  useEffect(() => { alive.current = true; void retry(); return () => { alive.current = false; key.current?.fill(0); key.current = null; }; }, []);
  const masterKey = () => {
    if (!alive.current || !available || !key.current) throw new Error('Die App ist gesperrt.');
    return key.current;
  };
  const sealRecord = async (payload: unknown, id: string) => {
    const nonce = await Crypto.getRandomBytesAsync(12);
    return JSON.stringify({ v: 3, id, cipher: sealVault({ id, payload }, masterKey(), nonce) });
  };
  const openRecord = (raw: string, expectedID: string): any => {
    validateProtectedRecord(raw);
    const record = JSON.parse(raw);
    if (record.v !== 3 || record.id !== expectedID) throw new Error('Der Datensatz passt nicht zum PIN-Speicher.');
    const body = openVault(record.cipher, masterKey()) as { id: string; payload: unknown };
    if (body.id !== expectedID) throw new Error('Ungültige Datensatzzuordnung.');
    return body.payload;
  };
  const persist = async (next: Vault) => {
    if (!alive.current || !available) throw new Error('Die App ist gesperrt.');
    if (error) throw new Error(error);
    const nonce = await Crypto.getRandomBytesAsync(12);
    await AsyncStorage.setItem(STORE, sealVault(next, masterKey(), nonce));
    if (!alive.current) throw new Error('Die App wurde gesperrt.');
    publish(next);
  };
  function serialized<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.current.then(work);
    queue.current = result.catch(() => undefined);
    return result;
  }
  const verifyConnectionPin = async (id: string, pin: string) => {
    const epoch = grantEpoch.current;
    const config = state.current.connectionPins?.[id];
    if (!config) return;
    if (config.blockedUntil > Date.now()) throw new Error(`Bitte ${Math.ceil((config.blockedUntil - Date.now()) / 1000)} Sekunden warten.`);
    // Count attempts before expensive verification so force-quitting cannot erase them.
    await persist({ ...state.current, connectionPins: { ...state.current.connectionPins, [id]: nextFailure(config, Date.now()) } });
    const valid = validPin(pin) && equalVerifier(await connectionPinVerifier(pin, bytesToHex(masterKey()), config.salt), config.verifier);
    if (!alive.current || epoch !== grantEpoch.current) throw new Error('Verbindungs-PIN erforderlich.');
    if (!valid) throw new Error('Falsche Verbindungs-PIN.');
    await persist({ ...state.current, connectionPins: { ...state.current.connectionPins, [id]: { ...config, failures: 0, blockedUntil: 0 } } });
  };
  const unlockConnection = (id: string, pin: string) => {
    const epoch = grantEpoch.current;
    return serialized(async () => {
      if (!alive.current || epoch !== grantEpoch.current) throw new Error('Verbindungs-PIN erforderlich.');
      if (!state.current.contacts.some(c => c.id === id)) throw new Error('Diese Verbindung existiert nicht mehr.');
      await verifyConnectionPin(id, pin);
      if (!alive.current || epoch !== grantEpoch.current) throw new Error('Verbindungs-PIN erforderlich.');
      grants.current.add(id); refreshGrants(n => n + 1);
    });
  };
  const setConnectionPin = (id: string, pin: string | null, currentPin = '') => {
    const epoch = grantEpoch.current;
    return serialized(async () => {
    requireConnection(id);
    if (!state.current.contacts.some(c => c.id === id)) throw new Error('Diese Verbindung existiert nicht mehr.');
    if (pin !== null && !validPin(pin)) throw new Error('Die PIN muss genau 6 Ziffern haben.');
    await verifyConnectionPin(id, currentPin);
    const connectionPins = { ...state.current.connectionPins };
    if (pin === null) delete connectionPins[id];
    else {
      const salt = bytesToHex(await Crypto.getRandomBytesAsync(16));
      connectionPins[id] = { v: 1, salt, verifier: await connectionPinVerifier(pin, bytesToHex(masterKey()), salt),
        failures: 0, blockedUntil: 0, biometric: false };
    }
    requireConnection(id);
    if (epoch !== grantEpoch.current) throw new Error('Verbindungs-PIN erforderlich.');
    await persist({ ...state.current, connectionPins });
    if (!alive.current || epoch !== grantEpoch.current) throw new Error('Verbindungs-PIN erforderlich.');
    grants.current.add(id); refreshGrants(n => n + 1);
    });
  };
  const create = async (id: string, name: string, peerPublicKey?: string) => {
    const secret = await Crypto.getRandomBytesAsync(32);
    try {
      const contact: Connection = { id, name: name.trim() || 'Neue Verbindung', publicKey: publicKeyFor(secret), peerPublicKey, createdAt: Date.now() };
      const record = await sealRecord({ secret: encode(secret) }, `${id}.key`);
      await persist({ ...state.current, contacts: [contact, ...state.current.contacts], privateKeys: { ...state.current.privateKeys, [id]: record } });
      return id;
    } finally { secret.fill(0); }
  };
  const createConnection = (name: string) => serialized(async () => {
    if (name.trim().length > 60) throw new Error('Der Name darf höchstens 60 Zeichen haben.');
    return create(encode(await Crypto.getRandomBytesAsync(16)), name);
  });
  const acceptQR = (raw: string, confirm = false): Promise<QRResult> => serialized(async () => {
    const incoming = parseQR(raw);
    const contact = state.current.contacts.find(c => c.id === incoming.id);
    if (!contact) return { type: 'paired', id: await create(incoming.id, 'Neue Verbindung', incoming.publicKey) };
    requireConnection(contact.id);
    if (contact.publicKey === incoming.publicKey) throw new Error('Das ist dein eigener QR-Code. Bitte den Code der anderen Person scannen.');
    if (contact.peerPublicKey && contact.peerPublicKey !== incoming.publicKey && !confirm) {
      return { type: 'keyChange', id: contact.id, oldFingerprint: fingerprint(contact.peerPublicKey), newFingerprint: fingerprint(incoming.publicKey) };
    }
    await persist({ ...state.current, contacts: state.current.contacts.map(c => c.id === incoming.id ? { ...c, peerPublicKey: incoming.publicKey } : c) });
    return { type: 'paired', id: contact.id };
  });
  const rename = (id: string, name: string) => serialized(async () => {
    requireConnection(id);
    if (!name.trim() || name.trim().length > 60) throw new Error('Bitte einen Namen mit 1–60 Zeichen eingeben.');
    await persist({ ...state.current, contacts: state.current.contacts.map(c => c.id === id ? { ...c, name: name.trim() } : c) });
  });
  const removeContact = (id: string) => serialized(async () => {
    requireConnection(id);
    await lockMessages();
    const privateKeys = { ...state.current.privateKeys }; delete privateKeys[id];
    const connectionPins = { ...state.current.connectionPins }; delete connectionPins[id];
    await persist({ ...state.current, connectionPins, privateKeys, contacts: state.current.contacts.filter(c => c.id !== id), messages: state.current.messages.filter(m => m.connection !== id) });
    lockConnection(id);
  });
  const prepareMessage = (id: string, text: string) => serialized(async () => {
    requireConnection(id);
    const contact = state.current.contacts.find(c => c.id === id);
    if (!contact) throw new Error('Diese Verbindung existiert nicht mehr.');
    let nonce = await Crypto.getRandomBytesAsync(24);
    let nonceID = `${id}:${encode(nonce)}`;
    for (let attempt = 0; state.current.usedOutgoingNonces.includes(nonceID); attempt++) {
      if (attempt >= 3) throw new Error('Die Zufallsquelle hat eine bereits verwendete Nonce wiederholt. Es wurde nichts geteilt.');
      nonce = await Crypto.getRandomBytesAsync(24); nonceID = `${id}:${encode(nonce)}`;
    }
    const messageID = await Crypto.getRandomBytesAsync(16);
    requireConnection(id);
    let secret: Uint8Array | undefined;
    try {
      secret = decode(openRecord(state.current.privateKeys[id], `${id}.key`).secret, 32);
      const { packet, body } = sealMessage(contact, secret, text, nonce, messageID, Date.now());
      secret.fill(0); secret = undefined; text = '';
      try {
        const link = messageLink(packet, state.current.settings.linkMode, state.current.settings.domain);
        const recordID = `${id}.outgoing.${body.id}`;
        const record = await sealRecord(body, recordID);
        requireConnection(id);
        const message: LocalMessage = { id: body.id, connection: id, createdAt: body.createdAt, record, direction: 'outgoing', status: 'prepared', link };
        await persist({ ...state.current, messages: [...state.current.messages, message], usedOutgoingNonces: [...state.current.usedOutgoingNonces, nonceID] });
        requireConnection(id);
        return message;
      } finally { body.text = ''; }
    } finally { secret?.fill(0); text = ''; }
  });
  const shareMessage = async (id: string) => {
    if (!native) throw new Error('Das native Share Sheet benötigt die iOS-/Android-App.');
    const message = state.current.messages.find(m => m.id === id && m.direction === 'outgoing');
    if (!message?.link) throw new Error('Kein verschlüsselter Link vorhanden.');
    requireConnection(message.connection);
    await serialized(async () => {
      requireConnection(message.connection);
      await persist({ ...state.current, messages: state.current.messages.map(m => m.id === id ? { ...m, status: 'shared' } : m) });
    });
    requireConnection(message.connection);
    await Share.share({ message: message.link, title: 'Qyveil' });
  };
  const importMessage = (link: string) => serialized(async () => {
    if (!available) throw new Error('Die App ist gesperrt.');
    const packet = parseMessageLink(link, state.current.settings.domain);
    const contact = state.current.contacts.find(c => c.id === packet.connection && c.publicKey === packet.recipient);
    if (!contact) throw new Error('Keine passende lokale Verbindung gefunden. Zuerst die öffentlichen Schlüssel gegenseitig scannen.');
    if (packet.sender !== contact.peerPublicKey) throw new Error('Das Paket passt nicht zum bestätigten Absenderschlüssel.');
    const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, JSON.stringify([packet.v, packet.connection, packet.sender, packet.recipient, packet.nonce, packet.cipher]));
    // Historical receipt lists are not tombstones: deleted copies may be imported again.
    for (const existing of state.current.messages) {
      if (existing.direction !== 'incoming' || existing.connection !== contact.id) continue;
      const p = existing.packet;
      const existingDigest = existing.packetDigest ?? (p ? await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,
        JSON.stringify([p.v, p.connection, p.sender, p.recipient, p.nonce, p.cipher])) : null);
      if (existingDigest === digest) return { id: contact.id, duplicate: true };
    }
    const message: LocalMessage = { id: encode(await Crypto.getRandomBytesAsync(16)), connection: contact.id, createdAt: Date.now(), direction: 'incoming', status: 'pending', packet, packetDigest: digest };
    // Never decrypt on link import. AEAD authentication happens only after a fresh protected key read.
    await persist({ ...state.current, messages: [...state.current.messages, message], seenPackets: [...new Set([...state.current.seenPackets, digest])] });
    return { id: contact.id, duplicate: false };
  });
  const readMessage = (id: string) => serialized(async () => {
    let secret: Uint8Array | undefined;
    try {
      await requirePrivacy();
      const message = state.current.messages.find(m => m.id === id);
      if (!message) throw new Error('Diese Nachricht ist nicht mehr verfügbar.');
      requireConnection(message.connection);
      const contact = state.current.contacts.find(c => c.id === message.connection);
      if (!contact) throw new Error('Die Verbindung ist nicht mehr vorhanden.');
      if (message.record) {
        const body = openRecord(message.record, `${contact.id}.${message.direction}.${message.id}`);
        try {
          if (body?.v !== 1 || body.connection !== contact.id || typeof body.text !== 'string' ||
            !body.text.trim() || Array.from(body.text).length > 1000) throw new Error('Ungültiger Nachrichteninhalt.');
          return body.text as string;
        } finally { if (body && typeof body === 'object') body.text = ''; }
      }
      if (!message.packet) throw new Error('Verschlüsselter Inhalt fehlt.');
      secret = decode(openRecord(state.current.privateKeys[contact.id], `${contact.id}.key`).secret, 32);
      // A previously authenticated packet retains its original sender key even if
      // the contact later confirms a replacement key. Pending packets use the current key.
      const readContact = message.status === 'received'
        ? { ...contact, peerPublicKey: message.packet.sender } : contact;
      const body = openMessage(message.packet, readContact, secret);
      secret.fill(0); secret = undefined;
      try {
        const seen = `${contact.id}:${body.id}`;
        for (const existing of state.current.messages) {
          if (existing.id === message.id || existing.direction !== 'incoming' || existing.connection !== contact.id) continue;
          let sourceID = existing.sourceMessageID;
          if (!sourceID && existing.record) {
            // Compatibility with existing v3 records: check identity only at explicit read,
            // never decrypt on import/startup or put another message's plaintext in state.
            const previous = openRecord(existing.record, `${contact.id}.incoming.${existing.id}`);
            try { sourceID = previous.id; } finally { previous.text = ''; }
          }
          if (sourceID === body.id) throw new Error('Diese authentifizierte Nachricht wurde bereits übernommen.');
        }
        if (message.sourceMessageID && message.sourceMessageID !== body.id) throw new Error('Ungültiger Nachrichteninhalt.');
        if (message.status !== 'received') {
          const protectedMessage: LocalMessage = { ...message, createdAt: body.createdAt, status: 'received', sourceMessageID: body.id };
          // Preserve transport ciphertext; persist() still encrypts the entire local vault.
          await persist({ ...state.current, messages: state.current.messages.map(m => m.id === id ? protectedMessage : m), seenIncoming: [...new Set([...state.current.seenIncoming, seen])] });
        }
        requireConnection(message.connection);
        return body.text;
      } finally { body.text = ''; }
    } finally {
      secret?.fill(0);
    }
  });
  const saveSettings = (patch: Partial<Settings>) => serialized(async () => {
    const { securityProfiles } = await import('@/lib/security-profile');
    await securityProfiles.load();
    if (patch.stellarWallet !== undefined && typeof patch.stellarWallet !== 'boolean') throw Error('Invalid wallet preference');
    if (patch.walletNetwork !== undefined && patch.walletNetwork !== 'testnet' && patch.walletNetwork !== 'mainnet') throw Error('Invalid wallet network');
    if (patch.walletNetwork !== undefined && (securityProfiles.snapshot().profile !== 'experimental' || securityProfiles.snapshot().busy)) throw Error('Profile disallows wallet');
    if (patch.stellarWallet === true && (securityProfiles.snapshot().profile !== 'experimental' || securityProfiles.snapshot().busy)) throw Error('Profile disallows wallet');
    if (patch.remotePairingPrototype === true && !securityProfiles.rules().remote) throw Error('Profile disallows remote pairing');
    if (patch.transfers?.audio === true && !securityProfiles.rules().audioEncoding) throw Error('Profile disallows audio encoding');
    if (patch.pairing?.qr === false && securityProfiles.snapshot().profile === 'paranoid') throw Error('Profile requires QR pairing');
    const settings = { ...state.current.settings, ...patch };
    settings.pairing = pairingPreferences(settings.pairing, state.current.settings.transfers);
    const readSeconds = settings.readSeconds ?? state.current.settings.readSeconds ?? 15;
    if (!validReadSeconds(readSeconds)) throw new Error('Bitte 0 bis 300 ganze Sekunden eingeben.');
    const domain = settings.domain.trim() ? normalizeDomain(settings.domain) : '';
    if (settings.linkMode === 'https' && !domain) throw new Error('Für HTTPS-Links muss eine zugeordnete Domain konfiguriert sein.');
    await lockMessages();
    const next = { ...state.current, settings: { ...settings, domain, readSeconds } };
    if (Platform.OS !== 'web') {
      validateVault(next);
      await AsyncStorage.setItem('qyveil.display-preferences.v1', JSON.stringify(next.settings));
      publish(next);
    } else await persist(next);
  });
  const clearHistory = () => serialized(async () => {
    await lockMessages();
    await persist({ ...state.current, messages: [] });
  });
  const deleteMessage = (id: string) => serialized(async () => {
    const message = state.current.messages.find(m => m.id === id);
    if (message) requireConnection(message.connection);
    await lockMessages();
    if (!state.current.messages.some(message => message.id === id)) throw new Error('Diese Nachricht ist nicht mehr verfügbar.');
    // Duplicate detection follows remaining copies. Preserve contacts, keys and used nonces.
    await persist({ ...state.current, messages: state.current.messages.filter(message => message.id !== id) });
  });
  const eraseEverything = () => serialized(async () => {
    if (!available) throw new Error('Die App ist gesperrt.');
    await lockMessages();
    await appLock.resetEverything();
  });
  return <VaultContext.Provider value={{
    hasConnectionPin: id => !!vault.connectionPins?.[id],
    connectionBlockedUntil: id => vault.connectionPins?.[id]?.blockedUntil ?? 0,
    connectionUnlocked: id => !vault.connectionPins?.[id] || grants.current.has(id),
    lockConnection, unlockConnection, setConnectionPin,
    contacts: vault.contacts, messages: vault.messages, settings: vault.settings, ready, error, native, available, retry, legacyBlocked, protectionReason, beginStrictVault, readMessage,
    createConnection, acceptQR, rename, removeContact, prepareMessage, shareMessage, importMessage, saveSettings, clearHistory, deleteMessage, eraseEverything,
  }}>{children}</VaultContext.Provider>;
}
export function useVault() {
  const value = useContext(VaultContext);
  if (!value) throw new Error('VaultProvider fehlt.');
  return value;
}