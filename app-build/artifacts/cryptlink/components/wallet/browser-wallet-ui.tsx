import React, { useEffect, useRef } from 'react';
import { AppState, StyleSheet, TextInput, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { tokens } from '@/constants/colors';
import { textStyles } from '@/constants/typography';
import { AppText } from '@/components/ui';
import type { WalletNetwork } from '@/lib/wallet/stellar';

export const netLabel = (n: WalletNetwork) => n === 'mainnet' ? 'Stellar Mainnet' : 'Stellar Testnet';
export const horizonHost = (n: WalletNetwork) => n === 'mainnet' ? 'horizon.stellar.org' : 'horizon-testnet.stellar.org';
export const short = (a: string) => a.length > 16 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a;

const ERR: Record<string, [string, string]> = {
  WRONG_PIN: ['Falsche App-PIN.', 'Wrong app PIN.'], PIN: ['Falsche App-PIN.', 'Wrong app PIN.'],
  PIN_BLOCKED: ['Zu viele Versuche. Bitte später erneut versuchen.', 'Too many attempts. Try again later.'],
  INVALID_PIN: ['Achtstellige App-PIN eingeben.', 'Enter your eight-digit app PIN.'],
  WALLET_PIN_MISMATCH: ['Wallet-PIN stimmt nicht. Sicherung importieren.', 'Wallet PIN mismatch. Import your backup.'],
  WALLET_RECOVERY_REQUIRED: ['Wallet-Sicherung erneut importieren.', 'Import your wallet backup again.'],
  WALLET_NOT_FOUND: ['Keine Wallet für dieses Netzwerk.', 'No wallet for this network.'],
  BROWSER_STORAGE_UNAVAILABLE: ['Dieser Browser unterstützt den Wallet-Speicher nicht.', 'This browser does not support wallet storage.'],
  INVALID_WALLET_STORAGE: ['Wallet-Speicher beschädigt. Keine Daten überschrieben.', 'Wallet storage invalid. No data overwritten.'],
  WALLET_CHANGED: ['Wallet geändert. Bitte neu vorbereiten.', 'Wallet changed. Prepare again.'],
  BACKUP_REQUIRED: ['Zuerst die Wallet-Sicherung bestätigen.', 'Confirm your wallet backup first.'],
  ALREADY_PENDING: ['Offene Zahlung zuerst klären.', 'Resolve the pending payment first.'],
  REQUEST_ALREADY_PAID: ['Diese Zahlungsanfrage wurde bereits bezahlt.', 'This payment request has already been paid.'],
  REVIEW_REQUIRED: ['Zahlung erneut prüfen und bestätigen.', 'Review and confirm the payment again.'],
  INSUFFICIENT_XLM: ['XLM für Betrag, Gebühren oder Reserve fehlen.', 'Insufficient XLM for amount, fees or reserve.'],
  INSUFFICIENT_ASSET: ['Guthaben reicht nicht.', 'Insufficient asset balance.'],
  SOURCE_NOT_ACTIVE: ['Wallet zuerst über die Empfangsadresse befüllen.', 'Fund your wallet using its receive address first.'],
  DESTINATION_NOT_ACTIVE: ['Empfänger nicht aktiviert.', 'Recipient is not activated.'],
  TRUSTLINE_EXISTS: ['Trustline bereits vorhanden.', 'Trustline already exists.'],
  UNSUPPORTED_ACCOUNT: ['Dieser Kontotyp wird noch nicht unterstützt.', 'This account type is not yet supported.'],
  INVALID_RESPONSE: ['Ungültige Antwort von Horizon.', 'Invalid response from Horizon.'],
  WALLET_LOCKED: ['App gesperrt. Erneut entsperren.', 'App locked. Unlock again.'],
  LOCKED: ['App gesperrt. Erneut entsperren.', 'App locked. Unlock again.'],
  INVALID_ADDRESS: ['Keine gültige G-Adresse.', 'Not a valid G address.'],
  INVALID_AMOUNT: ['Ungültiger Betrag.', 'Invalid amount.'],
  INVALID_RECOVERY: ['Wortliste oder S-Schlüssel ungültig.', 'Recovery phrase or S key invalid.'],
  NETWORK: ['Horizon nicht erreichbar.', 'Horizon unreachable.'],
  WRONG_NETWORK: ['Falsches Netzwerk.', 'Wrong network.'],
  INSUFFICIENT_BALANCE: ['Guthaben reicht nicht.', 'Insufficient balance.'],
  DESTINATION_MISSING: ['Empfänger nicht aktiviert.', 'Destination not activated.'],
  MISSING_TRUSTLINE: ['Trustline fehlt.', 'Trustline missing.'],
  EXPIRED: ['Abgelaufen. Neu vorbereiten.', 'Expired. Prepare again.'],
  OFFER_REAUTHORIZE_REQUIRED: ['Angebot nicht mehr freigegeben. Neues Angebot erstellen.', 'Offer no longer approved. Create a new offer.'],
  OFFER_MISMATCH: ['Annahme passt nicht zu diesem Angebot. Keine Zahlung.', 'Acceptance does not match this offer. No payment.'],
  OFFER_ALREADY_AUTHORIZED: ['Dieses Angebot ist bereits freigegeben.', 'This offer is already approved.'],
  PAYMENT_SEND_UNAVAILABLE: ['Diesen Chat öffnen und das passende Wallet-Netzwerk wählen.', 'Open this chat and select the matching wallet network.'],
  PAYMENT_SEND_FAILED: ['Zahlungsnachricht nicht gesendet. Erneut versuchen.', 'Payment message not sent. Try again.'],
  CONVERSATION_NOT_OPEN: ['Zugehörigen Chat öffnen.', 'Open the matching conversation.'],
  PENDING: ['Offene Zahlung zuerst klären.', 'Resolve pending payment first.'],
  WALLET_EXISTS: ['Wallet existiert bereits.', 'Wallet already exists.'],
  NO_WALLET: ['Keine Wallet für dieses Netzwerk.', 'No wallet for this network.'],
};
export function walletError(e: unknown, en: boolean): string {
  const code = e instanceof Error ? e.message : String(e);
  const hit = ERR[code];
  if (hit) return hit[en ? 1 : 0];
  return (en ? 'Failed: ' : 'Fehlgeschlagen: ') + (/^[A-Z_]{2,40}$/.test(code) ? code : en ? 'unknown error' : 'unbekannter Fehler');
}

/** Clears sensitive local state on background and unmount. */
export function useWipeOnBackground(wipe: () => void) {
  const ref = useRef(wipe); ref.current = wipe;
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s !== 'active') ref.current(); });
    const hidden = () => { if (typeof document !== 'undefined' && document.hidden) ref.current(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', hidden);
    return () => { sub.remove(); if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', hidden); ref.current(); };
  }, []);
}

