import { StrKey } from '@stellar/stellar-sdk/base';

export type WalletNetwork = 'testnet' | 'mainnet';
export const NETWORKS = {
  testnet: { horizon: 'https://horizon-testnet.stellar.org', passphrase: 'Test SDF Network ; September 2015' },
  mainnet: { horizon: 'https://horizon.stellar.org', passphrase: 'Public Global Stellar Network ; September 2015' },
} as const;
export function walletNetwork(value: unknown): WalletNetwork {
  if (value === undefined || value === 'testnet') return 'testnet';
  if (value === 'mainnet') return 'mainnet';
  throw Error('INVALID_NETWORK');
}
// Verified against Circle's official contract-address pages on 2026-10-30.
// Never identify stablecoins by ticker alone; these are TESTNET issuers only.
export const TEST_ASSETS = [
  { code: 'XLM', issuer: null },
  { code: 'USDC', issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' },
  { code: 'EURC', issuer: 'GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO' },
] as const;
export const MAIN_ASSETS = [
  { code: 'XLM', issuer: null },
  { code: 'USDC', issuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN' },
  { code: 'EURC', issuer: 'GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2' },
] as const;
export const assetsFor = (network: WalletNetwork) => walletNetwork(network) === 'mainnet' ? MAIN_ASSETS : TEST_ASSETS;
export type AssetCode = typeof TEST_ASSETS[number]['code'];

/** An account inspector accepts only ordinary public accounts, never seeds,
 * mnemonic phrases, muxed destinations or arbitrary URLs. */
export function publicAccount(value: string): string {
  if (value.length > 128) throw Error('INVALID_ADDRESS');
  const address = value.trim();
  if (!/^G[A-Z2-7]{55}$/.test(address) || !StrKey.isValidEd25519PublicKey(address)) throw Error('INVALID_ADDRESS');
  return address;
}
export function receiveURI(network: WalletNetwork, address: string, code: AssetCode) {
  const asset = assetsFor(network).find(item => item.code === code);
  if (!asset) throw Error('INVALID_ASSET');
  const query = [
    `destination=${encodeURIComponent(publicAccount(address))}`,
    `network_passphrase=${encodeURIComponent(NETWORKS[network].passphrase)}`,
    ...(asset.issuer ? [`asset_code=${asset.code}`, `asset_issuer=${asset.issuer}`] : []),
  ];
  return `web+stellar:pay?${query.join('&')}`;
}
