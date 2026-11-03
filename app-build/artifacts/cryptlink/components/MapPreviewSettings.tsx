import React, { useEffect, useState } from 'react';
import { Platform, Switch, View } from 'react-native';
import { nativePrivacy } from '@/lib/guard';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';
import { AppText, Card, Notice } from './ui';

export function MapPreviewSettings({ embedded = false }: { embedded?: boolean }) {
  const { language } = useLanguage();
  const c = useColors();
  const en = language === 'en';
  const available = Platform.OS === 'ios' && nativePrivacy?.mapPreviewVersion?.() === 1;
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let mounted = true;
    if (!available) { setBusy(false); return; }
    void nativePrivacy!.getMapPreview!().then(value => {
      if (typeof value !== 'boolean') throw new Error('Invalid map preference');
      if (mounted) setEnabled(value);
    }).catch(() => { if (mounted) setFailed(true); })
      .finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; };
  }, [available]);
  async function change(value: boolean) {
    if (!available || busy) return;
    setBusy(true); setFailed(false);
    try {
      const result = await nativePrivacy!.setMapPreview!(value);
      if (result !== value) throw new Error('Map preference not saved');
      setEnabled(result);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  const Container = embedded ? View : Card;
  return <Container style={{ gap: 12 }}>
    {!embedded && <AppText literal variant="label">{en ? 'Data privacy' : 'Datenschutz'}</AppText>}
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
      <AppText literal style={{ flex: 1 }}>{en ? 'Map preview' : 'Kartenvorschau'}</AppText>
      <Switch testID="map-preview-toggle" value={enabled} disabled={!available || busy || failed}
        accessibilityLabel={en ? 'Map preview' : 'Kartenvorschau'}
        onValueChange={value => void change(value)}
        trackColor={{ false: c.border, true: c.primary }} />
    </View>
    <AppText literal variant="small">{en
      ? 'Apple may receive map data and your IP address. Only open locations load maps.'
      : 'Apple kann Kartenausschnitt und IP-Adresse erhalten. Nur geöffnete Standorte laden Karten.'}</AppText>
    {!available && <AppText literal variant="small">{en
      ? 'MapKit previews require an updated native iPhone build. Coordinates and Open map remain available.'
      : 'MapKit-Vorschauen benötigen einen aktualisierten nativen iPhone-Build. Koordinaten und „Karte öffnen“ bleiben verfügbar.'}</AppText>}
    {failed && <Notice error>{en ? 'Map preference could not be verified or saved. Reopen Settings.' : 'Karteneinstellung konnte nicht geprüft oder gespeichert werden. Öffne die Einstellungen erneut.'}</Notice>}
  </Container>;
}
