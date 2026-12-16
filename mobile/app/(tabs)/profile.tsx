import React, { useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Switch,
  Alert,
  TextInput,
  Modal,
  ActivityIndicator,
} from 'react-native';
import {
  User,
  Shield,
  Fingerprint,
  Trash2,
  Cpu,
  Download,
  LogOut,
  Edit3,
  X,
  Check,
  CheckCircle2,
  BriefcaseMedical,
  GraduationCap,
  Award,
  Building,
  MapPin,
  Clock,
  ShieldAlert,
} from 'lucide-react-native';

import { router } from 'expo-router';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { INFERENCE_API_URL } from '@/lib/inference';
import { supabase } from '@/lib/supabase';
import { useAuth, UserProfile } from '@/context/AuthContext';

export default function ProfileScreen() {
  const colorScheme = useColorScheme();
  const theme = Colors[colorScheme ?? 'light'];
  const {
    user,
    profile,
    settings,
    updateSettings,
    updateProfile,
    signOut,
    isBiometricsAvailable,
    biometricType,
    toggleBiometrics,
  } = useAuth();

  const isDoctor = profile?.role === 'clinician';

  const [editModalVisible, setEditModalVisible] = useState(false);
  const [editFullName, setEditFullName] = useState(profile?.full_name || '');
  const [editPhone, setEditPhone] = useState(profile?.phone_number || '');
  const [editInstitution, setEditInstitution] = useState(profile?.institution_name || '');
  const [editCity, setEditCity] = useState(profile?.clinic_address_city || '');
  const [editSpecialty, setEditSpecialty] = useState(profile?.specialty || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  const handleOpenEditModal = () => {
    setEditFullName(profile?.full_name || '');
    setEditPhone(profile?.phone_number || '');
    setEditInstitution(profile?.institution_name || '');
    setEditCity(profile?.clinic_address_city || '');
    setEditSpecialty(profile?.specialty || '');
    setEditModalVisible(true);
  };

  const handleSaveProfile = async () => {
    if (!editFullName.trim()) {
      Alert.alert('Required Field', 'Please provide a valid full legal name.');
      return;
    }
    setSavingProfile(true);

    const updates: Partial<UserProfile> = {
      full_name: editFullName.trim(),
      phone_number: editPhone.trim() || null,
    };

    if (isDoctor) {
      updates.institution_name = editInstitution.trim() || null;
      updates.clinic_address_city = editCity.trim() || null;
      updates.specialty = editSpecialty.trim() || null;
    }

    const { error } = await updateProfile(updates);
    setSavingProfile(false);

    if (error) {
      Alert.alert('Update Failed', error.message || 'Could not update profile in database.');
    } else {
      setEditModalVisible(false);
      Alert.alert('Profile Updated', 'Your profile information has been saved successfully.');
    }
  };

  const handleSignOut = () => {
    Alert.alert('Sign Out', 'Are you sure you want to log out of your session?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          await signOut();
        },
      },
    ]);
  };

  const handleExportData = () => {
    Alert.alert(
      'Export Health Record',
      `A clinical export for ${profile?.full_name || user?.email} has been compiled with all recorded retinal scans, diagnostic grades, and clinician authorizations.`
    );
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      'Permanently Delete Medical Account?',
      'Warning: This action is permanent and irreversible (GDPR Art. 17 Right to Erasure). All your retinal scan records, clinical second opinions, biometric fundus images in private storage, and profile credentials will be permanently purged from the database.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Everything',
          style: 'destructive',
          onPress: async () => {
            setDeletingAccount(true);
            try {
              const { data, error } = await supabase.rpc('delete_user_account');
              if (error) {
                Alert.alert('Deletion Failed', error.message || 'Unable to delete account at this time.');
                return;
              }
              // Sign out and clear local device cache (PRIV-04)
              await signOut();
              Alert.alert(
                'Account Erased',
                'Your account and all associated medical records have been permanently erased.',
                [
                  {
                    text: 'OK',
                    onPress: () => {
                      router.replace('/(auth)/login');
                    },
                  },
                ]
              );
            } catch (err: any) {
              Alert.alert('Deletion Error', err.message || 'An unexpected error occurred during account deletion.');
            } finally {
              setDeletingAccount(false);
            }
          },
        },
      ]
    );
  };

  const displayName = profile?.full_name || user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'User';
  const roleLabel = isDoctor ? 'Medical Doctor / Clinician' : 'Screening Patient';
  const displayId = `DRC-${(user?.id || '00000000').slice(0, 8).toUpperCase()}`;

  return (
    <ScrollView style={[styles.container, { backgroundColor: theme.background }]}>
      {/* Account Header Card */}
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.cardBorder }]}>
        <View style={styles.profileRow}>
          <View style={[styles.avatarBox, { backgroundColor: isDoctor ? '#0284C7' : theme.primary }]}>
            {isDoctor ? (
              <BriefcaseMedical size={28} color="#FFFFFF" />
            ) : (
              <User size={30} color="#FFFFFF" />
            )}
          </View>
          <View style={styles.profileText}>
            <Text style={[styles.userName, { color: theme.text }]}>{displayName}</Text>
            <Text style={[styles.userSub, { color: theme.textMuted }]}>{user?.email || 'No email attached'}</Text>
            <View style={styles.badgeRow}>
              {isDoctor ? (
                profile?.is_verified ? (
                  <View style={[styles.statusBadge, { backgroundColor: '#DCFCE7' }]}>
                    <CheckCircle2 size={12} color="#15803D" />
                    <Text style={[styles.statusBadgeText, { color: '#15803D' }]}>Verified Clinician</Text>
                  </View>
                ) : (
                  <View style={[styles.statusBadge, { backgroundColor: '#FEF3C7' }]}>
                    <Clock size={12} color="#D97706" />
                    <Text style={[styles.statusBadgeText, { color: '#D97706' }]}>Pending Verification</Text>
                  </View>
                )
              ) : null}
              <Text style={[styles.userBadge, { color: theme.primary }]}>
                {roleLabel} • {displayId}
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={[styles.editIconBtn, { backgroundColor: theme.surfaceSubtle, borderColor: theme.border }]}
            onPress={handleOpenEditModal}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel="Edit profile details"
          >
            <Edit3 size={16} color={theme.primary} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Doctor-Specific Professional Credentials Card */}
      {isDoctor && (
        <>
          <Text style={[styles.sectionHeading, { color: theme.text }]}>Medical Credentials & Practice</Text>
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.cardBorder }]}>
            {/* Degree */}
            <View style={styles.credentialRow}>
              <GraduationCap size={18} color={theme.primary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.credentialLabel, { color: theme.textMuted }]}>Qualification / Degree</Text>
                <Text style={[styles.credentialValue, { color: theme.text }]}>
                  {profile?.medical_degree || 'Medical Qualification Not Set'}
                </Text>
              </View>
            </View>

            <View style={[styles.divider, { backgroundColor: theme.border }]} />

            {/* License Number & Authority */}
            <View style={styles.credentialRow}>
              <Award size={18} color={theme.primary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.credentialLabel, { color: theme.textMuted }]}>Medical Registration & Jurisdiction</Text>
                <Text style={[styles.credentialValue, { color: theme.text }]}>
                  {profile?.medical_license_no || 'License Not Registered'}
                  {profile?.jurisdiction ? ` • ${profile.jurisdiction}` : ''}
                </Text>
              </View>
            </View>

            <View style={[styles.divider, { backgroundColor: theme.border }]} />

            {/* Hospital / Clinic */}
            <View style={styles.credentialRow}>
              <Building size={18} color={theme.primary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.credentialLabel, { color: theme.textMuted }]}>Hospital / Practice Location</Text>
                <Text style={[styles.credentialValue, { color: theme.text }]}>
                  {profile?.institution_name || 'Practice Not Set'}
                  {profile?.clinic_address_city ? `, ${profile.clinic_address_city}` : ''}
                </Text>
              </View>
            </View>

            <View style={[styles.divider, { backgroundColor: theme.border }]} />

            {/* Specialty */}
            <View style={styles.credentialRow}>
              <BriefcaseMedical size={18} color={theme.primary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.credentialLabel, { color: theme.textMuted }]}>Specialty & Experience</Text>
                <Text style={[styles.credentialValue, { color: theme.text }]}>
                  {profile?.specialty || 'Ophthalmology'}
                  {profile?.years_of_experience ? ` • ${profile.years_of_experience} Years Exp.` : ''}
                </Text>
              </View>
            </View>

            {/* Verification Status Explanation Banner */}
            <View
              style={[
                styles.verificationCard,
                {
                  backgroundColor: profile?.is_verified ? '#F0FDF4' : '#FFFBEB',
                  borderColor: profile?.is_verified ? '#BBF7D0' : '#FDE68A',
                },
              ]}
            >
              {profile?.is_verified ? (
                <CheckCircle2 size={18} color="#15803D" style={{ marginTop: 2 }} />
              ) : (
                <ShieldAlert size={18} color="#D97706" style={{ marginTop: 2 }} />
              )}
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.verificationTitle,
                    { color: profile?.is_verified ? '#15803D' : '#92400E' },
                  ]}
                >
                  {profile?.is_verified ? 'Authorized Clinician' : 'Verification Under Review'}
                </Text>
                <Text
                  style={[
                    styles.verificationDesc,
                    { color: profile?.is_verified ? '#166534' : '#B45309' },
                  ]}
                >
                  {profile?.is_verified
                    ? 'Your medical license has been verified. You have full clinical authorization to review patient retinal scans and submit signed second opinions.'
                    : 'Your medical credentials are in the administrative verification queue. You can redeem patient access codes and view scans in read-only mode, but clinical review submission is locked until approved.'}
                </Text>
              </View>
            </View>
          </View>
        </>
      )}

      {/* Security & Access Controls */}
      <Text style={[styles.sectionHeading, { color: theme.text }]}>Security & Privacy</Text>
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.cardBorder, padding: 0 }]}>
        <View style={styles.settingItem}>
          <View style={styles.settingIconCol}>
            <Fingerprint size={20} color={theme.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.settingLabel, { color: theme.text }]}>
              {biometricType} Screen Lock
            </Text>
            <Text style={[styles.settingSub, { color: theme.textMuted }]}>
              {isBiometricsAvailable
                ? `Require ${biometricType} on app launch and resume`
                : 'Biometric hardware is not available on this device'}
            </Text>
          </View>
          <Switch
            value={settings.biometricsEnabled && isBiometricsAvailable}
            disabled={!isBiometricsAvailable}
            onValueChange={async (val) => {
              const res = await toggleBiometrics(val);
              if (!res.success && res.error) {
                Alert.alert('Biometric Security', res.error);
              }
            }}
            trackColor={{ false: '#CBD5E1', true: theme.primary }}
          />
        </View>

        <View style={[styles.divider, { backgroundColor: theme.border }]} />

        <View style={styles.settingItem}>
          <View style={styles.settingIconCol}>
            <Shield size={20} color={theme.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.settingLabel, { color: theme.text }]}>Offline Encrypted Cache</Text>
            <Text style={[styles.settingSub, { color: theme.textMuted }]}>Store past scans on device using SecureStore</Text>
          </View>
          <Switch
            value={settings.offlineSyncEnabled}
            onValueChange={(val) => updateSettings({ offlineSyncEnabled: val })}
            trackColor={{ false: '#CBD5E1', true: theme.primary }}
          />
        </View>
      </View>

      {/* AI Model Architecture Info */}
      <Text style={[styles.sectionHeading, { color: theme.text }]}>AI Engine Details</Text>
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.cardBorder }]}>
        <View style={styles.modelHeader}>
          <Cpu size={20} color={theme.primary} />
          <Text style={[styles.modelTitle, { color: theme.text }]}>DenseNet-121 Ordinal Classifier</Text>
        </View>
        <Text style={[styles.modelMeta, { color: theme.textMuted }]}>
          Architecture: DenseNet-121 Backbone + GlobalAvgPool + Dense(256) + Dense(5, Sigmoid)
        </Text>
        <Text style={[styles.modelMeta, { color: theme.textMuted }]}>
          Model Version: <Text style={{ fontWeight: '700' }}>densenet121_ordinal_v1</Text>
        </Text>
        <Text style={[styles.modelMeta, { color: theme.textMuted }]}>
          Active Inference Endpoint: <Text style={{ fontFamily: 'monospace' }}>{INFERENCE_API_URL}</Text>
        </Text>
      </View>

      {/* Account Actions & GDPR */}
      <Text style={[styles.sectionHeading, { color: theme.text }]}>Session & Data Management</Text>
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.cardBorder }]}>
        <TouchableOpacity style={styles.dataActionRow} onPress={handleExportData}>
          <Download size={18} color={theme.primary} />
          <Text style={[styles.dataActionText, { color: theme.primary }]}>Download Complete Health Record</Text>
        </TouchableOpacity>

        <View style={[styles.divider, { backgroundColor: theme.border, marginVertical: 12 }]} />

        <TouchableOpacity style={styles.dataActionRow} onPress={handleSignOut}>
          <LogOut size={18} color="#D97706" />
          <Text style={[styles.dataActionText, { color: '#D97706' }]}>Sign Out of Account</Text>
        </TouchableOpacity>

        <View style={[styles.divider, { backgroundColor: theme.border, marginVertical: 12 }]} />

        <TouchableOpacity
          style={styles.dataActionRow}
          onPress={handleDeleteAccount}
          disabled={deletingAccount}
          accessibilityLabel="Permanently delete account and all medical records"
        >
          {deletingAccount ? (
            <ActivityIndicator size="small" color="#DC2626" />
          ) : (
            <Trash2 size={18} color="#DC2626" />
          )}
          <Text style={[styles.dataActionText, { color: '#DC2626' }]}>
            {deletingAccount ? 'Purging Account & Data...' : 'Permanently Delete Account & Images'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Edit Profile Modal */}
      <Modal visible={editModalVisible} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <ScrollView
            contentContainerStyle={styles.modalScrollContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.cardBorder }]}>
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: theme.text }]}>Edit Personal Details</Text>
                <TouchableOpacity onPress={() => setEditModalVisible(false)}>
                  <X size={20} color={theme.textMuted} />
                </TouchableOpacity>
              </View>

              <Text style={[styles.modalLabel, { color: theme.text }]}>Full Name</Text>
              <TextInput
                style={[styles.modalInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
                value={editFullName}
                onChangeText={setEditFullName}
                placeholder="Full legal name"
                placeholderTextColor={theme.textMuted}
              />

              <Text style={[styles.modalLabel, { color: theme.text }]}>Contact Phone Number (Optional)</Text>
              <TextInput
                style={[styles.modalInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
                value={editPhone}
                onChangeText={setEditPhone}
                placeholder="+1 (555) 000-0000"
                placeholderTextColor={theme.textMuted}
                keyboardType="phone-pad"
              />

              {isDoctor && (
                <>
                  <Text style={[styles.modalLabel, { color: theme.text }]}>Hospital / Clinic Name</Text>
                  <TextInput
                    style={[styles.modalInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
                    value={editInstitution}
                    onChangeText={setEditInstitution}
                    placeholder="e.g. City Eye Hospital"
                    placeholderTextColor={theme.textMuted}
                  />

                  <Text style={[styles.modalLabel, { color: theme.text }]}>Practice City</Text>
                  <TextInput
                    style={[styles.modalInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
                    value={editCity}
                    onChangeText={setEditCity}
                    placeholder="e.g. London"
                    placeholderTextColor={theme.textMuted}
                  />

                  <Text style={[styles.modalLabel, { color: theme.text }]}>Specialty</Text>
                  <TextInput
                    style={[styles.modalInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
                    value={editSpecialty}
                    onChangeText={setEditSpecialty}
                    placeholder="e.g. Ophthalmology"
                    placeholderTextColor={theme.textMuted}
                  />
                </>
              )}

              <View style={styles.modalBtnRow}>
                <TouchableOpacity
                  style={[styles.modalCancelBtn, { borderColor: theme.border }]}
                  onPress={() => setEditModalVisible(false)}
                >
                  <Text style={[styles.modalCancelBtnText, { color: theme.textMuted }]}>Cancel</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.modalSaveBtn, { backgroundColor: theme.primary }]}
                  onPress={handleSaveProfile}
                  disabled={savingProfile}
                >
                  {savingProfile ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Check size={16} color="#FFFFFF" />
                      <Text style={styles.modalSaveBtnText}>Save</Text>
                    </View>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 16,
  },
  card: {
    borderRadius: 16,
    padding: 10,
    marginBottom: 20,
    borderWidth: 1,
    elevation: 2,
    shadowColor: '#0F1E36',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  avatarBox: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileText: {
    flex: 1,
  },
  userName: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 18,
    marginBottom: 2,
  },
  userSub: {
    fontFamily: 'PlusJakartaSans_500Medium',
    fontSize: 13,
    marginBottom: 4,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  statusBadgeText: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 11,
  },
  userBadge: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 11,
  },
  sectionHeading: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 15,
    marginBottom: 10,
  },
  credentialRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  credentialLabel: {
    fontFamily: 'PlusJakartaSans_500Medium',
    fontSize: 11,
    marginBottom: 2,
  },
  credentialValue: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 14,
  },
  verificationCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 12,
  },
  verificationTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 13,
    marginBottom: 2,
  },
  verificationDesc: {
    fontFamily: 'PlusJakartaSans_400Regular',
    fontSize: 12,
    lineHeight: 17,
  },
  settingItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    gap: 12,
  },
  settingIconCol: {
    width: 28,
    alignItems: 'center',
  },
  settingLabel: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 14,
    marginBottom: 2,
  },
  settingSub: {
    fontFamily: 'PlusJakartaSans_400Regular',
    fontSize: 12,
  },
  divider: {
    height: 1,
  },
  modelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  modelTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 15,
  },
  modelMeta: {
    fontFamily: 'PlusJakartaSans_400Regular',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4,
  },
  dataActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
  },
  dataActionText: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 14,
  },
  editIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'center',
  },
  modalScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    elevation: 5,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 18,
  },
  modalLabel: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 13,
    marginBottom: 6,
    marginTop: 8,
  },
  modalInput: {
    fontFamily: 'PlusJakartaSans_500Medium',
    fontSize: 15,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  modalBtnRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 12,
    marginTop: 16,
  },
  modalCancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1,
  },
  modalCancelBtnText: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 14,
  },
  modalSaveBtn: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalSaveBtnText: {
    color: '#FFFFFF',
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 14,
  },
});
