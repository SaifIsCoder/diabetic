import Constants from 'expo-constants';
import { Platform } from 'react-native';

const hostedUrl =
  process.env.EXPO_PUBLIC_INFERENCE_API_URL || 'https://diabetic-retinopathy-api-lndt.onrender.com';

function localUrl(): string {
  if (Platform.OS === 'web') {
    const host = typeof window === 'undefined' ? 'localhost' : window.location.hostname;
    return `http://${host}:5000`;
  }

  // Expo supplies the current LAN address when the phone opens the QR code.
  const authority = Constants.expoConfig?.hostUri ?? Constants.expoGoConfig?.debuggerHost;
  const host = authority ? new URL(`http://${authority}`).hostname : 'localhost';
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return `http://${Platform.OS === 'android' && loopback ? '10.0.2.2' : host}:5000`;
}

export const INFERENCE_API_URL =
  __DEV__ && process.env.EXPO_PUBLIC_API_MODE === 'local' ? localUrl() : hostedUrl;
