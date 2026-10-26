export type ExportedContact = {
  connection: string; key: string; epoch: number; transcript: string; own: string; peer: string;
};
export type ContactRoute = {
  origin: string; address: string; publicKey: string; revision: number; nonce: string;
};
export type TransportContact = ExportedContact & {
  origin: string; enabled: boolean; revision: number; receivedRevision: number;
  local: ContactRoute; remote?: ContactRoute; outbound: string; guard: string;
  automatic?: boolean;
};
export type TransportState = { contacts: Record<string, TransportContact> };
export type Delivery = { state: 'queued' | 'sending' | 'retry' | 'stored'; attempts: number };
