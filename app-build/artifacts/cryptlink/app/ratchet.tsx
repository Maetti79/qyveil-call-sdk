import { Redirect, useLocalSearchParams } from 'expo-router';

// Login and message links must use the same contacts screen and tab navigator.
export default function RatchetMessages() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: '/(tabs)', params }} />;
}
