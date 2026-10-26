import { Redirect } from 'expo-router';
// The separate lab screen was retired; old links land on the unified screen and never connect anyone.
export default function RatchetLabRedirect() { return <Redirect href={{ pathname: '/ratchet', params: { old: '1' } }} />; }
