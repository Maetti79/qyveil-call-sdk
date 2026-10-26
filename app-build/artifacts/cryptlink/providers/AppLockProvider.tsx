import React, { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import * as SecureStore from '@/lib/key-storage';
import * as Crypto from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { bytesToHex } from '@noble/hashes/utils.js';
import { equalVerifier, nextFailure, parseLockConfig, pinVerifier, validAppPin, validUnlockPin, type LockConfig } from '@/lib/app-lock';
import { KEY, STORE, LOCK, PEPPER, eraseDeviceData, secureOptions } from '@/lib/device-storage';
import { hideRead } from '@/lib/reading';
import { LockScreen } from '@/components/LockScreen';
import { pinStorageProtected, unlockPinStorage, unlockExistingPinStorage, changePinStorage, lockPinStorage } from '@/lib/pin-storage';
import { appPrivacy } from '@/lib/app-privacy';
import { useLanguage } from '@/providers/LanguageProvider';
import { panicSupported, panicEnabled, configurePanicPin, nativePanicLogin, webPanicLogin, webPanicPending, finishPanicCleanup, assertDifferentPanicPin } from '@/lib/panic-pin';

interface LockAPI {
  unlocked: boolean; native: boolean; biometric: boolean; biometricAvailable: boolean; biometricReason: string;
  lock: () => void; changePin: (oldPin: string, newPin: string) => Promise<void>;
  setBiometric: (pin: string, enabled: boolean) => Promise<void>; resetEverything: () => Promise<void>;
  panicAvailable: boolean; panicEnabled: boolean;
  setPanicPin: (normal: string,next: string|null) => Promise<void>;
}
const Context = createContext<LockAPI | null>(null);
export function AppLockProvider({ children }: { children: ReactNode }) {
  const { language } = useLanguage();
  const native = Platform.OS !== 'web';
  const [unlocked, setUnlocked] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [config, setConfig] = useState<LockConfig | null>(null);
  const current = useRef<LockConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const epoch = useRef(0);
  const existingNative = useRef(false);
  const [nativeConfigured, setNativeConfigured] = useState(false);
  const [panicOn,setPanicOn]=useState(false);
  useEffect(()=>{
    if(!unlocked)return;
    let live=true;
    void panicEnabled().then(on=>{if(live)setPanicOn(on);}).catch(()=>{if(live)lock();});
    return()=>{live=false;};
  },[unlocked]);
  const biometricAvailable = false;
  const biometricReason = 'Entsperren nur mit PIN.';
  const lock = () => {
    epoch.current++; hideRead(); setUnlocked(false);
    void lockPinStorage().catch(() => setError('Geschützter Speicher konnte nicht gesperrt werden. App schließen.'));
  };
  useEffect(() => {
    if (!appPrivacy) return;
    let live = true;
    const sub = appPrivacy.addListener('appProtection', () => { if (live) lock(); });
    void appPrivacy.appProtectionState!().then(protectedNow => {
      if (live && protectedNow) lock();
    }).catch(() => {
      if (live) {
        lock();
        setError(language === 'en' ? 'Screen protection could not be checked. Restart the app.' : 'Bildschirmschutz konnte nicht geprüft werden. App neu starten.');
      }
    });
    return () => { live = false; sub.remove(); };
    // lock uses only stable setters and epoch; do not re-query on PIN input renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = async (value: LockConfig) => {
    await SecureStore.setItemAsync(LOCK, JSON.stringify(value), secureOptions);
    current.current = value; setConfig(value);
  };
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await lockPinStorage();
        if (!active) return;
        if (native && await pinStorageProtected()) {
          if (!active) return;
          existingNative.current = true;
          setNativeConfigured(true);
          setError(null);
          return;
        }
        const raw = await SecureStore.getItemAsync(LOCK);
        if (!raw && (Platform.OS === 'web' ? await SecureStore.getItemAsync(KEY) : await AsyncStorage.getItem(STORE))) throw new Error('PIN-Konfiguration fehlt bei vorhandenem Speicher. Entsperren ist nicht möglich; Daten werden nicht überschrieben.');
        const value = raw ? parseLockConfig(raw) : null;
        if (value && !await SecureStore.getItemAsync(PEPPER)) throw new Error('Das geschützte PIN-Geheimnis fehlt.');
        if (active) { current.current = value; setConfig(value); setError(null); }
      } catch (e) { if (active) setError(e instanceof Error ? e.message : 'Die App-Sperre konnte nicht geladen werden.'); }
      finally { if (active) setLoaded(true); }
    })();
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') hideRead();
      // Permission/share dialogs can make iOS inactive without leaving the app.
      if (state === 'background') lock();
    });
    return () => {
      active = false; sub.remove(); epoch.current++; hideRead();
      // The next mount also awaits revocation; never reuse an old native grant.
      void lockPinStorage().catch(() => {});
    };
  }, []);
  const verify = async (pin: string) => {
    if (native && existingNative.current) {
      if (!validAppPin(pin)) throw new Error('Bitte deine achtstellige PIN eingeben.');
      // Native rate limiting and cryptographic proof precede ALL metadata writes.
      await unlockExistingPinStorage(pin);
      const pepper = bytesToHex(await Crypto.getRandomBytesAsync(32));
      const salt = bytesToHex(await Crypto.getRandomBytesAsync(16));
      const verifier = await pinVerifier(pin, pepper, salt);
      await SecureStore.setItemAsync(PEPPER, pepper, secureOptions);
      await save({ v: 1, salt, verifier, biometric: false, failures: 0, blockedUntil: 0 });
      return true;
    }
    const value = current.current;
    if (!value) throw new Error('Die PIN ist nicht eingerichtet.');
    if (value.blockedUntil > Date.now()) throw new Error(`Bitte ${Math.ceil((value.blockedUntil - Date.now()) / 1000)} Sekunden warten.`);
    if (!validUnlockPin(pin)) throw new Error('Bitte deine gültige PIN eingeben.');
    const pepper = await SecureStore.getItemAsync(PEPPER);
    if (!pepper) throw new Error('Das PIN-Geheimnis fehlt.');
    // Persist an attempt before expensive verification, including app termination during verification.
    await save(nextFailure(value, Date.now()));
    // The native envelope is authoritative. A PIN change commits
    // there atomically; an interrupted JS settings write must not lock users out.
    const protectedStore = await pinStorageProtected();
    const valid = protectedStore
      ? await unlockPinStorage(pin).then(() => true)
      : equalVerifier(await pinVerifier(pin, pepper, value.salt), value.verifier);
    if (!valid) throw new Error('PIN nicht korrekt.');
    const verifier = protectedStore ? await pinVerifier(pin, pepper, value.salt) : value.verifier;
    await save({ ...value, verifier, biometric: false, failures: 0, blockedUntil: 0 });
    return protectedStore;
  };
  const exclusive = async (work: (version: number) => Promise<void>) => {
    if (working.current) throw new Error('Eine Prüfung läuft bereits.');
    working.current = true; setBusy(true); const version = epoch.current;
    try { await work(version); }
    catch (e) { lock(); await lockPinStorage(); throw e; }
    finally { working.current = false; setBusy(false); }
  };
  const assertActive = (version: number) => {
    if (version !== epoch.current || AppState.currentState !== 'active') throw new Error('Vorgang unterbrochen. Bitte erneut entsperren.');
  };
  const unlock = (pin: string, confirmation: string) => exclusive(async version => {
    if (error) throw new Error(error);
    let storageUnlocked = false;
    let cleaning=false;
    if (native && existingNative.current && panicSupported) {
      cleaning=await nativePanicLogin(pin,language==='en');
      storageUnlocked=true;
    } else if (native && existingNative.current) {
      storageUnlocked = await verify(pin);
    } else if (!current.current) {
      if (!validAppPin(pin) || pin !== confirmation) throw new Error('Achtstellige PIN und Bestätigung müssen übereinstimmen.');
      const pepper = bytesToHex(await Crypto.getRandomBytesAsync(32));
      const salt = bytesToHex(await Crypto.getRandomBytesAsync(16));
      const verifier = await pinVerifier(pin, pepper, salt);
      assertActive(version);
      await SecureStore.setItemAsync(PEPPER, pepper, secureOptions);
      await save({ v: 1, salt, verifier, biometric: false, failures: 0, blockedUntil: 0 });
    } else {
      if(current.current.blockedUntil>Date.now())throw new Error('PIN temporarily blocked / PIN vorübergehend gesperrt');
      cleaning=await webPanicLogin(pin);
      if(!cleaning)storageUnlocked=await verify(pin);
      cleaning=cleaning||await webPanicPending();
    }
    try {
      assertActive(version);
      if (!storageUnlocked) await unlockPinStorage(pin);
      assertActive(version);
      if(cleaning)await finishPanicCleanup(language==='en',()=>assertActive(version));
      assertActive(version);
      if (native) { existingNative.current = true; setNativeConfigured(true); }
      setUnlocked(true);
    } catch (e) { await lockPinStorage(); throw e; }
  });
  const unlockBio = async () => { throw new Error(biometricReason); };
  const changePin = (oldPin: string, newPin: string) => exclusive(async version => {
    if (!unlocked || !validAppPin(newPin)) throw new Error('Bitte eine neue achtstellige PIN eingeben.');
    await verify(oldPin);
    await assertDifferentPanicPin(newPin);
    const pepper = await SecureStore.getItemAsync(PEPPER);
    if (!pepper) throw new Error('Das PIN-Geheimnis fehlt.');
    const salt = bytesToHex(await Crypto.getRandomBytesAsync(16));
    const verifier = await pinVerifier(newPin, pepper, salt);
    assertActive(version);
    await changePinStorage(oldPin, newPin);
    assertActive(version);
    try { await save({ ...current.current!, salt, verifier, biometric: false, failures: 0, blockedUntil: 0 }); }
    catch { throw new Error('Die neue PIN ist aktiv. Einstellungen konnten nicht gespeichert werden. Mit der neuen PIN entsperren.'); }
  });
  const setBiometric = async (_pin: string, _enabled: boolean) => { throw new Error(biometricReason); };
  const setPanicPin=(normal:string,next:string|null)=>exclusive(async version=>{
    if(!unlocked||!panicSupported)throw new Error('Panic PIN unavailable');
    if(next!==null&&(!validAppPin(next)||normal===next))throw new Error('Choose a different eight-digit Panic PIN');
    await verify(normal);
    assertActive(version);
    await configurePanicPin(normal,next,()=>assertActive(version));
    assertActive(version);
    setPanicOn(next!==null);
  });
  const resetEverything = () => exclusive(async () => {
    lock();
    try {
      await eraseDeviceData();
      current.current = null; setConfig(null); setError(null);
      existingNative.current = false; setNativeConfigured(false);
      setPanicOn(false);
    } catch (e) {
      if ((e as { code?: string })?.code === 'ERASE_CANCELLED') throw e;
      setError('Die Löschung wurde unterbrochen. Bitte „PIN vergessen?“ wählen und die vollständige Löschung erneut bestätigen.');
      throw new Error('Lokale Daten konnten nicht vollständig entfernt werden.');
    }
  });
  return <Context.Provider value={{ native, unlocked, lock, changePin, setBiometric, resetEverything,
    panicAvailable:panicSupported,panicEnabled:panicOn,setPanicPin,
    biometric: false, biometricAvailable, biometricReason }}>
    {unlocked ? children : <LockScreen loading={!loaded} setup={!config && !nativeConfigured} busy={busy} storageError={error}
      blockedUntil={config?.blockedUntil ?? 0} unlock={unlock} reset={resetEverything}
      biometric={!!config?.biometric && biometricAvailable} unlockBio={unlockBio} />}
  </Context.Provider>;
}
export function useAppLock() {
  const context = useContext(Context);
  if (!context) throw new Error('AppLockProvider fehlt.');
  return context;
}