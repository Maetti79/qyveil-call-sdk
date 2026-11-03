/** Wallet availability is an opt-in UI capability, never signing authorization. */
export function walletAvailable(input: {
  ready: boolean; available: boolean; enabled: unknown;
  profileReady: boolean; profileBusy: boolean; profile: string;
}) {
  return input.ready && input.available && input.enabled === true &&
    input.profileReady && !input.profileBusy && input.profile === 'experimental';
}
