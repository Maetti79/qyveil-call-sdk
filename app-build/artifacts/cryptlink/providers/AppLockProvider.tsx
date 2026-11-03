import React, { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { renewalActivity } from '@/lib/renewal-activity';
import * as SecureStore from '@/lib/key-storage';
import * as Crypto from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { bytesToHex } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { startBrowserWalletSession, stopBrowserWalletSession, browserWalletCredentialStamp, browserNormalSession, assertBrowserNormalSession } from '@/lib/wallet/browser-session';
import { changeBrowserWalletPIN } from '@/lib/wallet/browser-wallet';
import { equalVerifier, nextFailure, parseLockConfig, pinVerifier, validAppPin, validUnlockPin, type LockConfig } from '@/lib/app-lock';
import { KEY, STORE, LOCK, PEPPER, eraseDeviceData, secureOptions } from '@/lib/device-storage';
import { hideRead } from '@/lib/reading';
import { LockScreen } from '@/components/LockScreen';
import { pinStorageProtected, unlockPinStorage, unlockExistingPinStorage, changePinStorage, lockPinStorage } from '@/lib/pin-storage';
import { BackgroundAccessLifecycle } from '@/components/BackgroundAccessLifecycle';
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
  useEffect(() => {
    renewalActivity.setUnlocked(unlocked);
    return () => renewalActivity.setUnlocked(false);
  }, [unlocked]);
  useEffect(() => {
    renewalActivity.setForeground(AppState.currentState === 'active');
    const subscription = AppState.addEventListener('change', state => {
      renewalActivity.setForeground(state === 'active');
    });
    return () => { subscription.remove(); renewalActivity.setForeground(false); };
  }, []);
  const [loaded, setLoaded] = useState(false);
  const [config, setConfig] = useState<LockConfig | null>(null);
  const current = useRef<LockConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const epoch = useRef(0);
  const walletNormal = useRef(false);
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
    walletNormal.current = false; stopBrowserWalletSession();
    renewalActivity.setUnlocked(false);
    epoch.current++; hideRead(); setUnlocked(false);
    void lockPinStorage().catch(() => setError('Geschützter Speicher konnte nicht gesperrt werden. App schließen.'));
  };
  useEffect(() => {
    if (native || typeof window === 'undefined') return;
    const storageChanged = (event: StorageEvent) => {
      if (event.key === `cryptlink.web-test.keys.${PEPPER}`) { lock(); return; }
      if (event.key !== `cryptlink.web-test.keys.${LOCK}`) return;
      try {
        const old = event.oldValue ? parseLockConfig(event.oldValue) : null;
        const next = event.newValue ? parseLockConfig(event.newValue) : null;
        if (!old || !next || old.salt !== next.salt || old.verifier !== next.verifier) lock();
      } catch { lock(); }
    };
    window.addEventListener('storage', storageChanged);
    return () => window.removeEventListener('storage', storageChanged);
    // Session revocation uses stable setters/refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    walletNormal.current = false; stopBrowserWalletSession();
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
      walletNormal.current = false; stopBrowserWalletSession();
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
  // This performs a real, rate-limited verification of the SAME app PIN.
  // It does not cache PINs, unlock another session or invoke the Panic login path.
  const verifyWalletPIN = async (pin: string) => {
    if (native || !walletNormal.current || working.current) throw Error('WALLET_LOCKED');
    const version = epoch.current, session = browserNormalSession();
    working.current = true;
    try {
      const [raw, pepper] = await Promise.all([SecureStore.getItemAsync(LOCK), SecureStore.getItemAsync(PEPPER)]);
      assertActive(version); assertBrowserNormalSession(session);
      if (!raw || !pepper || bytesToHex(sha256(new TextEncoder().encode(pepper))) !== session.owner) throw Error('WALLET_LOCKED');
      current.current = parseLockConfig(raw); setConfig(current.current);
      try { await verify(pin); }
      catch (e) {
        if (current.current && current.current.blockedUntil > Date.now()) throw Error('PIN_BLOCKED');
        if (e instanceof Error && e.message === 'PIN nicht korrekt.') throw Error('WRONG_PIN');
        throw e;
      }
      assertActive(version); assertBrowserNormalSession(session);
      if (!walletNormal.current) throw Error('WALLET_LOCKED');
    } finally { working.current = false; }
  };
  const unlock = (pin: string, confirmation: string) => exclusive(async version => {
    const walletStamp = native ? '' : browserWalletCredentialStamp();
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
      if (!native && !cleaning) {
        const pepper = await SecureStore.getItemAsync(PEPPER);
        assertActive(version);
        if (!pepper) throw Error('WALLET_LOCKED');
        walletNormal.current = true;
        await startBrowserWalletSession(bytesToHex(sha256(new TextEncoder().encode(pepper))), verifyWalletPIN, pin, walletStamp);
        assertActive(version);
      } else { walletNormal.current = false; stopBrowserWalletSession(); }
      if (native) { existingNative.current = true; setNativeConfigured(true); }
      setUnlocked(true);
      renewalActivity.setUnlocked(true);
    } catch (e) {
      if (!native) { walletNormal.current = false; stopBrowserWalletSession(); }
      await lockPinStorage(); throw e;
    }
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
    const commitCredential = async () => {
      await changePinStorage(oldPin, newPin);
      assertActive(version);
      try { await save({ ...current.current!, salt, verifier, biometric: false, failures: 0, blockedUntil: 0 }); }
      catch { throw new Error('Die neue PIN ist aktiv. Einstellungen konnten nicht gespeichert werden. Mit der neuen PIN entsperren.'); }
    };
    try {
      if (native) await commitCredential();
      else await changeBrowserWalletPIN(oldPin, newPin, commitCredential);
    } catch (e) {
      // If the app credential committed but finishing the wallet transition
      // failed, no old-session material may create a wallet under the old PIN.
      if (!native) lock();
      throw e;
    }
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
    <BackgroundAccessLifecycle unlocked={unlocked} />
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