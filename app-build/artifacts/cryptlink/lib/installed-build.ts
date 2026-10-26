import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

type InstalledBuild = {
  environment: 'web' | 'expo-go' | 'native';
  version: string | null;
  build: string | null;
};

/** Read only binary metadata. Never substitute the bundled/OTA app config. */
export function getInstalledBuild(): InstalledBuild {
  if (Platform.OS === 'web') return { environment: 'web', version: null, build: null };
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return { environment: 'expo-go', version: null, build: null };
  }
  try {
    // Older installed binaries may not yet contain this native module.
    const application: typeof import('expo-application') = require('expo-application');
    return {
      environment: 'native',
      version: application.nativeApplicationVersion || null,
      build: application.nativeBuildVersion || null,
    };
  } catch {
    return { environment: 'native', version: null, build: null };
  }
}
