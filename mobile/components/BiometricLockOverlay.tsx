import React, { useEffect } from 'react';
import { StyleSheet, View, Text, TouchableOpacity } from 'react-native';
import { Fingerprint, LogOut } from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';

export function BiometricLockOverlay() {
  const colorScheme = useColorScheme();
  const theme = Colors[colorScheme ?? 'light'];
  const { biometricType, unlockWithBiometrics, signOut } = useAuth();

  useEffect(() => {
    // Automatically trigger native biometric prompt upon display
    const timer = setTimeout(() => {
      unlockWithBiometrics();
    }, 300);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      <View style={[styles.iconCircle, { backgroundColor: theme.surface, borderColor: theme.cardBorder }]}>
        <Fingerprint size={56} color={theme.primary} />
      </View>

      <Text style={[styles.title, { color: theme.text }]}>App Locked</Text>
      <Text style={[styles.subtitle, { color: theme.textMuted }]}>
        Please authenticate with {biometricType} to view private clinical records.
      </Text>

      <TouchableOpacity
        style={[styles.unlockBtn, { backgroundColor: theme.primary }]}
        onPress={() => unlockWithBiometrics()}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={`Unlock with ${biometricType}`}
      >
        <Fingerprint size={20} color="#FFFFFF" />
        <Text style={styles.unlockText}>Unlock with {biometricType}</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.signOutBtn, { borderColor: theme.border }]}
        onPress={() => signOut()}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel="Sign out of current account"
      >
        <LogOut size={16} color={theme.textMuted} />
        <Text style={[styles.signOutText, { color: theme.textMuted }]}>Sign Out</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  iconCircle: {
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
    shadowColor: '#0F1E36',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 3,
  },
  title: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 22,
    marginBottom: 8,
    textAlign: 'center',
  },
  subtitle: {
    fontFamily: 'PlusJakartaSans_400Regular',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 32,
    maxWidth: 280,
  },
  unlockBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 14,
    borderRadius: 12,
    marginBottom: 16,
    minHeight: 48,
  },
  unlockText: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 15,
    color: '#FFFFFF',
  },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 8,
    borderWidth: 1,
    minHeight: 40,
  },
  signOutText: {
    fontFamily: 'PlusJakartaSans_500Medium',
    fontSize: 13,
  },
});
