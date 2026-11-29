import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { Session, User } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';
import * as LocalAuthentication from 'expo-local-authentication';
import { Platform, AppState, AppStateStatus } from 'react-native';
import { supabase } from '@/lib/supabase';

export interface UserProfile {
  id: string;
  role: 'patient' | 'clinician';
  full_name: string;
  phone_number?: string | null;
  avatar_url?: string | null;
  medical_license_no?: string | null;
  institution_name?: string | null;
  medical_degree?: string | null;
  specialty?: string | null;
  jurisdiction?: string | null;
  clinic_address_city?: string | null;
  years_of_experience?: number | null;
  is_verified?: boolean;
  verification_status?: 'pending' | 'approved' | 'rejected';
}

export interface DoctorRegistrationData {
  medical_degree?: string;
  medical_license_no?: string;
  specialty?: string;
  jurisdiction?: string;
  institution_name?: string;
  clinic_address_city?: string;
  phone_number?: string;
  years_of_experience?: number;
}

export interface UserSettings {
  biometricsEnabled: boolean;
  offlineSyncEnabled: boolean;
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: UserProfile | null;
  settings: UserSettings;
  isLoading: boolean;
  isBiometricsAvailable: boolean;
  biometricType: string;
  isAppLocked: boolean;
  hasSavedBiometrics: boolean;
  savedBiometricEmail: string | null;
  unlockWithBiometrics: () => Promise<boolean>;
  authenticateBiometrics: (promptMessage?: string) => Promise<boolean>;
  toggleBiometrics: (enable: boolean) => Promise<{ success: boolean; error?: string }>;
  signInWithBiometrics: () => Promise<{ error: Error | null }>;
  signIn: (email: string, pass: string) => Promise<{ error: Error | null }>;
  signUp: (
    email: string,
    pass: string,
    fullName: string,
    role?: 'patient' | 'clinician',
    doctorDetails?: DoctorRegistrationData
  ) => Promise<{ error: Error | null; data?: any }>;
  signOut: () => Promise<void>;
  clearCache: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfile: (updates: Partial<UserProfile>) => Promise<{ error: Error | null }>;
  updateSettings: (newSettings: Partial<UserSettings>) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const DEFAULT_SETTINGS: UserSettings = {
  biometricsEnabled: false,
  offlineSyncEnabled: true,
};

async function readStorageItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
    return null;
  }
  return SecureStore.getItemAsync(key);
}

async function writeStorageItem(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

export async function getBiometricCredentials(): Promise<{ email: string; password?: string } | null> {
  try {
    const raw = await readStorageItem('biometric_saved_credentials');
    if (raw) {
      return JSON.parse(raw);
    }
  } catch (err) {
    console.warn('Failed to read biometric credentials:', err);
  }
  return null;
}

export async function saveBiometricCredentials(email: string, pass: string): Promise<void> {
  try {
    await writeStorageItem(
      'biometric_saved_credentials',
      JSON.stringify({ email: email.trim().toLowerCase(), password: pass })
    );
  } catch (err) {
    console.warn('Failed to save biometric credentials:', err);
  }
}

export async function clearBiometricCredentials(): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('biometric_saved_credentials');
      }
      return;
    }
    await SecureStore.deleteItemAsync('biometric_saved_credentials');
  } catch (err) {
    console.warn('Failed to clear biometric credentials:', err);
  }
}

/**
 * Resolves PRIV-04: Residual Unencrypted PHI in Mobile Device Cache.
 * Purges cached fundus photography, exported clinical PDF summaries,
 * and ephemeral storage items across Web and native FileSystem to guarantee
 * zero residual health data remains on shared or public devices upon sign-out.
 */
