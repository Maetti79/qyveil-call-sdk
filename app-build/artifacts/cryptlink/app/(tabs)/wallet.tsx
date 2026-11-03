import React from 'react';
import { Redirect } from 'expo-router';
import { useWalletAvailability } from '@/hooks/useWalletAvailability';
import { WalletHome } from '@/components/WalletHome';

export default function WalletScreen() {
  const enabled = useWalletAvailability();
  if (!enabled) return <Redirect href="/(tabs)" />;
  return <WalletHome />;
}
