import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
  StyleSheet,
  TextInput,
  Image,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import SignatureCanvas, { type SignatureViewRef } from 'react-native-signature-canvas';
import * as ImagePicker from 'expo-image-picker';
import { submitFieldReport, type MobileService } from '../api/client';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList, 'FieldCompletion'>;
type Route = RouteProp<RootStackParamList, 'FieldCompletion'>;

type ConsumableEntry = {
  id: number;
  name: string;
  plannedQty: number;
  actualQty: number;
};

type EquipmentEntry = {
  id: number;
  name: string;
  plannedQty: number;
  actualQty: number;
};

type Photo = {
  dataUrl: string;
  comment: string;
  timestamp: string;
};

const STEPS = ['Consumables', 'Equipment', 'Photos', 'Team Signature', 'Client Signature', 'Review'];

export default function FieldCompletionScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { service, occurrenceDate, startedAt } = route.params;
  const insets = useSafeAreaInsets();

  const [step, setStep] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const initialConsumables: ConsumableEntry[] = service.consumables.map(c => ({
    id: c.id,
    name: c.name,
    plannedQty: c.plannedQty,
    actualQty: c.plannedQty,
  }));
  const initialEquipment: EquipmentEntry[] = service.equipment.map(item => ({
    id: item.id,
    name: item.name,
    plannedQty: item.quantity,
    actualQty: item.quantity,
  }));

  const [consumables, setConsumables] = useState<ConsumableEntry[]>(initialConsumables);
  const [equipment, setEquipment] = useState<EquipmentEntry[]>(initialEquipment);
  const [teamMemberName, setTeamMemberName] = useState('');
  const [teamSignature, setTeamSignature] = useState<string>('');
  const [clientSignerName, setClientSignerName] = useState('');
  const [clientSignature, setClientSignature] = useState<string>('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [notes, setNotes] = useState('');
  const [needsFollowUp, setNeedsFollowUp] = useState(false);
  const [newPhotoComment, setNewPhotoComment] = useState('');
  const [signatureScrollEnabled, setSignatureScrollEnabled] = useState(true);
  const [notesFocused, setNotesFocused] = useState(false);

  const teamSigRef = useRef<SignatureViewRef>(null);
  const clientSigRef = useRef<SignatureViewRef>(null);
  const contentScrollRef = useRef<ScrollView>(null);

  function updateActualConsumableQty(id: number, value: string) {
    const qty = parseInt(value) || 0;
    setConsumables(prev =>
      prev.map(c => (c.id === id ? { ...c, actualQty: Math.max(0, qty) } : c))
    );
  }

  function updateActualEquipmentQty(id: number, value: string) {
    const qty = parseInt(value) || 0;
    setEquipment(prev =>
      prev.map(item => (item.id === id ? { ...item, actualQty: Math.max(0, qty) } : item))
    );
  }

  function hasAdjustments() {
    return (
      consumables.some(c => c.actualQty !== c.plannedQty) ||
      equipment.some(item => item.actualQty !== item.plannedQty)
    );
  }

  async function addPhotoAsset(asset: ImagePicker.ImagePickerAsset) {
    const base64 = asset.base64 ?? null;
    if (!base64) {
      Alert.alert('Error', 'Photo data was empty. Please try again.');
      return;
    }
    const dataUrl = `data:image/jpeg;base64,${base64}`;
    setPhotos(prev => [
      ...prev,
      { dataUrl, comment: newPhotoComment.trim(), timestamp: new Date().toISOString() },
    ]);
    setNewPhotoComment('');
  }

  async function launchCamera() {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission required', 'Camera access is needed to take photos.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ base64: true, quality: 0.6 });
    if (!result.canceled && result.assets?.[0]) {
      await addPhotoAsset(result.assets[0]);
    }
  }

  async function launchGallery() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission required', 'Gallery access is needed to select photos.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      base64: true,
      quality: 0.6,
    });
    if (!result.canceled && result.assets?.[0]) {
      await addPhotoAsset(result.assets[0]);
    }
  }

  function pickPhoto() {
    if (photos.length >= 10) {
      Alert.alert('Limit reached', 'Maximum 10 photos allowed.');
      return;
    }
    Alert.alert(
      'Add Photo',
      'Choose a source',
      [
        { text: 'Camera', onPress: () => setTimeout(launchCamera, 400) },
        { text: 'Gallery', onPress: () => setTimeout(launchGallery, 400) },
        { text: 'Cancel', style: 'cancel' },
      ],
      { cancelable: true }
    );
  }

  function removePhoto(index: number) {
    setPhotos(prev => prev.filter((_, i) => i !== index));
  }

  async function handleSubmit() {
    const finishedAt = new Date().toISOString();
    setIsSubmitting(true);
    try {
      const cleanDate = occurrenceDate && occurrenceDate.length >= 10
        ? occurrenceDate.substring(0, 10)
        : new Date().toISOString().substring(0, 10);
      const payload = {
        serviceId: service.id,
        completionDate: cleanDate,
        startedAt,
        finishedAt,
        actualConsumables: consumables,
        actualEquipment: equipment,
        teamMemberName: teamMemberName.trim(),
        teamSignature: teamSignature || undefined,
        clientSignerName: clientSignerName.trim(),
        clientSignature: clientSignature || undefined,
        photos,
        hasAdjustments: hasAdjustments(),
        needsFollowUp,
        notes: notes.trim() || undefined,
      };
      await submitFieldReport(payload);
      navigation.replace('Success', {
        serviceId: service.id,
        clientName: service.client.name,
      });
    } catch (err: unknown) {
      const apiError = err as {
        code?: string;
        response?: { status?: number; data?: { message?: string } };
      };
      const msg = apiError.response?.status === 413
        ? 'This report is too large to upload. Remove one or more photos and try again.'
        : apiError.code === 'ECONNABORTED'
          ? 'The report upload timed out. Check your connection and try again.'
          : apiError.response?.data?.message || 'Failed to submit. Please try again.';
      Alert.alert('Submission Failed', msg);
    } finally {
      setIsSubmitting(false);
    }
  }

  function goNext() {
    if (step === 3 && !teamMemberName.trim()) {
      Alert.alert('Name required', 'Enter the staff member name before continuing.');
      return;
    }
    if (step === 4 && !clientSignerName.trim()) {
      Alert.alert('Name required', 'Enter the client representative name before continuing.');
      return;
    }
    if (step < STEPS.length - 1) setStep(s => s + 1);
  }

  function goBack() {
    if (step > 0) setStep(s => s - 1);
  }

  // The service detail page is Step 1 in the field workflow.
  const journeyStepNumber = step + 2;
  const journeyStepCount = STEPS.length + 1;
  const progressPct = Math.round((journeyStepNumber / journeyStepCount) * 100);

  return (
    <View style={styles.container}>
      <View style={styles.progressBar}>
        <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
      </View>
      <View style={styles.stepIndicator}>
        <Text style={styles.stepText}>Step {journeyStepNumber} of {journeyStepCount}: {STEPS[step]}</Text>
      </View>

      <KeyboardAvoidingView
        style={styles.content}
        enabled={step === STEPS.length - 1}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          ref={contentScrollRef}
          style={styles.content}
          contentContainerStyle={[
            styles.contentContainer,
            step === STEPS.length - 1 && notesFocused && styles.reviewKeyboardContentContainer,
          ]}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={signatureScrollEnabled}
        >
        {step === 0 && (
          <ConsumablesStep consumables={consumables} onUpdate={updateActualConsumableQty} />
        )}
        {step === 1 && (
          <EquipmentStep equipment={equipment} onUpdate={updateActualEquipmentQty} />
        )}
        {step === 2 && (
          <PhotoStep
            photos={photos}
            commentValue={newPhotoComment}
            onCommentChange={setNewPhotoComment}
            onPickPhoto={pickPhoto}
            onRemovePhoto={removePhoto}
          />
        )}
        {step === 3 && (
          <SignatureStep
            title="Team Member Signature"
            nameLabel="Staff member name"
            namePlaceholder="Enter the staff member's full name"
            signerName={teamMemberName}
            onSignerNameChange={setTeamMemberName}
            sigRef={teamSigRef}
            currentSig={teamSignature}
            onSign={setTeamSignature}
            onSignatureBegin={() => setSignatureScrollEnabled(false)}
            onSignatureEnd={() => setSignatureScrollEnabled(true)}
            onClear={() => {
              teamSigRef.current?.clearSignature();
              setTeamSignature('');
            }}
          />
        )}
        {step === 4 && (
          <SignatureStep
            title="Client Signature"
            nameLabel="Client representative name"
            namePlaceholder="Enter the name of the person signing for the client"
            signerName={clientSignerName}
            onSignerNameChange={setClientSignerName}
            sigRef={clientSigRef}
            currentSig={clientSignature}
            onSign={setClientSignature}
            onSignatureBegin={() => setSignatureScrollEnabled(false)}
            onSignatureEnd={() => setSignatureScrollEnabled(true)}
            onClear={() => {
              clientSigRef.current?.clearSignature();
              setClientSignature('');
            }}
          />
        )}
        {step === 5 && (
          <ReviewStep
            service={service}
            occurrenceDate={occurrenceDate}
            consumables={consumables}
            equipment={equipment}
            hasTeamSig={!!teamSignature}
            teamMemberName={teamMemberName}
            hasClientSig={!!clientSignature}
            clientSignerName={clientSignerName}
            photoCount={photos.length}
            notes={notes}
            onNotesChange={setNotes}
            onNotesFocus={() => {
              setNotesFocused(true);
              setTimeout(() => contentScrollRef.current?.scrollToEnd({ animated: true }), 100);
            }}
            onNotesBlur={() => setNotesFocused(false)}
            needsFollowUp={needsFollowUp}
            onNeedsFollowUpChange={setNeedsFollowUp}
          />
        )}
        </ScrollView>
      </KeyboardAvoidingView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 24) + 8 }]}>
        {step > 0 && (
          <TouchableOpacity style={styles.backBtn} onPress={goBack} disabled={isSubmitting}>
            <Text style={styles.backBtnText}>Back</Text>
          </TouchableOpacity>
        )}
        {step < STEPS.length - 1 ? (
          <TouchableOpacity style={styles.nextBtn} onPress={goNext}>
            <Text style={styles.nextBtnText}>Next</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.submitBtn, isSubmitting && styles.disabledOpacity]}
            onPress={handleSubmit}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.submitBtnText}>Submit Report</Text>
            )}
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

