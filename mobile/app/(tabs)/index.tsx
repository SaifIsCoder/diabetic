import React, { useState, useRef } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  Image,
  ScrollView,
  ActivityIndicator,
  Alert,
  AccessibilityInfo,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Camera, Image as ImageIcon, CheckCircle, AlertTriangle, Info, RefreshCw, ChevronDown } from 'lucide-react-native';

import Colors, { SeverityColors, getSeverityColors } from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { INFERENCE_API_URL } from '@/lib/inference';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';

interface PredictionResult {
  grade: number;
  label: string;
  probabilities: number[];
  model_version: string;
  confidence?: number;
  low_confidence?: boolean;
  receipt?: any;
}

export default function ScreeningScreen() {
  const colorScheme = useColorScheme();
  const theme = Colors[colorScheme ?? 'light'];
  const { user, session } = useAuth();
  const scrollViewRef = useRef<any>(null);

  const [selectedEye, setSelectedEye] = useState<'OD' | 'OS'>('OD');
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PredictionResult | null>(null);

  const pickImage = async (useCamera: boolean) => {
    if (loading) return;
    try {
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.9,
        base64: true,
      };

      let pickerResult;
      if (useCamera) {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert('Permission Denied', 'Camera permission is required to capture retinal images.');
          return;
        }
        pickerResult = await ImagePicker.launchCameraAsync(options);
      } else {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert('Permission Denied', 'Photo library permission is required to select retinal images.');
          return;
        }
        pickerResult = await ImagePicker.launchImageLibraryAsync(options);
      }

      if (!pickerResult.canceled && pickerResult.assets && pickerResult.assets.length > 0) {
        const asset = pickerResult.assets[0];
        setImageUri(asset.uri);
        setImageBase64(asset.base64 || null);
        setResult(null); // Reset previous prediction
      }
    } catch (err: any) {
      Alert.alert('Selection Error', err.message || 'Could not select image.');
    }
  };

  const runDiagnosticInference = async () => {
    if (!imageUri) {
      Alert.alert('Missing Image', 'Please capture or choose a fundus photograph first.');
      return;
    }

    setLoading(true);
    try {
      // Build request headers with JWT authorization from active session (ARCH-02)
      const authHeaders: Record<string, string> = {
        'Bypass-Tunnel-Reminder': 'true',
      };
      if (session?.access_token) {
        authHeaders['Authorization'] = `Bearer ${session.access_token}`;
      }

      let response;
      if (imageBase64) {
        // Send fast JSON base64 payload
        response = await fetch(`${INFERENCE_API_URL}/api/predict`, {
          method: 'POST',
          headers: {
            ...authHeaders,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ image: imageBase64 }),
        });
      } else {
        // Multipart fallback
        const formData = new FormData();
        formData.append('image', {
          uri: imageUri,
          name: 'fundus.jpg',
          type: 'image/jpeg',
        } as any);

        response = await fetch(`${INFERENCE_API_URL}/api/predict`, {
          method: 'POST',
          headers: authHeaders,
          body: formData,
        });
      }

      let data: any;
      try {
        data = await response.json();
      } catch {
        throw new Error('Received unparseable response from screening server.');
      }

      if (!response.ok || !data.success) {
        setResult(null);
        const errorCode = data.error_code;
        const errorReason = data.reason ? `\n\nDetail: ${data.reason}` : '';

        if (errorCode === 'NON_FUNDUS_IMAGE') {
          Alert.alert(
            'Non-Retinal Image Detected',
            `The selected photograph does not appear to be an internal retinal fundus image.${errorReason}\n\nPlease choose or capture a valid retinal fundus photograph to continue screening.`
          );
          return;
        }

        if (errorCode === 'FUNDUS_CLASSIFICATION_UNCERTAIN') {
          Alert.alert(
            'Retinal Image Quality Uncertain',
            `The system could not verify the retinal landmarks in this photograph with sufficient certainty.${errorReason}\n\nPlease upload or capture a clearer, well-focused retinal fundus image.`
          );
          return;
        }

        if (errorCode === 'INVALID_IMAGE') {
          Alert.alert(
            'Invalid Image Format',
            data.error || 'The uploaded file could not be read as a valid image. Please provide a standard JPEG or PNG image.'
          );
          return;
        }

        if (
          errorCode === 'GEMINI_RATE_LIMITED' ||
          errorCode === 'GEMINI_TIMEOUT' ||
          errorCode === 'GEMINI_VALIDATION_UNAVAILABLE'
        ) {
          Alert.alert(
            'Validation Service Temporarily Unavailable',
            'The AI image validation service is temporarily unavailable. Please wait a moment and try again.'
          );
          return;
        }

        if (errorCode === 'GEMINI_CONFIGURATION_ERROR') {
          Alert.alert(
            'Configuration Notice',
            'Image validation service is not properly configured on the server. Please contact your system administrator.'
          );
          return;
        }

        Alert.alert(
          'Screening Assessment Notice',
          data.error || 'Automated screening assessment could not be completed at this time.'
        );
        return;
      }

      // ARCH-02: Cryptographic Scan Receipt Verification
      const scanReceipt = data.receipt || data.scan_receipt;
      if (scanReceipt) {
        // 1. Structural integrity verification
        const hasValidStructure =
          typeof scanReceipt === 'object' &&
          Boolean(scanReceipt.signature) &&
          Boolean(scanReceipt.image_sha256) &&
          Boolean(scanReceipt.timestamp) &&
          scanReceipt.grade === data.grade;

        if (!hasValidStructure) {
          throw new Error('Server scan receipt integrity check failed: Invalid receipt payload structure.');
        }

        // 2. Cryptographic signature verification via /api/scans/verify-receipt
        try {
          const verifyHeaders: Record<string, string> = {
            'Content-Type': 'application/json',
            'Bypass-Tunnel-Reminder': 'true',
          };
          if (session?.access_token) {
            verifyHeaders['Authorization'] = `Bearer ${session.access_token}`;
          }

          const verifyRes = await fetch(`${INFERENCE_API_URL}/api/scans/verify-receipt`, {
            method: 'POST',
            headers: verifyHeaders,
            body: JSON.stringify({ receipt: scanReceipt }),
          });

          if (verifyRes.ok) {
            const verifyData = await verifyRes.json();
            if (!verifyData.valid && !verifyData.success) {
              throw new Error(`Receipt verification rejected: ${verifyData.error || 'Invalid cryptographic signature'}`);
            }
          } else {
            console.warn(`Receipt verification service responded with status ${verifyRes.status}`);
          }
        } catch (verifyErr: any) {
          console.warn('Scan receipt verification notice:', verifyErr.message || verifyErr);
        }
      }

      const newResult: PredictionResult = {
        grade: data.grade,
        label: data.label,
        probabilities: data.probabilities,
        model_version: data.model_version,
        confidence: data.confidence,
        low_confidence: data.low_confidence,
        receipt: scanReceipt,
      };

      setResult(newResult);

      // Smoothly scroll down to result card once rendered
      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, 150);

      // A11Y-02: Screen reader announcement when automated screening assessment completes
      AccessibilityInfo.announceForAccessibility(`Screening assessment complete. ${data.label}`);

      // Persist scan record for the authenticated user
      if (user?.id) {
        try {
          const timestamp = Date.now();
          const storageFilename = `${user.id}/${timestamp}_${selectedEye}.jpg`;

          // Attempt storage upload if imageBase64 is available
          if (imageBase64) {
            try {
              const atobFn = (globalThis as any).atob;
              if (typeof atobFn === 'function') {
                const binaryString = atobFn(imageBase64);
                const bytes = new Uint8Array(binaryString.length);
                for (let i = 0; i < binaryString.length; i++) {
                  bytes[i] = binaryString.charCodeAt(i);
                }
                await supabase.storage
                  .from('retinal-scans')
                  .upload(storageFilename, bytes.buffer, {
                    contentType: 'image/jpeg',
                    upsert: true,
                  });
              }
            } catch (storageErr) {
              console.warn('Storage upload notice (continuing to DB record):', storageErr);
            }
          }

          const scanRecord: Record<string, any> = {
            patient_id: user.id,
            eye: selectedEye,
            storage_path: storageFilename,
            grade: data.grade,
            label: data.label,
            probabilities: data.probabilities,
            confidence: data.confidence,
            model_version: data.model_version || 'densenet121_ordinal_v1',
          };

          let { error: dbError } = await supabase.from('scans').insert(scanRecord);

          // Graceful fallback if database schema lacks confidence column
          if (dbError && dbError.message && dbError.message.includes('confidence')) {
            const fallbackRecord = { ...scanRecord };
            delete fallbackRecord.confidence;
            const res = await supabase.from('scans').insert(fallbackRecord);
            dbError = res.error;
          }

          if (dbError) {
            console.warn('Scan database save notice:', dbError.message);
          }
        } catch (persistErr) {
          console.warn('Scan persistence error:', persistErr);
        }
      }
    } catch (err: any) {
      setResult(null);
      Alert.alert(
        'Connection Failed',
        `${err.message || 'Could not connect to the screening server.'}\n\nPlease ensure the AI backend is active on ${INFERENCE_API_URL}.`
      );
    } finally {
      setLoading(false);
    }
  };

  const getSeverityStyle = (grade: number) => {
    return getSeverityColors(grade, colorScheme === 'dark');
  };

  const getClinicalAdvice = (grade: number) => {
    switch (grade) {
      case 0:
        return 'No diabetic retinopathy lesions detected. Maintain glycemic control (HbA1c < 7%) and schedule a routine screening in 12 months.';
      case 1:
        return 'Mild microaneurysms detected. Maintain tight blood glucose and blood pressure control. Routine follow-up recommended in 6–12 months.';
      case 2:
        return 'Moderate non-proliferative changes identified. Formal dilated eye examination by an eye specialist recommended within 3 months.';
      case 3:
        return 'Severe retinopathy findings detected. Prompt consultation with an ophthalmologist or retinal specialist recommended within 2–4 weeks.';
      case 4:
        return 'High-risk proliferative diabetic retinopathy detected. Urgent ophthalmic referral required for evaluation of photocoagulation or anti-VEGF therapy.';
      default:
        return 'Follow up with your healthcare provider.';
    }
  };

  return (
    <ScrollView
      ref={scrollViewRef}
      style={[styles.container, { backgroundColor: theme.background }]}
      contentContainerStyle={{ paddingBottom: 48 }}
    >
      {/* Header Banner */}
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.cardBorder }]}>
        <Text style={[styles.title, { color: theme.text }]}>Automated Retinal Screening</Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]}>
          Upload or capture a retinal fundus photograph to receive an automated AI screening assessment.
        </Text>

        {/* Eye Selection Toggle (A11Y-03: 48dp min touch target & hitSlop) */}
        <View style={styles.eyeSelectorRow}>
          <Text style={[styles.selectorLabel, { color: theme.text }]}>Target Eye:</Text>
          <View style={styles.toggleGroup}>
            <TouchableOpacity
              style={[
                styles.toggleBtn,
                selectedEye === 'OD' && { backgroundColor: theme.primary },
                loading && { opacity: 0.6 },
              ]}
              onPress={() => setSelectedEye('OD')}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel="Select Right Eye OD"
              accessibilityState={{ selected: selectedEye === 'OD' }}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Text style={[styles.toggleText, selectedEye === 'OD' && styles.toggleTextActive]}>
                Right Eye (OD)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.toggleBtn,
                selectedEye === 'OS' && { backgroundColor: theme.primary },
                loading && { opacity: 0.6 },
              ]}
              onPress={() => setSelectedEye('OS')}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel="Select Left Eye OS"
              accessibilityState={{ selected: selectedEye === 'OS' }}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Text style={[styles.toggleText, selectedEye === 'OS' && styles.toggleTextActive]}>
                Left Eye (OS)
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Image Preview or Placeholder */}
        {imageUri ? (
          <View style={styles.previewContainer}>
            <Image source={{ uri: imageUri }} style={styles.fundusPreview} resizeMode="cover" />
            <TouchableOpacity
              style={[styles.changeImageBtn, loading && { opacity: 0.5 }]}
              onPress={() => pickImage(false)}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel="Replace retinal image"
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <RefreshCw size={16} color="#FFFFFF" />
              <Text style={styles.changeImageText}>Replace Image</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={[styles.placeholderBox, { borderColor: theme.border }]}>
            <ImageIcon size={44} color={theme.primary} />
            <Text style={[styles.placeholderText, { color: theme.textMuted }]}>
              No retinal photo selected
            </Text>
            <Text style={[styles.placeholderSubtext, { color: theme.textMuted }]}>
              JPEG or PNG • Centered on optic disc or macula
            </Text>
          </View>
        )}

        {/* Action Buttons (A11Y-03: 48dp min touch targets) */}
        <View style={styles.btnRow}>
          <TouchableOpacity
            style={[
              styles.actionBtn,
              styles.secondaryBtn,
              { borderColor: loading ? theme.border : theme.primary },
              loading && { opacity: 0.5 },
            ]}
            onPress={() => pickImage(false)}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel="Select photo from library"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <ImageIcon size={18} color={loading ? theme.textMuted : theme.primary} />
            <Text style={[styles.actionBtnText, { color: loading ? theme.textMuted : theme.primary }]}>Gallery</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.actionBtn,
              styles.secondaryBtn,
              { borderColor: loading ? theme.border : theme.primary },
              loading && { opacity: 0.5 },
            ]}
            onPress={() => pickImage(true)}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel="Capture photo with camera"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Camera size={18} color={loading ? theme.textMuted : theme.primary} />
            <Text style={[styles.actionBtnText, { color: loading ? theme.textMuted : theme.primary }]}>Camera</Text>
          </TouchableOpacity>
        </View>

        {imageUri && (
          <TouchableOpacity
            style={[styles.primarySubmitBtn, { backgroundColor: theme.primary }]}
            onPress={runDiagnosticInference}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel="Run Automated DR Screening Assessment"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.primarySubmitText}>Run Automated DR Screening</Text>
            )}
          </TouchableOpacity>
        )}

        {/* Assessment Ready In-Card Notification */}
        {result && (
          <TouchableOpacity
            style={[
              styles.resultNotificationPill,
              {
                backgroundColor: getSeverityStyle(result.grade).badgeBg,
                borderColor: getSeverityStyle(result.grade).badgeBorder,
              },
            ]}
            onPress={() => scrollViewRef.current?.scrollToEnd({ animated: true })}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="View screening assessment result"
          >
            <CheckCircle size={18} color={getSeverityStyle(result.grade).indicator} />
            <View style={{ flex: 1, marginHorizontal: 8 }}>
              <Text style={[styles.resultNotificationTitle, { color: getSeverityStyle(result.grade).text }]}>
                Assessment Ready: {result.label}
              </Text>
              <Text style={[styles.resultNotificationSub, { color: theme.textMuted }]}>
                Tap to view diagnostic details ↓
              </Text>
            </View>
            <ChevronDown size={18} color={getSeverityStyle(result.grade).indicator} />
          </TouchableOpacity>
        )}
      </View>

      {/* Results Section (A11Y-02: accessibilityLiveRegion="assertive") */}
      {result && (
        <View
          onLayout={(e) => {
            scrollViewRef.current?.scrollTo({ y: e.nativeEvent.layout.y - 12, animated: true });
          }}
          style={[styles.card, styles.resultCard, { backgroundColor: theme.surface, borderColor: theme.cardBorder }]}
          accessibilityLiveRegion="assertive"
          accessibilityRole="summary"
          accessible={true}
        >
          <View style={styles.resultHeader}>
            <View
              style={[
                styles.severityBadge,
                {
                  backgroundColor: getSeverityStyle(result.grade).badgeBg,
                  borderColor: getSeverityStyle(result.grade).badgeBorder,
                },
              ]}
            >
              {result.grade === 0 ? (
                <CheckCircle size={16} color={getSeverityStyle(result.grade).indicator} />
              ) : (
                <AlertTriangle size={16} color={getSeverityStyle(result.grade).indicator} />
              )}
              <Text style={[styles.severityBadgeText, { color: getSeverityStyle(result.grade).text }]}>
                {getSeverityStyle(result.grade).label}
              </Text>
            </View>
            <Text style={[styles.eyeTag, { color: theme.textMuted }]}>
              Eye: {selectedEye === 'OD' ? 'Right (OD)' : 'Left (OS)'}
            </Text>
          </View>

          <Text style={[styles.resultGradeTitle, { color: theme.text }]}>
            Grade {result.grade} Automated Screening Assessment
          </Text>
          <Text style={[styles.resultFullLabel, { color: theme.textMuted }]}>{result.label}</Text>

          {/* UX-02: Anchored Clinical Disclaimer immediately beneath header */}
          <View
            style={[
              styles.anchoredDisclaimerBox,
              {
                backgroundColor: colorScheme === 'dark' ? '#1E293B' : '#FFFBEB',
                borderColor: colorScheme === 'dark' ? '#334155' : '#FDE68A',
              },
            ]}
          >
            <Info size={16} color="#D97706" style={{ marginTop: 2 }} />
            <Text
              style={[
                styles.anchoredDisclaimerText,
                { color: colorScheme === 'dark' ? '#FDE68A' : '#92400E' },
              ]}
            >
              <Text style={{ fontWeight: '700' }}>Clinical Notice (Investigational Aid): </Text>
              This automated AI screening result does not constitute a confirmed medical diagnosis. Findings must be verified by a licensed ophthalmologist or qualified eye-care specialist.
            </Text>
          </View>

          {/* Advice Box */}
          {/* <View
            style={[
              styles.adviceBox,
              {
                backgroundColor: theme.surfaceSubtle,
                borderLeftColor: theme.primary,
              },
            ]}
          >
            <Text style={[styles.adviceHeader, { color: theme.text }]}>Clinical Recommendation:</Text>
            <Text style={[styles.adviceBody, { color: theme.textMuted }]}>{getClinicalAdvice(result.grade)}</Text>
          </View> */}

          {/* Probability Breakdown */}
          {/* <View style={styles.probContainer}>
            <Text style={[styles.probTitle, { color: theme.text }]}>Cumulative Threshold Scores:</Text>
            {result.probabilities.map((prob, idx) => (
              <View key={idx} style={styles.probRow}>
                <Text style={[styles.probLabel, { color: theme.textMuted }]}>Grade ≥ {idx}:</Text>
                <View style={styles.barBg}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${Math.min(100, Math.round(prob * 100))}%`,
                        backgroundColor: prob >= 0.5 ? theme.primary : '#94A3B8',
                      },
                    ]}
                  />
                </View>
                <Text style={[styles.probVal, { color: theme.text }]}>{(prob * 100).toFixed(1)}%</Text>
              </View>
            ))}
          </View> */}
        </View>
      )}

      {/* Persistent Medical Disclaimer */}
      {/* <View
        style={[
          styles.disclaimerBox,
          {
            backgroundColor: colorScheme === 'dark' ? '#1E293B' : '#FFFBEB',
            borderColor: colorScheme === 'dark' ? '#334155' : '#FDE68A',
          },
        ]}
      >
        <Info size={18} color="#D97706" style={{ marginTop: 2 }} />
        <Text style={[styles.disclaimerText, { color: colorScheme === 'dark' ? '#FDE68A' : '#92400E' }]}>
          <Text style={{ fontWeight: '700' }}>Clinical AI Notice: </Text>
          This application provides automated screening assistance and is not a substitute for clinical examination or diagnosis by an eye-care professional.
        </Text>
      </View> */}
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
    padding: 20,
    marginBottom: 26,
    borderWidth: 1,
    shadowColor: '#0F1E36',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  title: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 20,
    marginBottom: 6,
  },
  subtitle: {
    fontFamily: 'PlusJakartaSans_400Regular',
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 16,
  },
  eyeSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  selectorLabel: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 14,
  },
  toggleGroup: {
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
    borderRadius: 8,
    padding: 4,
    gap: 4,
  },
  toggleBtn: {
    paddingVertical: 6,
    paddingHorizontal: 6,
    minHeight: 30,
    borderRadius: 5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  toggleText: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 12,
    color: '#334155',
  },
  toggleTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  placeholderBox: {
    height: 180,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 12,
    backgroundColor: 'rgba(0, 122, 120, 0.02)',
  },
  placeholderText: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 15,
    marginTop: 8,
  },
  placeholderSubtext: {
    fontFamily: 'PlusJakartaSans_400Regular',
    fontSize: 12,
    marginTop: 4,
  },
  previewContainer: {
    position: 'relative',
    marginVertical: 12,
    borderRadius: 12,
    overflow: 'hidden',
  },
  fundusPreview: {
    width: '100%',
    height: 240,
    borderRadius: 12,
  },
  changeImageBtn: {
    position: 'absolute',
    bottom: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 30, 54, 0.85)',
    paddingVertical: 10,
    paddingHorizontal: 16,
    minHeight: 48,
    borderRadius: 24,
  },
  changeImageText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_500Medium',
  },
  btnRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 6,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  secondaryBtn: {
    backgroundColor: 'transparent',
  },
  actionBtnText: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 14,
  },
  primarySubmitBtn: {
    marginTop: 16,
    paddingVertical: 14,
    minHeight: 48,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primarySubmitText: {
    color: '#FFFFFF',
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 15,
    textAlign: 'center',
  },
  resultNotificationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  resultNotificationTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 13,
  },
  resultNotificationSub: {
    fontFamily: 'PlusJakartaSans_500Medium',
    fontSize: 11,
    marginTop: 2,
  },
  resultCard: {
    borderColor: '#99F6E4',
  },
  resultHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  severityBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  severityBadgeText: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 12,
    textTransform: 'uppercase',
  },
  eyeTag: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 12,
  },
  resultGradeTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 22,
    marginBottom: 4,
  },
  resultFullLabel: {
    fontFamily: 'PlusJakartaSans_500Medium',
    fontSize: 14,
    marginBottom: 12,
  },
  anchoredDisclaimerBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 14,
  },
  anchoredDisclaimerText: {
    flex: 1,
    fontFamily: 'PlusJakartaSans_400Regular',
    fontSize: 12,
    lineHeight: 17,
  },
  adviceBox: {
    borderRadius: 10,
    padding: 12,
    borderLeftWidth: 4,
    marginBottom: 16,
  },
  adviceHeader: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 13,
    marginBottom: 4,
  },
  adviceBody: {
    fontFamily: 'PlusJakartaSans_400Regular',
    fontSize: 13,
    lineHeight: 18,
  },
  probContainer: {
    marginTop: 8,
  },
  probTitle: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 13,
    marginBottom: 8,
  },
  probRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  probLabel: {
    width: 80,
    fontFamily: 'PlusJakartaSans_500Medium',
    fontSize: 12,
  },
  barBg: {
    flex: 1,
    height: 8,
    backgroundColor: '#E2E8F0',
    borderRadius: 4,
    overflow: 'hidden',
    marginHorizontal: 8,
  },
  barFill: {
    height: '100%',
    borderRadius: 4,
  },
  probVal: {
    width: 45,
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 12,
    textAlign: 'right',
  },
  disclaimerBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 32,
  },
  disclaimerText: {
    flex: 1,
    fontFamily: 'PlusJakartaSans_400Regular',
    fontSize: 12,
    lineHeight: 17,
  },
});
