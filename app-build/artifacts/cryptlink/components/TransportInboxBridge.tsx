import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { useAppLock } from '@/providers/AppLockProvider';
import { useLanguage } from '@/providers/LanguageProvider';
import { labRequest, type LabPeer } from '@/lib/ratchet-lab';
import { inboxAvailable, pendingCiphertext } from '@/lib/transport/inbox';
import { drainInbox } from '@/lib/transport/import-inbox';
import { notifyInboxImported, watchCiphertextQueued } from '@/lib/transport/inbox-events';
import { Action, Notice } from '@/components/ui';

/**
 * Foreground bridge only. It NEVER requests Read or keys, even when unlocked.
 * The actual background transport will write directly to native storage.
 */
export function TransportInboxBridge() {
  const { unlocked } = useAppLock();
  const { language } = useLanguage();
  const [deferred, setDeferred] = useState(0);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = useRef(false), working = useRef(false);
  const en = language === 'en';
  const resume = useCallback(async () => {
    if (!live.current || working.current || !inboxAvailable || AppState.currentState !== 'active') return;
    working.current = true; setBusy(true);
    try {
      const pending = await pendingCiphertext();
      if (!pending.length) { if (live.current) { setError(false); setDeferred(0); } return; }
      const { connections } = await labRequest<{ connections: LabPeer[] }>({ operation: 'List' }, true);
      const result = await drainInbox({
        list: async () => pending, contacts: connections,
        live: () => live.current && AppState.currentState === 'active',
        commit: request => labRequest(request, true),
      });
      if (live.current) {
        setDeferred(result.deferred); setError(false);
        if (result.imported) notifyInboxImported();
      }
    } catch { if (live.current) setError(true); }
    finally { working.current = false; if (live.current) setBusy(false); }
  }, []);
  useEffect(() => {
    live.current = unlocked;
    if (unlocked) void resume();
    const unwatch = watchCiphertextQueued(() => { if (unlocked) void resume(); });
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && unlocked) void resume();
    });
    return () => { live.current = false; sub.remove(); unwatch(); };
  }, [unlocked, resume]);
  if (!unlocked || (!error && !deferred)) return null;
  return <View testID="transport-inbox-notice" style={{ paddingHorizontal: 22, gap: 8 }}>
    <Notice error>{error
      ? (en ? 'The encrypted inbox could not be checked. No queued packets were deleted.' : 'Der verschlüsselte Eingang konnte nicht geprüft werden. Es wurden keine wartenden Pakete gelöscht.')
      : (en ? `${deferred} encrypted packets remain queued. Their contacts or storage could not be confirmed.` : `${deferred} verschlüsselte Pakete warten noch. Kontakt oder Speicherung konnten nicht bestätigt werden.`)}</Notice>
    <Action testID="transport-inbox-retry" label={en ? 'Retry inbox' : 'Empfang erneut prüfen'} icon="refresh-cw"
      secondary busy={busy} onPress={() => void resume()} />
  </View>;
}
