export function createPeer(iceServers: RTCIceServer[]): RTCPeerConnection {
  if (!globalThis.RTCPeerConnection) throw new Error('WebRTC unavailable');
  return new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });
}
