import { useState, useRef, useEffect } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, TextInput, KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator, Image, Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ClerkProvider, useAuth, useUser } from '@clerk/expo';
import { registerForPushNotifications, scheduleRentReminders } from './notifications';
import { useSignIn, useSignUp } from '@clerk/expo/legacy';
// Stores Clerk authentication tokens securely on the device
import { tokenCache } from '@clerk/expo/token-cache';
import { supabase } from './supabase';  

const CLERK_PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY!;

type Screen = 'splash' | 'roleSelect' | 'signUp' | 'otp' | 'completeProfile' | 'landlordDashboard' | 'tenantDashboard' | 'payment' | 'addProperty' | 'propertyDetail' |'kycUpload';
type Role = 'landlord' | 'tenant' | null;

const UNIT_TYPES = ['Single Room', 'Self-Contained', 'Studio', 'One Bedroom', 'Two Bedroom', 'Three Bedroom', 'Shop', 'Office'] as const;

type Property = { id: number | string; name: string; location: string; photo_url: string | null };
type Room = {
  id: number | string;
  property_id: number | string;
  room_number: string;
  rent_amount: number;
  is_occupied: boolean;
  unit_type: string | null;
};
type TenantRoom = Room & { properties: { name: string; location: string; photo_url: string | null } | null };
type RoomRequest = {
  id: number | string;
  room_id: number | string;
  tenant_id: number | string | null;
  tenant_name: string;
  tenant_phone: string;
  status: string;
  created_at: string;
  tenants: { full_name: string | null; phone: string | null; age: number | null; occupation: string | null } | null;
};
type Payment = { id: number | string; room_id: number | string; tenant_id: number | string | null; amount: number; method: string; status: string; paid_for_month: string; paid_at: string | null; note: string | null };
type Tenant = { id: number | string; clerk_user_id: string; full_name: string | null; phone: string | null; room_id: number | string | null; age: number | null; occupation: string | null };

const getCurrentMonthStart = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
};

export default function App() {
  return (
    <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY} tokenCache={tokenCache}>
      <AppScreens />
    </ClerkProvider>
  );
}

function AppScreens() {
  const { isLoaded: authLoaded, isSignedIn, signOut } = useAuth();
  const { user } = useUser();
  const { signIn, setActive } = useSignIn();
  const { signUp } = useSignUp();

  const [kycImage, setKycImage] = useState<string | null>(null);
  const [kycLoading, setKycLoading] = useState(false);
  const [kycSuccess, setKycSuccess] = useState(false);

  const pickImage = async () => {
  const result = await ImagePicker.launchImageLibraryAsync({
  mediaTypes: ImagePicker.MediaTypeOptions.Images,
  allowsEditing: true,
  quality: 0.8,
  });
if (!result.canceled && result.assets[0]) {
setKycImage(result.assets[0].uri);
}
};

const submitKyc = async () => {
if (!kycImage) return;
setKycLoading(true);
try {
const response = await fetch(kycImage);
const blob = await response.blob();
const fileName = `kyc_${Date.now()}.jpg`;
const { error } = await supabase.storage
.from('kyc-documents')
.upload(fileName, blob, { contentType: 'image/jpeg' });
if (error) throw error;
setKycSuccess(true);
} catch (err) {
Alert.alert('Upload Failed', 'Could not upload your Ghana Card. Check your connection and try again.');
} finally {
  setKycLoading(false)}
};


  const [screen, setScreen] = useState<Screen>('splash');
  const [role, setRole] = useState<Role>(null);
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const inputs = useRef<Array<TextInput | null>>([]);

  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState('');
  const [pendingSignIn, setPendingSignIn] = useState(false);
  const [landlordId, setLandlordId] = useState<string | null>(null);
  const [landlordName, setLandlordName] = useState('');
  const [tenantProfileId, setTenantProfileId] = useState<string | null>(null);
  const [tenantName, setTenantName] = useState('');
  const [tenantPhone, setTenantPhone] = useState('');
  const [tenantRoomId, setTenantRoomId] = useState<string | null>(null);
  const [tenantRoomInfo, setTenantRoomInfo] = useState<{ room_number: string; rent_amount: number; unit_type: string | null; property_name: string; property_location: string } | null>(null);
  const [tenantRoomPaid, setTenantRoomPaid] = useState(false);
  const [tenantRoomLoading, setTenantRoomLoading] = useState(true);
  useEffect(() => {
  if (screen === 'tenantDashboard') {
    registerForPushNotifications();
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 7);
    scheduleRentReminders(800, dueDate, tenantName || 'Tenant');
  }
}, [screen]);

  const [newTenantName, setNewTenantName] = useState('');
  const [newTenantAge, setNewTenantAge] = useState('');
  const [newTenantOccupation, setNewTenantOccupation] = useState('');
  const [completeProfileSaving, setCompleteProfileSaving] = useState(false);
  const [completeProfileError, setCompleteProfileError] = useState('');

  const [properties, setProperties] = useState<Property[]>([]);
  const [landlordRooms, setLandlordRooms] = useState<Room[]>([]);
  const [landlordLoading, setLandlordLoading] = useState(true);
  const [landlordPayments, setLandlordPayments] = useState<Payment[]>([]);
  const [roomTenants, setRoomTenants] = useState<Tenant[]>([]);

  const [tenantRooms, setTenantRooms] = useState<TenantRoom[]>([]);
  const [tenantLoading, setTenantLoading] = useState(true);

  const [newPropertyName, setNewPropertyName] = useState('');
  const [newPropertyLocation, setNewPropertyLocation] = useState('');
  const [newPropertyRoomCount, setNewPropertyRoomCount] = useState('');
  const [newPropertyRent, setNewPropertyRent] = useState('');
  const [newPropertyUnitType, setNewPropertyUnitType] = useState<string>(UNIT_TYPES[0]);
  const [newPropertyPhotoUri, setNewPropertyPhotoUri] = useState('');
  const [newPropertyPhotoUrl, setNewPropertyPhotoUrl] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [addPropertySaving, setAddPropertySaving] = useState(false);
  const [addPropertyError, setAddPropertyError] = useState('');

  const [selectedPropertyId, setSelectedPropertyId] = useState<string | number | null>(null);
  const [editPropertyName, setEditPropertyName] = useState('');
  const [editPropertyLocation, setEditPropertyLocation] = useState('');
  const [editPropertyPhotoUri, setEditPropertyPhotoUri] = useState('');
  const [editPropertyPhotoUrl, setEditPropertyPhotoUrl] = useState('');
  const [editPropertySaving, setEditPropertySaving] = useState(false);
  const [editPropertyError, setEditPropertyError] = useState('');
  const [editRooms, setEditRooms] = useState<Room[]>([]);
  const [savingRoomId, setSavingRoomId] = useState<string | number | null>(null);
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | number | null>(null);
  const [newRoomNumber, setNewRoomNumber] = useState('');
  const [newRoomRent, setNewRoomRent] = useState('');
  const [newRoomUnitType, setNewRoomUnitType] = useState<string>(UNIT_TYPES[0]);
  const [addingRoom, setAddingRoom] = useState(false);
  const [roomRequests, setRoomRequests] = useState<RoomRequest[]>([]);
  const [requestActionId, setRequestActionId] = useState<string | number | null>(null);

  const [requestSubmitting, setRequestSubmitting] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestErrorRoomId, setRequestErrorRoomId] = useState<string | number | null>(null);
  const [sentRequestRoomIds, setSentRequestRoomIds] = useState<Set<string | number>>(new Set());
  const [expandedUnitIds, setExpandedUnitIds] = useState<Set<string | number>>(new Set());

  const [logPaymentRoomId, setLogPaymentRoomId] = useState<string | number | null>(null);
  const [logPaymentAmount, setLogPaymentAmount] = useState('');
  const [logPaymentMethod, setLogPaymentMethod] = useState<'Cash' | 'Mobile Money' | 'Bank Transfer'>('Mobile Money');
  const [logPaymentSaving, setLogPaymentSaving] = useState(false);

