import { useVault } from '@/providers/VaultProvider';
import { useSecurityProfile } from '@/lib/security-profile';
import { walletAvailable } from '@/lib/wallet-policy';

export function useWalletAvailability() {
  const vault = useVault();
  const profile = useSecurityProfile();
  return walletAvailable({
    ready: vault.ready, available: vault.available, enabled: vault.settings.stellarWallet,
    profileReady: profile.ready, profileBusy: profile.busy, profile: profile.profile,
  });
}
