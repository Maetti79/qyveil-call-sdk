import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Action, AppText, Card, Notice } from '@/components/ui';
import { Hint, OpStatus, PairScanner, QrOnly, StepHead } from '@/components/pairing/kit';
import { NearbyTransfer } from '@/components/NearbyTransfer';
import { AudioTransfer } from '@/components/AudioTransfer';
import { useColors } from '@/hooks/useColors';
import { labLink, type LabPeer } from '@/lib/ratchet-lab';
import { NEARBY_PAIRING_TTL_MS, createPairingProof, discardNearbyPairing, stageNearbyPairing, type StagedNearbyPairing } from '@/lib/nearby-pairing';

type Tr = (de: string, en: string) => string;
type Props = {
  transport?: 'local' | 'audio';
  createOffer: () => Promise<LabPeer>;
  verify: (stage: StagedNearbyPairing, qr: string) => Promise<LabPeer>;
  onDone: (peer: LabPeer) => void;
  onCancel: () => void;
  t: Tr;
  disabled?: boolean;
};

/** Receipt over the network is transport only. Identity is confirmed solely by scanning the other phone's screen. */
export function NearbyPairingWizard({ createOffer, verify, onDone, onCancel, t, disabled, transport = 'local' }: Props) {
  const Transfer = transport === 'audio' ? AudioTransfer : NearbyTransfer;
  const c = useColors();
  const [phase, setPhase] = useState<'choose' | 'start' | 'recv'>('choose');
  const [own, setOwn] = useState<LabPeer | null>(null);       // my engine-produced Offer (initiator)
  const [answer, setAnswer] = useState<LabPeer | null>(null); // my engine-produced Answer (recipient)
  const [sent, setSent] = useState(false);
  const [stage, setStage] = useState<StagedNearbyPairing | null>(null);
  const [expired, setExpired] = useState(false);
  const [rxKey, setRxKey] = useState(0);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const stageRef = useRef<StagedNearbyPairing | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gen = useRef(0);
  const mounted = useRef(true);

  const dropStage = useCallback((markExpired = false) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    discardNearbyPairing(stageRef.current); stageRef.current = null;
    if (mounted.current) { setStage(null); if (markExpired) { setExpired(true); setRxKey(k => k + 1); } }
  }, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; gen.current++; dropStage(); }; }, [dropStage]);
  useFocusEffect(useCallback(() => () => { gen.current++; dropStage(); setCreating(false); }, [dropStage]));
  useEffect(() => {
    // Permission dialogs are 'inactive'; only a real background drops the staged packet.
    const sub = AppState.addEventListener('change', s => { if (s === 'background') { gen.current++; if (stageRef.current) dropStage(true); } });
    return () => sub.remove();
  }, [dropStage]);

  const ownProof = useMemo(() => { try { return own ? createPairingProof(own.bundle) : ''; } catch { return ''; } }, [own]);
  const answerProof = useMemo(() => { try { return answer ? createPairingProof(answer.bundle) : ''; } catch { return ''; } }, [answer]);
  const ownLink = useMemo(() => { try { return own ? labLink(own.bundle, true) : ''; } catch { return ''; } }, [own]);
  const answerLink = useMemo(() => { try { return answer ? labLink(answer.bundle, true) : ''; } catch { return ''; } }, [answer]);

  function receive(kind: 'offer' | 'answer', id?: string) {
    return (packet: string) => {
      const mine = gen.current;
      if (!mounted.current) return;
      discardNearbyPairing(stageRef.current); stageRef.current = null;
      if (timer.current) clearTimeout(timer.current);
      try {
        const s = stageNearbyPairing(packet, kind, id);
        if (mine !== gen.current) { discardNearbyPairing(s); return; }
        stageRef.current = s; setStage(s); setExpired(false); setError('');
        timer.current = setTimeout(() => { if (gen.current === mine) dropStage(true); else dropStage(); }, NEARBY_PAIRING_TTL_MS);
      } catch {
        setStage(null);
        setError(t('Das empfangene Paket passt nicht. Schließen und neu empfangen; die andere Person soll erneut senden.', 'The received packet does not fit. Close and receive again; ask the other person to send again.'));
      }
    };
  }

  const scan = (data: string) => {
    const mine = gen.current;
    const s = stageRef.current;
    if (!s) return Promise.reject(new Hint(t('Das Paket ist abgelaufen. Neu empfangen.', 'The packet expired. Receive it again.')));
    return verify(s, data).then(p => {
      if (mine !== gen.current || !mounted.current) return;
      dropStage();
      if (phase === 'start') onDone(p); else { setAnswer(p); setSent(false); }
    }).catch(e => {
      if (e instanceof Hint || /does not match/i.test(String(e?.message))) {
        if (!(e instanceof Hint)) throw new Hint(t('Dieser Code passt nicht zum empfangenen Paket. Direkt vom Bildschirm der anderen Person scannen.', 'This code does not match the received packet. Scan directly from the other person’s screen.'));
        throw e;
      }
      if (mine === gen.current) { dropStage(); setError(t('Verbinden nicht abgeschlossen. Paket neu empfangen oder zur Übersicht; nichts wurde zurückgesetzt.', 'Pairing was not completed. Receive the packet again or return to the overview; nothing was reset.')); }
      throw new Hint(t('Nicht abgeschlossen. Das Paket ist verbraucht; neu empfangen.', 'Not completed. The packet is used up; receive it again.'));
    });
  };

  async function create() {
    const mine = ++gen.current; setCreating(true); setError('');
    try {
      const p = await createOffer();
      if (mine === gen.current && mounted.current) setOwn(p);
    } catch (e) {
      if (mine === gen.current && mounted.current) setError(e instanceof Hint ? e.message : t('Code konnte nicht erstellt werden. Bei 8 Kontakten zuerst einen entfernen.', 'Your code could not be created. With 8 contacts, remove one first.'));
    } finally { if (mine === gen.current && mounted.current) setCreating(false); }
  }
  function cancel() { gen.current++; dropStage(); onCancel(); }

  const direct = t('Direkt vom Bildschirm der anderen Person scannen – keine Fotos oder Screenshots.', 'Scan directly from the other person’s screen – no photos or screenshots.');
  const small = (s: string) => <AppText literal variant="small" style={{ color: c.mutedForeground }}>{s}</AppText>;
  const expiredNote = expired && <Notice error>{t('Das empfangene Paket ist nach 2 Minuten abgelaufen oder wurde verworfen. Unten erneut empfangen.', 'The received packet expired after 2 minutes or was discarded. Receive again below.')}</Notice>;
  const errNote = !!error && <OpStatus op={{ state: 'error', text: error }} testID="nearby-wizard-error" />;
  const scannerBlock = (label: string, id: string) => stage
    ? <Card>
      <AppText literal variant="label">{t('Jetzt prüfen', 'Now verify')}</AppText>
      {small(t('Paket empfangen – noch nicht bestätigt. Scanne den kleinen Code auf dem anderen iPhone. ', 'Packet received – not yet confirmed. Scan the small code on the other iPhone. ') + direct)}
      <PairScanner testID={id} t={t} label={label} disabled={disabled} onScan={scan} />
    </Card> : null;

  return <View style={{ gap: 16 }}>
    {phase === 'choose' && <>
      <StepHead title={transport==='audio'?'Audio · BulkPHY':t('iPhone zu iPhone', 'iPhone to iPhone')}
        body={transport==='audio'?t('Pakete per Audio übertragen, danach per QR-Code prüfen. Play läuft bis Stop; Listen bis zum Empfang oder Stop.', 'Transfer packets by audio, then verify by QR. Play loops until Stop; Listen runs until received or stopped.'):t('Ihr steht zusammen. Die Pakete laufen über das lokale Netz, bestätigt wird nur per Kamera mit kleinen Codes.', 'Stand together. Packets travel over the local network; only the camera scan of small codes confirms.')} />
      <Action testID="nearby-start" icon="send" label={t('Ich starte', 'I start')} onPress={() => { setPhase('start'); setError(''); }} />
      <Action testID="nearby-receive" icon="download" secondary label={t('Ich empfange', 'I receive')} onPress={() => { setPhase('recv'); setError(''); }} />
      <Action testID="nearby-cancel" secondary label={t('Abbrechen', 'Cancel')} onPress={cancel} />
    </>}

    {phase === 'start' && <>
      <StepHead title={t('Du startest', 'You start')}
        body={t('Die andere Person wählt „Ich empfange“.', 'The other person chooses “I receive”.')} />
      {!own && <>
        <Action testID="nearby-create" icon="plus-circle" label={t('Code erstellen', 'Create my code')} busy={creating} disabled={creating || disabled} onPress={() => void create()} />
        {errNote}
      </>}
      {own && <>
        <Card>
          <AppText literal variant="label">{t('1 · Paket senden', '1 · Send the packet')}</AppText>
          {small(t('Sende dein Paket an das andere iPhone. Dein Prüfcode bleibt sichtbar.', 'Send your packet to the other iPhone. Your verification code stays visible.'))}
          {!!ownLink && <View style={{ flexDirection: 'row' }}><Transfer pairing link={ownLink} t={t} testID="nearby-offer-tx" disabled={disabled} onSent={() => setSent(true)} /></View>}
          {!!ownProof && <QrOnly testID="nearby-offer-proof" value={ownProof} t={t} />}
          {small(t('Die andere Person scannt diesen Code mit Qyveil. Er bleibt sichtbar, bis ihr fertig seid.', 'The other person scans this code in Qyveil. It stays visible until you are done.'))}
        </Card>
        {sent && <Card>
          <AppText literal variant="label">{t('2 · Antwort empfangen', '2 · Receive the answer')}</AppText>
          {small(t('Sobald die andere Person deinen Code gescannt hat, sendet ihr iPhone eine Antwort. Hier empfangen.', 'Once they scanned your code, their iPhone sends an answer. Receive it here.'))}
          <View key={rxKey} style={{ flexDirection: 'row' }}><Transfer pairing t={t} testID="nearby-answer-rx" disabled={disabled} onReceive={receive('answer', own.id)} /></View>
          {expiredNote}
          {errNote}
        </Card>}
        {sent && scannerBlock(t('Ihren Code scannen', 'Scan their code'), 'nearby-scan-answer')}
      </>}
      <Action testID="nearby-cancel" secondary label={t('Abbrechen', 'Cancel')} onPress={cancel} />
      {!!own && small(t('Abbrechen behält den begonnenen Kontakt in deiner Liste.', 'Cancelling keeps the started contact in your list.'))}
    </>}

    {phase === 'recv' && <>
      <StepHead title={t('Du empfängst', 'You receive')}
        body={t('Die andere Person wählt „Ich starte“ und sendet dir ihr Paket.', 'The other person chooses “I start” and sends you their packet.')} />
      <Card>
        <AppText literal variant="label">{t('1 · Paket empfangen', '1 · Receive the packet')}</AppText>
        <View key={rxKey} style={{ flexDirection: 'row' }}><Transfer pairing t={t} testID="nearby-offer-rx" disabled={disabled || !!answer} onReceive={receive('offer')} /></View>
        {expiredNote}
        {!answer && errNote}
      </Card>
      {!answer && scannerBlock(t('Ihren Code scannen', 'Scan their code'), 'nearby-scan-offer')}
      {!!answer && <Card>
        <AppText literal variant="label">{t('2 · Deinen Code zeigen', '2 · Show your code')}</AppText>
        {small(t('Sende die Antwort und lass die andere Person diesen Code scannen. Zeige ihn weiter, bis ihr iPhone fertig ist.', 'Send the answer and let them scan this code. Keep showing it until their iPhone has finished.'))}
        {!!answerLink && <View style={{ flexDirection: 'row' }}><Transfer pairing link={answerLink} t={t} testID="nearby-answer-tx" disabled={disabled} onSent={() => setSent(true)} /></View>}
        {!!answerProof && <QrOnly testID="nearby-answer-proof" value={answerProof} t={t} />}
        {sent && small(t('Antwort zugestellt. Fertig erst tippen, wenn die andere Person bestätigt hat.', 'Answer delivered. Tap Done only after the other person confirmed.'))}
        {transport==='audio'&&small(t('Erst fertigstellen, wenn die andere Person empfangen und deinen Prüfcode gescannt hat. Audio bestätigt keine Zustellung.', 'Finish only after the other person received the packet and scanned your verification code. Audio does not confirm delivery.'))}
        <Action testID="nearby-done" icon="check" label={t('Fertig', 'Done')} disabled={!sent || disabled} onPress={() => { gen.current++; dropStage(); onDone(answer); }} />
      </Card>}
      <Action testID="nearby-cancel" secondary label={t('Abbrechen', 'Cancel')} onPress={cancel} />
    </>}
  </View>;
}