function ConsumablesStep({
  consumables,
  onUpdate,
}: {
  consumables: ConsumableEntry[];
  onUpdate: (id: number, val: string) => void;
}) {
  if (consumables.length === 0) {
    return (
      <View style={styles.emptyBox}>
        <Text style={styles.emptyText}>No consumables assigned to this service.</Text>
        <Text style={styles.emptySubText}>Tap Next to continue.</Text>
      </View>
    );
  }
  return (
    <View style={styles.padded}>
      <Text style={styles.sectionHeader}>Adjust Consumable Quantities</Text>
      <Text style={styles.hint}>Change actual quantities used. Differences will be highlighted.</Text>
      {consumables.map(c => {
        const isDiff = c.actualQty !== c.plannedQty;
        return (
          <View key={c.id} style={[styles.consumableRow, isDiff && styles.consumableRowDiff]}>
            <View style={styles.flex1}>
              <Text style={styles.consumableName}>{c.name}</Text>
              <Text style={styles.consumablePlanned}>Planned: {c.plannedQty}</Text>
            </View>
            <View style={styles.qtyInputWrapper}>
              <TextInput
                style={[styles.qtyInput, isDiff && styles.qtyInputDiff]}
                value={String(c.actualQty)}
                onChangeText={val => onUpdate(c.id, val)}
                keyboardType="numeric"
              />
              {isDiff && (
                <Text style={styles.diffLabel}>
                  {c.actualQty > c.plannedQty ? '+' : ''}{c.actualQty - c.plannedQty}
                </Text>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function EquipmentStep({
  equipment,
  onUpdate,
}: {
  equipment: EquipmentEntry[];
  onUpdate: (id: number, val: string) => void;
}) {
  if (equipment.length === 0) {
    return (
      <View style={styles.emptyBox}>
        <Text style={styles.emptyText}>No equipment assigned to this service.</Text>
        <Text style={styles.emptySubText}>Tap Next to continue.</Text>
      </View>
    );
  }
  return (
    <View style={styles.padded}>
      <Text style={styles.sectionHeader}>Adjust Equipment Quantities</Text>
      <Text style={styles.hint}>Change actual quantities serviced. Differences will be highlighted.</Text>
      {equipment.map(item => {
        const isDiff = item.actualQty !== item.plannedQty;
        return (
          <View key={item.id} style={[styles.consumableRow, isDiff && styles.consumableRowDiff]}>
            <View style={styles.flex1}>
              <Text style={styles.consumableName}>{item.name}</Text>
              <Text style={styles.consumablePlanned}>Planned: {item.plannedQty}</Text>
            </View>
            <View style={styles.qtyInputWrapper}>
              <View style={styles.qtyControls}>
                <TouchableOpacity
                  style={[styles.qtyButton, item.actualQty === 0 && styles.qtyButtonDisabled]}
                  onPress={() => onUpdate(item.id, String(Math.max(0, item.actualQty - 1)))}
                  disabled={item.actualQty === 0}
                  accessibilityRole="button"
                  accessibilityLabel={`Decrease ${item.name} quantity`}
                >
                  <Text style={styles.qtyButtonText}>−</Text>
                </TouchableOpacity>
                <TextInput
                  style={[styles.qtyInput, isDiff && styles.qtyInputDiff]}
                  value={String(item.actualQty)}
                  onChangeText={val => onUpdate(item.id, val)}
                  keyboardType="numeric"
                  selectTextOnFocus
                  accessibilityLabel={`${item.name} actual quantity`}
                />
                <TouchableOpacity
                  style={styles.qtyButton}
                  onPress={() => onUpdate(item.id, String(item.actualQty + 1))}
                  accessibilityRole="button"
                  accessibilityLabel={`Increase ${item.name} quantity`}
                >
                  <Text style={styles.qtyButtonText}>+</Text>
                </TouchableOpacity>
              </View>
              {isDiff && (
                <Text style={styles.diffLabel}>
                  {item.actualQty > item.plannedQty ? '+' : ''}{item.actualQty - item.plannedQty}
                </Text>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function SignatureStep({
  title,
  nameLabel,
  namePlaceholder,
  signerName,
  onSignerNameChange,
  sigRef,
  currentSig,
  onSign,
  onSignatureBegin,
  onSignatureEnd,
  onClear,
}: {
  title: string;
  nameLabel: string;
  namePlaceholder: string;
  signerName: string;
  onSignerNameChange: (name: string) => void;
  sigRef: React.RefObject<SignatureViewRef>;
  currentSig: string;
  onSign: (sig: string) => void;
  onSignatureBegin: () => void;
  onSignatureEnd: () => void;
  onClear: () => void;
}) {
  return (
    <View style={styles.padded}>
      <Text style={styles.sectionHeader}>{title}</Text>
      <Text style={styles.hint}>Enter the name, then sign in the box below using your finger.</Text>
      <TextInput
        style={styles.nameInput}
        placeholder={namePlaceholder}
        placeholderTextColor="#9ca3af"
        value={signerName}
        onChangeText={onSignerNameChange}
        autoCapitalize="words"
        maxLength={150}
        returnKeyType="done"
      />
      <Text style={styles.inputHint}>{nameLabel} is required</Text>
      <View style={styles.signatureBox}>
        <SignatureCanvas
          ref={sigRef}
          onOK={onSign}
          onEmpty={() => onSign('')}
          onBegin={() => {
            onSignatureBegin();
            if (currentSig) onSign('');
          }}
          onEnd={onSignatureEnd}
          descriptionText=""
          webStyle={`
            .m-signature-pad { box-shadow: none; border: none; }
            .m-signature-pad--body { border: none; }
            .m-signature-pad--footer { display: none; }
          `}
          style={styles.flex1}
        />
      </View>

      <View style={styles.sigButtonRow}>
        <TouchableOpacity
          style={styles.sigClearBtn}
          onPress={() => {
            sigRef.current?.clearSignature();
            onClear();
          }}
        >
          <Text style={styles.sigClearBtnText}>Clear</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.sigSaveBtn, currentSig && styles.sigSaveBtnSaved]}
          onPress={() => sigRef.current?.readSignature()}
        >
          <Text style={styles.sigSaveBtnText}>Save Signature</Text>
        </TouchableOpacity>
      </View>

      {currentSig ? (
        <View style={styles.sigPreview}>
          <Text style={styles.sigSaved}>✓ Signature saved</Text>
        </View>
      ) : null}
    </View>
  );
}

function PhotoStep({
  photos,
  commentValue,
  onCommentChange,
  onPickPhoto,
  onRemovePhoto,
}: {
  photos: Photo[];
  commentValue: string;
  onCommentChange: (v: string) => void;
  onPickPhoto: () => void;
  onRemovePhoto: (i: number) => void;
}) {
  const rows: Photo[][] = [];
  for (let i = 0; i < photos.length; i += 2) {
    rows.push(photos.slice(i, i + 2));
  }

  return (
    <View style={styles.padded}>
      <Text style={styles.sectionHeader}>Site Photos</Text>
      <Text style={styles.hint}>Add a comment (optional), then add a photo from camera or gallery. Max 10 photos.</Text>

      <TextInput
        style={styles.commentInput}
        placeholder="Photo comment (optional)..."
        placeholderTextColor="#9ca3af"
        value={commentValue}
        onChangeText={onCommentChange}
        multiline
      />
      <TouchableOpacity
        style={[styles.cameraBtn, photos.length >= 10 && styles.disabledOpacity]}
        onPress={onPickPhoto}
        disabled={photos.length >= 10}
      >
        <Text style={styles.cameraBtnText}>Add Photo ({photos.length}/10)</Text>
      </TouchableOpacity>

      {rows.map((row, rowIdx) => (
        <View key={rowIdx} style={styles.photoRow}>
          {row.map((p, colIdx) => {
            const idx = rowIdx * 2 + colIdx;
            return (
              <View key={idx} style={styles.photoGridCell}>
                <Image source={{ uri: p.dataUrl }} style={styles.gridThumbnail} resizeMode="cover" />
                <TouchableOpacity
                  onPress={() => onRemovePhoto(idx)}
                  style={styles.gridRemoveBtn}
                >
                  <Text style={styles.gridRemoveBtnText}>✕</Text>
                </TouchableOpacity>
                {p.comment ? (
                  <Text style={styles.gridComment} numberOfLines={2}>{p.comment}</Text>
                ) : null}
                <Text style={styles.gridTime}>
                  {new Date(p.timestamp).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}
                </Text>
              </View>
            );
          })}
          {row.length === 1 && <View style={styles.photoGridCell} />}
        </View>
      ))}
    </View>
  );
}

function ReviewStep({
  service,
  occurrenceDate,
  consumables,
  equipment,
  hasTeamSig,
  teamMemberName,
  hasClientSig,
  clientSignerName,
  photoCount,
  notes,
  onNotesChange,
  onNotesFocus,
  onNotesBlur,
  needsFollowUp,
  onNeedsFollowUpChange,
}: {
  service: MobileService;
  occurrenceDate: string;
  consumables: ConsumableEntry[];
  equipment: EquipmentEntry[];
  hasTeamSig: boolean;
  teamMemberName: string;
  hasClientSig: boolean;
  clientSignerName: string;
  photoCount: number;
  notes: string;
  onNotesChange: (v: string) => void;
  onNotesFocus: () => void;
  onNotesBlur: () => void;
  needsFollowUp: boolean;
  onNeedsFollowUpChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.padded}>
      <Text style={styles.sectionHeader}>Review & Submit</Text>

      <View style={styles.reviewCard}>
        <Text style={styles.reviewLabel}>Client</Text>
        <Text style={styles.reviewValue}>{service.client.name}</Text>
        <Text style={styles.reviewLabel}>Service Date</Text>
        <Text style={styles.reviewValue}>{
          (() => {
            const raw = occurrenceDate || '';
            const d = new Date(raw.length === 10 ? raw + 'T00:00:00' : raw);
            return isNaN(d.getTime())
              ? raw
              : d.toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
          })()
        }</Text>
        <Text style={styles.reviewLabel}>Team Signature</Text>
        <Text style={styles.reviewValue}>{teamMemberName || 'Missing name'}</Text>
        <Text style={[styles.reviewValue, { color: hasTeamSig ? '#059669' : '#ef4444' }]}>
          {hasTeamSig ? 'Captured' : 'Missing'}
        </Text>
        <Text style={styles.reviewLabel}>Client Signature</Text>
        <Text style={styles.reviewValue}>{clientSignerName || 'Missing name'}</Text>
        <Text style={[styles.reviewValue, { color: hasClientSig ? '#059669' : '#d97706' }]}>
          {hasClientSig ? 'Captured' : 'Not provided'}
        </Text>
        <Text style={styles.reviewLabel}>Photos</Text>
        <Text style={styles.reviewValue}>{photoCount} photo{photoCount !== 1 ? 's' : ''}</Text>
      </View>

      {consumables.some(c => c.actualQty !== c.plannedQty) && (
        <View style={styles.adjustmentsCard}>
          <Text style={styles.adjustmentsLabel}>Consumable Adjustments</Text>
          {consumables
            .filter(c => c.actualQty !== c.plannedQty)
            .map(c => (
              <Text key={c.id} style={styles.reviewValue}>
                {c.name}: {c.plannedQty} → {c.actualQty}
              </Text>
            ))}
        </View>
      )}

      {equipment.some(item => item.actualQty !== item.plannedQty) && (
        <View style={styles.adjustmentsCard}>
          <Text style={styles.adjustmentsLabel}>Equipment Adjustments</Text>
          {equipment
            .filter(item => item.actualQty !== item.plannedQty)
            .map(item => (
              <Text key={item.id} style={styles.reviewValue}>
                {item.name}: {item.plannedQty} → {item.actualQty}
              </Text>
            ))}
        </View>
      )}

      <TouchableOpacity
        style={[styles.followUpToggle, needsFollowUp && styles.followUpToggleActive]}
        onPress={() => onNeedsFollowUpChange(!needsFollowUp)}
        activeOpacity={0.7}
      >
        <View style={styles.followUpCheckbox}>
          {needsFollowUp && <Text style={styles.followUpCheckmark}>✓</Text>}
        </View>
        <View style={styles.followUpTextBlock}>
          <Text style={[styles.followUpLabel, needsFollowUp && styles.followUpLabelActive]}>
            Needs follow-up visit
          </Text>
          <Text style={styles.followUpHint}>Flag this visit so the manager can schedule a follow-up</Text>
        </View>
      </TouchableOpacity>

      <Text style={[styles.sectionHeader, styles.notesHeader]}>Notes (optional)</Text>
      <TextInput
        style={styles.notesInput}
        placeholder="Any additional notes for this service..."
        placeholderTextColor="#9ca3af"
        value={notes}
        onChangeText={onNotesChange}
        onFocus={onNotesFocus}
        onBlur={onNotesBlur}
        multiline
        numberOfLines={4}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f3f4f6' },
  progressBar: { height: 4, backgroundColor: '#e5e7eb' },
  progressFill: { height: 4, backgroundColor: '#1e40af' },
  stepIndicator: {
    backgroundColor: '#fff',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  stepText: { color: '#6b7280', fontSize: 13, fontWeight: '600' },
  content: { flex: 1 },
  contentContainer: { paddingBottom: 24 },
  reviewKeyboardContentContainer: { paddingBottom: 260 },
  padded: { padding: 16 },
  flex1: { flex: 1 },
  footer: {
    flexDirection: 'row',
    paddingTop: 16,
    paddingHorizontal: 16,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e5e7eb',
    gap: 12,
  },
  backBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    padding: 14,
    alignItems: 'center',
  },
  backBtnText: { color: '#374151', fontWeight: '600' },
  nextBtn: {
    flex: 2,
    backgroundColor: '#1e40af',
    borderRadius: 10,
    padding: 14,
    alignItems: 'center',
  },
  nextBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  submitBtn: {
    flex: 2,
    backgroundColor: '#059669',
    borderRadius: 10,
    padding: 14,
    alignItems: 'center',
  },
  submitBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  disabledOpacity: { opacity: 0.6 },
  sectionHeader: { fontSize: 16, fontWeight: '700', color: '#111827', marginBottom: 6 },
  hint: { color: '#6b7280', fontSize: 13, marginBottom: 16 },
  nameInput: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    padding: 13,
    fontSize: 15,
    color: '#111827',
    backgroundColor: '#fff',
  },
  inputHint: { color: '#6b7280', fontSize: 12, marginTop: 5, marginBottom: 12 },
  emptyBox: { padding: 40, alignItems: 'center' },
  emptyText: { color: '#374151', fontSize: 15, textAlign: 'center' },
  emptySubText: { color: '#9ca3af', fontSize: 13, marginTop: 8 },
  consumableRow: {
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  consumableRowDiff: {
    borderColor: '#f59e0b',
    backgroundColor: '#fffbeb',
  },
  consumableName: { fontWeight: '600', color: '#111827', fontSize: 14 },
  consumablePlanned: { color: '#6b7280', fontSize: 12, marginTop: 2 },
  qtyInputWrapper: { alignItems: 'flex-end' },
  qtyControls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qtyButton: {
    width: 40,
    height: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1e40af',
  },
  qtyButtonDisabled: { backgroundColor: '#cbd5e1' },
  qtyButtonText: { color: '#fff', fontSize: 24, fontWeight: '700', lineHeight: 26 },
  qtyInput: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 8,
    padding: 8,
    width: 60,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
    backgroundColor: '#f9fafb',
  },
  qtyInputDiff: { borderColor: '#f59e0b', backgroundColor: '#fef9c3', color: '#92400e' },
  diffLabel: { color: '#d97706', fontSize: 12, fontWeight: '700', marginTop: 4 },
  signatureBox: {
    height: 280,
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#fff',
  },
  sigButtonRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  sigClearBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    padding: 13,
    alignItems: 'center',
  },
  sigClearBtnText: { color: '#374151', fontWeight: '600', fontSize: 14 },
  sigSaveBtn: {
    flex: 2,
    backgroundColor: '#1e40af',
    borderRadius: 10,
    padding: 13,
    alignItems: 'center',
  },
  sigSaveBtnSaved: { backgroundColor: '#059669' },
  sigSaveBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  sigPreview: {
    marginTop: 10,
    alignItems: 'center',
  },
  sigSaved: { color: '#059669', fontWeight: '700', fontSize: 14 },
  clearLink: { color: '#ef4444', fontSize: 13 },
  commentInput: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    padding: 12,
    fontSize: 14,
    color: '#111827',
    backgroundColor: '#fff',
    minHeight: 60,
    marginBottom: 10,
  },
  cameraBtn: {
    backgroundColor: '#1e40af',
    borderRadius: 10,
    padding: 14,
    alignItems: 'center',
    marginBottom: 16,
  },
  cameraBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  photoRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  photoGridCell: {
    flex: 1,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    position: 'relative',
  },
  gridThumbnail: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 8,
  },
  gridRemoveBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 12,
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridRemoveBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  gridComment: {
    color: '#374151',
    fontSize: 11,
    paddingHorizontal: 6,
    paddingTop: 4,
  },
  gridTime: {
    color: '#9ca3af',
    fontSize: 10,
    paddingHorizontal: 6,
    paddingBottom: 6,
  },
  reviewCard: {
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  adjustmentsCard: {
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderLeftColor: '#f59e0b',
    borderLeftWidth: 4,
  },
  adjustmentsLabel: {
    color: '#b45309',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 8,
    textTransform: 'uppercase',
  },
  reviewLabel: {
    color: '#6b7280',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 8,
    textTransform: 'uppercase',
  },
  reviewValue: { color: '#111827', fontSize: 14, marginTop: 2 },
  followUpToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 14,
    marginBottom: 16,
    borderWidth: 2,
    borderColor: '#e5e7eb',
    gap: 12,
  },
  followUpToggleActive: {
    borderColor: '#2563eb',
    backgroundColor: '#eff6ff',
  },
  followUpCheckbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#2563eb',
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  followUpCheckmark: {
    color: '#2563eb',
    fontSize: 14,
    fontWeight: '700',
  },
  followUpTextBlock: { flex: 1 },
  followUpLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#374151',
  },
  followUpLabelActive: { color: '#1d4ed8' },
  followUpHint: {
    fontSize: 12,
    color: '#6b7280',
    marginTop: 2,
  },
  notesHeader: { marginTop: 16 },
  notesInput: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    padding: 12,
    fontSize: 14,
    color: '#111827',
    backgroundColor: '#fff',
    minHeight: 100,
    textAlignVertical: 'top',
  },
});
