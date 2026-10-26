import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';

/** Schedules import only, never Read/decryption. The caller validates and reports errors. */
export function useAutomaticMessageImport({ value, scope, enabled, busy, onImport }: {
  value: string; scope: string; enabled: boolean; busy: boolean;
  onImport: (value: string) => void | false | Promise<void>;
}) {
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const latest = useRef(onImport);
  latest.current = onImport;
  const attempted = useRef<string | undefined>(undefined);
  const live = useRef(false);
  const allowed = useRef(enabled && !busy);
  allowed.current = enabled && !busy;
  useFocusEffect(useCallback(() => {
    live.current = true;
    setFocused(true);
    return () => { live.current = false; setFocused(false); };
  }, []));
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    const text = value.trim();
    if (!text) { attempted.current = undefined; return; }
    if (!enabled || busy || !focused || !active) return;
    const key = `${scope}\0${text}`;
    if (attempted.current === key) return;
    // Wait for a complete paste / a pause in typing; never retry a failed import
    // on every busy/list update. The UI retains an explicit error-only retry.
    const timer = setTimeout(() => {
      if (!live.current || !allowed.current || AppState.currentState !== 'active') return;
      const result = latest.current(value);
      if (result !== false) attempted.current = key;
    }, 350);
    return () => clearTimeout(timer);
  }, [value, scope, enabled, busy, focused, active]);
}
