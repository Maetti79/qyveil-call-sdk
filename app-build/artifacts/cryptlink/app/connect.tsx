import { useLocalSearchParams } from 'expo-router';
import { RatchetScreen } from '@/components/RatchetScreen';
import { MovedNotice } from '@/components/MovedNotice';
export default function ConnectScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return id ? <MovedNotice kind="contact" /> : <RatchetScreen production />;
}