// Resolves the signed-in Clerk user to a landlords/tenants row and routes to
// the right dashboard, creating that row on first sign-up.
  useEffect(() => {
    if (!authLoaded) return;
    if (!isSignedIn || !user) {
      setScreen('roleSelect');
      return;
    }
    let cancelled = false;
    (async () => {
      const clerkId = user.id;
      const newPhone = user.primaryPhoneNumber?.phoneNumber ?? '';

      const tryLandlord = async () => {
        const { data: landlordRow, error } = await supabase
          .from('landlords').select('id, full_name').eq('clerk_user_id', clerkId).maybeSingle();
        if (cancelled) return true;
        if (error) console.error(error);
        if (landlordRow) {
          setLandlordId(landlordRow.id);
          setLandlordName(landlordRow.full_name ?? '');
          setRole('landlord');
          setScreen('landlordDashboard');
          return true;
        }
        return false;
      };

      const tryTenant = async () => {
        const { data: tenantRow, error } = await supabase
          .from('tenants').select('id, full_name, phone, room_id').eq('clerk_user_id', clerkId).maybeSingle();
        if (cancelled) return true;
        if (error) console.error(error);
        if (tenantRow) {
          setTenantProfileId(tenantRow.id);
          setTenantName(tenantRow.full_name ?? '');
          setTenantPhone(tenantRow.phone ?? '');
          setTenantRoomId(tenantRow.room_id ? String(tenantRow.room_id) : null);
          setRole('tenant');
          setScreen('tenantDashboard');
          return true;
        }
        return false;
      };

      const createLandlordProfile = async () => {
        const { data: created, error: createErr } = await supabase
          .from('landlords')
          .insert({ clerk_user_id: clerkId, full_name: 'New User', phone: newPhone })
          .select('id')
          .single();
        if (cancelled) return;
        if (createErr || !created) {
          setAuthError(`Signed in, but couldn't create your landlord profile: ${createErr?.message ?? 'unknown error'}`);
          return;
        }
        setLandlordId(created.id);
        setLandlordName('New User');
        setScreen('landlordDashboard');
      };

      // The role the user picked on the role-select screen (if any) takes
      // priority — the same phone number can hold both a landlord and a
      // tenant profile, so we must not just check landlords first blindly.
      if (role === 'landlord') {
        if (await tryLandlord()) return;
        await createLandlordProfile();
        return;
      }
      if (role === 'tenant') {
        if (await tryTenant()) return;
        // New tenant: collect name/age/occupation before creating the
        // profile, instead of silently defaulting to "New User".
        setScreen('completeProfile');
        return;
      }

      // No role chosen this session (e.g. app reopened with an existing
      // session) — check both, and fall back to role-select if neither exists.
      if (await tryLandlord()) return;
      if (await tryTenant()) return;
      setScreen('roleSelect');
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoaded, isSignedIn, user?.id, role]);

  // Sends the OTP SMS to the tenant or landlord phone number via Clerk
  const handleContinuePhone = async () => {
    if (!signIn || !signUp) return;
    setAuthError('');
    setAuthSubmitting(true);
    const fullPhone = `+233${phone}`;
    try {
      const attempt = await signIn.create({ identifier: fullPhone });
      const phoneFactor = attempt.supportedFirstFactors?.find(
        (f): f is typeof f & { phoneNumberId: string } => f.strategy === 'phone_code'
      );
      if (!phoneFactor) throw new Error('Phone code sign-in is not available for this account.');
      await signIn.prepareFirstFactor({ strategy: 'phone_code', phoneNumberId: phoneFactor.phoneNumberId });
      setPendingSignIn(true);
      setOtp(['', '', '', '', '', '']);
      setScreen('otp');
    } catch (err: any) {
      const notFound = err?.errors?.some((e: any) => e.code === 'form_identifier_not_found');
      if (notFound) {
        try {
          await signUp.create({ phoneNumber: fullPhone });
          await signUp.preparePhoneNumberVerification();
          setPendingSignIn(false);
          setOtp(['', '', '', '', '', '']);
          setScreen('otp');
        } catch (signUpErr: any) {
          setAuthError(signUpErr?.errors?.[0]?.message ?? signUpErr.message ?? 'Failed to start sign up');
        }
      } else {
        setAuthError(err?.errors?.[0]?.message ?? err.message ?? 'Failed to start sign in');
      }
    } finally {
      setAuthSubmitting(false);
    }
  };

  // Verifies the OTP code entered by the user and completes sign in
  // Verifies the OTP code entered by the user and completes sign in
  const handleVerifyOtp = async () => {
    if (!signIn || !signUp) return;
    setAuthError('');
    setAuthSubmitting(true);
    const code = otp.join('');
    try {
      if (pendingSignIn) {
        const result = await signIn.attemptFirstFactor({ strategy: 'phone_code', code });
        if (result.status !== 'complete') throw new Error(`Unexpected status: ${result.status}`);
        await setActive({ session: result.createdSessionId });
      } else {
        const result = await signUp.attemptPhoneNumberVerification({ code });
        if (result.status === 'missing_requirements') {
          throw new Error(`Your Clerk project also requires: ${result.missingFields.join(', ')}. Adjust this in the Clerk Dashboard under User & Authentication.`);
        }
        if (result.status !== 'complete') throw new Error(`Unexpected status: ${result.status}`);
        await setActive({ session: result.createdSessionId });
      }
    } catch (err: any) {
      setAuthError(err?.errors?.[0]?.message ?? err.message ?? 'Verification failed');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleCompleteProfile = async () => {
    if (!user) return;
    setCompleteProfileError('');
    setCompleteProfileSaving(true);
    const newPhone = user.primaryPhoneNumber?.phoneNumber ?? '';
    const { data: created, error } = await supabase
      .from('tenants')
      .insert({
        clerk_user_id: user.id,
        full_name: newTenantName.trim(),
        phone: newPhone,
        age: parseInt(newTenantAge, 10),
        occupation: newTenantOccupation.trim(),
      })
      .select('id')
      .single();
    setCompleteProfileSaving(false);
    if (error || !created) {
      setCompleteProfileError(error?.message ?? 'Failed to save profile');
      return;
    }
    setTenantProfileId(created.id);
    setTenantName(newTenantName.trim());
    setTenantPhone(newPhone);
    setTenantRoomId(null);
    setNewTenantName('');
    setNewTenantAge('');
    setNewTenantOccupation('');
    setScreen('tenantDashboard');
  };

  const handleSignOut = async () => {
    await signOut();
    setLandlordId(null);
    setLandlordName('');
    setTenantProfileId(null);
    setTenantName('');
    setTenantPhone('');
    setTenantRoomId(null);
    setTenantRoomInfo(null);
    setNewTenantName('');
    setNewTenantAge('');
    setNewTenantOccupation('');
    setRole(null);
    setPhone('');
    setOtp(['', '', '', '', '', '']);
  };

  const fetchLandlordData = async (): Promise<{ properties: Property[]; rooms: Room[]; payments: Payment[] }> => {
    if (!landlordId) return { properties: [], rooms: [], payments: [] };
    const { data: propsData, error: propsError } = await supabase
      .from('properties')
      .select('*')
      .eq('landlord_id', landlordId);
    if (propsError) console.error(propsError);
    const fetchedProperties = propsData ?? [];
    setProperties(fetchedProperties);

    if (fetchedProperties.length === 0) {
      setLandlordRooms([]);
      setLandlordPayments([]);
      setRoomTenants([]);
      return { properties: fetchedProperties, rooms: [], payments: [] };
    }

    const { data: roomsData, error: roomsError } = await supabase
      .from('rooms')
      .select('*')
      .in('property_id', fetchedProperties.map(p => p.id));
    if (roomsError) console.error(roomsError);
    const fetchedRooms = roomsData ?? [];
    setLandlordRooms(fetchedRooms);

    if (fetchedRooms.length === 0) {
      setLandlordPayments([]);
      setRoomTenants([]);
      return { properties: fetchedProperties, rooms: fetchedRooms, payments: [] };
    }

    const roomIds = fetchedRooms.map(r => r.id);
    const [{ data: paymentsData, error: paymentsError }, { data: tenantsData, error: tenantsError }] = await Promise.all([
      supabase
        .from('payments')
        .select('*')
        .eq('status', 'paid')
        .eq('paid_for_month', getCurrentMonthStart())
        .in('room_id', roomIds),
      supabase
        .from('tenants')
        .select('*')
        .in('room_id', roomIds),
    ]);
    if (paymentsError) console.error(paymentsError);
    if (tenantsError) console.error(tenantsError);
    const fetchedPayments = paymentsData ?? [];
    setLandlordPayments(fetchedPayments);
    setRoomTenants(tenantsData ?? []);

    return { properties: fetchedProperties, rooms: fetchedRooms, payments: fetchedPayments };
  };

  useEffect(() => {
    if (screen !== 'landlordDashboard' || !landlordId) return;
    let cancelled = false;
    setLandlordLoading(true);
    (async () => {
      await fetchLandlordData();
      if (cancelled) return;
      setLandlordLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, landlordId]);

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

  useEffect(() => {
    if (screen !== 'tenantDashboard') return;
    if (!tenantRoomId) {
      setTenantRoomInfo(null);
      setTenantRoomLoading(false);
      return;
    }
    let cancelled = false;
    setTenantRoomLoading(true);
    (async () => {
      const { data: roomData, error: roomError } = await supabase
        .from('rooms')
        .select('room_number, rent_amount, unit_type, properties(name, location)')
        .eq('id', tenantRoomId)
        .maybeSingle();
      if (cancelled) return;
      if (roomError) console.error(roomError);
      if (roomData) {
        const property = roomData.properties as unknown as { name: string; location: string } | null;
        setTenantRoomInfo({
          room_number: roomData.room_number,
          rent_amount: roomData.rent_amount,
          unit_type: roomData.unit_type,
          property_name: property?.name ?? '',
          property_location: property?.location ?? '',
        });
      } else {
        setTenantRoomInfo(null);
      }

      const { data: paymentRows, error: paymentError } = await supabase
        .from('payments')
        .select('id')
        .eq('room_id', tenantRoomId)
        .eq('status', 'paid')
        .eq('paid_for_month', getCurrentMonthStart());
      if (cancelled) return;
      if (paymentError) console.error(paymentError);
      setTenantRoomPaid((paymentRows?.length ?? 0) > 0);
      setTenantRoomLoading(false);
    })();
    return () => { cancelled = true; };
  }, [screen, tenantRoomId]);

  // Launches the picker, uploads the chosen image to Supabase Storage, and
  // returns its public URL. Callers own their own preview/error/loading state.
  const pickAndUploadPhoto = async (): Promise<string | null> => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      throw new Error('Photo library permission is required to add a photo.');
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (result.canceled) return null;

    const uri = result.assets[0].uri;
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
    return urlData.publicUrl;
  };

  const handlePickPhoto = async () => {
    setAddPropertyError('');
    setPhotoUploading(true);
    try {
      const url = await pickAndUploadPhoto();
      if (url) {
        setNewPropertyPhotoUri(url);
        setNewPropertyPhotoUrl(url);
      }
    } catch (err) {
      setAddPropertyError(err instanceof Error ? err.message : 'Failed to upload photo');
    } finally {
      setPhotoUploading(false);
    }
  };

  const handlePickPhotoForEdit = async () => {
    setEditPropertyError('');
    setPhotoUploading(true);
    try {
      const url = await pickAndUploadPhoto();
      if (url) {
        setEditPropertyPhotoUri(url);
        setEditPropertyPhotoUrl(url);
      }
    } catch (err) {
      setEditPropertyError(err instanceof Error ? err.message : 'Failed to upload photo');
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
        landlord_id: landlordId,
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
      unit_type: newPropertyUnitType,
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
    setNewPropertyUnitType(UNIT_TYPES[0]);
    setNewPropertyPhotoUri('');
    setNewPropertyPhotoUrl('');
    setScreen('landlordDashboard');
  };

  const fetchPendingRequests = async (roomIds: (string | number)[]): Promise<RoomRequest[]> => {
    if (roomIds.length === 0) {
      setRoomRequests([]);
      return [];
    }
    const { data, error } = await supabase
      .from('room_requests')
      .select('*, tenants(full_name, phone, age, occupation)')
      .eq('status', 'pending')
      .in('room_id', roomIds);
    if (error) console.error(error);
    const requests = (data as unknown as RoomRequest[]) ?? [];
    setRoomRequests(requests);
    return requests;
  };

  const openPropertyDetail = async (property: Property) => {
    setSelectedPropertyId(property.id);
    setEditPropertyName(property.name);
    setEditPropertyLocation(property.location);
    setEditPropertyPhotoUri(property.photo_url ?? '');
    setEditPropertyPhotoUrl(property.photo_url ?? '');
    setEditPropertyError('');
    const rooms = landlordRooms.filter(r => r.property_id === property.id);
    setEditRooms(rooms);
    setNewRoomNumber('');
    setNewRoomRent('');
    setNewRoomUnitType(UNIT_TYPES[0]);
    setConfirmDeleteRoomId(null);
    setLogPaymentRoomId(null);
    setLogPaymentAmount('');
    setScreen('propertyDetail');
    await fetchPendingRequests(rooms.map(r => r.id));
  };

  const handleSaveProperty = async () => {
    if (!selectedPropertyId) return;
    setEditPropertyError('');
    setEditPropertySaving(true);
    const { error } = await supabase
      .from('properties')
      .update({
        name: editPropertyName.trim(),
        location: editPropertyLocation.trim(),
        photo_url: editPropertyPhotoUrl || null,
      })
      .eq('id', selectedPropertyId);
    setEditPropertySaving(false);
    if (error) {
      setEditPropertyError(error.message);
      return;
    }
    await fetchLandlordData();
  };

  const refreshEditRooms = async () => {
    const { rooms } = await fetchLandlordData();
    const propertyRooms = rooms.filter(r => r.property_id === selectedPropertyId);
    setEditRooms(propertyRooms);
    await fetchPendingRequests(propertyRooms.map(r => r.id));
  };

  const updateEditRoomField = (roomId: string | number, field: 'room_number' | 'rent_amount', value: string) => {
    setEditRooms(prev => prev.map(r => {
      if (r.id !== roomId) return r;
      return field === 'room_number' ? { ...r, room_number: value } : { ...r, rent_amount: Number(value) || 0 };
    }));
  };

  const updateEditRoomUnitType = (roomId: string | number, unitType: string) => {
    setEditRooms(prev => prev.map(r => (r.id === roomId ? { ...r, unit_type: unitType } : r)));
  };

  const toggleEditRoomOccupied = (roomId: string | number) => {
    setEditRooms(prev => prev.map(r => (r.id === roomId ? { ...r, is_occupied: !r.is_occupied } : r)));
  };

  const handleSaveRoom = async (room: Room) => {
    setSavingRoomId(room.id);
    setEditPropertyError('');
    const { error } = await supabase
      .from('rooms')
      .update({
        room_number: room.room_number,
        rent_amount: room.rent_amount,
        is_occupied: room.is_occupied,
        unit_type: room.unit_type,
      })
      .eq('id', room.id);
    if (error) {
      setSavingRoomId(null);
      setEditPropertyError(error.message);
      return;
    }
    if (!room.is_occupied) {
      // Vacating a room clears the tenant's assignment too, so their Rent
      // Due card doesn't keep pointing at a room they no longer have.
      const occupant = roomTenants.find(t => t.room_id === room.id);
      if (occupant) {
        await supabase.from('tenants').update({ room_id: null }).eq('id', occupant.id);
      }
    }
    setSavingRoomId(null);
    await refreshEditRooms();
  };

  const handleApproveRequest = async (request: RoomRequest) => {
    if (!request.tenant_id) {
      setEditPropertyError('This request has no linked tenant profile and cannot be approved.');
      return;
    }
    setRequestActionId(request.id);
    setEditPropertyError('');
    const { error: tenantError } = await supabase
      .from('tenants')
      .update({ room_id: request.room_id })
      .eq('id', request.tenant_id);
    if (tenantError) {
      setRequestActionId(null);
      setEditPropertyError(tenantError.message);
      return;
    }
    const { error: roomError } = await supabase
      .from('rooms')
      .update({ is_occupied: true })
      .eq('id', request.room_id);
    if (roomError) {
      setRequestActionId(null);
      setEditPropertyError(roomError.message);
      return;
    }
    const { error: reqError } = await supabase.from('room_requests').update({ status: 'approved' }).eq('id', request.id);
    if (reqError) {
      setRequestActionId(null);
      setEditPropertyError(reqError.message);
      return;
    }
    // A tenant can only hold one room — their other pending requests no longer apply.
    await supabase
      .from('room_requests')
      .update({ status: 'declined' })
      .eq('tenant_id', request.tenant_id)
      .eq('status', 'pending');
    setRequestActionId(null);
    await refreshEditRooms();
  };

  const handleDeclineRequest = async (request: RoomRequest) => {
    setRequestActionId(request.id);
    setEditPropertyError('');
    const { error } = await supabase.from('room_requests').update({ status: 'declined' }).eq('id', request.id);
    setRequestActionId(null);
    if (error) {
      setEditPropertyError(error.message);
      return;
    }
    await refreshEditRooms();
  };

  const handleLogPayment = async (room: Room) => {
    const occupant = roomTenants.find(t => t.room_id === room.id);
    if (!occupant) {
      setEditPropertyError('No tenant found for this room.');
      return;
    }
    setLogPaymentSaving(true);
    setEditPropertyError('');
    const { error } = await supabase.from('payments').insert({
      tenant_id: occupant.id,
      room_id: room.id,
      amount: parseFloat(logPaymentAmount),
      method: logPaymentMethod,
      paid_for_month: getCurrentMonthStart(),
      status: 'paid',
      paid_at: new Date().toISOString(),
    });
    setLogPaymentSaving(false);
    if (error) {
      setEditPropertyError(error.message);
      return;
    }
    setLogPaymentRoomId(null);
    setLogPaymentAmount('');
    await refreshEditRooms();
  };

  const handleDeleteRoom = async (room: Room) => {
    setSavingRoomId(room.id);
    setEditPropertyError('');
    const { error } = await supabase.from('rooms').delete().eq('id', room.id);
    setSavingRoomId(null);
    setConfirmDeleteRoomId(null);
    if (error) {
      setEditPropertyError(error.message);
      return;
    }
    await refreshEditRooms();
  };

  const handleAddRoom = async () => {
    if (!selectedPropertyId) return;
    setAddingRoom(true);
    setEditPropertyError('');
    const { error } = await supabase.from('rooms').insert({
      property_id: selectedPropertyId,
      room_number: newRoomNumber.trim(),
      rent_amount: parseFloat(newRoomRent),
      is_occupied: false,
      unit_type: newRoomUnitType,
    });
    setAddingRoom(false);
    if (error) {
      setEditPropertyError(error.message);
      return;
    }
    setNewRoomNumber('');
    setNewRoomRent('');
    setNewRoomUnitType(UNIT_TYPES[0]);
    await refreshEditRooms();
  };

  const handleSendRequest = async (roomId: string | number) => {
    if (!tenantProfileId) return;
    setRequestSubmitting(true);
    setRequestError('');
    setRequestErrorRoomId(null);
    const { error } = await supabase.from('room_requests').insert({
      room_id: roomId,
      tenant_id: tenantProfileId,
      tenant_name: tenantName,
      tenant_phone: tenantPhone,
    });
    setRequestSubmitting(false);
    if (error) {
      setRequestError(error.message);
      setRequestErrorRoomId(roomId);
      return;
    }
    setSentRequestRoomIds(prev => new Set(prev).add(roomId));
  };

  // Handles input for each OTP digit box and auto-advances to the next box
  // Handles input for each OTP digit box and auto-advances to the next box
  const handleOtpChange = (value: string, index: number) => {
    const newOtp = [...otp];
    newOtp[index] = value;
    setOtp(newOtp);
    if (value && index < 5) inputs.current[index + 1]?.focus();
  };

  // ==================== SPLASH SCREEN ====================
  // ==================== SPLASH SCREEN ====================
  if (screen === 'splash') {
    return (
      <View style={s.container}>
        <Text style={s.title}>Casapay</Text>
        <Text style={s.subtitle}>Rent payments, simplified.</Text>
      </View>
    );
  }

  // ==================== ROLE SELECTION SCREEN ====================
  if (screen === 'roleSelect') {
    return (
      <View style={s.container}>
        <Text style={s.heading}>Welcome to Casapay</Text>
        <Text style={s.subtitle}>How will you be using the app?</Text>
        <TouchableOpacity style={s.cardLandlord} onPress={() => { setRole('landlord'); if (!isSignedIn) setScreen('signUp'); }}>
          <Text style={s.cardIcon}>🏠</Text>
          <Text style={s.cardTitle}>I'm a Landlord</Text>
          <Text style={s.cardDesc}>Manage properties and collect rent</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.cardTenant} onPress={() => { setRole('tenant'); if (!isSignedIn) setScreen('signUp'); }}>
          <Text style={s.cardIcon}>🔑</Text>
          <Text style={s.cardTitle}>I'm a Tenant</Text>
          <Text style={s.cardDesc}>Find rooms and pay rent easily</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ==================== SIGN UP SCREEN ====================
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
            <TextInput style={[s.input, s.inputSpaced]} placeholder="XX XXX XXXX" placeholderTextColor="#556677" keyboardType="phone-pad" value={phone} onChangeText={setPhone} maxLength={10} />
          </View>
        </View>
        <View nativeID="clerk-captcha" />
        {authError ? <Text style={s.errorText}>{authError}</Text> : null}
        <TouchableOpacity
          style={[s.button, (phone.length < 9 || authSubmitting) && s.buttonDisabled]}
          disabled={phone.length < 9 || authSubmitting}
          onPress={handleContinuePhone}
        >
          <Text style={s.buttonText}>{authSubmitting ? 'Sending…' : 'Send OTP Code →'}</Text>
        </TouchableOpacity>
        <Text style={s.terms}>By continuing you agree to our Terms of Service and Privacy Policy</Text>
      </KeyboardAvoidingView>
    );
  }

  // ==================== OTP VERIFICATION SCREEN ====================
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
        {authError ? <Text style={s.errorText}>{authError}</Text> : null}
        <TouchableOpacity
          style={[s.button, (!otpComplete || authSubmitting) && s.buttonDisabled]}
          disabled={!otpComplete || authSubmitting}
          onPress={handleVerifyOtp}
        >
          <Text style={s.buttonText}>{authSubmitting ? 'Verifying…' : 'Verify & Continue →'}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={handleContinuePhone}><Text style={s.resend}>Didn't receive it? Resend code</Text></TouchableOpacity>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'completeProfile') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ alignItems: 'center', paddingTop: 60, paddingBottom: 24 }}>
          <Text style={s.heading}>🔑 Complete Your Profile</Text>
          <Text style={s.subtitle}>Landlords use this to confirm who's renting before approving a request</Text>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Full Name</Text>
            <TextInput style={s.input} placeholder="e.g. Ama Serwaa" placeholderTextColor="#556677" value={newTenantName} onChangeText={setNewTenantName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Age</Text>
            <TextInput style={s.input} placeholder="e.g. 27" placeholderTextColor="#556677" keyboardType="number-pad" value={newTenantAge} onChangeText={setNewTenantAge} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Occupation</Text>
            <TextInput style={s.input} placeholder="e.g. Nurse" placeholderTextColor="#556677" value={newTenantOccupation} onChangeText={setNewTenantOccupation} autoCorrect={false} />
          </View>
          {completeProfileError ? <Text style={s.errorText}>{completeProfileError}</Text> : null}
          <TouchableOpacity
            style={[
              s.button,
              (completeProfileSaving || !newTenantName.trim() || !(parseInt(newTenantAge, 10) > 0) || !newTenantOccupation.trim()) && s.buttonDisabled,
            ]}
            disabled={completeProfileSaving || !newTenantName.trim() || !(parseInt(newTenantAge, 10) > 0) || !newTenantOccupation.trim()}
            onPress={handleCompleteProfile}
          >
            <Text style={s.buttonText}>{completeProfileSaving ? 'Saving…' : 'Continue →'}</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // ==================== LANDLORD DASHBOARD ====================
  if (screen === 'landlordDashboard') {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: '#0A1628' }}>
        <View style={s.dashHeader}>
          <View>
            <Text style={s.dashGreeting}>Good morning 👋</Text>
            <Text style={s.dashName}>{landlordName || 'Landlord'}</Text>
          </View>
          <TouchableOpacity style={s.avatar} onPress={handleSignOut}>
            <Text style={s.avatarText}>{(landlordName || 'L').charAt(0).toUpperCase()}</Text>
          </TouchableOpacity>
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
            <Text style={[s.statNumber, { color: '#2ECC71' }]}>
              GH₵ {landlordPayments.reduce((sum, p) => sum + p.amount, 0).toLocaleString()}
            </Text>
            <Text style={s.statLabel}>This Month</Text>
          </View>
        </View>
        <Text style={s.sectionTitle}>Your Properties</Text>
  
        {landlordLoading ? (
  <View style={{ alignItems: 'center', padding: 40 }}>
    <ActivityIndicator size="large" color="#2ECC71" />
    <Text style={{ color: '#8899AA', marginTop: 12 }}>Loading properties...</Text>
  </View>) : properties.length === 0 ? (
  <View style={{ alignItems: 'center', padding: 40 }}>
    <Text style={{ fontSize: 48, textAlign: 'center' }}>🏠</Text>
    <Text style={{ color: '#FFFFFF', fontSize: 18, fontWeight: 'bold', marginTop: 16, textAlign: 'center' }}>No properties yet</Text>
    <Text style={{ color: '#8899AA', textAlign: 'center', marginTop: 8 }}>Tap the button below to add your first property.</Text>
  </View>) : (
      properties.map(p => {    const propRooms = landlordRooms.filter(r => r.property_id === p.id);
            const occupied = propRooms.filter(r => r.is_occupied).length;
            const paidRoomIds = new Set(landlordPayments.map(pay => pay.room_id));
            const paidCount = propRooms.filter(r => r.is_occupied && paidRoomIds.has(r.id)).length;
            return (
              <TouchableOpacity key={p.id} style={s.propertyCard} onPress={() => openPropertyDetail(p)}>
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
                  {occupied > 0 ? (
                    <Text style={s.collectionText}>💰 {paidCount}/{occupied} paid this month</Text>
                  ) : null}
                </View>
                <Text style={s.arrow}>›</Text>
              </TouchableOpacity>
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
            <TextInput style={s.input} placeholder="e.g. Sunshine Hostel" placeholderTextColor="#556677" value={newPropertyName} onChangeText={setNewPropertyName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Location</Text>
            <TextInput style={s.input} placeholder="e.g. East Legon, Accra" placeholderTextColor="#556677" value={newPropertyLocation} onChangeText={setNewPropertyLocation} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Unit Type</Text>
            <View style={s.unitTypeGrid}>
              {UNIT_TYPES.map(type => (
                <TouchableOpacity
                  key={type}
                  style={[s.unitTypeChip, newPropertyUnitType === type && s.unitTypeChipActive]}
                  onPress={() => setNewPropertyUnitType(type)}
                >
                  <Text style={[s.unitTypeChipText, newPropertyUnitType === type && s.unitTypeChipTextActive]}>{type}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Number of Units</Text>
            <TextInput style={s.input} placeholder="e.g. 4" placeholderTextColor="#556677" keyboardType="number-pad" value={newPropertyRoomCount} onChangeText={setNewPropertyRoomCount} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Rent per Unit (GH₵ / month)</Text>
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

  if (screen === 'propertyDetail') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('landlordDashboard')}>
          <Text style={s.backText}>← Back</Text>
        </TouchableOpacity>
        <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ alignItems: 'center', paddingTop: 60, paddingBottom: 40 }}>
          <Text style={s.heading}>Edit Property</Text>

          <TouchableOpacity style={s.photoPicker} onPress={handlePickPhotoForEdit} disabled={photoUploading}>
            {editPropertyPhotoUri ? (
              <Image source={{ uri: editPropertyPhotoUri }} style={s.photoPickerPreview} />
            ) : (
              <Text style={s.photoPickerIcon}>📷</Text>
            )}
            <Text style={s.photoPickerText}>{photoUploading ? 'Uploading…' : 'Change Photo'}</Text>
          </TouchableOpacity>

          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Property Name</Text>
            <TextInput style={s.input} placeholderTextColor="#556677" value={editPropertyName} onChangeText={setEditPropertyName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Location</Text>
            <TextInput style={s.input} placeholderTextColor="#556677" value={editPropertyLocation} onChangeText={setEditPropertyLocation} autoCorrect={false} />
          </View>
          {editPropertyError ? <Text style={s.errorText}>{editPropertyError}</Text> : null}
          <TouchableOpacity
            style={[s.button, (editPropertySaving || photoUploading || !editPropertyName.trim() || !editPropertyLocation.trim()) && s.buttonDisabled]}
            disabled={editPropertySaving || photoUploading || !editPropertyName.trim() || !editPropertyLocation.trim()}
            onPress={handleSaveProperty}
          >
            <Text style={s.buttonText}>{editPropertySaving ? 'Saving…' : 'Save Changes'}</Text>
          </TouchableOpacity>

          <Text style={[s.sectionTitle, { paddingHorizontal: 0, alignSelf: 'flex-start' }]}>Units</Text>
          {editRooms.map(room => {
            const occupant = roomTenants.find(t => t.room_id === room.id);
            return (
            <View key={room.id} style={s.roomEditRow}>
              <View style={s.unitTypeGrid}>
                {UNIT_TYPES.map(type => (
                  <TouchableOpacity
                    key={type}
                    style={[s.unitTypeChip, room.unit_type === type && s.unitTypeChipActive]}
                    onPress={() => updateEditRoomUnitType(room.id, type)}
                  >
                    <Text style={[s.unitTypeChipText, room.unit_type === type && s.unitTypeChipTextActive]}>{type}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={s.roomEditFields}>
                <TextInput
                  style={s.roomEditInput}
                  value={room.room_number}
                  onChangeText={v => updateEditRoomField(room.id, 'room_number', v)}
                  placeholder="No."
                  placeholderTextColor="#556677"
                  autoCorrect={false}
                />
                <TextInput
                  style={s.roomEditInput}
                  value={String(room.rent_amount)}
                  onChangeText={v => updateEditRoomField(room.id, 'rent_amount', v)}
                  keyboardType="decimal-pad"
                  placeholder="Rent"
                  placeholderTextColor="#556677"
                />
              </View>

              {room.is_occupied && occupant ? (
                <Text style={s.roomTenantInfo}>🧑 {occupant.full_name} · {occupant.phone}</Text>
              ) : null}

              {room.is_occupied && occupant ? (
                landlordPayments.some(p => p.room_id === room.id) ? (
                  <Text style={s.paidBadge}>✅ Paid (this month)</Text>
                ) : logPaymentRoomId === room.id ? (
                  <View style={s.logPaymentForm}>
                    <TextInput
                      style={s.roomEditInput}
                      value={logPaymentAmount}
                      onChangeText={setLogPaymentAmount}
                      keyboardType="decimal-pad"
                      placeholder="Amount"
                      placeholderTextColor="#556677"
                    />
                    <View style={s.methodRow}>
                      {(['Cash', 'Mobile Money', 'Bank Transfer'] as const).map(method => (
                        <TouchableOpacity
                          key={method}
                          style={[s.methodChip, logPaymentMethod === method && s.methodChipActive]}
                          onPress={() => setLogPaymentMethod(method)}
                        >
                          <Text style={[s.methodChipText, logPaymentMethod === method && s.methodChipTextActive]}>{method}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    <View style={s.roomEditActions}>
                      <TouchableOpacity
                        style={s.roomEditSaveBtn}
                        onPress={() => handleLogPayment(room)}
                        disabled={logPaymentSaving || !(parseFloat(logPaymentAmount) > 0)}
                      >
                        <Text style={s.roomEditSaveBtnText}>{logPaymentSaving ? 'Saving…' : 'Confirm'}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={s.roomEditDeleteBtn} onPress={() => setLogPaymentRoomId(null)}>
                        <Text style={s.roomEditDeleteBtnText}>Cancel</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={s.logPaymentBtn}
                    onPress={() => { setLogPaymentRoomId(room.id); setLogPaymentAmount(String(room.rent_amount)); setLogPaymentMethod('Mobile Money'); }}
                  >
                    <Text style={s.logPaymentBtnText}>Log Payment</Text>
                  </TouchableOpacity>
                )
              ) : null}

              {!room.is_occupied && roomRequests.filter(rq => rq.room_id === room.id).length > 0 ? (
                <View style={s.requestsList}>
                  {roomRequests.filter(rq => rq.room_id === room.id).map(rq => (
                    <View key={rq.id} style={s.requestRow}>
                      <Text style={s.requestText}>
                        📩 {rq.tenants?.full_name ?? rq.tenant_name} · {rq.tenants?.phone ?? rq.tenant_phone}
                      </Text>
                      <Text style={s.requestSubText}>
                        {rq.tenants?.age ? `${rq.tenants.age} yrs old` : 'Age not set'} · {rq.tenants?.occupation ?? 'Occupation not set'}
                      </Text>
                      <View style={s.roomEditActions}>
                        <TouchableOpacity style={s.roomEditSaveBtn} onPress={() => handleApproveRequest(rq)} disabled={requestActionId === rq.id}>
                          <Text style={s.roomEditSaveBtnText}>{requestActionId === rq.id ? '…' : 'Approve'}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={s.roomEditDeleteBtn} onPress={() => handleDeclineRequest(rq)} disabled={requestActionId === rq.id}>
                          <Text style={s.roomEditDeleteBtnText}>Decline</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}

              {confirmDeleteRoomId === room.id ? (
                <View>
                  <Text style={s.confirmDeleteText}>Remove Room {room.room_number}? This can't be undone.</Text>
                  <View style={s.roomEditActions}>
                    <TouchableOpacity style={s.roomEditSaveBtn} onPress={() => setConfirmDeleteRoomId(null)}>
                      <Text style={s.roomEditSaveBtnText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={s.roomEditDeleteBtn} onPress={() => handleDeleteRoom(room)} disabled={savingRoomId === room.id}>
                      <Text style={s.roomEditDeleteBtnText}>{savingRoomId === room.id ? '…' : 'Confirm Delete'}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={s.roomEditActions}>
                  <TouchableOpacity
                    style={[s.roomEditToggle, room.is_occupied && s.roomEditToggleTaken]}
                    onPress={() => toggleEditRoomOccupied(room.id)}
                  >
                    <Text style={[s.roomEditToggleText, room.is_occupied && s.roomEditToggleTextTaken]}>
                      {room.is_occupied ? 'Taken' : 'Available'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.roomEditSaveBtn} onPress={() => handleSaveRoom(room)} disabled={savingRoomId === room.id}>
                    <Text style={s.roomEditSaveBtnText}>{savingRoomId === room.id ? '…' : 'Save'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.roomEditDeleteBtn} onPress={() => setConfirmDeleteRoomId(room.id)} disabled={savingRoomId === room.id}>
                    <Text style={s.roomEditDeleteBtnText}>Delete</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
            );
          })}

          <View style={s.addRoomRow}>
            <View style={s.unitTypeGrid}>
              {UNIT_TYPES.map(type => (
                <TouchableOpacity
                  key={type}
                  style={[s.unitTypeChip, newRoomUnitType === type && s.unitTypeChipActive]}
                  onPress={() => setNewRoomUnitType(type)}
                >
                  <Text style={[s.unitTypeChipText, newRoomUnitType === type && s.unitTypeChipTextActive]}>{type}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={s.roomEditFields}>
              <TextInput style={s.roomEditInput} value={newRoomNumber} onChangeText={setNewRoomNumber} placeholder="No." placeholderTextColor="#556677" autoCorrect={false} />
              <TextInput style={s.roomEditInput} value={newRoomRent} onChangeText={setNewRoomRent} keyboardType="decimal-pad" placeholder="Rent" placeholderTextColor="#556677" />
            </View>
            <TouchableOpacity
              style={[s.addRoomBtn, (addingRoom || !newRoomNumber.trim() || !(parseFloat(newRoomRent) > 0)) && s.buttonDisabled]}
              disabled={addingRoom || !newRoomNumber.trim() || !(parseFloat(newRoomRent) > 0)}
              onPress={handleAddRoom}
            >
              <Text style={s.addRoomBtnText}>{addingRoom ? '…' : '+ Add Unit'}</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // ==================== TENANT DASHBOARD ====================
  if (screen === 'tenantDashboard') {
    
    return (
      <ScrollView style={{ flex: 1, backgroundColor: '#0A1628' }}>
        <View style={s.dashHeader}>
          <View>
            <Text style={s.dashGreeting}>Good morning 👋</Text>
            <Text style={s.dashName}>{tenantName || 'Tenant'}</Text>
          </View>
          <TouchableOpacity style={[s.avatar, { backgroundColor: '#3498DB' }]} onPress={handleSignOut}>
            <Text style={s.avatarText}>{(tenantName || 'T').charAt(0).toUpperCase()}</Text>
          </TouchableOpacity>
        </View>
        {tenantRoomLoading ? (
          <ActivityIndicator color="#3498DB" style={{ marginTop: 20 }} />
        ) : tenantRoomInfo ? (
          <View style={s.rentCard}>
            <View style={s.rentCardTop}>
              <Text style={s.rentCardLabel}>{tenantRoomPaid ? 'Rent Status' : 'Rent Due'}</Text>
              {!tenantRoomPaid ? <Text style={s.rentCardDate}>This month</Text> : null}
            </View>
            <Text style={s.rentCardAmount}>GH₵ {tenantRoomInfo.rent_amount}</Text>
            <Text style={s.rentCardRoom}>{tenantRoomInfo.unit_type ?? 'Unit'} {tenantRoomInfo.room_number} — {tenantRoomInfo.property_name}</Text>
            {tenantRoomPaid ? (
              <Text style={s.paidBadge}>✅ Paid this month</Text>
            ) : (
              <TouchableOpacity style={s.payButton} onPress={() => setScreen('payment')}>
                <Text style={s.payButtonText}>💳 Pay Rent Now</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <View style={s.rentCard}>
            <Text style={s.rentCardLabel}>No room yet</Text>
            <Text style={s.rentCardRoom}>Request an available room below to get started.</Text>
          </View>
        )}
        <Text style={s.sectionTitle}>Available Units</Text>
        {tenantLoading ? (
          <View style={{ alignItems: 'center', padding: 40 }}>
            <ActivityIndicator size="large" color="#3498DB" />
            <Text style={{ color: '#8899AA', marginTop: 12 }}>Loading rooms...</Text>
          </View>
        ) : tenantRooms.length === 0 ? (
          <View style={{ alignItems: 'center', padding: 40 }}>
            <Text style={{ fontSize: 48, textAlign: 'center' }}>🔑</Text>
            <Text style={{ color: '#FFFFFF', fontSize: 18, fontWeight: 'bold', marginTop: 16, textAlign: 'center' }}>No rooms available</Text>
            <Text style={{ color: '#8899AA', textAlign: 'center', marginTop: 8 }}>Check back soon for available rooms.</Text>
          </View>
        ) : (
          tenantRooms.map(r => (
            <View key={r.id} style={s.roomCard}>
              {r.properties?.photo_url ? (
                <Image source={{ uri: r.properties.photo_url }} style={s.roomThumb} />
              ) : null}
              <View style={s.roomInfo}>
                <TouchableOpacity
                  style={s.roomHeader}
                  onPress={() => setExpandedUnitIds(prev => {
                    const next = new Set(prev);
                    if (next.has(r.id)) next.delete(r.id); else next.add(r.id);
                    return next;
                  })}
                >
                  <Text style={s.roomName}>{r.unit_type ?? 'Unit'}</Text>
                  <Text style={[s.roomBadge, r.is_occupied && s.roomBadgeTaken]}>
                    {r.is_occupied ? 'Taken' : 'Available'}
                  </Text>
                </TouchableOpacity>
                {expandedUnitIds.has(r.id) ? (
                  <Text style={s.roomUnitNumber}>Unit {r.room_number} · tap to hide</Text>
                ) : (
                  <Text style={s.roomUnitNumber}>Tap for unit number</Text>
                )}
                <Text style={s.roomProperty}>🏠 {r.properties?.name ?? 'Unknown property'}</Text>
                <Text style={s.roomLocation}>📍 {r.properties?.location ?? ''}</Text>
                <Text style={s.roomPrice}>GH₵ {r.rent_amount}<Text style={s.roomPer}>/month</Text></Text>

                {!r.is_occupied && !tenantRoomId ? (
                  sentRequestRoomIds.has(r.id) ? (
                    <Text style={s.requestSentText}>✓ Request Sent</Text>
                  ) : (
                    <>
                      <TouchableOpacity
                        style={s.requestButton}
                        onPress={() => handleSendRequest(r.id)}
                        disabled={requestSubmitting}
                      >
                        <Text style={s.requestButtonText}>{requestSubmitting ? 'Sending…' : 'Request to Rent'}</Text>
                      </TouchableOpacity>
                      {requestError && requestErrorRoomId === r.id ? <Text style={s.errorText}>{requestError}</Text> : null}
                    </>
                  )
                ) : null}
              </View>
            </View>
          ))
        )}
      </ScrollView>
    );
  }

  // ==================== PAYMENT SCREEN ====================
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
          <Text style={s.paymentAmount}>GH₵ {tenantRoomInfo?.rent_amount ?? 0}</Text>
          <Text style={s.paymentRoom}>{tenantRoomInfo?.unit_type ?? 'Unit'} {tenantRoomInfo?.room_number} — {tenantRoomInfo?.property_name}</Text>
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
            <TextInput style={[s.input, s.inputSpaced]} placeholder="XX XXX XXXX" placeholderTextColor="#556677" keyboardType="phone-pad" maxLength={10} />
          </View>
        </View>
        <TouchableOpacity style={s.confirmPayButton}>
          <Text style={s.confirmPayText}>💳 Confirm Payment — GH₵ {tenantRoomInfo?.rent_amount ?? 0}</Text>
        </TouchableOpacity>
        <Text style={s.paymentNote}>
          🔒 Secured by Paystack. You'll receive a prompt on your phone to approve the payment.
        </Text>
      </ScrollView>
    );
  }

  if (screen === 'kycUpload') {

if (kycSuccess) {
return (
<View style={[s.container, { justifyContent: 'center' }]}>
<Text style={{ fontSize: 60, textAlign: 'center' }}>✅</Text>
<Text style={[s.heading, { marginTop: 16 }]}>Submitted!</Text>
<Text style={s.subtitle}>Your Ghana Card has been submitted. Verification usually takes 24 to 48 hours.</Text>
<TouchableOpacity style={s.button} onPress={() => setScreen('tenantDashboard')}>
<Text style={s.buttonText}>Back to Dashboard</Text>
</TouchableOpacity>
</View>
);
}

return (
<ScrollView style={{ flex: 1, backgroundColor: '#0A1628' }}>
<View style={s.dashHeader}>
<TouchableOpacity onPress={() => setScreen('tenantDashboard')}>
<Text style={s.backText}>← Back</Text>
</TouchableOpacity>
<Text style={s.heading}>Verify Identity</Text>
<View style={{ width: 40 }} />
</View>
<Text style={[s.subtitle, { marginHorizontal: 24 }]}>Upload a clear photo of your Ghana Card to verify your identity. This helps landlords trust you as a tenant.</Text>
<TouchableOpacity onPress={pickImage} style={{ margin: 16, backgroundColor: '#1A2E4A', borderRadius: 16, padding: 40, alignItems: 'center', borderWidth: 2, borderColor: '#F39C12', borderStyle: 'dashed' }}>
{kycImage ? (
<Image source={{ uri: kycImage }} style={{ width: 280, height: 180, borderRadius: 12 }} />
) : (
<>
<Text style={{ fontSize: 48, textAlign: 'center' }}>📷</Text>
<Text style={{ color: '#F39C12', marginTop: 12, fontSize: 16, textAlign: 'center' }}>Tap to upload your Ghana Card</Text>
</>
)}
</TouchableOpacity>
<TouchableOpacity style={[s.button, { margin: 16 }, (!kycImage || kycLoading) && s.buttonDisabled]} disabled={!kycImage || kycLoading} onPress={submitKyc}>
{kycLoading ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>Submit Ghana Card</Text>}
</TouchableOpacity>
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
  input: { flex: 1, backgroundColor: '#1A2E4A', borderRadius: 12, padding: 16, color: '#FFFFFF', fontSize: 18, borderWidth: 1, borderColor: '#2A3E5A' },
  inputSpaced: { letterSpacing: 2 },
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
  collectionText: { color: '#2ECC71', fontSize: 12, marginTop: 6 },
  arrow: { color: '#8899AA', fontSize: 24 },
  addButton: { margin: 16, backgroundColor: '#1A2E4A', borderRadius: 14, padding: 16, alignItems: 'center', borderWidth: 2, borderColor: '#2ECC71' },
  addButtonText: { color: '#2ECC71', fontSize: 16, fontWeight: 'bold' },
  roomEditRow: { width: '100%', backgroundColor: '#1A2E4A', borderRadius: 14, padding: 12, marginBottom: 10 },
  roomEditFields: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  roomEditInput: { flex: 1, backgroundColor: '#0A1628', borderRadius: 10, padding: 10, color: '#FFFFFF', fontSize: 14, borderWidth: 1, borderColor: '#2A3E5A' },
  roomEditToggle: { flex: 1, backgroundColor: '#1A3A2A', borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  roomEditToggleTaken: { backgroundColor: '#3A1A1A' },
  roomEditToggleText: { color: '#2ECC71', fontSize: 12, fontWeight: 'bold' },
  roomEditToggleTextTaken: { color: '#E74C3C' },
  roomEditActions: { flexDirection: 'row', gap: 8 },
  confirmDeleteText: { color: '#E74C3C', fontSize: 13, marginBottom: 8 },
  roomEditSaveBtn: { flex: 1, backgroundColor: '#2ECC71', borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  roomEditSaveBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: 'bold' },
  roomEditDeleteBtn: { flex: 1, backgroundColor: 'transparent', borderRadius: 10, paddingVertical: 8, alignItems: 'center', borderWidth: 1, borderColor: '#E74C3C' },
  roomEditDeleteBtnText: { color: '#E74C3C', fontSize: 13, fontWeight: 'bold' },
  addRoomRow: { width: '100%', backgroundColor: '#1A2E4A', borderRadius: 14, padding: 12, marginTop: 8, borderWidth: 2, borderColor: '#2ECC71', borderStyle: 'dashed' },
  addRoomBtn: { backgroundColor: '#2ECC71', borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  addRoomBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: 'bold' },
  roomTenantInfo: { color: '#3498DB', fontSize: 12, marginBottom: 8 },
  paidBadge: { color: '#2ECC71', fontSize: 12, fontWeight: 'bold', marginBottom: 8 },
  logPaymentBtn: { backgroundColor: '#2ECC71', borderRadius: 10, paddingVertical: 10, alignItems: 'center', marginBottom: 8 },
  logPaymentBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: 'bold' },
  logPaymentForm: { marginBottom: 8, gap: 8 },
  unitTypeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  unitTypeChip: { backgroundColor: '#1A2E4A', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12, borderWidth: 1, borderColor: '#2A3E5A' },
  unitTypeChipActive: { backgroundColor: '#1A3A2A', borderColor: '#2ECC71' },
  unitTypeChipText: { color: '#8899AA', fontSize: 12 },
  unitTypeChipTextActive: { color: '#2ECC71', fontWeight: 'bold' },
  methodRow: { flexDirection: 'row', gap: 6 },
  methodChip: { flex: 1, backgroundColor: '#0A1628', borderRadius: 8, paddingVertical: 8, alignItems: 'center', borderWidth: 1, borderColor: '#2A3E5A' },
  methodChipActive: { backgroundColor: '#1A3A2A', borderColor: '#2ECC71' },
  methodChipText: { color: '#8899AA', fontSize: 11 },
  methodChipTextActive: { color: '#2ECC71', fontWeight: 'bold' },
  requestsList: { marginBottom: 8, gap: 8 },
  requestRow: { backgroundColor: '#0A1628', borderRadius: 10, padding: 10 },
  requestText: { color: '#FFFFFF', fontSize: 12, marginBottom: 2 },
  requestSubText: { color: '#8899AA', fontSize: 11, marginBottom: 6 },
  requestButton: { marginTop: 10, backgroundColor: '#3498DB', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  requestButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: 'bold' },
  requestSentText: { marginTop: 10, color: '#2ECC71', fontSize: 13, fontWeight: 'bold' },
  requestForm: { marginTop: 10, gap: 8 },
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
  roomUnitNumber: { color: '#3498DB', fontSize: 11, marginBottom: 6 },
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
