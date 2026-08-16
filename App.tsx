import { useState, useRef, useEffect } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, TextInput, KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator, Image } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from './supabase';

// Stand-in for auth.uid() until real phone auth is wired up.
const TEMP_LANDLORD_ID = 'e6f5d2dc-7619-42a6-abe6-bcc65493b38d';

type Screen = 'splash' | 'roleSelect' | 'signUp' | 'otp' | 'landlordDashboard' | 'tenantDashboard' | 'payment' | 'addProperty';
type Role = 'landlord' | 'tenant' | null;

type Property = { id: number | string; name: string; location: string; photo_url: string | null };
type Room = { id: number | string; property_id: number | string; room_number: string; rent_amount: number; is_occupied: boolean };
type TenantRoom = Room & { properties: { name: string; location: string; photo_url: string | null } | null };

export default function App() {
  const [screen, setScreen] = useState<Screen>('splash');
  const [role, setRole] = useState<Role>(null);
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const inputs = useRef<Array<TextInput | null>>([]);

  const [properties, setProperties] = useState<Property[]>([]);
  const [landlordRooms, setLandlordRooms] = useState<Room[]>([]);
  const [landlordLoading, setLandlordLoading] = useState(true);

  const [tenantRooms, setTenantRooms] = useState<TenantRoom[]>([]);
  const [tenantLoading, setTenantLoading] = useState(true);

  const [newPropertyName, setNewPropertyName] = useState('');
  const [newPropertyLocation, setNewPropertyLocation] = useState('');
  const [newPropertyRoomCount, setNewPropertyRoomCount] = useState('');
  const [newPropertyRent, setNewPropertyRent] = useState('');
  const [newPropertyPhotoUri, setNewPropertyPhotoUri] = useState('');
  const [newPropertyPhotoUrl, setNewPropertyPhotoUrl] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [addPropertySaving, setAddPropertySaving] = useState(false);
  const [addPropertyError, setAddPropertyError] = useState('');

  setTimeout(() => {
    if (screen === 'splash') setScreen('roleSelect');
  }, 2500);

  useEffect(() => {
    if (screen !== 'landlordDashboard') return;
    let cancelled = false;
    setLandlordLoading(true);
    (async () => {
      const { data: propsData, error: propsError } = await supabase
        .from('properties')
        .select('*')
        .eq('landlord_id', TEMP_LANDLORD_ID);
      if (cancelled) return;
      if (propsError) console.error(propsError);
      const properties = propsData ?? [];
      setProperties(properties);

      if (properties.length === 0) {
        setLandlordRooms([]);
        setLandlordLoading(false);
        return;
      }

      const { data: roomsData, error: roomsError } = await supabase
        .from('rooms')
        .select('*')
        .in('property_id', properties.map(p => p.id));
      if (cancelled) return;
      if (roomsError) console.error(roomsError);
      setLandlordRooms(roomsData ?? []);
      setLandlordLoading(false);
    })();
    return () => { cancelled = true; };
  }, [screen]);

  useEffect(() => {
    if (screen !== 'tenantDashboard') return;
    let cancelled = false;
    setTenantLoading(true);
    (async () => {
      const { data, error } = await supabase.from('rooms').select('*, properties(name, location, photo_url)');
      if (cancelled) return;
      if (error) console.error(error);
      setTenantRooms((data as unknown as TenantRoom[]) ?? []);
      setTenantLoading(false);
    })();
    return () => { cancelled = true; };
  }, [screen]);

  const handlePickPhoto = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setAddPropertyError('Photo library permission is required to add a photo.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (result.canceled) return;

    const uri = result.assets[0].uri;
    setNewPropertyPhotoUri(uri);
    setAddPropertyError('');
    setPhotoUploading(true);
    try {
      const response = await fetch(uri);
      const blob = await response.blob();
      const mimeToExt: Record<string, string> = { 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/jpeg': 'jpg' };
      const fileExt = mimeToExt[blob.type] ?? 'jpg';
      const fileName = `${Date.now()}.${fileExt}`;
      const { error: uploadError } = await supabase.storage
        .from('property-photos')
        .upload(fileName, blob, { contentType: blob.type || 'image/jpeg' });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from('property-photos').getPublicUrl(fileName);
      setNewPropertyPhotoUrl(urlData.publicUrl);
    } catch (err) {
      setAddPropertyError(err instanceof Error ? err.message : 'Failed to upload photo');
      setNewPropertyPhotoUri('');
    } finally {
      setPhotoUploading(false);
    }
  };

  const handleAddProperty = async () => {
    setAddPropertyError('');
    setAddPropertySaving(true);
    const { data: propertyData, error: propError } = await supabase
      .from('properties')
      .insert({
        name: newPropertyName.trim(),
        location: newPropertyLocation.trim(),
        landlord_id: TEMP_LANDLORD_ID,
        photo_url: newPropertyPhotoUrl || null,
      })
      .select()
      .single();
    if (propError || !propertyData) {
      setAddPropertySaving(false);
      setAddPropertyError(propError?.message ?? 'Failed to create property');
      return;
    }

    const roomCount = parseInt(newPropertyRoomCount, 10);
    const rentAmount = parseFloat(newPropertyRent);
    const roomsToInsert = Array.from({ length: roomCount }, (_, i) => ({
      property_id: propertyData.id,
      room_number: String(i + 1),
      rent_amount: rentAmount,
      is_occupied: false,
    }));
    const { error: roomsError } = await supabase.from('rooms').insert(roomsToInsert);
    setAddPropertySaving(false);
    if (roomsError) {
      setAddPropertyError(`Property saved, but adding rooms failed: ${roomsError.message}`);
      return;
    }

    setNewPropertyName('');
    setNewPropertyLocation('');
    setNewPropertyRoomCount('');
    setNewPropertyRent('');
    setNewPropertyPhotoUri('');
    setNewPropertyPhotoUrl('');
    setScreen('landlordDashboard');
  };

  const handleOtpChange = (value: string, index: number) => {
    const newOtp = [...otp];
    newOtp[index] = value;
    setOtp(newOtp);
    if (value && index < 5) inputs.current[index + 1]?.focus();
  };

  if (screen === 'splash') {
    return (
      <View style={s.container}>
        <Text style={s.title}>Casapay</Text>
        <Text style={s.subtitle}>Rent payments, simplified.</Text>
      </View>
    );
  }

  if (screen === 'roleSelect') {
    return (
      <View style={s.container}>
        <Text style={s.heading}>Welcome to Casapay</Text>
        <Text style={s.subtitle}>How will you be using the app?</Text>
        <TouchableOpacity style={s.cardLandlord} onPress={() => { setRole('landlord'); setScreen('signUp'); }}>
          <Text style={s.cardIcon}>🏠</Text>
          <Text style={s.cardTitle}>I'm a Landlord</Text>
          <Text style={s.cardDesc}>Manage properties and collect rent</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.cardTenant} onPress={() => { setRole('tenant'); setScreen('signUp'); }}>
          <Text style={s.cardIcon}>🔑</Text>
          <Text style={s.cardTitle}>I'm a Tenant</Text>
          <Text style={s.cardDesc}>Find rooms and pay rent easily</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (screen === 'signUp') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('roleSelect')}>
          <Text style={s.backText}>← Back</Text>
        </TouchableOpacity>
        <Text style={s.heading}>{role === 'landlord' ? '🏠 Landlord Sign Up' : '🔑 Tenant Sign Up'}</Text>
        <Text style={s.subtitle}>Enter your phone number to get started</Text>
        <View style={s.inputContainer}>
          <Text style={s.inputLabel}>Phone Number</Text>
          <View style={s.phoneRow}>
            <View style={s.flag}><Text style={s.flagText}>🇬🇭 +233</Text></View>
            <TextInput style={s.input} placeholder="XX XXX XXXX" placeholderTextColor="#556677" keyboardType="phone-pad" value={phone} onChangeText={setPhone} maxLength={10} />
          </View>
        </View>
        <TouchableOpacity style={[s.button, phone.length < 9 && s.buttonDisabled]} disabled={phone.length < 9} onPress={() => setScreen('otp')}>
          <Text style={s.buttonText}>Send OTP Code →</Text>
        </TouchableOpacity>
        <Text style={s.terms}>By continuing you agree to our Terms of Service and Privacy Policy</Text>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'otp') {
    const otpComplete = otp.every(d => d !== '');
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('signUp')}>
          <Text style={s.backText}>← Back</Text>
        </TouchableOpacity>
        <Text style={s.heading}>Verify Your Number</Text>
        <Text style={s.subtitle}>We sent a 6-digit code to{'\n'}+233 {phone}</Text>
        <View style={s.otpRow}>
          {otp.map((digit, index) => (
            <TextInput key={index} ref={ref => { inputs.current[index] = ref; }} style={[s.otpBox, digit !== '' && s.otpBoxFilled]} value={digit} onChangeText={v => handleOtpChange(v, index)} keyboardType="number-pad" maxLength={1} textAlign="center" />
          ))}
        </View>
        <TouchableOpacity style={[s.button, !otpComplete && s.buttonDisabled]} disabled={!otpComplete} onPress={() => setScreen(role === 'landlord' ? 'landlordDashboard' : 'tenantDashboard')}>
          <Text style={s.buttonText}>Verify & Continue →</Text>
        </TouchableOpacity>
        <TouchableOpacity><Text style={s.resend}>Didn't receive it? Resend code</Text></TouchableOpacity>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'landlordDashboard') {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: '#0A1628' }}>
        <View style={s.dashHeader}>
          <View>
            <Text style={s.dashGreeting}>Good morning 👋</Text>
            <Text style={s.dashName}>Richard</Text>
          </View>
          <View style={s.avatar}><Text style={s.avatarText}>R</Text></View>
        </View>
        <View style={s.statsRow}>
          <View style={s.statCard}>
            <Text style={s.statNumber}>{properties.length}</Text>
            <Text style={s.statLabel}>Properties</Text>
          </View>
          <View style={s.statCard}>
            <Text style={s.statNumber}>{landlordRooms.length}</Text>
            <Text style={s.statLabel}>Total Rooms</Text>
          </View>
          <View style={[s.statCard, { borderColor: '#2ECC71' }]}>
            <Text style={[s.statNumber, { color: '#2ECC71' }]}>GH₵ 4,200</Text>
            <Text style={s.statLabel}>This Month</Text>
          </View>
        </View>
        <Text style={s.sectionTitle}>Your Properties</Text>
        {landlordLoading ? (
          <ActivityIndicator color="#2ECC71" style={{ marginTop: 20 }} />
        ) : (
          properties.map(p => {
            const propRooms = landlordRooms.filter(r => r.property_id === p.id);
            const occupied = propRooms.filter(r => r.is_occupied).length;
            return (
              <View key={p.id} style={s.propertyCard}>
                {p.photo_url ? (
                  <Image source={{ uri: p.photo_url }} style={s.propertyThumb} />
                ) : (
                  <View style={s.propertyThumbPlaceholder}><Text style={s.propertyThumbPlaceholderIcon}>🏠</Text></View>
                )}
                <View style={s.propertyInfo}>
                  <Text style={s.propertyName}>{p.name}</Text>
                  <Text style={s.propertyLocation}>📍 {p.location}</Text>
                  <View style={s.occupancyRow}>
                    <View style={s.occupancyBar}>
                      <View style={[s.occupancyFill, { width: `${propRooms.length ? (occupied / propRooms.length) * 100 : 0}%` as any }]} />
                    </View>
                    <Text style={s.occupancyText}>{occupied}/{propRooms.length}</Text>
                  </View>
                </View>
                <Text style={s.arrow}>›</Text>
              </View>
            );
          })
        )}
        <TouchableOpacity style={s.addButton} onPress={() => setScreen('addProperty')}>
          <Text style={s.addButtonText}>+ Add Property</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  if (screen === 'addProperty') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('landlordDashboard')}>
          <Text style={s.backText}>← Back</Text>
        </TouchableOpacity>
        <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ alignItems: 'center', paddingTop: 60, paddingBottom: 24 }}>
          <Text style={s.heading}>Add Property</Text>
          <Text style={s.subtitle}>Enter the details of your new property</Text>

          <TouchableOpacity style={s.photoPicker} onPress={handlePickPhoto} disabled={photoUploading}>
            {newPropertyPhotoUri ? (
              <Image source={{ uri: newPropertyPhotoUri }} style={s.photoPickerPreview} />
            ) : (
              <Text style={s.photoPickerIcon}>📷</Text>
            )}
            <Text style={s.photoPickerText}>
              {photoUploading ? 'Uploading…' : newPropertyPhotoUri ? 'Change Photo' : 'Add Photo'}
            </Text>
          </TouchableOpacity>

          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Property Name</Text>
            <TextInput style={s.input} placeholder="e.g. Sunshine Hostel" placeholderTextColor="#556677" value={newPropertyName} onChangeText={setNewPropertyName} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Location</Text>
            <TextInput style={s.input} placeholder="e.g. East Legon, Accra" placeholderTextColor="#556677" value={newPropertyLocation} onChangeText={setNewPropertyLocation} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Number of Rooms</Text>
            <TextInput style={s.input} placeholder="e.g. 4" placeholderTextColor="#556677" keyboardType="number-pad" value={newPropertyRoomCount} onChangeText={setNewPropertyRoomCount} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Rent per Room (GH₵ / month)</Text>
            <TextInput style={s.input} placeholder="e.g. 800" placeholderTextColor="#556677" keyboardType="decimal-pad" value={newPropertyRent} onChangeText={setNewPropertyRent} />
          </View>
          {addPropertyError ? <Text style={s.errorText}>{addPropertyError}</Text> : null}
          <TouchableOpacity
            style={[
              s.button,
              (addPropertySaving ||
                photoUploading ||
                !newPropertyName.trim() ||
                !newPropertyLocation.trim() ||
                !(parseInt(newPropertyRoomCount, 10) > 0) ||
                !(parseFloat(newPropertyRent) > 0)) && s.buttonDisabled,
            ]}
            disabled={
              addPropertySaving ||
              photoUploading ||
              !newPropertyName.trim() ||
              !newPropertyLocation.trim() ||
              !(parseInt(newPropertyRoomCount, 10) > 0) ||
              !(parseFloat(newPropertyRent) > 0)
            }
            onPress={handleAddProperty}
          >
            <Text style={s.buttonText}>{addPropertySaving ? 'Saving…' : 'Save Property'}</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'tenantDashboard') {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: '#0A1628' }}>
        <View style={s.dashHeader}>
          <View>
            <Text style={s.dashGreeting}>Good morning 👋</Text>
            <Text style={s.dashName}>Tenant</Text>
          </View>
          <View style={[s.avatar, { backgroundColor: '#3498DB' }]}>
            <Text style={s.avatarText}>T</Text>
          </View>
        </View>
        <View style={s.rentCard}>
          <View style={s.rentCardTop}>
            <Text style={s.rentCardLabel}>Rent Due</Text>
            <Text style={s.rentCardDate}>Due: June 1, 2026</Text>
          </View>
          <Text style={s.rentCardAmount}>GH₵ 800</Text>
          <Text style={s.rentCardRoom}>Room 4B — Sunshine Hostel</Text>
          <TouchableOpacity style={s.payButton} onPress={() => setScreen('payment')}>
            <Text style={s.payButtonText}>💳 Pay Rent Now</Text>
          </TouchableOpacity>
        </View>
        <Text style={s.sectionTitle}>Available Rooms</Text>
        {tenantLoading ? (
          <ActivityIndicator color="#3498DB" style={{ marginTop: 20 }} />
        ) : (
          tenantRooms.map(r => (
            <View key={r.id} style={s.roomCard}>
              {r.properties?.photo_url ? (
                <Image source={{ uri: r.properties.photo_url }} style={s.roomThumb} />
              ) : null}
              <View style={s.roomInfo}>
                <View style={s.roomHeader}>
                  <Text style={s.roomName}>Room {r.room_number}</Text>
                  <Text style={[s.roomBadge, r.is_occupied && s.roomBadgeTaken]}>
                    {r.is_occupied ? 'Taken' : 'Available'}
                  </Text>
                </View>
                <Text style={s.roomProperty}>🏠 {r.properties?.name ?? 'Unknown property'}</Text>
                <Text style={s.roomLocation}>📍 {r.properties?.location ?? ''}</Text>
                <Text style={s.roomPrice}>GH₵ {r.rent_amount}<Text style={s.roomPer}>/month</Text></Text>
              </View>
            </View>
          ))
        )}
      </ScrollView>
    );
  }

  if (screen === 'payment') {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: '#0A1628' }}>
        <View style={s.dashHeader}>
          <TouchableOpacity onPress={() => setScreen('tenantDashboard')}>
            <Text style={s.backText}>← Back</Text>
          </TouchableOpacity>
          <Text style={s.heading}>Pay Rent</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={s.paymentSummary}>
          <Text style={s.paymentLabel}>Amount to Pay</Text>
          <Text style={s.paymentAmount}>GH₵ 800</Text>
          <Text style={s.paymentRoom}>Room 4B — Sunshine Hostel</Text>
        </View>
        <Text style={s.sectionTitle}>Choose Payment Method</Text>
        <TouchableOpacity style={s.momoCard}>
          <Text style={s.momoIcon}>📱</Text>
          <View style={s.momoInfo}>
            <Text style={s.momoName}>MTN Mobile Money</Text>
            <Text style={s.momoDesc}>Pay with MTN MoMo</Text>
          </View>
          <Text style={s.momoCheck}>●</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.momoCard, s.momoCardInactive]}>
          <Text style={s.momoIcon}>📱</Text>
          <View style={s.momoInfo}>
            <Text style={s.momoName}>Vodafone Cash</Text>
            <Text style={s.momoDesc}>Pay with Vodafone Cash</Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity style={[s.momoCard, s.momoCardInactive]}>
          <Text style={s.momoIcon}>📱</Text>
          <View style={s.momoInfo}>
            <Text style={s.momoName}>AirtelTigo Money</Text>
            <Text style={s.momoDesc}>Pay with AirtelTigo</Text>
          </View>
        </TouchableOpacity>
        <View style={s.momoNumberContainer}>
          <Text style={s.inputLabel}>MTN MoMo Number</Text>
          <View style={s.phoneRow}>
            <View style={s.flag}><Text style={s.flagText}>🇬🇭 +233</Text></View>
            <TextInput style={s.input} placeholder="XX XXX XXXX" placeholderTextColor="#556677" keyboardType="phone-pad" maxLength={10} />
          </View>
        </View>
        <TouchableOpacity style={s.confirmPayButton}>
          <Text style={s.confirmPayText}>💳 Confirm Payment — GH₵ 800</Text>
        </TouchableOpacity>
        <Text style={s.paymentNote}>
          🔒 Secured by Paystack. You'll receive a prompt on your phone to approve the payment.
        </Text>
      </ScrollView>
    );
  }
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A1628', alignItems: 'center', justifyContent: 'center', padding: 24 },
  title: { fontSize: 48, fontWeight: 'bold', color: '#FFFFFF', letterSpacing: 3 },
  heading: { fontSize: 26, fontWeight: 'bold', color: '#FFFFFF', textAlign: 'center', marginBottom: 8 },
  subtitle: { fontSize: 15, color: '#8899AA', textAlign: 'center', marginBottom: 40, marginTop: 8, lineHeight: 22 },
  cardLandlord: { width: '100%', backgroundColor: '#1A2E4A', borderRadius: 16, padding: 24, marginBottom: 16, borderWidth: 2, borderColor: '#2ECC71', alignItems: 'center' },
  cardTenant: { width: '100%', backgroundColor: '#1A2E4A', borderRadius: 16, padding: 24, marginBottom: 16, borderWidth: 2, borderColor: '#3498DB', alignItems: 'center' },
  cardIcon: { fontSize: 40, marginBottom: 12 },
  cardTitle: { fontSize: 20, fontWeight: 'bold', color: '#FFFFFF', marginBottom: 6 },
  cardDesc: { fontSize: 14, color: '#8899AA', textAlign: 'center' },
  back: { position: 'absolute', top: 60, left: 24 },
  backText: { color: '#8899AA', fontSize: 16 },
  inputContainer: { width: '100%', marginBottom: 24 },
  inputLabel: { color: '#8899AA', fontSize: 14, marginBottom: 8 },
  phoneRow: { flexDirection: 'row', alignItems: 'center' },
  flag: { backgroundColor: '#1A2E4A', borderRadius: 12, padding: 16, marginRight: 8, borderWidth: 1, borderColor: '#2A3E5A' },
  flagText: { color: '#FFFFFF', fontSize: 16 },
  input: { flex: 1, backgroundColor: '#1A2E4A', borderRadius: 12, padding: 16, color: '#FFFFFF', fontSize: 18, borderWidth: 1, borderColor: '#2A3E5A', letterSpacing: 2 },
  button: { width: '100%', backgroundColor: '#2ECC71', borderRadius: 14, padding: 18, alignItems: 'center', marginBottom: 16 },
  buttonDisabled: { backgroundColor: '#1A3A2A' },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },
  terms: { color: '#556677', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  errorText: { color: '#E74C3C', fontSize: 13, textAlign: 'center', marginBottom: 16 },
  photoPicker: { width: 120, height: 120, borderRadius: 16, backgroundColor: '#1A2E4A', borderWidth: 2, borderColor: '#2A3E5A', borderStyle: 'dashed', alignItems: 'center', justifyContent: 'flex-end', marginBottom: 24, overflow: 'hidden' },
  photoPickerPreview: { width: '100%', height: '100%', position: 'absolute' },
  photoPickerIcon: { fontSize: 32, marginBottom: 4 },
  photoPickerText: { color: '#FFFFFF', fontSize: 12, textAlign: 'center', paddingHorizontal: 6, paddingVertical: 4, width: '100%', backgroundColor: 'rgba(10, 22, 40, 0.7)' },
  otpRow: { flexDirection: 'row', justifyContent: 'space-between', width: '100%', marginBottom: 32 },
  otpBox: { width: 48, height: 56, backgroundColor: '#1A2E4A', borderRadius: 12, borderWidth: 2, borderColor: '#2A3E5A', color: '#FFFFFF', fontSize: 24, fontWeight: 'bold' },
  otpBoxFilled: { borderColor: '#2ECC71' },
  resend: { color: '#3498DB', fontSize: 14, marginTop: 8 },
  dashHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 24, paddingTop: 60 },
  dashGreeting: { color: '#8899AA', fontSize: 14 },
  dashName: { color: '#FFFFFF', fontSize: 24, fontWeight: 'bold' },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#2ECC71', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#FFFFFF', fontSize: 18, fontWeight: 'bold' },
  statsRow: { flexDirection: 'row', paddingHorizontal: 16, gap: 8, marginBottom: 24 },
  statCard: { flex: 1, backgroundColor: '#1A2E4A', borderRadius: 12, padding: 12, alignItems: 'center', borderWidth: 1, borderColor: '#2A3E5A' },
  statNumber: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold', marginBottom: 4 },
  statLabel: { color: '#8899AA', fontSize: 11 },
  sectionTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: 'bold', paddingHorizontal: 24, marginBottom: 12 },
  propertyCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1A2E4A', marginHorizontal: 16, marginBottom: 12, borderRadius: 14, padding: 16 },
  propertyThumb: { width: 56, height: 56, borderRadius: 10, marginRight: 12, backgroundColor: '#0A1628' },
  propertyThumbPlaceholder: { width: 56, height: 56, borderRadius: 10, marginRight: 12, backgroundColor: '#0A1628', alignItems: 'center', justifyContent: 'center' },
  propertyThumbPlaceholderIcon: { fontSize: 22 },
  propertyInfo: { flex: 1 },
  propertyName: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold', marginBottom: 4 },
  propertyLocation: { color: '#8899AA', fontSize: 13, marginBottom: 8 },
  occupancyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  occupancyBar: { flex: 1, height: 6, backgroundColor: '#0A1628', borderRadius: 3 },
  occupancyFill: { height: 6, backgroundColor: '#2ECC71', borderRadius: 3 },
  occupancyText: { color: '#8899AA', fontSize: 12 },
  arrow: { color: '#8899AA', fontSize: 24 },
  addButton: { margin: 16, backgroundColor: '#1A2E4A', borderRadius: 14, padding: 16, alignItems: 'center', borderWidth: 2, borderColor: '#2ECC71' },
  addButtonText: { color: '#2ECC71', fontSize: 16, fontWeight: 'bold' },
  rentCard: { margin: 16, backgroundColor: '#1A2E4A', borderRadius: 16, padding: 20, borderWidth: 2, borderColor: '#3498DB' },
  rentCardTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  rentCardLabel: { color: '#8899AA', fontSize: 13 },
  rentCardDate: { color: '#E74C3C', fontSize: 13 },
  rentCardAmount: { color: '#FFFFFF', fontSize: 36, fontWeight: 'bold', marginBottom: 4 },
  rentCardRoom: { color: '#8899AA', fontSize: 14, marginBottom: 16 },
  payButton: { backgroundColor: '#3498DB', borderRadius: 12, padding: 16, alignItems: 'center' },
  payButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },
  roomCard: { backgroundColor: '#1A2E4A', marginHorizontal: 16, marginBottom: 12, borderRadius: 14, padding: 16 },
  roomThumb: { width: '100%', height: 140, borderRadius: 10, marginBottom: 12 },
  roomInfo: { flex: 1 },
  roomHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  roomName: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },
  roomBadge: { backgroundColor: '#1A3A2A', color: '#2ECC71', fontSize: 12, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  roomBadgeTaken: { backgroundColor: '#3A1A1A', color: '#E74C3C' },
  roomProperty: { color: '#8899AA', fontSize: 13, marginBottom: 2 },
  roomLocation: { color: '#8899AA', fontSize: 13, marginBottom: 8 },
  roomPrice: { color: '#FFFFFF', fontSize: 18, fontWeight: 'bold' },
  roomPer: { color: '#8899AA', fontSize: 13, fontWeight: 'normal' },
  paymentSummary: { margin: 16, backgroundColor: '#1A2E4A', borderRadius: 16, padding: 20, alignItems: 'center', borderWidth: 2, borderColor: '#3498DB' },
  paymentLabel: { color: '#8899AA', fontSize: 14, marginBottom: 8 },
  paymentAmount: { color: '#FFFFFF', fontSize: 42, fontWeight: 'bold', marginBottom: 4 },
  paymentRoom: { color: '#8899AA', fontSize: 14 },
  momoCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1A2E4A', marginHorizontal: 16, marginBottom: 10, borderRadius: 14, padding: 16, borderWidth: 2, borderColor: '#2ECC71' },
  momoCardInactive: { borderColor: '#2A3E5A' },
  momoIcon: { fontSize: 28, marginRight: 12 },
  momoInfo: { flex: 1 },
  momoName: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },
  momoDesc: { color: '#8899AA', fontSize: 13 },
  momoCheck: { color: '#2ECC71', fontSize: 20 },
  momoNumberContainer: { marginHorizontal: 16, marginTop: 8, marginBottom: 16 },
  confirmPayButton: { margin: 16, backgroundColor: '#2ECC71', borderRadius: 14, padding: 18, alignItems: 'center' },
  confirmPayText: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },
  paymentNote: { color: '#556677', fontSize: 12, textAlign: 'center', paddingHorizontal: 24, marginBottom: 32, lineHeight: 18 },
});