export async function clearResidualPhiCache(currentUserId?: string | null): Promise<void> {
  // 1. Purge Web localStorage and sessionStorage if running in browser
  if (Platform.OS === 'web') {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.clear();
      }
      if (typeof localStorage !== 'undefined') {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (
            key &&
            (key.startsWith('scan_') ||
              key.startsWith('phi_') ||
              key.startsWith('offline_scans_') ||
              key.includes('report') ||
              key.includes('retinal'))
          ) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach((k) => {
          try {
            localStorage.removeItem(k);
          } catch {}
        });
      }
    } catch (webErr) {
      console.warn('Web cache clearance notice:', webErr);
    }
    return;
  }

  // 2. Native: Purge FileSystem.cacheDirectory (PDF exports, camera frames, temporary scan blobs)
  try {
    if (FileSystem && FileSystem.cacheDirectory) {
      const files = await FileSystem.readDirectoryAsync(FileSystem.cacheDirectory);
      for (const fileName of files) {
        try {
          const filePath = `${FileSystem.cacheDirectory}${fileName}`;
          await FileSystem.deleteAsync(filePath, { idempotent: true });
        } catch (fileErr) {
          console.warn(`Failed to delete cached file ${fileName}:`, fileErr);
        }
      }
    }
  } catch (fsErr) {
    console.warn('FileSystem cache clearance notice:', fsErr);
  }

  // 3. Purge sensitive PHI/session keys from SecureStore
  try {
    const sensitiveKeys = [
      'cached_retinal_scans',
      'temp_scan_buffer',
      'active_patient_phi',
      'last_screened_eye',
    ];
    if (currentUserId) {
      sensitiveKeys.push(`offline_scans_${currentUserId}`);
      sensitiveKeys.push(`cached_report_${currentUserId}`);
    }
    for (const key of sensitiveKeys) {
      try {
        await SecureStore.deleteItemAsync(key);
      } catch {}
    }
  } catch (secErr) {
    console.warn('SecureStore cache clearance notice:', secErr);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Biometric authentication state
  const [isBiometricsAvailable, setIsBiometricsAvailable] = useState<boolean>(false);
  const [biometricType, setBiometricType] = useState<string>('Biometrics');
  const [isAppLocked, setIsAppLocked] = useState<boolean>(false);
  const [hasSavedBiometrics, setHasSavedBiometrics] = useState<boolean>(false);
  const [savedBiometricEmail, setSavedBiometricEmail] = useState<string | null>(null);

  // Detect biometric capabilities and saved credentials
  useEffect(() => {
    async function initBiometrics() {
      if (Platform.OS === 'web') return;
      try {
        const hasHardware = await LocalAuthentication.hasHardwareAsync();
        const isEnrolled = await LocalAuthentication.isEnrolledAsync();
        const available = hasHardware && isEnrolled;
        setIsBiometricsAvailable(available);

        const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
        if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
          setBiometricType('Face ID');
        } else if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
          setBiometricType('Fingerprint');
        } else if (types.includes(LocalAuthentication.AuthenticationType.IRIS)) {
          setBiometricType('Iris Recognition');
        } else {
          setBiometricType('Biometrics');
        }

        const creds = await getBiometricCredentials();
        if (creds && creds.email) {
          setHasSavedBiometrics(true);
          setSavedBiometricEmail(creds.email);
        } else {
          setHasSavedBiometrics(false);
          setSavedBiometricEmail(null);
        }
      } catch (err) {
        console.warn('Biometric initialization notice:', err);
      }
    }
    initBiometrics();
  }, []);

  // Lock application when app moves to background/inactive and biometric lock is enabled
  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (nextAppState === 'background' && session && settings.biometricsEnabled && isBiometricsAvailable) {
        setIsAppLocked(true);
      }
    };

    const sub = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      sub.remove();
    };
  }, [session, settings.biometricsEnabled, isBiometricsAvailable]);

  // Load user profile from Supabase profiles table
  const fetchProfile = async (userId: string) => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (error && error.code !== 'PGRST116') {
        console.warn('Error fetching user profile:', error.message);
      }

      if (data) {
        setProfile(data as UserProfile);
      } else {
        // Fallback default profile if row trigger has not completed
        setProfile({
          id: userId,
          role: 'patient',
          full_name: 'Patient',
          is_verified: false,
          verification_status: 'pending',
        });
      }
    } catch (err) {
      console.warn('Failed to load profile:', err);
    }
  };

  // Load user-scoped settings from persistent SecureStore
  const loadUserSettings = async (userId: string) => {
    try {
      const stored = await readStorageItem(`user_settings_${userId}`);
      if (stored) {
        const parsed = JSON.parse(stored);
        setSettings(parsed);
        if (parsed.biometricsEnabled && Platform.OS !== 'web') {
          setIsAppLocked(true);
        }
      } else {
        setSettings(DEFAULT_SETTINGS);
      }
    } catch {
      setSettings(DEFAULT_SETTINGS);
    }
  };

  useEffect(() => {
    // 1. Initial session check on application launch
    async function initSession() {
      try {
        const {
          data: { session: initialSession },
        } = await supabase.auth.getSession();
        setSession(initialSession);
        setUser(initialSession?.user ?? null);
        if (initialSession?.user) {
          await Promise.all([
            fetchProfile(initialSession.user.id),
            loadUserSettings(initialSession.user.id),
          ]);
        }
      } catch (err) {
        console.warn('Error during session initialization:', err);
      } finally {
        setIsLoading(false);
      }
    }
    initSession();

    // 2. Listen to ongoing auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, currentSession) => {
        setSession(currentSession);
        setUser(currentSession?.user ?? null);

        if (currentSession?.user) {
          await fetchProfile(currentSession.user.id);
          await loadUserSettings(currentSession.user.id);
        } else {
          // PRIV-04: Purge unencrypted PHI cache on session termination
          await clearResidualPhiCache();
          setProfile(null);
          setSettings(DEFAULT_SETTINGS);
        }
        setIsLoading(false);
      }
    );

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, pass: string) => {
    try {
      const cleanEmail = email.trim().toLowerCase();
      const { error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: pass,
      });

      if (!error) {
        // Automatically save credentials for seamless biometric login
        await saveBiometricCredentials(cleanEmail, pass);
        setHasSavedBiometrics(true);
        setSavedBiometricEmail(cleanEmail);
      }

      return { error };
    } catch (err: any) {
      return { error: err };
    }
  };

  const signInWithBiometrics = async (): Promise<{ error: Error | null }> => {
    if (Platform.OS === 'web') {
      return { error: new Error('Biometric authentication is not supported on web.') };
    }

    try {
      const creds = await getBiometricCredentials();
      if (!creds || !creds.email || !creds.password) {
        return {
          error: new Error(
            `No saved credentials found. Please sign in with your email and password once to link ${biometricType}.`
          ),
        };
      }

      const verified = await authenticateBiometrics(`Sign in as ${creds.email} with ${biometricType}`);
      if (!verified) {
        return { error: new Error('Biometric verification was cancelled.') };
      }

      return await signIn(creds.email, creds.password);
    } catch (err: any) {
      return { error: err };
    }
  };

  const signUp = async (
    email: string,
    pass: string,
    fullName: string,
    role: 'patient' | 'clinician' = 'patient',
    doctorDetails?: DoctorRegistrationData
  ) => {
    try {
      const cleanEmail = email.trim().toLowerCase();
      const trimmedName = fullName.trim();
      const userRole = role || 'patient';

      const metadata: Record<string, any> = {
        full_name: trimmedName,
        role: userRole,
      };

      if (userRole === 'clinician' && doctorDetails) {
        if (doctorDetails.medical_degree) metadata.medical_degree = doctorDetails.medical_degree.trim();
        if (doctorDetails.medical_license_no) metadata.medical_license_no = doctorDetails.medical_license_no.trim();
        if (doctorDetails.specialty) metadata.specialty = doctorDetails.specialty.trim();
        if (doctorDetails.jurisdiction) metadata.jurisdiction = doctorDetails.jurisdiction.trim();
        if (doctorDetails.institution_name) metadata.institution_name = doctorDetails.institution_name.trim();
        if (doctorDetails.clinic_address_city) metadata.clinic_address_city = doctorDetails.clinic_address_city.trim();
        if (doctorDetails.phone_number) metadata.phone_number = doctorDetails.phone_number.trim();
        if (doctorDetails.years_of_experience !== undefined) metadata.years_of_experience = doctorDetails.years_of_experience;
      }

      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password: pass,
        options: {
          data: metadata,
        },
      });

      if (!error && data?.user) {
        const profilePayload: Record<string, any> = {
          id: data.user.id,
          full_name: trimmedName,
          role: userRole,
          is_verified: false,
          verification_status: 'pending',
        };

        if (userRole === 'clinician' && doctorDetails) {
          if (doctorDetails.medical_degree) profilePayload.medical_degree = doctorDetails.medical_degree.trim();
          if (doctorDetails.medical_license_no) profilePayload.medical_license_no = doctorDetails.medical_license_no.trim();
          if (doctorDetails.specialty) profilePayload.specialty = doctorDetails.specialty.trim();
          if (doctorDetails.jurisdiction) profilePayload.jurisdiction = doctorDetails.jurisdiction.trim();
          if (doctorDetails.institution_name) profilePayload.institution_name = doctorDetails.institution_name.trim();
          if (doctorDetails.clinic_address_city) profilePayload.clinic_address_city = doctorDetails.clinic_address_city.trim();
          if (doctorDetails.phone_number) profilePayload.phone_number = doctorDetails.phone_number.trim();
          if (doctorDetails.years_of_experience !== undefined) profilePayload.years_of_experience = doctorDetails.years_of_experience;
        }

        try {
          await supabase.from('profiles').upsert(profilePayload);
        } catch {
          // Trigger may have already created it
        }
      }

      return { error, data };
    } catch (err: any) {
      return { error: err };
    }
  };

  const signOut = async () => {
    const currentUserId = user?.id;
    try {
      await supabase.auth.signOut();
    } finally {
      // PRIV-04: Clear residual unencrypted PHI and temp files on logout
      await clearResidualPhiCache(currentUserId);
      setUser(null);
      setSession(null);
      setProfile(null);
      setSettings(DEFAULT_SETTINGS);
      setIsAppLocked(false);
    }
  };

  const authenticateBiometrics = async (promptMessage?: string): Promise<boolean> => {
    if (Platform.OS === 'web') return true;
    try {
      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const isEnrolled = await LocalAuthentication.isEnrolledAsync();
      if (!hasHardware || !isEnrolled) return false;

      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: promptMessage || `Authenticate with ${biometricType} to access medical records`,
        fallbackLabel: 'Use Device Passcode',
        cancelLabel: 'Cancel',
        disableDeviceFallback: false,
      });

      return result.success;
    } catch (err) {
      console.warn('Biometric authentication error:', err);
      return false;
    }
  };

  const unlockWithBiometrics = async (): Promise<boolean> => {
    const success = await authenticateBiometrics();
    if (success) {
      setIsAppLocked(false);
    }
    return success;
  };

  const toggleBiometrics = async (enable: boolean): Promise<{ success: boolean; error?: string }> => {
    if (Platform.OS === 'web') {
      await updateSettings({ biometricsEnabled: enable });
      return { success: true };
    }

    if (!enable) {
      await updateSettings({ biometricsEnabled: false });
      setIsAppLocked(false);
      return { success: true };
    }

    try {
      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      if (!hasHardware) {
        return { success: false, error: 'Biometric hardware is not available on this device.' };
      }

      const isEnrolled = await LocalAuthentication.isEnrolledAsync();
      if (!isEnrolled) {
        return {
          success: false,
          error: `No ${biometricType} records found. Please enroll Face ID or Fingerprint in device settings first.`,
        };
      }

      const verified = await authenticateBiometrics(`Confirm ${biometricType} to enable screen lock`);
      if (!verified) {
        return { success: false, error: 'Verification was not completed.' };
      }

      await updateSettings({ biometricsEnabled: true });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message || 'Failed to configure biometrics.' };
    }
  };

  const clearCache = async () => {
    await clearResidualPhiCache(user?.id);
  };

  const refreshProfile = async () => {
    if (user) {
      await fetchProfile(user.id);
    }
  };

  const updateProfile = async (updates: Partial<UserProfile>) => {
    if (!user) return { error: new Error('User not authenticated') };
    try {
      const { error } = await supabase
        .from('profiles')
        .update({
          ...updates,
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id);

      if (!error) {
        setProfile((prev) => (prev ? { ...prev, ...updates } : null));
      }
      return { error };
    } catch (err: any) {
      return { error: err };
    }
  };

  const updateSettings = async (newSettings: Partial<UserSettings>) => {
    const updated = { ...settings, ...newSettings };
    setSettings(updated);
    if (user) {
      try {
        await writeStorageItem(`user_settings_${user.id}`, JSON.stringify(updated));
      } catch (err) {
        console.warn('Failed to persist user settings:', err);
      }
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        settings,
        isLoading,
        isBiometricsAvailable,
        biometricType,
        isAppLocked,
        hasSavedBiometrics,
        savedBiometricEmail,
        unlockWithBiometrics,
        authenticateBiometrics,
        toggleBiometrics,
        signInWithBiometrics,
        signIn,
        signUp,
        signOut,
        clearCache,
        refreshProfile,
        updateProfile,
        updateSettings,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
