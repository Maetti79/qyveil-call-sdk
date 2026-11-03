import React, { useState } from 'react';
import { Switch, View } from 'react-native';
import { useVault } from '@/providers/VaultProvider';
import { useLanguage } from '@/providers/LanguageProvider';
import { useSecurityProfile } from '@/lib/security-profile';
import { useColors } from '@/hooks/useColors';
import { AppText, Notice } from './ui';
import { walletNetwork, type WalletNetwork } from '@/lib/wallet/stellar';

export function WalletSettings() {
  const vault = useVault(), profile = useSecurityProfile(), c = useColors();
  const { language } = useLanguage();
  const en = language === 'en';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const permitted = profile.ready && !profile.busy && profile.profile === 'experimental';
  const network = walletNetwork(vault.settings.walletNetwork);
  const disabled = !permitted || !vault.ready || !vault.available || busy;
  async function save(patch: { stellarWallet?: boolean; walletNetwork?: WalletNetwork }) {
    if (disabled) return;
    setBusy(true); setError(false);
    try { await vault.saveSettings(patch); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return <View style={{ gap: 8 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 48 }}>
      <AppText literal style={{ flex: 1 }}>Wallet (Stellar)</AppText>
      <Switch testID="stellar-wallet-toggle" accessibilityLabel="Wallet (Stellar)"
        value={permitted && vault.settings.stellarWallet === true}
        disabled={disabled}
        trackColor={{ false: c.border, true: c.primary }}
        onValueChange={value => void save({ stellarWallet: value })} />
    </View>
    {!permitted && <AppText literal variant="small" style={{ color: c.mutedForeground }}>
      {en ? 'Available in the Experimental profile.' : 'Im Profil Experimentell verfügbar.'}
    </AppText>}
    {permitted && vault.settings.stellarWallet === true && <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 48 }}>
        <AppText literal style={{ flex: 1 }}>Mainnet</AppText>
        <Switch testID="wallet-mainnet-toggle" accessibilityLabel="Mainnet"
          accessibilityHint={en ? 'Off: Testnet. On: Mainnet.' : 'Aus: Testnet. An: Mainnet.'}
          value={network === 'mainnet'} disabled={disabled}
          trackColor={{ false: c.border, true: c.primary }}
          onValueChange={value => { if (value !== (network === 'mainnet')) void save({ walletNetwork: value ? 'mainnet' : 'testnet' }); }} />
      </View>
    </>}
    {error && <Notice error>{en ? 'Setting could not be saved. Try again.' : 'Einstellung konnte nicht gespeichert werden. Erneut versuchen.'}</Notice>}
  </View>;
}
