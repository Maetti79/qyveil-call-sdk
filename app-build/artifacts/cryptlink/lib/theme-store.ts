import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { DEFAULT_THEME, type ThemeName } from '@/constants/colors';

// Visual preference only. Never touches PIN, keys, vault or ratchet state.
export const THEME_KEY = 'qyveil.theme.v1';
type StyleBridge = { setStyleTheme?: (name: string) => void; syncAppIcon?: (name: string) => Promise<boolean> };
const native = Platform.OS === 'ios' ? requireOptionalNativeModule<StyleBridge>('QyveilRatchetProbe') : null;

let current: ThemeName = DEFAULT_THEME;
let loaded = false;
let loading: Promise<void> | null = null;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
let iconError = false;
let iconRequest = 0;

export const isTheme = (v: unknown): v is ThemeName => v === 'navy' || v === 'sand';
const pushNative = (name: ThemeName) => {
  try { if (typeof native?.setStyleTheme === 'function') native.setStyleTheme(name); } catch { /* older build */ }
  if (typeof native?.syncAppIcon !== 'function') return;
  const request = ++iconRequest;
  // App access and saved theme must never wait for a system icon operation.
  const settle = (failed: boolean) => {
    if (request !== iconRequest) return;
    iconError = failed;
    emit();
  };
  try { void native.syncAppIcon(name).then(() => settle(false), () => settle(true)); }
  catch { settle(true); }
};
const emit = () => listeners.forEach(l => l());

export const getTheme = () => current;
export const isThemeLoaded = () => loaded;
export const getThemeIconError = () => iconError;
export function subscribeTheme(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

/** Loads once; on failure falls back to Navy and still resolves. */
export function loadTheme(): Promise<void> {
  if (!loading) loading = AsyncStorage.getItem(THEME_KEY).then(v => { if (isTheme(v)) current = v; }, () => undefined)
    .then(() => { loaded = true; pushNative(current); emit(); });
  return loading;
}

/** Serialized write; UI only switches after storage succeeded. Throws on failure. */
export function setTheme(next: ThemeName): Promise<void> {
  const run = queue.then(async () => {
    await AsyncStorage.setItem(THEME_KEY, next);
    current = next; pushNative(next); emit();
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Test helper. */
export function __resetThemeForTests() { current = DEFAULT_THEME; loaded = false; loading = null; queue = Promise.resolve(); listeners.clear(); iconError = false; iconRequest++; }