export function PinField({ value, onChange, en, testID, onSubmit }: { value: string; onChange: (v: string) => void; en: boolean; testID?: string; onSubmit?: () => void }) {
  const c = useColors();
  return <View style={{ gap: 6 }}>
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'App PIN' : 'App-PIN'}</AppText>
    <TextInput testID={testID ?? 'wallet-pin'} value={value} onChangeText={v => onChange(v.replace(/\D/g, '').slice(0, 12))}
      secureTextEntry keyboardType="number-pad" autoComplete="off" autoCorrect={false} textContentType="none" importantForAutofill="no"
      contextMenuHidden onSubmitEditing={onSubmit} accessibilityLabel={en ? 'App PIN' : 'App-PIN'}
      style={[st.pin, { color: c.foreground, borderColor: c.border, backgroundColor: c.secondary }]} />
  </View>;
}

export function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  const c = useColors();
  return <View style={st.row}>
    <AppText literal variant="small" style={{ color: c.mutedForeground, width: 92 }}>{k}</AppText>
    <AppText literal variant="small" selectable style={{ flex: 1, color: c.foreground, fontFamily: mono ? 'Menlo' : undefined }}>{v}</AppText>
  </View>;
}

const st = StyleSheet.create({
  pin: { ...textStyles.label, borderWidth: 1, borderRadius: tokens.radius.md, minHeight: tokens.touch.button, paddingHorizontal: tokens.space.lg, letterSpacing: 8 },
  row: { flexDirection: 'row', gap: 10, paddingVertical: 3 },
});
