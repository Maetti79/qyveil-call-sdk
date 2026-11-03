import React from 'react';
import { Platform, ScrollView } from 'react-native';
import { Redirect, router } from 'expo-router';
import { useWalletAvailability } from '@/hooks/useWalletAvailability';
import { useVault } from '@/providers/VaultProvider';
import { walletNetwork } from '@/lib/wallet/stellar';
import { Screen, layout } from '@/components/ui';
import { BrowserWalletPanel } from '@/components/wallet/BrowserWalletPanel';
import { NativeWalletActions } from '@/components/wallet/NativeWalletActions';
import { WalletNavigation } from '@/components/wallet/WalletNavigation';

const back = () => { if (router.canGoBack()) router.back(); else router.replace('/(tabs)/wallet'); };
const addressOnly = (_address: string) => undefined;

export default function WalletManageScreen() {
  const enabled = useWalletAvailability();
  const { settings } = useVault();
  const network = walletNetwork(settings.walletNetwork);
  if (!enabled) return <Redirect href="/(tabs)" />;
  return <Screen title="Qyveil · Wallet" literalTitle material>
    <WalletNavigation onBack={back} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={layout.page}>
      {Platform.OS === 'web'
        ? <BrowserWalletPanel key={network} network={network} view="manage" onDeleted={back} />
        : <NativeWalletActions key={network} network={network} management onAddress={addressOnly} onDeleted={back} />}
    </ScrollView>
  </Screen>;
}
