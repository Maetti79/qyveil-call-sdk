export function createPeer(iceServers: RTCIceServer[]): globalThis.RTCPeerConnection {
  const { RTCPeerConnection } = require('react-native-webrtc') as typeof import('react-native-webrtc');
  // react-native-webrtc exposes the standard data-channel/SDP operations used
  // here; no microphone, camera or media tracks are requested.
  return new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' }) as unknown as globalThis.RTCPeerConnection;
}
