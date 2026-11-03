import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { Screen, Notice, Action, Card, layout } from '@/components/ui';
import { View } from 'react-native';
import { RemotePairingPanel } from '@/components/RemotePairingPanel';
import { useVault } from '@/providers/VaultProvider';
import { useSecurityProfile } from '@/lib/security-profile';
import { useAppLock } from '@/providers/AppLockProvider';
import { useLanguage } from '@/providers/LanguageProvider';
import { prototypeRequest } from '@/lib/remote-pairing/api';
import { PrototypeSession, INITIAL_PROTOTYPE_STATE, type PrototypeViewState } from '@/lib/remote-pairing/session';
import { ExperimentalContactPairing } from '@/lib/remote-pairing/contact-pairing';
import { labRequest, browserLabAvailable, ratchetAvailable } from '@/lib/ratchet-lab';

export default function RemotePairingScreen() {
  const vault = useVault(), lock = useAppLock(), router = useRouter();
  const { language } = useLanguage(), t = (de: string, en: string) => language === 'en' ? en : de;
  const [state, setState] = useState<PrototypeViewState>({ ...INITIAL_PROTOTYPE_STATE });
  const session = useRef<PrototypeSession | null>(null);
  const profile = useSecurityProfile();
  const allowed = profile.rules.remote && vault.ready && vault.settings.remotePairingPrototype === true && lock.unlocked && (browserLabAvailable || ratchetAvailable);
  useFocusEffect(useCallback(() => {
    if (!allowed) return;
    const current = new PrototypeSession(prototypeRequest, () => Crypto.getRandomBytes(32), setState,
      () => performance.now(), () => Date.now(),
      new ExperimentalContactPairing(<T,>(input: Record<string, unknown>) => labRequest<T>(input, true)));
    session.current = current; setState({ ...INITIAL_PROTOTYPE_STATE });
    // Inactive (e.g. call banner) pauses work; background/navigation destroys
    // the experiment. No successful pairing can happen while app is inactive.
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void current.tick();
    }, 2000);
    const sub = AppState.addEventListener('change', status => {
      current.setActive(status === 'active');
      if (status === 'background') { current.dispose(); router.back(); }
    });
    const hide = () => { current.dispose(); router.back(); };
    if (Platform.OS === 'web') document.addEventListener('visibilitychange', onVisibility);
    function onVisibility() { if (document.visibilityState === 'hidden') hide(); }
    return () => {
      clearInterval(timer); sub.remove();
      if (Platform.OS === 'web') document.removeEventListener('visibilitychange', onVisibility);
      current.dispose(); if (session.current === current) session.current = null;
    };
  }, [allowed, router]));
  useEffect(() => { if (!allowed) session.current?.dispose(); }, [allowed]);
  const errors: Record<string, string> = {
    start: t('Nicht gestartet. Code und Serververbindung prüfen und neu beginnen.', 'Could not start. Check the code and server connection, then start again.'),
    exchange: t('Austausch unterbrochen oder Prüfung fehlgeschlagen. Neu beginnen.', 'Exchange interrupted or verification failed. Start again.'),
    expired: t('Die fünf Minuten sind abgelaufen. Neu beginnen.', 'The five minutes have expired. Start again.'),
    attempts: t('Drei TAN-Versuche verbraucht. Sitzung beendet.', 'Three TAN attempts used. Session ended.'),
    mismatch: t('TAN stimmt nicht. Bitte erneut vorlesen lassen.', 'TAN does not match. Ask them to read it again.'),
    cleanup: t('Abbruch nicht vollständig gespeichert. Unbestätigten Kontakt unter Verbindungen prüfen.', 'Cancellation was not fully saved. Check the unconfirmed contact under Connections.'),
  };
  return <Screen title="Qyveil" literalTitle back bottom={false}>
    {allowed ? <RemotePairingPanel state={{ ...state, error: errors[state.error] ?? '' }} t={t}
      onStart={() => void session.current?.start()}
      onJoin={code => void session.current?.start(code.replace(/[\s-]/g, '').toUpperCase())}
      onVerify={value => void session.current?.verify(value)}
      onCancel={() => { session.current?.dispose(); router.back(); }} />
      : <View style={layout.page}><Card>
        <Notice>{t('Rendezvous Code ist ausgeschaltet, die App ist gesperrt oder die MLS-Engine ist nicht verfügbar.', 'Rendezvous Code is off, the app is locked, or the MLS engine is unavailable.')}</Notice>
        <Action label={t('Zurück', 'Back')} secondary onPress={() => router.back()} />
      </Card></View>}
  </Screen>;
}
