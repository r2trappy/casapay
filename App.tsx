import { useState, useRef, useEffect } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, TextInput, KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator, Image, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { decode as decodeBase64 } from 'base64-arraybuffer';
import { WebView } from 'react-native-webview';
import * as DocumentPicker from 'expo-document-picker';
import { AuthProvider, useAuth } from './auth';
import { DOJAH_ENABLED, PLATFORM_FEE_DISPLAY_PERCENT } from './config';
import { registerForPushNotifications, scheduleRentReminders, cancelRentReminders } from './notifications';
import { planRentReminders } from './rentReminders';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFonts, Outfit_500Medium, Outfit_600SemiBold, Outfit_700Bold } from '@expo-google-fonts/outfit';
import { Manrope_400Regular, Manrope_500Medium, Manrope_600SemiBold, Manrope_700Bold } from '@expo-google-fonts/manrope';
import { supabase } from './supabase';
import { authErrorMessage } from './authErrors';
import { supabaseErrorMessage, edgeFunctionErrorMessage } from './supabaseErrors';
import { legalNameMatchesResolved, MIN_APPROVAL_REASON_LENGTH } from './supabase/functions/_shared/nameMatch';
import { evaluatePassword, PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH, STRENGTH_LABELS } from './passwordPolicy';
import { LEGAL_DOCS, type LegalDocKind } from './legal';
import { computeTotalOwed, computeOverdueMonths, paidMonthsAtOrAboveRent, getMonthsBack, getCurrentMonthStart, formatMonthLabel, HISTORY_MONTHS_LOOKBACK, type OwedBreakdown } from './rentBalance';

// Mirrors the same check in the dojah-verify Edge Function - checked here
// too so a mistyped number is caught before a camera capture is even asked
// for, not just before the (billed) API call.
const GHANA_CARD_NUMBER_PATTERN = /^GHA-\d{9}-\d$/;

const formatPhoneNumber = (raw: string) => {
  const trimmed = raw.replace(/[\s-]/g, '');
  return trimmed.startsWith('+') ? trimmed : `+233${trimmed.replace(/^0/, '')}`;
};
const isOptionalPhoneValid = (raw: string) => raw.trim() === '' || /^\+\d{10,15}$/.test(formatPhoneNumber(raw));
const storedPhone = (raw: string) => (raw.trim() === '' ? '' : formatPhoneNumber(raw));
const PHONE_INVALID_MESSAGE = 'Enter a valid phone number, or leave it blank.';
const AUTH_UNREACHABLE_MESSAGE = 'We could not reach the sign-in service. Check your connection and refresh the page.';

const COLORS = {
  bg: '#0B1220',
  surface: '#16233A',
  surface2: '#1C2E4A',
  surface3: '#22374F',
  border: 'rgba(255,255,255,0.08)',
  text: '#F5F7FA',
  textSecondary: '#9AA7BD',
  textMuted: '#8799AF',
  emerald: '#34D399',
  emeraldDeep: '#0F9B72',
  violet: '#A78BFA',
  violetDeep: '#6D4FC2',
  amber: '#F2B84B',
  red: '#EF5A5A',
};

const FONT_DISPLAY_MEDIUM = 'Outfit_500Medium';
const FONT_DISPLAY = 'Outfit_600SemiBold';
const FONT_DISPLAY_BOLD = 'Outfit_700Bold';
const FONT_BODY = 'Manrope_500Medium';
const FONT_BODY_REGULAR = 'Manrope_400Regular';
const FONT_BODY_BOLD = 'Manrope_700Bold';


const CARD_SHADOW = {
  shadowColor: '#000000',
  shadowOffset: { width: 0, height: 10 },
  shadowOpacity: 0.35,
  shadowRadius: 20,
  elevation: 6,
};

// Plain-language per-month breakdown of what's owed, shown to both the
// tenant (their own rent) and the landlord (a tenant's rent) so a partial
// payment made in a since-elapsed month stays visible instead of silently
// disappearing once the calendar rolls to the next month. Only renders the
// list once more than one month is owed - a single owed month already reads
// clearly from the headline amount above it.
function RentOwedBreakdown({ breakdown, textStyle }: { breakdown: OwedBreakdown; textStyle: object }) {
  if (breakdown.months.length <= 1) return null;
  return (
    <View style={{ marginTop: 2, marginBottom: 4 }}>
      {breakdown.months.map(m => (
        <Text key={m.month} style={textStyle}>
          {formatMonthLabel(m.month)}: GH₵{m.remaining} remaining ({m.amountPaid > 0 ? `GH₵${m.amountPaid} paid of GH₵${m.rentAmount}` : 'not yet paid'})
        </Text>
      ))}
    </View>
  );
}

// A password field with a show/hide toggle - used on every screen that
// collects a password (sign up and sign in alike).
function PasswordInput({
  value,
  onChangeText,
  placeholder,
  visible,
  onToggleVisible,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder: string;
  visible: boolean;
  onToggleVisible: () => void;
}) {
  return (
    <View style={{ position: 'relative', justifyContent: 'center' }}>
      <TextInput
        style={[s.input, { paddingRight: 44 }]}
        placeholder={placeholder}
        placeholderTextColor={COLORS.textMuted}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={PASSWORD_MAX_LENGTH}
        value={value}
        onChangeText={onChangeText}
      />
      <TouchableOpacity
        onPress={onToggleVisible}
        style={{ position: 'absolute', right: 14, padding: 4 }}
        accessibilityLabel={visible ? 'Hide password' : 'Show password'}
      >
        <Feather name={visible ? 'eye-off' : 'eye'} size={18} color={COLORS.textMuted} />
      </TouchableOpacity>
    </View>
  );
}

// Live checklist shown under a new password field, driven entirely by
// passwordPolicy.ts (evaluatePassword) - the same rules the submit button
// gates on, so this can never show something as satisfied that the backend
// would still reject. A segmented strength meter backs the "not easily
// guessable" rule, since strength is a spectrum Clerk judges holistically
// (via zxcvbn), not a simple pass/fail character-class check.
function PasswordChecklist({ password }: { password: string }) {
  const { checks, score, strengthLabel } = evaluatePassword(password);
  const strengthColors = [COLORS.red, COLORS.red, COLORS.amber, COLORS.emerald, COLORS.emerald];
  return (
    <View style={{ marginTop: -8, marginBottom: 16 }}>
      {checks.map(check => (
        <View key={check.key} style={s.iconRow}>
          <Feather name={check.passed ? 'check-circle' : 'circle'} size={13} color={check.passed ? COLORS.emerald : COLORS.textMuted} />
          <Text style={[s.passwordCheckText, check.passed && s.passwordCheckTextDone]}>{check.label}</Text>
        </View>
      ))}
      {password.length > 0 ? (
        <View style={{ flexDirection: 'row', gap: 4, marginTop: 6, marginBottom: 2 }}>
          {STRENGTH_LABELS.slice(1).map((_, i) => (
            <View
              key={i}
              style={{
                flex: 1,
                height: 4,
                borderRadius: 2,
                backgroundColor: i <= score ? strengthColors[score] : COLORS.surface3,
              }}
            />
          ))}
        </View>
      ) : null}
      <Text style={s.passwordHint}>
        {password.length > 0 ? `Strength: ${strengthLabel}. ` : ''}
      </Text>
    </View>
  );
}

function Avatar({ label, colors, photoUrl }: { label: string; colors: [string, string]; photoUrl?: string | null }) {
  const [failed, setFailed] = useState(false);
  if (photoUrl && !failed) {
    return <Image source={{ uri: photoUrl }} style={s.avatar} onError={() => setFailed(true)} />;
  }
  return (
    <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 0.6, y: 1 }} style={s.avatar}>
      <Text style={s.avatarText}>{label.charAt(0).toUpperCase()}</Text>
    </LinearGradient>
  );
}

type Screen = 'splash' | 'onboarding' | 'roleSelect' | 'emailSignUp' | 'emailSignIn' | 'emailVerify' | 'forgotPassword' | 'resetPassword' | 'newPassword' | 'completeProfile' | 'editProfile' | 'landlordDashboard' | 'editLandlordProfile' | 'requests' | 'payouts' | 'payoutDetails' | 'tenantDashboard' | 'browseRooms' | 'browsePropertyRooms' | 'payment' | 'addProperty' | 'propertyDetail' | 'verifyIdentity' | 'landlordVerify' | 'landlordReview' | 'adminReview' | 'legal';
const OTP_LENGTH = 8;
const emptyOtp = () => Array.from({ length: OTP_LENGTH }, () => '');
type Role = 'landlord' | 'tenant' | null;
type PickedFile = { uri: string; name: string; mimeType: string; bytes: ArrayBuffer };
type PayoutRequest = { id: string; kind: string; network: string; momo_number: string; account_name: string; status: string; requested_at: string; hold_until: string };
type AdminPaymentReview = { payment_id: string; created_at: string; paid_for_month: string | null; amount: number | string; status: string; flagged_at: string | null; flag_reason: string | null; reference: string | null; platform_share: number | string | null; paystack_fee: number | string | null; landlord_share: number | string | null; tenant_name: string | null; landlord_name: string | null; property_name: string | null; room_number: string | null };
type AdminPayoutRequest = { request_id: string; landlord_id: string; kind: string; first_name: string | null; last_name: string | null; legal_first_name: string | null; legal_last_name: string | null; email: string | null; network: string; momo_number: string; account_name: string; previous_network: string | null; previous_momo_number: string | null; previous_account_name: string | null; requested_at: string; hold_until: string };
type AdminPending = { landlord_id: string; first_name: string | null; last_name: string | null; email: string | null; phone: string | null; submitted_at: string; ghana_card_number: string; card_front_path: string; card_back_path: string; selfie_path: string; document_path: string; legal_first_name: string | null; legal_last_name: string | null; payout_network: string | null; payout_momo_number: string | null; payout_account_name: string | null; payout_resolved_at: string | null; payout_resolve_error: string | null };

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
type TenantRoom = Room & { properties: { name: string; location: string; photo_url: string | null; created_at: string } | null };
type RoomRequest = {
  id: number | string;
  room_id: number | string;
  tenant_id: number | string | null;
  tenant_name: string;
  tenant_phone: string;
  status: string;
  created_at: string;
  tenants: { first_name: string | null; last_name: string | null; phone: string | null; date_of_birth: string | null; occupation: string | null } | null;
};
type Payment = { id: number | string; room_id: number | string; tenant_id: number | string | null; amount: number; method: string; status: string; paid_for_month: string; paid_at: string | null; note: string | null; provider_transaction_id?: string | null; landlord_share?: number | null; created_at?: string };
type Tenant = { id: number | string; user_id: string | null; first_name: string | null; last_name: string | null; phone: string | null; email?: string | null; room_id: number | string | null; date_of_birth: string | null; occupation: string | null; created_at?: string; room_assigned_at?: string | null };


// getCurrentMonthStart, getMonthsBack, HISTORY_MONTHS_LOOKBACK,
// computeOverdueMonths, and paidMonthsAtOrAboveRent live in ./rentBalance
// now, alongside computeTotalOwed - kept there so the balance math can run
// standalone under plain `node` for rentBalance.test.ts.

// Builds a display name from first/last name parts, tolerating either
// being missing (e.g. legacy single-word names backfilled with no
// last_name) rather than showing a stray leading/trailing space.
const formatFullName = (firstName: string | null | undefined, lastName?: string | null): string =>
  [firstName, lastName].filter(Boolean).join(' ').trim();

// Age is derived from date_of_birth on every read, never stored - a stored
// age goes stale the moment a birthday passes. dateOfBirth is a
// 'YYYY-MM-DD' string (as Postgres returns a `date` column). Returns null
// if there's no birthdate on file yet.
const calculateAge = (dateOfBirth: string | null | undefined): number | null => {
  if (!dateOfBirth) return null;
  const [year, month, day] = dateOfBirth.split('-').map(Number);
  if (!year || !month || !day) return null;
  const today = new Date();
  let age = today.getFullYear() - year;
  const hadBirthdayThisYear = today.getMonth() + 1 > month || (today.getMonth() + 1 === month && today.getDate() >= day);
  if (!hadBirthdayThisYear) age--;
  return age;
};

const MIN_TENANT_AGE = 18;

// Validates a day/month/year triple typed into the Complete Your
// Profile / Edit Profile forms: must be a real calendar date, not in the
// future, and the tenant must be at least MIN_TENANT_AGE. Returns an error
// message, or null if the date is valid. Returning the formatted
// 'YYYY-MM-DD' string alongside lets callers avoid re-deriving it.
function validateDateOfBirth(day: string, month: string, year: string): { error: string | null; formatted: string | null } {
  const d = parseInt(day, 10);
  const m = parseInt(month, 10);
  const y = parseInt(year, 10);
  if (!d || !m || !y) return { error: 'Enter your full date of birth.', formatted: null };
  if (y < 1900 || y > 9999) return { error: 'Enter a valid year.', formatted: null };
  const date = new Date(y, m - 1, d);
  // Date rolls invalid day/month combinations over (e.g. Feb 30 -> Mar 2) -
  // comparing the parts back out catches that instead of silently accepting it.
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    return { error: 'Enter a valid date.', formatted: null };
  }
  if (date.getTime() > Date.now()) return { error: 'Date of birth cannot be in the future.', formatted: null };
  const formatted = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const age = calculateAge(formatted);
  if (age === null || age < MIN_TENANT_AGE) return { error: `You must be at least ${MIN_TENANT_AGE} to use CasaRentPay.`, formatted: null };
  return { error: null, formatted };
}

type BrowseProperty = {
  propertyId: number | string;
  name: string;
  location: string;
  photo_url: string | null;
  created_at: string;
  availableCount: number;
  totalCount: number;
};

// Groups the flat tenant-facing rooms list (each row carries its own
// embedded property) into one card per property, for the browse-by-property
// flow — no separate properties query needed since every room already
// carries its property's fields.
function groupRoomsByProperty(rooms: TenantRoom[]): BrowseProperty[] {
  const byProperty = new Map<number | string, BrowseProperty>();
  for (const r of rooms) {
    if (!r.properties) continue;
    let entry = byProperty.get(r.property_id);
    if (!entry) {
      entry = {
        propertyId: r.property_id,
        name: r.properties.name,
        location: r.properties.location,
        photo_url: r.properties.photo_url,
        created_at: r.properties.created_at,
        availableCount: 0,
        totalCount: 0,
      };
      byProperty.set(r.property_id, entry);
    }
    entry.totalCount++;
    if (!r.is_occupied) entry.availableCount++;
  }
  return Array.from(byProperty.values());
}

export default function App() {
  const [fontsLoaded] = useFonts({
    Outfit_500Medium,
    Outfit_600SemiBold,
    Outfit_700Bold,
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
  });

  if (!fontsLoaded) {
    return <View style={{ flex: 1, backgroundColor: COLORS.bg }} />;
  }

  return (
    <AuthProvider>
      <AppScreens />
    </AuthProvider>
  );
}

function AppScreens() {
  const { session, user, loading: authLoading, signOut } = useAuth();
  const authLoaded = !authLoading;
  const isSignedIn = !!session;

  // Identity verification (Dojah): Ghana Card lookup + selfie liveness +
  // face match, run server-side by the dojah-verify Edge Function. These
  // mirror kyc_status on whichever profile (tenant or landlord) is
  // currently verifying, so gated actions (paying rent, listing a room)
  // can check them without a round trip.
  const [tenantKycStatus, setTenantKycStatus] = useState<string | null>(null);
  const [landlordKycStatus, setLandlordKycStatus] = useState<string | null>(null);
  const tenantNeedsVerification = DOJAH_ENABLED && tenantKycStatus !== 'approved';
  const landlordApproved = landlordKycStatus === 'approved';
  const [isAdmin, setIsAdmin] = useState(false);
  const [landlordKycSubmittedAt, setLandlordKycSubmittedAt] = useState<string | null>(null);
  const [landlordKycReason, setLandlordKycReason] = useState<string | null>(null);
  const [lvCard, setLvCard] = useState('');
  const [lvFirstName, setLvFirstName] = useState('');
  const [lvLastName, setLvLastName] = useState('');
  const [lvNetwork, setLvNetwork] = useState<'MTN' | 'Vodafone' | 'AirtelTigo' | ''>('');
  const [lvPayout, setLvPayout] = useState('');
  const [lvFront, setLvFront] = useState<PickedFile | null>(null);
  const [lvBack, setLvBack] = useState<PickedFile | null>(null);
  const [lvSelfie, setLvSelfie] = useState<PickedFile | null>(null);
  const [lvDoc, setLvDoc] = useState<PickedFile | null>(null);
  const [lvSubmitting, setLvSubmitting] = useState(false);
  const [lvError, setLvError] = useState('');
  const [adminQueue, setAdminQueue] = useState<AdminPending[]>([]);
  const [adminLoading, setAdminLoading] = useState(true);
  const [adminError, setAdminError] = useState('');
  const [adminDocs, setAdminDocs] = useState<Record<string, { label: string; url: string }[]>>({});
  const [adminBusyId, setAdminBusyId] = useState<string | null>(null);
  const [adminRejectingId, setAdminRejectingId] = useState<string | null>(null);
  const [adminReason, setAdminReason] = useState('');
  const [adminApprovingId, setAdminApprovingId] = useState<string | null>(null);

  const [verifyRole, setVerifyRole] = useState<'tenant' | 'landlord' | null>(null);
  const [verifyCardNumber, setVerifyCardNumber] = useState('');
  const [verifyIdPhoto, setVerifyIdPhoto] = useState<{ uri: string; base64: string } | null>(null);
  const [verifySelfie, setVerifySelfie] = useState<{ uri: string; base64: string } | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [verifySuccess, setVerifySuccess] = useState(false);

  // Navigated to instead of the gated action (paying rent, listing a room)
  // whenever the relevant profile isn't kyc_status 'approved' yet.
  const startVerification = (role: 'tenant' | 'landlord') => {
    if (!DOJAH_ENABLED) return;
    setVerifyRole(role);
    setVerifyCardNumber('');
    setVerifyIdPhoto(null);
    setVerifySelfie(null);
    setVerifyError('');
    setVerifySuccess(false);
    setScreen('verifyIdentity');
  };

  // Camera capture only (never the photo library) - a picked-from-library
  // image would defeat the point of a liveness check. Re-encoding to a
  // real JPEG avoids the same HEIC-on-iOS issue pickAndUploadPhoto (below)
  // handles. Getting the base64 straight from manipulateAsync's own
  // `base64: true` option - rather than a follow-up
  // `new File(uri).base64()`, as pickAndUploadPhoto does for its separate
  // ArrayBuffer-upload need - matters here: expo-file-system's new File
  // API has no web implementation at all (its .web.ts shim is a bare
  // constructor with no methods), so `new File(...).base64()` throws
  // "this.validatePath is not a function" on web. manipulateAsync has a
  // real web implementation, so this works on every platform.
  const captureVerificationPhoto = async (cameraType: ImagePicker.CameraType): Promise<{ uri: string; base64: string } | null> => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      throw new Error('Camera permission is required to verify your identity.');
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7, cameraType });
    if (result.canceled) return null;
    const manipulated = await manipulateAsync(result.assets[0].uri, [], { compress: 0.7, format: SaveFormat.JPEG, base64: true });
    if (!manipulated.base64) throw new Error('Could not process the photo. Please try again.');
    return { uri: manipulated.uri, base64: manipulated.base64 };
  };

  const pickVerifyIdPhoto = async () => {
    setVerifyError('');
    try {
      const photo = await captureVerificationPhoto(ImagePicker.CameraType.back);
      if (photo) setVerifyIdPhoto(photo);
    } catch (err) {
      setVerifyError((err as Error).message);
    }
  };

  const pickVerifySelfie = async () => {
    setVerifyError('');
    try {
      const photo = await captureVerificationPhoto(ImagePicker.CameraType.front);
      if (photo) setVerifySelfie(photo);
    } catch (err) {
      setVerifyError((err as Error).message);
    }
  };

  const submitVerification = async () => {
    if (!verifyRole || !verifyIdPhoto || !verifySelfie) return;
    const cardNumber = verifyCardNumber.trim().toUpperCase();
    if (!GHANA_CARD_NUMBER_PATTERN.test(cardNumber)) {
      setVerifyError('Enter a valid Ghana Card number, e.g. GHA-123456789-0.');
      return;
    }
    setVerifyLoading(true);
    setVerifyError('');
    const { data, error } = await supabase.functions.invoke('dojah-verify', {
      body: {
        role: verifyRole,
        ghanaCardNumber: cardNumber,
        idImageBase64: verifyIdPhoto.base64,
        selfieImageBase64: verifySelfie.base64,
      },
    });
    setVerifyLoading(false);
    if (error || !data) {
      setVerifyError(await edgeFunctionErrorMessage(error, 'Verification failed. Please try again.'));
      return;
    }
    if (data.status !== 'approved') {
      setVerifyError(data.message ?? 'Verification failed. Please try again.');
      return;
    }
    if (verifyRole === 'tenant') setTenantKycStatus('approved');
    else setLandlordKycStatus('approved');
    setVerifySuccess(true);
  };


  const [screen, setScreen] = useState<Screen>('splash');
  // The legal screen is reachable from more than one sign-up screen, so it
  // remembers where to go back to instead of hardcoding a parent.
  const [legalDoc, setLegalDoc] = useState<LegalDocKind>('privacy');
  const [legalReturnScreen, setLegalReturnScreen] = useState<Screen>('emailSignUp');
  const openLegal = (kind: LegalDocKind) => {
    setLegalDoc(kind);
    setLegalReturnScreen(screen);
    setScreen('legal');
  };
  const termsNotice = (
    <Text style={s.terms}>
      By continuing you agree to our{' '}
      <Text style={s.termsLink} onPress={() => openLegal('terms')}>Terms of Service</Text>
      {' '}and{' '}
      <Text style={s.termsLink} onPress={() => openLegal('privacy')}>Privacy Policy</Text>
    </Text>
  );
  const [role, setRole] = useState<Role>(null);
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState<string[]>(emptyOtp());
  const inputs = useRef<Array<TextInput | null>>([]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [emailAlreadyRegistered, setEmailAlreadyRegistered] = useState(false);

  // null while we haven't checked AsyncStorage yet — the not-signed-in
  // routing branch below waits for this before picking onboarding vs
  // roleSelect, so a returning user never flashes the onboarding slides.
  const [onboardingSeen, setOnboardingSeen] = useState<boolean | null>(null);
  const [onboardingSlide, setOnboardingSlide] = useState(0);
  useEffect(() => {
    AsyncStorage.getItem('onboarding_seen').then(v => setOnboardingSeen(v === 'true'));
  }, []);

  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  useEffect(() => {
    if (authLoaded) return;
    const timer = setTimeout(() => {
      setAuthError(AUTH_UNREACHABLE_MESSAGE);
      setScreen(prev => (prev === 'splash' ? 'roleSelect' : prev));
    }, 25000);
    return () => clearTimeout(timer);
  }, [authLoaded]);
  const [landlordId, setLandlordId] = useState<string | null>(null);
  const [landlordName, setLandlordName] = useState('');
  const [landlordPhotoUrl, setLandlordPhotoUrl] = useState<string | null>(null);
  const [editLandlordFirstName, setEditLandlordFirstName] = useState('');
  const [editLandlordLastName, setEditLandlordLastName] = useState('');
  const [editLandlordPhotoUri, setEditLandlordPhotoUri] = useState('');
  const [editLandlordPhotoUrl, setEditLandlordPhotoUrl] = useState('');
  const [editLandlordSaving, setEditLandlordSaving] = useState(false);
  const [editLandlordError, setEditLandlordError] = useState('');
  const [tenantProfileId, setTenantProfileId] = useState<string | null>(null);
  const [tenantName, setTenantName] = useState('');
  const [tenantPhone, setTenantPhone] = useState('');
  const [tenantRoomId, setTenantRoomId] = useState<string | null>(null);
  const [tenantRoomInfo, setTenantRoomInfo] = useState<{ room_number: string; rent_amount: number; unit_type: string | null; property_name: string; property_location: string } | null>(null);
  const [tenantRoomPaid, setTenantRoomPaid] = useState(false);
  const [tenantPaidThisMonth, setTenantPaidThisMonth] = useState(0);
  const [tenantRoomLoading, setTenantRoomLoading] = useState(true);
  const [tenantRoomAssignedAt, setTenantRoomAssignedAt] = useState<string | null>(null);
  const [tenantPaymentHistory, setTenantPaymentHistory] = useState<Payment[]>([]);
  const [tenantOverdueMonths, setTenantOverdueMonths] = useState(0);
  const [tenantOwed, setTenantOwed] = useState<OwedBreakdown>({ total: 0, months: [] });

  // Local on-phone rent reminders - a separate channel from the Arkesel SMS
  // reminders, needing no API key. Re-planned from the tenant's real rent
  // and what they've paid this month whenever either changes; a tenant
  // with no room gets none (see rentReminders.ts).
  const notificationsRequested = useRef(false);
  useEffect(() => {
    if (screen !== 'tenantDashboard' || tenantRoomLoading) return;
    (async () => {
      if (!notificationsRequested.current) {
        notificationsRequested.current = true;
        await registerForPushNotifications();
      }
      const reminders = tenantRoomInfo
        ? planRentReminders({
            now: new Date(),
            monthlyRent: tenantRoomInfo.rent_amount,
            paidThisMonth: tenantPaidThisMonth,
            tenantName: tenantName || 'there',
          })
        : [];
      await scheduleRentReminders(reminders);
    })().catch(err => console.warn('Could not schedule rent reminders', err));
  }, [screen, tenantRoomLoading, tenantRoomInfo, tenantPaidThisMonth, tenantName]);

  const [newTenantFirstName, setNewTenantFirstName] = useState('');
  const [newTenantLastName, setNewTenantLastName] = useState('');
  const [newTenantDobDay, setNewTenantDobDay] = useState('');
  const [newTenantDobMonth, setNewTenantDobMonth] = useState('');
  const [newTenantDobYear, setNewTenantDobYear] = useState('');
  const [newTenantOccupation, setNewTenantOccupation] = useState('');
  const [completeProfileSaving, setCompleteProfileSaving] = useState(false);
  const [completeProfileError, setCompleteProfileError] = useState('');
  const [editProfileSaving, setEditProfileSaving] = useState(false);
  const [editProfileError, setEditProfileError] = useState('');

  const [properties, setProperties] = useState<Property[]>([]);
  const [landlordRooms, setLandlordRooms] = useState<Room[]>([]);
  const [landlordLoading, setLandlordLoading] = useState(true);
  const [landlordPayments, setLandlordPayments] = useState<Payment[]>([]);
  const [landlordPaymentHistory, setLandlordPaymentHistory] = useState<Payment[]>([]);
  const [roomTenants, setRoomTenants] = useState<Tenant[]>([]);
  const [expandedHistoryRoomIds, setExpandedHistoryRoomIds] = useState<Set<string | number>>(new Set());

  const [landlordPaidThroughPaystack, setLandlordPaidThroughPaystack] = useState<Payment[]>([]);
  const [payoutsLoading, setPayoutsLoading] = useState(true);
  const [payoutStatus, setPayoutStatus] = useState('none');
  const [payoutInfo, setPayoutInfo] = useState<{ network: string | null; number: string | null; name: string | null }>({ network: null, number: null, name: null });
  const [payoutRequest, setPayoutRequest] = useState<PayoutRequest | null>(null);
  const [payoutNetwork, setPayoutNetwork] = useState<'MTN' | 'Vodafone' | 'AirtelTigo' | ''>('');
  const [payoutNumber, setPayoutNumber] = useState('');
  const [payoutResolvedName, setPayoutResolvedName] = useState<string | null>(null);
  const [payoutBusy, setPayoutBusy] = useState(false);
  const [payoutError, setPayoutError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [adminPayoutQueue, setAdminPayoutQueue] = useState<AdminPayoutRequest[]>([]);
  const [adminPayments, setAdminPayments] = useState<AdminPaymentReview[]>([]);
  const [adminPaymentsError, setAdminPaymentsError] = useState('');

  const [tenantRooms, setTenantRooms] = useState<TenantRoom[]>([]);
  const [tenantLoading, setTenantLoading] = useState(true);
  const [propertySearchQuery, setPropertySearchQuery] = useState('');
  const [selectedBrowsePropertyId, setSelectedBrowsePropertyId] = useState<number | string | null>(null);
  const [brokenImageIds, setBrokenImageIds] = useState<Set<number | string>>(new Set());
  const markImageBroken = (id: number | string) => setBrokenImageIds(prev => (prev.has(id) ? prev : new Set(prev).add(id)));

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
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState('');
  const [confirmVacateRoomId, setConfirmVacateRoomId] = useState<string | number | null>(null);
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

  const [logPaymentRoomId, setLogPaymentRoomId] = useState<string | number | null>(null);
  const [logPaymentAmount, setLogPaymentAmount] = useState('');
  const [logPaymentMethod, setLogPaymentMethod] = useState<'Cash' | 'Mobile Money' | 'Bank Transfer'>('Mobile Money');
  const [logPaymentSaving, setLogPaymentSaving] = useState(false);

  const [momoProvider, setMomoProvider] = useState<'MTN' | 'Vodafone' | 'AirtelTigo'>('MTN');
  const [momoNumber, setMomoNumber] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [otpRequired, setOtpRequired] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);

  useEffect(() => {
    if (!authLoaded || resettingPassword) return;
    if (!isSignedIn || !user) {
      if (onboardingSeen === null) return;
      const preAuthScreens: Screen[] = ['onboarding', 'roleSelect', 'emailSignUp', 'emailSignIn', 'emailVerify', 'forgotPassword', 'resetPassword', 'legal'];
      setScreen(prev => (preAuthScreens.includes(prev) ? prev : onboardingSeen ? 'roleSelect' : 'onboarding'));
      return;
    }
    let cancelled = false;
    (async () => {
      const userId = user.id;
      const userEmail = user.email ?? '';

      const { data: profile, error: profileError } = await supabase.from('profiles').select('role').eq('id', userId).maybeSingle();
      if (cancelled) return;
      if (profileError) console.error(profileError);
      if (profile?.role === 'admin') {
        setIsAdmin(true);
        setScreen('adminReview');
        return;
      }
      setIsAdmin(false);

      const metaRole = user.user_metadata?.role;
      const profileRole = profile?.role === 'landlord' || profile?.role === 'tenant' ? profile.role : null;
      const effectiveRole: 'landlord' | 'tenant' | null = profileRole ?? role ?? (metaRole === 'landlord' || metaRole === 'tenant' ? metaRole : null);

      const tryLandlord = async () => {
        const { data: landlordRow, error } = await supabase
          .from('landlords')
          .select('id, first_name, last_name, photo_url, kyc_status, kyc_submitted_at, kyc_rejection_reason')
          .eq('user_id', userId)
          .maybeSingle();
        if (cancelled) return true;
        if (error) console.error(error);
        if (!landlordRow) return false;
        const status = landlordRow.kyc_status ?? 'not_submitted';
        setLandlordId(landlordRow.id);
        setLandlordName(formatFullName(landlordRow.first_name, landlordRow.last_name));
        setLandlordPhotoUrl(landlordRow.photo_url ?? null);
        setLandlordKycStatus(status);
        setLandlordKycSubmittedAt(landlordRow.kyc_submitted_at ?? null);
        setLandlordKycReason(landlordRow.kyc_rejection_reason ?? null);
        setRole('landlord');
        setScreen(status === 'not_submitted' || status === 'rejected' ? 'landlordVerify' : 'landlordDashboard');
        return true;
      };

      const tryTenant = async () => {
        const { data: tenantRow, error } = await supabase
          .from('tenants').select('id, first_name, last_name, phone, room_id, kyc_status').eq('user_id', userId).maybeSingle();
        if (cancelled) return true;
        if (error) console.error(error);
        if (tenantRow) {
          setTenantProfileId(tenantRow.id);
          setTenantName(formatFullName(tenantRow.first_name, tenantRow.last_name));
          setTenantPhone(tenantRow.phone ?? '');
          setTenantRoomId(tenantRow.room_id ? String(tenantRow.room_id) : null);
          setTenantKycStatus(tenantRow.kyc_status ?? null);
          setRole('tenant');
          setScreen('tenantDashboard');
          return true;
        }
        return false;
      };

      const createLandlordProfile = async () => {
        const { data: created, error: createErr } = await supabase
          .from('landlords')
          .insert({ user_id: userId, first_name: 'New User', phone: '', email: userEmail || null })
          .select('id')
          .single();
        if (cancelled) return;
        if (createErr || !created) {
          if (await tryLandlord()) return;
          setAuthError(`Signed in, but couldn't create your landlord profile: ${supabaseErrorMessage(createErr, 'unknown error')}`);
          return;
        }
        setLandlordId(created.id);
        setLandlordName('New User');
        setLandlordKycStatus('not_submitted');
        setScreen('landlordVerify');
      };

      if (effectiveRole === 'landlord') {
        if (await tryLandlord()) return;
        await createLandlordProfile();
        return;
      }
      if (effectiveRole === 'tenant') {
        if (await tryTenant()) return;
        setRole('tenant');
        setScreen('completeProfile');
        return;
      }

      if (await tryLandlord()) return;
      if (await tryTenant()) return;
      setScreen('roleSelect');
    })().catch(err => {
      if (cancelled) return;
      console.error(err);
      setAuthError(supabaseErrorMessage(err, "We couldn't load your account. Please try again."));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoaded, resettingPassword, isSignedIn, user?.id, role, onboardingSeen]);

  const photoToFile = async (uri: string, label: string): Promise<PickedFile> => {
    const manipulated = await manipulateAsync(uri, [], { compress: 0.8, format: SaveFormat.JPEG, base64: true });
    if (!manipulated.base64) throw new Error('Could not process the photo. Please try again.');
    return { uri: manipulated.uri, name: `${label}.jpg`, mimeType: 'image/jpeg', bytes: decodeBase64(manipulated.base64) };
  };

  const pickVerificationPhoto = async (kind: 'front' | 'back' | 'selfie') => {
    setLvError('');
    try {
      let result: ImagePicker.ImagePickerResult;
      if (kind === 'selfie') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) throw new Error('Camera permission is required to take your selfie.');
        result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8, cameraType: ImagePicker.CameraType.front });
      } else {
        result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
      }
      if (result.canceled || !result.assets[0]) return;
      const file = await photoToFile(result.assets[0].uri, kind);
      if (kind === 'front') setLvFront(file);
      else if (kind === 'back') setLvBack(file);
      else setLvSelfie(file);
    } catch (err) {
      setLvError((err as Error).message);
    }
  };

  const pickVerificationDocument = async () => {
    setLvError('');
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf'], copyToCacheDirectory: true });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      if (asset.size && asset.size > 10 * 1024 * 1024) throw new Error('That file is larger than 10 MB.');
      const isPdf = asset.mimeType === 'application/pdf' || asset.name.toLowerCase().endsWith('.pdf');
      const isImage = !!asset.mimeType && asset.mimeType.startsWith('image/');
      if (isPdf) {
        const bytes = await (await fetch(asset.uri)).arrayBuffer();
        setLvDoc({ uri: asset.uri, name: asset.name, mimeType: 'application/pdf', bytes });
        return;
      }
      if (!isImage) throw new Error('Choose a photo or a PDF.');
      setLvDoc(await photoToFile(asset.uri, 'document'));
    } catch (err) {
      setLvError((err as Error).message);
    }
  };

  const submitLandlordVerification = async () => {
    if (!user || !lvFront || !lvBack || !lvSelfie || !lvDoc) return;
    const card = lvCard.trim().toUpperCase();
    if (!GHANA_CARD_NUMBER_PATTERN.test(card)) {
      setLvError('Enter a valid Ghana Card number, e.g. GHA-123456789-0.');
      return;
    }
    if (lvFirstName.trim().length < 2 || lvLastName.trim().length < 2) {
      setLvError('Enter your first and last name exactly as they appear on your Ghana Card.');
      return;
    }
    if (!lvNetwork) {
      setLvError('Choose the mobile money network for your payout number.');
      return;
    }
    if (!/^0?\d{9}$/.test(lvPayout.replace(/\s/g, ''))) {
      setLvError('Enter a valid 10-digit mobile money number.');
      return;
    }
    setLvSubmitting(true);
    setLvError('');
    const stamp = Date.now();
    const upload = async (label: string, file: PickedFile) => {
      const path = `${user.id}/${stamp}-${label}.${file.mimeType === 'application/pdf' ? 'pdf' : 'jpg'}`;
      const { error } = await supabase.storage.from('kyc-documents').upload(path, file.bytes, { contentType: file.mimeType, upsert: false });
      if (error) throw error;
      return path;
    };
    let paths: { cardFrontPath: string; cardBackPath: string; selfiePath: string; documentPath: string };
    try {
      paths = {
        cardFrontPath: await upload('card-front', lvFront),
        cardBackPath: await upload('card-back', lvBack),
        selfiePath: await upload('selfie', lvSelfie),
        documentPath: await upload('document', lvDoc),
      };
    } catch (err) {
      setLvSubmitting(false);
      setLvError(supabaseErrorMessage(err, 'Could not upload your documents. Please try again.'));
      return;
    }
    const { data, error } = await supabase.functions.invoke('submit-verification', {
      body: { ghanaCardNumber: card, ...paths, legalFirstName: lvFirstName.trim(), legalLastName: lvLastName.trim(), payoutNetwork: lvNetwork, payoutNumber: lvPayout.replace(/\s/g, '') },
    });
    setLvSubmitting(false);
    if (error || !data?.submittedAt) {
      setLvError(error ? await edgeFunctionErrorMessage(error, 'Could not submit your verification. Please try again.') : 'Could not submit your verification. Please try again.');
      return;
    }
    setLandlordKycStatus('pending');
    setLandlordKycSubmittedAt(data.submittedAt);
    setLandlordKycReason(null);
    setLvCard('');
    setLvFirstName('');
    setLvLastName('');
    setLvNetwork('');
    setLvPayout('');
    setLvFront(null);
    setLvBack(null);
    setLvSelfie(null);
    setLvDoc(null);
    setScreen('landlordReview');
  };

  useEffect(() => {
    if (!user || !landlordId) return;
    if (screen !== 'landlordDashboard' && screen !== 'landlordReview' && screen !== 'payouts' && screen !== 'payoutDetails') return;
    let cancelled = false;
    supabase
      .from('landlords')
      .select('kyc_status, kyc_submitted_at, kyc_rejection_reason, payout_status, payout_network, payout_momo_number, payout_account_name')
      .eq('id', landlordId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return;
        setLandlordKycStatus(data.kyc_status ?? 'not_submitted');
        setLandlordKycSubmittedAt(data.kyc_submitted_at ?? null);
        setLandlordKycReason(data.kyc_rejection_reason ?? null);
        setPayoutStatus(data.payout_status ?? 'none');
        setPayoutInfo({ network: data.payout_network ?? null, number: data.payout_momo_number ?? null, name: data.payout_account_name ?? null });
      });
    supabase
      .from('payout_change_requests')
      .select('id, kind, network, momo_number, account_name, status, requested_at, hold_until')
      .eq('landlord_id', landlordId)
      .eq('status', 'pending')
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        setPayoutRequest((data as PayoutRequest | null) ?? null);
      });
    return () => { cancelled = true; };
  }, [screen, landlordId, user]);

  const loadAdminPayments = async () => {
    setAdminPaymentsError('');
    const { data, error } = await supabase.rpc('admin_list_payments_to_review');
    if (error) {
      setAdminPaymentsError(supabaseErrorMessage(error, 'Could not load the payments to review.'));
      return;
    }
    setAdminPayments((data as AdminPaymentReview[] | null) ?? []);
  };

  const loadAdminQueue = async () => {
    setAdminLoading(true);
    setAdminError('');
    loadAdminPayments();
    const { data, error } = await supabase.rpc('admin_list_pending_landlords');
    setAdminLoading(false);
    if (error) {
      setAdminError(supabaseErrorMessage(error, 'Could not load the review queue.'));
      return;
    }
    setAdminQueue((data as AdminPending[]) ?? []);
  };

  useEffect(() => {
    if (screen !== 'adminReview' || !isAdmin) return;
    let cancelled = false;
    supabase.rpc('admin_list_payments_to_review').then(({ data, error }) => {
      if (cancelled) return;
      if (error) {
        setAdminPaymentsError(supabaseErrorMessage(error, 'Could not load the payments to review.'));
        return;
      }
      setAdminPayments((data as AdminPaymentReview[] | null) ?? []);
    });
    supabase.rpc('admin_list_payout_requests').then(({ data }) => {
      if (cancelled) return;
      setAdminPayoutQueue((data as AdminPayoutRequest[] | null) ?? []);
    });
    supabase.rpc('admin_list_pending_landlords').then(({ data, error }) => {
      if (cancelled) return;
      setAdminLoading(false);
      if (error) {
        setAdminError(supabaseErrorMessage(error, 'Could not load the review queue.'));
        return;
      }
      setAdminQueue((data as AdminPending[]) ?? []);
    });
    return () => { cancelled = true; };
  }, [screen, isAdmin]);

  const viewAdminDocuments = async (item: AdminPending) => {
    setAdminError('');
    const entries: [string, string][] = [
      ['Ghana Card front', item.card_front_path],
      ['Ghana Card back', item.card_back_path],
      ['Selfie', item.selfie_path],
      ['Proof of ownership / authority to let', item.document_path],
    ];
    const { data, error } = await supabase.storage.from('kyc-documents').createSignedUrls(entries.map(e => e[1]), 300);
    if (error || !data) {
      setAdminError(supabaseErrorMessage(error, 'Could not open the documents.'));
      return;
    }
    const links = data
      .map((d, i) => ({ label: entries[i][0], url: d.signedUrl ?? '' }))
      .filter(l => l.url);
    setAdminDocs(prev => ({ ...prev, [item.landlord_id]: links }));
  };

  const reviewLandlord = async (landlordIdToReview: string, decision: 'approved' | 'rejected') => {
    if (decision === 'rejected' && !adminReason.trim()) {
      setAdminError('Enter a reason for the rejection.');
      return;
    }
    setAdminBusyId(landlordIdToReview);
    setAdminError('');
    const { error } = await supabase.functions.invoke('review-landlord', {
      body: { landlordId: landlordIdToReview, decision, reason: adminReason.trim() },
    });
    setAdminBusyId(null);
    if (error) {
      setAdminError(await edgeFunctionErrorMessage(error, 'Could not save the decision. Please try again.'));
      const { data: refreshed } = await supabase.rpc('admin_list_pending_landlords');
      if (refreshed) setAdminQueue(refreshed as AdminPending[]);
      return;
    }
    setAdminQueue(prev => prev.filter(x => x.landlord_id !== landlordIdToReview));
    setAdminRejectingId(null);
    setAdminApprovingId(null);
    setAdminReason('');
  };

  const reviewPayout = async (requestId: string, decision: 'approved' | 'rejected') => {
    if (decision === 'rejected' && !adminReason.trim()) {
      setAdminError('Enter a reason for the rejection.');
      return;
    }
    setAdminBusyId(requestId);
    setAdminError('');
    const { error } = await supabase.functions.invoke('review-payout-change', {
      body: { requestId, decision, reason: adminReason.trim() },
    });
    setAdminBusyId(null);
    if (error) {
      setAdminError(await edgeFunctionErrorMessage(error, 'Could not save the decision. Please try again.'));
      return;
    }
    setAdminPayoutQueue(prev => prev.filter(x => x.request_id !== requestId));
    setAdminRejectingId(null);
    setAdminApprovingId(null);
    setAdminReason('');
  };

  const startMismatchApproval = (id: string) => {
    setAdminApprovingId(id);
    setAdminRejectingId(null);
    setAdminReason('');
    setAdminError('');
  };

  const renderNameWarning = (legalLabel: string, legalName: string, walletName: string) => (
    <View style={{ backgroundColor: 'rgba(239,68,68,0.12)', borderWidth: 1, borderColor: COLORS.red, borderRadius: 12, padding: 12, marginBottom: 10 }}>
      <Text style={{ color: COLORS.red, fontFamily: FONT_DISPLAY, fontSize: 14 }}>Name does not match</Text>
      <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 13, marginTop: 2 }}>
        This wallet is registered to a different name than the landlord.
      </Text>
      <Text style={{ color: COLORS.text, fontFamily: FONT_BODY, fontSize: 13, marginTop: 6 }}>{legalLabel}: {legalName || 'not provided'}</Text>
      <Text style={{ color: COLORS.text, fontFamily: FONT_BODY, fontSize: 13 }}>Wallet name: {walletName}</Text>
    </View>
  );

  const renderMismatchConfirm = (busy: boolean, onConfirm: () => void) => (
    <View style={{ marginTop: 12 }}>
      <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 13, marginBottom: 6 }}>
        The names do not match. Type why you are approving anyway (at least {MIN_APPROVAL_REASON_LENGTH} characters). It is saved with the approval.
      </Text>
      <TextInput
        style={[s.input, { fontSize: 14, minHeight: 70 }]}
        placeholder="Reason for approving"
        placeholderTextColor={COLORS.textMuted}
        multiline
        value={adminReason}
        onChangeText={setAdminReason}
      />
      <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>{adminReason.trim().length}/{MIN_APPROVAL_REASON_LENGTH}</Text>
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
        <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0 }, (busy || adminReason.trim().length < MIN_APPROVAL_REASON_LENGTH) && s.buttonDisabled]} disabled={busy || adminReason.trim().length < MIN_APPROVAL_REASON_LENGTH} onPress={onConfirm}>
          <Text style={s.buttonText}>{busy ? 'Saving…' : 'Confirm approve'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} onPress={() => { setAdminApprovingId(null); setAdminReason(''); }}>
          <Text style={[s.buttonText, { color: COLORS.text }]}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const recheckPayout = async (landlordIdToCheck: string) => {
    setAdminBusyId(landlordIdToCheck);
    setAdminError('');
    const { error } = await supabase.functions.invoke('review-landlord', {
      body: { landlordId: landlordIdToCheck, decision: 'recheck' },
    });
    if (error) {
      setAdminError(await edgeFunctionErrorMessage(error, 'Could not check the payout number. Please try again.'));
    }
    const { data: refreshed } = await supabase.rpc('admin_list_pending_landlords');
    if (refreshed) setAdminQueue(refreshed as AdminPending[]);
    setAdminBusyId(null);
  };

  const handleFinishOnboarding = async () => {
    await AsyncStorage.setItem('onboarding_seen', 'true');
    setOnboardingSeen(true);
    setScreen('roleSelect');
  };

  const startSignUp = (picked: 'landlord' | 'tenant') => {
    setRole(picked);
    setAuthError('');
    setEmailError('');
    setEmailAlreadyRegistered(false);
    if (!isSignedIn) setScreen('emailSignUp');
  };

  const handleEmailSignUp = async () => {
    setEmailError('');
    setEmailAlreadyRegistered(false);
    if (!email.trim() || !password) return setEmailError('Enter your email and password.');
    if (!evaluatePassword(password).isValid) return setEmailError('Choose a password that meets all the requirements below.');
    setAuthSubmitting(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { data: role ? { role } : {} },
      });
      if (error) throw error;
      if (data.user && (data.user.identities?.length ?? 0) === 0) {
        setEmailError('An account with that email already exists.');
        setEmailAlreadyRegistered(true);
        return;
      }
      if (data.session) return;
      setOtp(emptyOtp());
      setAuthError('');
      setScreen('emailVerify');
    } catch (err: any) {
      const info = authErrorMessage(err, 'Sign up failed. Please try again.');
      setEmailError(info.message);
      setEmailAlreadyRegistered(info.isEmailAlreadyRegistered);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleResendEmailCode = async () => {
    setAuthError('');
    try {
      const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() });
      if (error) throw error;
      setOtp(emptyOtp());
    } catch (err: any) {
      setAuthError(authErrorMessage(err, 'Could not resend the code. Please try again.').message);
    }
  };

  const handleVerifyEmailCode = async () => {
    setAuthError('');
    setAuthSubmitting(true);
    try {
      const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: otp.join(''), type: 'signup' });
      if (error) throw error;
    } catch (err: any) {
      setAuthError(authErrorMessage(err, 'Verification failed. Please try again.').message);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleEmailSignIn = async () => {
    setEmailError('');
    if (!email.trim() || !password) return setEmailError('Enter your email and password.');
    setAuthSubmitting(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
    } catch (err: any) {
      const info = authErrorMessage(err, 'Sign in failed. Check your email and password.');
      if (info.needsEmailConfirmation) {
        const { error: resendError } = await supabase.auth.resend({ type: 'signup', email: email.trim() });
        if (!resendError) {
          setOtp(emptyOtp());
          setAuthError('');
          setScreen('emailVerify');
          return;
        }
      }
      setEmailError(info.message);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleForgotPassword = async () => {
    setEmailError('');
    if (!email.trim()) return setEmailError('Enter your email address.');
    setAuthSubmitting(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
      if (error) throw error;
      setOtp(emptyOtp());
      setPassword('');
      setScreen('resetPassword');
    } catch (err: any) {
      setEmailError(authErrorMessage(err, 'Could not send the reset code. Please try again.').message);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleVerifyResetCode = async () => {
    setEmailError('');
    setAuthSubmitting(true);
    setResettingPassword(true);
    try {
      const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: otp.join(''), type: 'recovery' });
      if (error) throw error;
      setPassword('');
      setScreen('newPassword');
    } catch (err: any) {
      setResettingPassword(false);
      setEmailError(authErrorMessage(err, 'That code is incorrect or has expired. Request a new one and try again.').message);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleResetPassword = async () => {
    setEmailError('');
    if (!evaluatePassword(password).isValid) return setEmailError('Choose a password that meets all the requirements below.');
    setAuthSubmitting(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      setResettingPassword(false);
    } catch (err: any) {
      setEmailError(authErrorMessage(err, 'Could not reset your password. Please try again.').message);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const cancelPasswordReset = async () => {
    await supabase.auth.signOut().catch(() => undefined);
    setResettingPassword(false);
    setPassword('');
    setEmailError('');
    setScreen('emailSignIn');
  };

  const handleCompleteProfile = async () => {
    if (!user) return;
    setCompleteProfileError('');
    if (!newTenantFirstName.trim()) return setCompleteProfileError('Enter your first name.');
    if (!newTenantLastName.trim()) return setCompleteProfileError('Enter your last name.');
    const { error: dobError, formatted: dob } = validateDateOfBirth(newTenantDobDay, newTenantDobMonth, newTenantDobYear);
    if (dobError) return setCompleteProfileError(dobError);
    if (!newTenantOccupation.trim()) return setCompleteProfileError('Enter your occupation.');
    if (!isOptionalPhoneValid(phone)) return setCompleteProfileError(PHONE_INVALID_MESSAGE);
    setCompleteProfileSaving(true);
    const newPhone = storedPhone(phone);
    const newEmail = user.email ?? '';
    const { data: created, error } = await supabase
      .from('tenants')
      .insert({
        user_id: user.id,
        first_name: newTenantFirstName.trim(),
        last_name: newTenantLastName.trim(),
        phone: newPhone,
        email: newEmail || null,
        date_of_birth: dob,
        occupation: newTenantOccupation.trim(),
      })
      .select('id')
      .single();
    setCompleteProfileSaving(false);
    if (error || !created) {
      setCompleteProfileError(supabaseErrorMessage(error, 'Failed to save profile. Please try again.'));
      return;
    }
    setTenantProfileId(created.id);
    setTenantName(formatFullName(newTenantFirstName.trim(), newTenantLastName.trim()));
    setTenantPhone(newPhone);
    setTenantRoomId(null);
    setNewTenantFirstName('');
    setNewTenantLastName('');
    setNewTenantDobDay('');
    setNewTenantDobMonth('');
    setNewTenantDobYear('');
    setNewTenantOccupation('');
    setPhone('');
    setScreen('tenantDashboard');
  };

  const openEditProfile = async () => {
    if (!tenantProfileId) return;
    setEditProfileError('');
    const { data } = await supabase
      .from('tenants')
      .select('first_name, last_name, date_of_birth, occupation, phone')
      .eq('id', tenantProfileId)
      .maybeSingle();
    setPhone((data?.phone ?? '').replace(/^\+233/, ''));
    setNewTenantFirstName(data?.first_name ?? '');
    setNewTenantLastName(data?.last_name ?? '');
    if (data?.date_of_birth) {
      const [y, m, d] = data.date_of_birth.split('-');
      setNewTenantDobYear(y);
      setNewTenantDobMonth(String(parseInt(m, 10)));
      setNewTenantDobDay(String(parseInt(d, 10)));
    } else {
      setNewTenantDobYear('');
      setNewTenantDobMonth('');
      setNewTenantDobDay('');
    }
    setNewTenantOccupation(data?.occupation ?? '');
    setConfirmDeleteAccount(false);
    setDeleteAccountError('');
    setScreen('editProfile');
  };

  const handleUpdateProfile = async () => {
    if (!tenantProfileId) return;
    setEditProfileError('');
    if (!newTenantFirstName.trim()) return setEditProfileError('Enter your first name.');
    if (!newTenantLastName.trim()) return setEditProfileError('Enter your last name.');
    const { error: dobError, formatted: dob } = validateDateOfBirth(newTenantDobDay, newTenantDobMonth, newTenantDobYear);
    if (dobError) return setEditProfileError(dobError);
    if (!newTenantOccupation.trim()) return setEditProfileError('Enter your occupation.');
    if (!isOptionalPhoneValid(phone)) return setEditProfileError(PHONE_INVALID_MESSAGE);
    setEditProfileSaving(true);
    const savedPhone = storedPhone(phone);
    const { error } = await supabase
      .from('tenants')
      .update({
        first_name: newTenantFirstName.trim(),
        last_name: newTenantLastName.trim(),
        date_of_birth: dob,
        occupation: newTenantOccupation.trim(),
        phone: savedPhone,
      })
      .eq('id', tenantProfileId);
    setEditProfileSaving(false);
    if (error) {
      setEditProfileError(supabaseErrorMessage(error, 'Could not save your profile. Please try again.'));
      return;
    }
    setTenantName(formatFullName(newTenantFirstName.trim(), newTenantLastName.trim()));
    setTenantPhone(savedPhone);
    setPhone('');
    setScreen('tenantDashboard');
  };

  const handleSignOut = async () => {
    // After account deletion the Clerk user no longer exists, so signOut
    // can fail - local state still has to be cleared either way.
    try {
      await signOut();
    } catch (err) {
      console.warn('signOut failed', err);
    }
    setLandlordId(null);
    setLandlordName('');
    setLandlordPhotoUrl(null);
    setLandlordKycStatus(null);
    setLandlordKycSubmittedAt(null);
    setLandlordKycReason(null);
    setIsAdmin(false);
    setAdminQueue([]);
    setAdminDocs({});
    setAdminLoading(true);
    setTenantProfileId(null);
    setTenantName('');
    setTenantPhone('');
    setTenantRoomId(null);
    setTenantRoomInfo(null);
    setTenantKycStatus(null);
    setNewTenantFirstName('');
    setNewTenantLastName('');
    setNewTenantDobDay('');
    setNewTenantDobMonth('');
    setNewTenantDobYear('');
    setNewTenantOccupation('');
    setRole(null);
    setPhone('');
    setEmail('');
    setPassword('');
    setAuthError('');
    setEmailError('');
    setOtp(emptyOtp());
    setScreen('roleSelect');
  };

  // Everything (database anonymisation, storage files, the Clerk user)
  // happens in the delete-account Edge Function; see the account_deletion
  // migration for what is kept and why.
  const handleDeleteAccount = async () => {
    setDeletingAccount(true);
    setDeleteAccountError('');
    const { error } = await supabase.functions.invoke('delete-account', { body: {} });
    setDeletingAccount(false);
    if (error) {
      setDeleteAccountError(await edgeFunctionErrorMessage(error, 'Could not delete your account. Please try again.'));
      return;
    }
    setConfirmDeleteAccount(false);
    await cancelRentReminders().catch(() => {});
    await handleSignOut();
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
      setRoomRequests([]);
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
      setLandlordPaymentHistory([]);
      setRoomTenants([]);
      setRoomRequests([]);
      return { properties: fetchedProperties, rooms: fetchedRooms, payments: [] };
    }

    const roomIds = fetchedRooms.map(r => r.id);
    const [{ data: paymentsData, error: paymentsError }, { data: historyData, error: historyError }, { data: tenantsData, error: tenantsError }] = await Promise.all([
      supabase
        .from('payments')
        .select('*')
        .eq('status', 'paid')
        .eq('paid_for_month', getCurrentMonthStart())
        .in('room_id', roomIds),
      supabase
        .from('payments')
        .select('*')
        .eq('status', 'paid')
        .in('paid_for_month', getMonthsBack(HISTORY_MONTHS_LOOKBACK))
        .in('room_id', roomIds),
      supabase
        .from('tenants')
        .select('*')
        .in('room_id', roomIds),
    ]);
    if (paymentsError) console.error(paymentsError);
    if (historyError) console.error(historyError);
    if (tenantsError) console.error(tenantsError);
    const fetchedPayments = paymentsData ?? [];
    setLandlordPayments(fetchedPayments);
    setLandlordPaymentHistory(historyData ?? []);
    setRoomTenants(tenantsData ?? []);
    await fetchPendingRequests(roomIds);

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
    if (screen !== 'payouts' || !landlordId) return;
    let cancelled = false;
    setPayoutsLoading(true);
    (async () => {
      const roomIds = landlordRooms.map(r => r.id);
      const { data, error } = roomIds.length > 0
        ? await supabase.from('payments').select('*').not('provider_transaction_id', 'is', null).in('room_id', roomIds).order('created_at', { ascending: false }).limit(100)
        : { data: [] as Payment[], error: null };
      if (cancelled) return;
      if (error) console.error(error);
      setLandlordPaidThroughPaystack((data as Payment[] | null) ?? []);
      setPayoutsLoading(false);
    })();
    return () => { cancelled = true; };
  }, [screen, landlordId, landlordRooms]);

  useEffect(() => {
    if (screen !== 'browseRooms' && screen !== 'browsePropertyRooms' && screen !== 'tenantDashboard') return;
    let cancelled = false;
    setTenantLoading(true);
    (async () => {
      const { data, error } = await supabase.from('rooms').select('*, properties(name, location, photo_url, created_at)');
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

      const [{ data: historyRows, error: historyError }, { data: tenantRow }] = await Promise.all([
        supabase
          .from('payments')
          .select('*')
          .eq('room_id', tenantRoomId)
          .in('paid_for_month', getMonthsBack(HISTORY_MONTHS_LOOKBACK)),
        tenantProfileId
          ? supabase.from('tenants').select('room_assigned_at').eq('id', tenantProfileId).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      if (cancelled) return;
      if (historyError) console.error(historyError);
      const fetchedHistory = historyRows ?? [];
      setTenantPaymentHistory(fetchedHistory);
      const roomAssignedAt = tenantRow?.room_assigned_at ?? null;
      setTenantRoomAssignedAt(roomAssignedAt);

      const rentAmount = roomData?.rent_amount ?? 0;
      const paidRows = fetchedHistory.filter(p => p.status === 'paid');
      const paidThisMonth = paidRows
        .filter(p => p.paid_for_month === getCurrentMonthStart())
        .reduce((sum, p) => sum + p.amount, 0);
      setTenantPaidThisMonth(paidThisMonth);
      setTenantRoomPaid(rentAmount > 0 && paidThisMonth >= rentAmount);
      const paidMonths = paidMonthsAtOrAboveRent(paidRows, rentAmount);
      setTenantOverdueMonths(computeOverdueMonths(paidMonths, roomAssignedAt));
      setTenantOwed(computeTotalOwed(paidRows, rentAmount, roomAssignedAt));

      setTenantRoomLoading(false);
    })();
    return () => { cancelled = true; };
  }, [screen, tenantRoomId]);

  // Re-fetches and recomputes every tenant balance figure (paid-this-month,
  // room-paid flag, overdue months, and the full owed breakdown) from fresh
  // data — used by the realtime subscription below so a payment landing
  // while the tenant is sitting on the dashboard updates everything, not
  // just a single boolean.
  const refreshTenantBalance = async (roomId: string, profileId: string | null) => {
    const [{ data: roomRow }, { data: historyRows, error: historyError }, { data: tenantRow }] = await Promise.all([
      supabase.from('rooms').select('rent_amount').eq('id', roomId).maybeSingle(),
      supabase
        .from('payments')
        .select('*')
        .eq('room_id', roomId)
        .in('paid_for_month', getMonthsBack(HISTORY_MONTHS_LOOKBACK)),
      profileId
        ? supabase.from('tenants').select('room_assigned_at').eq('id', profileId).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    if (historyError) console.error(historyError);
    const fetchedHistory = historyRows ?? [];
    setTenantPaymentHistory(fetchedHistory);
    const roomAssignedAt = tenantRow?.room_assigned_at ?? null;
    setTenantRoomAssignedAt(roomAssignedAt);

    const rentAmount = roomRow?.rent_amount ?? 0;
    const paidRows = fetchedHistory.filter(p => p.status === 'paid');
    const paidThisMonth = paidRows
      .filter(p => p.paid_for_month === getCurrentMonthStart())
      .reduce((sum, p) => sum + p.amount, 0);
    setTenantPaidThisMonth(paidThisMonth);
    setTenantRoomPaid(rentAmount > 0 && paidThisMonth >= rentAmount);
    const paidMonths = paidMonthsAtOrAboveRent(paidRows, rentAmount);
    setTenantOverdueMonths(computeOverdueMonths(paidMonths, roomAssignedAt));
    setTenantOwed(computeTotalOwed(paidRows, rentAmount, roomAssignedAt));
  };

  // Keeps every tenant balance figure (paid-this-month, room-paid, overdue
  // months, and the owed breakdown) live if a Paystack webhook flips a
  // payment's status while they're sitting on the dashboard — previously
  // this only recomputed a single boolean, using looser "any paid row
  // exists" logic that disagreed with the real "sum >= rent" rule used
  // everywhere else, and never touched the displayed remaining/owed amounts.
  useEffect(() => {
    if (screen !== 'tenantDashboard' || !tenantRoomId) return;
    const channel = supabase
      .channel(`tenant-room-payments-${tenantRoomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments', filter: `room_id=eq.${tenantRoomId}` }, () => {
        refreshTenantBalance(tenantRoomId, tenantProfileId);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [screen, tenantRoomId, tenantProfileId]);

  // Watches the in-flight Paystack payment so the checkout screen updates
  // the moment the webhook confirms it, without the tenant navigating away.
  useEffect(() => {
    if (screen !== 'payment' || !paymentId) return;
    const channel = supabase
      .channel(`payment-status-${paymentId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'payments', filter: `id=eq.${paymentId}` }, (payload) => {
        const newStatus = (payload.new as { status?: string } | undefined)?.status;
        if (newStatus === 'paid') {
          setPaymentConfirmed(true);
        } else if (newStatus === 'failed') {
          setPaymentConfirmed(false);
          setPaymentSuccess(false);
          setPaymentError('Paystack reported this payment failed. Please try again.');
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [screen, paymentId]);

  // Keeps landlord "paid this month" / overdue badges live for the property
  // being viewed, without requiring a manual refresh.
  useEffect(() => {
    if (screen !== 'propertyDetail' || editRooms.length === 0) return;
    const roomIds = editRooms.map(r => r.id).join(',');
    const channel = supabase
      .channel(`property-payments-${selectedPropertyId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments', filter: `room_id=in.(${roomIds})` }, () => {
        fetchLandlordData();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, selectedPropertyId, editRooms.map(r => r.id).join(',')]);

  // Launches the picker, uploads the chosen image to Supabase Storage, and
  // returns its public URL. Callers own their own preview/error/loading state.
  //
  // Two real bugs fixed here: (1) fetch(uri).then(r => r.blob()) silently
  // uploads 0-byte files on React Native — Supabase's upload() doesn't error,
  // it just writes nothing, so images "succeed" but never render. Reading the
  // file as base64 and decoding to a real ArrayBuffer avoids that. (2) iOS's
  // picker often returns HEIC photos, which don't render in <Image> on
  // Android or web — manipulateAsync re-encodes everything to a real JPEG
  // regardless of source format.
  const pickAndUploadPhoto = async (): Promise<string | null> => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      throw new Error('Photo library permission is required to add a photo.');
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (result.canceled) return null;

    const manipulated = await manipulateAsync(result.assets[0].uri, [], { compress: 0.7, format: SaveFormat.JPEG });
    const base64 = await new File(manipulated.uri).base64();
    const arrayBuffer = decodeBase64(base64);

    const fileName = `${Date.now()}.jpg`;
    const { error: uploadError } = await supabase.storage
      .from('property-photos')
      .upload(fileName, arrayBuffer, { contentType: 'image/jpeg' });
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

  const openEditLandlordProfile = async () => {
    setEditLandlordError('');
    setEditLandlordPhotoUri(landlordPhotoUrl ?? '');
    setEditLandlordPhotoUrl(landlordPhotoUrl ?? '');
    // Re-fetches rather than re-splitting the joined display name
    // (landlordName) - a multi-word last name can't be losslessly
    // recovered by splitting "First Last Names" back apart.
    if (landlordId) {
      const { data } = await supabase.from('landlords').select('first_name, last_name, phone').eq('id', landlordId).maybeSingle();
      setPhone((data?.phone ?? '').replace(/^\+233/, ''));
      setEditLandlordFirstName(data?.first_name ?? '');
      setEditLandlordLastName(data?.last_name ?? '');
    }
    setConfirmDeleteAccount(false);
    setDeleteAccountError('');
    setScreen('editLandlordProfile');
  };

  const handlePickPhotoForLandlord = async () => {
    setEditLandlordError('');
    setPhotoUploading(true);
    try {
      const url = await pickAndUploadPhoto();
      if (url) {
        setEditLandlordPhotoUri(url);
        setEditLandlordPhotoUrl(url);
      }
    } catch (err) {
      setEditLandlordError(err instanceof Error ? err.message : 'Failed to upload photo');
    } finally {
      setPhotoUploading(false);
    }
  };

  const handleUpdateLandlordProfile = async () => {
    if (!landlordId) return;
    setEditLandlordError('');
    if (!editLandlordFirstName.trim()) return setEditLandlordError('Enter your first name.');
    if (!isOptionalPhoneValid(phone)) return setEditLandlordError(PHONE_INVALID_MESSAGE);
    setEditLandlordSaving(true);
    const { error } = await supabase
      .from('landlords')
      .update({
        first_name: editLandlordFirstName.trim(),
        last_name: editLandlordLastName.trim() || null,
        photo_url: editLandlordPhotoUrl || null,
        phone: storedPhone(phone),
      })
      .eq('id', landlordId);
    setEditLandlordSaving(false);
    if (error) {
      setEditLandlordError(supabaseErrorMessage(error, 'Could not save your profile. Please try again.'));
      return;
    }
    setLandlordName(formatFullName(editLandlordFirstName.trim(), editLandlordLastName.trim()));
    setLandlordPhotoUrl(editLandlordPhotoUrl || null);
    setPhone('');
    setScreen('landlordDashboard');
  };

  const handleAddProperty = async () => {
    setAddPropertyError('');
    // Also enforced server-side by the rooms_insert_own RLS policy - this
    // just avoids creating an orphaned property (with no rooms, since the
    // insert below would be the one RLS actually blocks) and gives a
    // message that says what to do next instead of a generic RLS denial.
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
      setAddPropertyError(supabaseErrorMessage(propError, 'Failed to create property. Please try again.'));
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
      setAddPropertyError(`Property saved, but adding rooms failed: ${supabaseErrorMessage(roomsError, 'please try adding them again')}`);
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
      .select('*, tenants(first_name, last_name, phone, date_of_birth, occupation)')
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
      setEditPropertyError(supabaseErrorMessage(error, 'Could not save property. Please try again.'));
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
    // Saving a room as available while a tenant is still assigned to it is
    // a vacate - done first, atomically, so a failure can't leave the
    // tenant pointing at a room marked free (or vice versa).
    if (!room.is_occupied && roomTenants.some(t => t.room_id === room.id)) {
      const { error: vacateError } = await supabase.rpc('vacate_room', { p_room_id: room.id });
      if (vacateError) {
        setSavingRoomId(null);
        setEditPropertyError(supabaseErrorMessage(vacateError, 'Could not save room. Please try again.'));
        return;
      }
    }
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
      setEditPropertyError(supabaseErrorMessage(error, 'Could not save room. Please try again.'));
      return;
    }
    setSavingRoomId(null);
    await refreshEditRooms();
  };

  // Shared DB mutations for approve/decline — no refetching, so both the
  // property-scoped and landlord-wide (Requests screen) callers can pick
  // their own refresh strategy afterward.
  const approveRequestCore = async (request: RoomRequest): Promise<string | null> => {
    if (!request.tenant_id) return 'This request has no linked tenant profile and cannot be approved.';
    // One transaction server-side (approve_room_request migration): assigns
    // the tenant, marks the room occupied, approves this request and
    // declines the tenant's other pending ones - all or nothing.
    const { error } = await supabase.rpc('approve_room_request', { p_request_id: request.id });
    if (error) return supabaseErrorMessage(error, 'Could not approve this request. Please try again.');
    return null;
  };

  const declineRequestCore = async (request: RoomRequest): Promise<string | null> => {
    const { error } = await supabase.from('room_requests').update({ status: 'declined' }).eq('id', request.id);
    return error?.message ?? null;
  };

  const handleApproveRequest = async (request: RoomRequest) => {
    setRequestActionId(request.id);
    setEditPropertyError('');
    const error = await approveRequestCore(request);
    setRequestActionId(null);
    if (error) {
      setEditPropertyError(error);
      return;
    }
    await refreshEditRooms();
  };

  const handleDeclineRequest = async (request: RoomRequest) => {
    setRequestActionId(request.id);
    setEditPropertyError('');
    const error = await declineRequestCore(request);
    setRequestActionId(null);
    if (error) {
      setEditPropertyError(error);
      return;
    }
    await refreshEditRooms();
  };

  const handleApproveRequestGlobal = async (request: RoomRequest) => {
    setRequestActionId(request.id);
    setEditPropertyError('');
    const error = await approveRequestCore(request);
    setRequestActionId(null);
    if (error) {
      setEditPropertyError(error);
      return;
    }
    await fetchLandlordData();
  };

  const handleDeclineRequestGlobal = async (request: RoomRequest) => {
    setRequestActionId(request.id);
    setEditPropertyError('');
    const error = await declineRequestCore(request);
    setRequestActionId(null);
    if (error) {
      setEditPropertyError(error);
      return;
    }
    await fetchLandlordData();
  };

  const paidAmountForRoom = (roomId: string | number) =>
    landlordPayments.filter(p => p.room_id === roomId).reduce((sum, p) => sum + p.amount, 0);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  const checkPayoutNumber = async () => {
    setPayoutBusy(true);
    setPayoutError('');
    setPayoutResolvedName(null);
    const { data, error } = await supabase.functions.invoke('request-payout-details', {
      body: { network: payoutNetwork, number: payoutNumber.replace(/\s/g, ''), confirm: false },
    });
    setPayoutBusy(false);
    if (error || !data?.accountName) {
      setPayoutError(error ? await edgeFunctionErrorMessage(error, 'Could not check this number. Please try again.') : 'Could not check this number. Please try again.');
      return;
    }
    setPayoutResolvedName(data.accountName);
  };

  const confirmPayoutDetails = async () => {
    setPayoutBusy(true);
    setPayoutError('');
    const { data, error } = await supabase.functions.invoke('request-payout-details', {
      body: { network: payoutNetwork, number: payoutNumber.replace(/\s/g, ''), confirm: true },
    });
    setPayoutBusy(false);
    if (error || !data?.status) {
      setPayoutError(error ? await edgeFunctionErrorMessage(error, 'Could not submit your payout details. Please try again.') : 'Could not submit your payout details. Please try again.');
      return;
    }
    setPayoutNumber('');
    setPayoutNetwork('');
    setPayoutResolvedName(null);
    setScreen('payouts');
  };

  const cancelPayoutRequest = async () => {
    setPayoutBusy(true);
    setPayoutError('');
    const { error } = await supabase.rpc('cancel_my_payout_request');
    setPayoutBusy(false);
    if (error) {
      setPayoutError(supabaseErrorMessage(error, 'Could not cancel the request. Please try again.'));
      return;
    }
    setPayoutRequest(null);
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
      setEditPropertyError(supabaseErrorMessage(error, 'Could not log payment. Please try again.'));
      return;
    }
    setLogPaymentRoomId(null);
    setLogPaymentAmount('');
    await refreshEditRooms();
  };

  // Kicks off a real Paystack mobile money charge via the
  // paystack-initiate-payment Edge Function (which holds the Paystack secret
  // key server-side). The payments row is written by the function, starting
  // 'pending'; the paystack-webhook function flips it to 'paid' once Paystack
  // independently confirms the transaction.
  const handleConfirmPayment = async () => {
    if (!tenantRoomId || !tenantProfileId || !tenantRoomInfo) return;
    if (momoNumber.length < 9) {
      setPaymentError('Enter a valid mobile money number.');
      return;
    }
    const remaining = Math.max(0, tenantRoomInfo.rent_amount - tenantPaidThisMonth);
    const amount = parseFloat(paymentAmount);
    if (!(amount > 0)) {
      setPaymentError('Enter an amount to pay.');
      return;
    }
    if (amount > remaining) {
      setPaymentError(`You can pay at most GH₵${remaining} this month.`);
      return;
    }
    setPaymentSubmitting(true);
    setPaymentError('');
    const { data, error } = await supabase.functions.invoke('paystack-initiate-payment', {
      body: {
        tenantId: tenantProfileId,
        roomId: tenantRoomId,
        amount,
        provider: momoProvider,
        momoNumber,
      },
    });
    setPaymentSubmitting(false);
    if (error || !data) {
      setPaymentError(await edgeFunctionErrorMessage(error, 'Could not start payment.'));
      return;
    }
    if (data.status === 'otp_required') {
      setPaymentId(data.paymentId);
      setOtpRequired(true);
      return;
    }
    if (data.status === 'failed') {
      setPaymentError(data.message ?? 'Payment could not be initiated.');
      return;
    }
    setPaymentId(data.paymentId);
    setPaymentSuccess(true);
  };

  // Some Paystack channels (e.g. Vodafone Cash) require the payer to approve
  // via an OTP before the charge can proceed — this resubmits the same
  // payment (by id, so the same Paystack reference is reused) with that code.
  const handleSubmitOtp = async () => {
    if (!paymentId || otpCode.length < 4) return;
    setPaymentSubmitting(true);
    setPaymentError('');
    const { data, error } = await supabase.functions.invoke('paystack-initiate-payment', {
      body: {
        tenantId: tenantProfileId,
        roomId: tenantRoomId,
        amount: parseFloat(paymentAmount),
        provider: momoProvider,
        momoNumber,
        paymentId,
        otpcode: otpCode,
      },
    });
    setPaymentSubmitting(false);
    if (error || !data) {
      setPaymentError(await edgeFunctionErrorMessage(error, 'Could not confirm payment.'));
      return;
    }
    if (data.status === 'failed') {
      setPaymentError(data.message ?? 'Payment could not be confirmed.');
      return;
    }
    setOtpRequired(false);
    setPaymentSuccess(true);
  };

  const handleDeleteRoom = async (room: Room) => {
    setSavingRoomId(room.id);
    setEditPropertyError('');
    const { error } = await supabase.from('rooms').delete().eq('id', room.id);
    setSavingRoomId(null);
    setConfirmDeleteRoomId(null);
    if (error) {
      setEditPropertyError(supabaseErrorMessage(error, 'Could not remove room. Please try again.'));
      return;
    }
    await refreshEditRooms();
  };

  const handleVacateRoom = async (room: Room) => {
    const occupant = roomTenants.find(t => t.room_id === room.id);
    if (!occupant) {
      setEditPropertyError('No tenant found for this room.');
      setConfirmVacateRoomId(null);
      return;
    }
    setSavingRoomId(room.id);
    setEditPropertyError('');
    // One transaction server-side (vacate_room migration): unassigns the
    // tenant and frees the room together, or neither.
    const { error } = await supabase.rpc('vacate_room', { p_room_id: room.id });
    setSavingRoomId(null);
    setConfirmVacateRoomId(null);
    if (error) {
      setEditPropertyError(supabaseErrorMessage(error, 'Could not vacate room. Please try again.'));
      return;
    }
    await refreshEditRooms();
  };

  const handleAddRoom = async () => {
    if (!selectedPropertyId) return;
    setEditPropertyError('');
    setAddingRoom(true);
    const { error } = await supabase.from('rooms').insert({
      property_id: selectedPropertyId,
      room_number: newRoomNumber.trim(),
      rent_amount: parseFloat(newRoomRent),
      is_occupied: false,
      unit_type: newRoomUnitType,
    });
    setAddingRoom(false);
    if (error) {
      setEditPropertyError(supabaseErrorMessage(error, 'Could not add room. Please try again.'));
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
      setRequestError(supabaseErrorMessage(error, 'Could not send request. Please try again.'));
      setRequestErrorRoomId(roomId);
      return;
    }
    setSentRequestRoomIds(prev => new Set(prev).add(roomId));
  };

  // Handles input for each OTP digit box and auto-advances to the next box.
  // iOS/Android autofill drops the whole suggested code into whichever box
  // is focused rather than distributing it — split it across the remaining
  // boxes when that happens (a single keystroke never has length > 1).
  const handleOtpChange = (value: string, index: number) => {
    const digits = value.replace(/[^0-9]/g, '');
    if (digits.length > 1) {
      const newOtp = [...otp];
      let lastFilled = index;
      for (let i = 0; i < digits.length && index + i < OTP_LENGTH; i++) {
        newOtp[index + i] = digits[i];
        lastFilled = index + i;
      }
      setOtp(newOtp);
      if (lastFilled >= OTP_LENGTH - 1) {
        inputs.current[OTP_LENGTH - 1]?.blur();
      } else {
        inputs.current[lastFilled + 1]?.focus();
      }
      return;
    }
    const newOtp = [...otp];
    newOtp[index] = digits;
    setOtp(newOtp);
    if (digits && index < OTP_LENGTH - 1) inputs.current[index + 1]?.focus();
  };

  // Backspace on an already-empty box moves focus to the previous box so
  // the user can correct a mistake without tapping each box manually.
  const handleOtpKeyPress = (key: string, index: number) => {
    if (key === 'Backspace' && !otp[index] && index > 0) {
      inputs.current[index - 1]?.focus();
    }
  };

  const deleteAccountSection = (
    <View style={s.deleteAccountSection}>
      {confirmDeleteAccount ? (
        <View>
          <Text style={s.confirmDeleteText}>
            Permanently delete your account? Your profile, listings and ID photos are removed and you’ll be signed out. Rent payment records are kept without your personal details. This can’t be undone.
          </Text>
          {deleteAccountError ? <Text style={s.errorText}>{deleteAccountError}</Text> : null}
          <View style={s.roomEditActions}>
            <TouchableOpacity style={s.roomEditSaveBtn} onPress={() => { setConfirmDeleteAccount(false); setDeleteAccountError(''); }} disabled={deletingAccount}>
              <Text style={s.roomEditSaveBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.roomEditDeleteBtn} onPress={handleDeleteAccount} disabled={deletingAccount}>
              <Text style={s.roomEditDeleteBtnText}>{deletingAccount ? 'Deleting…' : 'Delete Account'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <TouchableOpacity onPress={() => setConfirmDeleteAccount(true)}>
          <Text style={s.deleteAccountLink}>Delete account</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  // ==================== SPLASH SCREEN ====================
  // ==================== SPLASH SCREEN ====================
  if (screen === 'splash') {
    return (
      <View style={s.container}>
        <Text style={s.title}>CasaRentPay</Text>
        <Text style={s.subtitle}>Rent payments, simplified.</Text>
      </View>
    );
  }

  // ==================== ONBOARDING ====================
  if (screen === 'onboarding') {
    const slides = [
      { icon: 'credit-card' as const, title: 'Pay rent with Mobile Money', desc: 'MTN MoMo, Vodafone Cash or AirtelTigo, right from your phone.' },
      { icon: 'search' as const, title: 'Find a room near you', desc: 'Browse real listings and request a room in the app.' },
      { icon: 'bar-chart-2' as const, title: 'Landlords track everything', desc: 'Properties, tenants and payments in one dashboard.' },
    ];
    const current = slides[onboardingSlide];
    const isLast = onboardingSlide === slides.length - 1;
    return (
      <View style={s.container}>
        <View style={s.onboardingIconWrap}>
          <Feather name={current.icon} size={40} color={COLORS.emerald} />
        </View>
        <Text style={s.heading}>{current.title}</Text>
        <Text style={s.subtitle}>{current.desc}</Text>
        <View style={s.onboardingDots}>
          {slides.map((_, index) => (
            <View key={index} style={[s.onboardingDot, index === onboardingSlide && s.onboardingDotActive]} />
          ))}
        </View>
        <TouchableOpacity style={s.button} onPress={isLast ? handleFinishOnboarding : () => setOnboardingSlide(onboardingSlide + 1)}>
          <Text style={s.buttonText}>{isLast ? 'Get Started →' : 'Next →'}</Text>
        </TouchableOpacity>
        {!isLast ? (
          <TouchableOpacity onPress={handleFinishOnboarding}><Text style={s.resend}>Skip</Text></TouchableOpacity>
        ) : null}
      </View>
    );
  }

  // ==================== ROLE SELECTION SCREEN ====================
  if (screen === 'roleSelect') {
    return (
      <View style={s.container}>
        <Text style={s.heading}>Welcome to CasaRentPay</Text>
        <Text style={s.subtitle}>How will you be using the app?</Text>
        {authError && !(authLoaded && authError === AUTH_UNREACHABLE_MESSAGE) ? <Text style={s.errorText}>{authError}</Text> : null}
        <TouchableOpacity style={s.cardLandlord} onPress={() => { startSignUp('landlord'); }}>
          <Feather name="home" size={34} color={COLORS.emerald} style={s.cardIcon} />
          <Text style={s.cardTitle}>I’m a Landlord</Text>
          <Text style={s.cardDesc}>Manage properties and collect rent</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.cardTenant} onPress={() => { startSignUp('tenant'); }}>
          <Feather name="key" size={34} color={COLORS.violet} style={s.cardIcon} />
          <Text style={s.cardTitle}>I’m a Tenant</Text>
          <Text style={s.cardDesc}>Find rooms and pay rent easily</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ==================== EMAIL SIGN UP ====================
  if (screen === 'emailSignUp') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('roleSelect')}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <Text style={s.heading}>{role === 'landlord' ? 'Landlord Sign Up' : 'Tenant Sign Up'}</Text>
        <Text style={s.subtitle}>Create your account with email</Text>
        <View style={s.inputContainer}>
          <Text style={s.inputLabel}>Email Address</Text>
          <TextInput style={s.input} placeholder="your@email.com" placeholderTextColor={COLORS.textMuted} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} value={email} onChangeText={setEmail} />
        </View>
        <View style={s.inputContainer}>
          <Text style={s.inputLabel}>Password</Text>
          <PasswordInput
            value={password}
            onChangeText={setPassword}
            placeholder={`Minimum ${PASSWORD_MIN_LENGTH} characters`}
            visible={showPassword}
            onToggleVisible={() => setShowPassword(v => !v)}
          />
        </View>
        <PasswordChecklist password={password} />
        {emailError ? <Text style={s.errorText}>{emailError}</Text> : null}
        {emailAlreadyRegistered ? (
          <TouchableOpacity onPress={() => { setEmailError(''); setEmailAlreadyRegistered(false); setScreen('emailSignIn'); }}>
            <Text style={[s.resend, { textAlign: 'center', marginTop: -8, marginBottom: 16 }]}>Sign in instead →</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={[s.button, (!email.trim() || !evaluatePassword(password).isValid || authSubmitting) && s.buttonDisabled]}
          disabled={!email.trim() || !evaluatePassword(password).isValid || authSubmitting}
          onPress={handleEmailSignUp}
        >
          <Text style={s.buttonText}>{authSubmitting ? 'Sending…' : 'Create Account →'}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => { setEmailError(''); setEmailAlreadyRegistered(false); setScreen('emailSignIn'); }}>
          <Text style={s.resend}>Already have an account? Sign in</Text>
        </TouchableOpacity>
        {termsNotice}
      </KeyboardAvoidingView>
    );
  }

  // ==================== LEGAL (PRIVACY POLICY / TERMS) ====================
  if (screen === 'legal') {
    const doc = LEGAL_DOCS[legalDoc];
    return (
      <View style={s.container}>
        <TouchableOpacity style={s.back} onPress={() => setScreen(legalReturnScreen)}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ paddingTop: 60, paddingBottom: 24 }}>
          <Text style={s.heading}>{doc.title}</Text>
          <Text style={[s.terms, { marginBottom: 24 }]}>Last updated: {doc.lastUpdated}</Text>
          {doc.sections.map(section => (
            <View key={section.heading} style={{ marginBottom: 20 }}>
              <Text style={s.legalHeading}>{section.heading}</Text>
              <Text style={s.legalBody}>{section.body}</Text>
            </View>
          ))}
        </ScrollView>
      </View>
    );
  }

  // ==================== EMAIL SIGN IN ====================
  if (screen === 'emailSignIn') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('roleSelect')}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <Text style={s.heading}>Welcome back</Text>
        <Text style={s.subtitle}>Sign in to your CasaRentPay account</Text>
        <View style={s.inputContainer}>
          <Text style={s.inputLabel}>Email Address</Text>
          <TextInput style={s.input} placeholder="your@email.com" placeholderTextColor={COLORS.textMuted} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} value={email} onChangeText={setEmail} />
        </View>
        <View style={s.inputContainer}>
          <Text style={s.inputLabel}>Password</Text>
          <PasswordInput
            value={password}
            onChangeText={setPassword}
            placeholder="Your password"
            visible={showPassword}
            onToggleVisible={() => setShowPassword(v => !v)}
          />
        </View>
        {emailError ? <Text style={s.errorText}>{emailError}</Text> : null}
        <TouchableOpacity
          style={[s.button, (!email.trim() || !password || authSubmitting) && s.buttonDisabled]}
          disabled={!email.trim() || !password || authSubmitting}
          onPress={handleEmailSignIn}
        >
          <Text style={s.buttonText}>{authSubmitting ? 'Signing in…' : 'Sign In →'}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => { setEmailError(''); setScreen('forgotPassword'); }}>
          <Text style={s.resend}>Forgot password?</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => { setEmailError(''); setEmailAlreadyRegistered(false); setScreen('emailSignUp'); }}>
          <Text style={s.resend}>Don’t have an account? Sign up</Text>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    );
  }

  // ==================== EMAIL CODE VERIFICATION ====================
  if (screen === 'emailVerify') {
    const otpComplete = otp.every(d => d !== '');
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('emailSignUp')}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <Text style={s.heading}>Verify Your Email</Text>
        <Text style={s.subtitle}>We sent an 8-digit code to{'\n'}{email}</Text>
        <View style={s.otpRow}>
          {otp.map((digit, index) => (
            <TextInput
              key={index}
              ref={ref => { inputs.current[index] = ref; }}
              style={[s.otpBox, digit !== '' && s.otpBoxFilled]}
              value={digit}
              onChangeText={v => handleOtpChange(v, index)}
              onKeyPress={e => handleOtpKeyPress(e.nativeEvent.key, index)}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete={index === 0 ? 'one-time-code' : 'off'}
              textAlign="center"
            />
          ))}
        </View>
        {authError ? <Text style={s.errorText}>{authError}</Text> : null}
        <TouchableOpacity
          style={[s.button, (!otpComplete || authSubmitting) && s.buttonDisabled]}
          disabled={!otpComplete || authSubmitting}
          onPress={handleVerifyEmailCode}
        >
          <Text style={s.buttonText}>{authSubmitting ? 'Verifying…' : 'Verify & Continue →'}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={handleResendEmailCode}><Text style={s.resend}>Didn’t receive it? Resend code</Text></TouchableOpacity>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'forgotPassword') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('emailSignIn')}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <Text style={s.heading}>Reset your password</Text>
        <Text style={s.subtitle}>Enter your email and we’ll send you an 8-digit code</Text>
        <View style={s.inputContainer}>
          <Text style={s.inputLabel}>Email Address</Text>
          <TextInput style={s.input} placeholder="your@email.com" placeholderTextColor={COLORS.textMuted} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} value={email} onChangeText={setEmail} />
        </View>
        {emailError ? <Text style={s.errorText}>{emailError}</Text> : null}
        <TouchableOpacity
          style={[s.button, (!email.trim() || authSubmitting) && s.buttonDisabled]}
          disabled={!email.trim() || authSubmitting}
          onPress={handleForgotPassword}
        >
          <Text style={s.buttonText}>{authSubmitting ? 'Sending…' : 'Send Code →'}</Text>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'resetPassword') {
    const otpComplete = otp.every(d => d !== '');
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => { setEmailError(''); setScreen('forgotPassword'); }}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <Text style={s.heading}>Enter the code</Text>
        <Text style={s.subtitle}>We sent an 8-digit code to{'\n'}{email}</Text>
        <View style={s.otpRow}>
          {otp.map((digit, index) => (
            <TextInput
              key={index}
              ref={ref => { inputs.current[index] = ref; }}
              style={[s.otpBox, digit !== '' && s.otpBoxFilled]}
              value={digit}
              onChangeText={v => handleOtpChange(v, index)}
              onKeyPress={e => handleOtpKeyPress(e.nativeEvent.key, index)}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete={index === 0 ? 'one-time-code' : 'off'}
              textAlign="center"
            />
          ))}
        </View>
        {emailError ? <Text style={s.errorText}>{emailError}</Text> : null}
        <TouchableOpacity
          style={[s.button, (!otpComplete || authSubmitting) && s.buttonDisabled]}
          disabled={!otpComplete || authSubmitting}
          onPress={handleVerifyResetCode}
        >
          <Text style={s.buttonText}>{authSubmitting ? 'Verifying…' : 'Verify Code →'}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={handleForgotPassword}><Text style={s.resend}>Didn’t receive it? Resend code</Text></TouchableOpacity>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'newPassword') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={cancelPasswordReset}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <Text style={s.heading}>Choose a new password</Text>
        <Text style={s.subtitle}>Your code was accepted. Set a new password for your account.</Text>
        <View style={s.inputContainer}>
          <Text style={s.inputLabel}>New Password</Text>
          <PasswordInput
            value={password}
            onChangeText={setPassword}
            placeholder={`Minimum ${PASSWORD_MIN_LENGTH} characters`}
            visible={showPassword}
            onToggleVisible={() => setShowPassword(v => !v)}
          />
        </View>
        <PasswordChecklist password={password} />
        {emailError ? <Text style={s.errorText}>{emailError}</Text> : null}
        <TouchableOpacity
          style={[s.button, (!evaluatePassword(password).isValid || authSubmitting) && s.buttonDisabled]}
          disabled={!evaluatePassword(password).isValid || authSubmitting}
          onPress={handleResetPassword}
        >
          <Text style={s.buttonText}>{authSubmitting ? 'Saving…' : 'Reset Password →'}</Text>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'completeProfile') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ alignItems: 'center', paddingTop: 60, paddingBottom: 24 }}>
          <Text style={s.heading}>Complete Your Profile</Text>
          <Text style={s.subtitle}>Landlords use this to confirm who’s renting before approving a request</Text>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>First Name</Text>
            <TextInput style={s.input} placeholder="e.g. Ama" placeholderTextColor={COLORS.textMuted} value={newTenantFirstName} onChangeText={setNewTenantFirstName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Last Name</Text>
            <TextInput style={s.input} placeholder="e.g. Serwaa" placeholderTextColor={COLORS.textMuted} value={newTenantLastName} onChangeText={setNewTenantLastName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Date of Birth</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput style={[s.input, { flex: 1 }]} placeholder="DD" placeholderTextColor={COLORS.textMuted} keyboardType="number-pad" maxLength={2} value={newTenantDobDay} onChangeText={setNewTenantDobDay} />
              <TextInput style={[s.input, { flex: 1 }]} placeholder="MM" placeholderTextColor={COLORS.textMuted} keyboardType="number-pad" maxLength={2} value={newTenantDobMonth} onChangeText={setNewTenantDobMonth} />
              <TextInput style={[s.input, { flex: 1.4 }]} placeholder="YYYY" placeholderTextColor={COLORS.textMuted} keyboardType="number-pad" maxLength={4} value={newTenantDobYear} onChangeText={setNewTenantDobYear} />
            </View>
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Occupation</Text>
            <TextInput style={s.input} placeholder="e.g. Nurse" placeholderTextColor={COLORS.textMuted} value={newTenantOccupation} onChangeText={setNewTenantOccupation} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Phone Number</Text>
            <View style={s.phoneRow}>
              <View style={s.flag}><Text style={s.flagText}>🇬🇭 +233</Text></View>
              <TextInput style={[s.input, s.inputSpaced]} placeholder="XX XXX XXXX" placeholderTextColor={COLORS.textMuted} keyboardType="phone-pad" value={phone} onChangeText={setPhone} maxLength={15} />
            </View>
          </View>
          {completeProfileError ? <Text style={s.errorText}>{completeProfileError}</Text> : null}
          <TouchableOpacity
            style={[s.button, completeProfileSaving && s.buttonDisabled]}
            disabled={completeProfileSaving}
            onPress={handleCompleteProfile}
          >
            <Text style={s.buttonText}>{completeProfileSaving ? 'Saving…' : 'Continue →'}</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'editProfile') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('tenantDashboard')}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ alignItems: 'center', paddingTop: 60, paddingBottom: 24 }}>
          <Text style={s.heading}>Edit Profile</Text>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>First Name</Text>
            <TextInput style={s.input} placeholder="e.g. Ama" placeholderTextColor={COLORS.textMuted} value={newTenantFirstName} onChangeText={setNewTenantFirstName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Last Name</Text>
            <TextInput style={s.input} placeholder="e.g. Serwaa" placeholderTextColor={COLORS.textMuted} value={newTenantLastName} onChangeText={setNewTenantLastName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Date of Birth</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput style={[s.input, { flex: 1 }]} placeholder="DD" placeholderTextColor={COLORS.textMuted} keyboardType="number-pad" maxLength={2} value={newTenantDobDay} onChangeText={setNewTenantDobDay} />
              <TextInput style={[s.input, { flex: 1 }]} placeholder="MM" placeholderTextColor={COLORS.textMuted} keyboardType="number-pad" maxLength={2} value={newTenantDobMonth} onChangeText={setNewTenantDobMonth} />
              <TextInput style={[s.input, { flex: 1.4 }]} placeholder="YYYY" placeholderTextColor={COLORS.textMuted} keyboardType="number-pad" maxLength={4} value={newTenantDobYear} onChangeText={setNewTenantDobYear} />
            </View>
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Occupation</Text>
            <TextInput style={s.input} placeholder="e.g. Nurse" placeholderTextColor={COLORS.textMuted} value={newTenantOccupation} onChangeText={setNewTenantOccupation} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Phone Number</Text>
            <View style={s.phoneRow}>
              <View style={s.flag}><Text style={s.flagText}>🇬🇭 +233</Text></View>
              <TextInput style={[s.input, s.inputSpaced]} placeholder="XX XXX XXXX" placeholderTextColor={COLORS.textMuted} keyboardType="phone-pad" value={phone} onChangeText={setPhone} maxLength={15} />
            </View>
          </View>
          {editProfileError ? <Text style={s.errorText}>{editProfileError}</Text> : null}
          <TouchableOpacity
            style={[s.button, editProfileSaving && s.buttonDisabled]}
            disabled={editProfileSaving}
            onPress={handleUpdateProfile}
          >
            <Text style={s.buttonText}>{editProfileSaving ? 'Saving…' : 'Save Changes'}</Text>
          </TouchableOpacity>
          {deleteAccountSection}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // ==================== LANDLORD DASHBOARD ====================
  if (screen === 'landlordDashboard') {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: COLORS.bg }}>
        <View style={s.dashHeader}>
          <View>
            <Text style={s.dashGreeting}>Good morning</Text>
            <Text style={s.dashName}>{landlordName || 'Landlord'}</Text>
          </View>
          <View style={s.dashHeaderActions}>
            <TouchableOpacity style={s.bellButton} onPress={() => setScreen('requests')}>
              <Feather name="bell" size={19} color={COLORS.textSecondary} />
              {roomRequests.length > 0 ? (
                <View style={s.bellBadge}>
                  <Text style={s.bellBadgeText}>{roomRequests.length}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
            <TouchableOpacity style={s.bellButton} onPress={handleSignOut}>
              <Feather name="log-out" size={18} color={COLORS.textSecondary} />
            </TouchableOpacity>
            <TouchableOpacity onPress={openEditLandlordProfile}>
              <Avatar label={landlordName || 'L'} colors={[COLORS.emerald, COLORS.emeraldDeep]} photoUrl={landlordPhotoUrl} />
            </TouchableOpacity>
          </View>
        </View>
        <View style={s.statsRow}>
          <View style={s.statCard}>
            <Feather name="home" size={17} color={COLORS.textMuted} />
            <Text style={s.statNumber}>{properties.length}</Text>
            <Text style={s.statLabel}>Properties</Text>
          </View>
          <View style={s.statCard}>
            <Feather name="grid" size={17} color={COLORS.textMuted} />
            <Text style={s.statNumber}>{landlordRooms.length}</Text>
            <Text style={s.statLabel}>Total Rooms</Text>
          </View>
          <LinearGradient
            colors={['rgba(52,211,153,0.16)', COLORS.surface]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.4, y: 1 }}
            style={[s.statCard, { flex: 1.15, borderColor: 'rgba(52,211,153,0.4)' }]}
          >
            <Feather name="trending-up" size={17} color={COLORS.emerald} />
            <Text style={[s.statNumber, { color: COLORS.emerald }]}>
              GH₵ {landlordPayments.reduce((sum, p) => sum + p.amount, 0).toLocaleString()}
            </Text>
            <Text style={s.statLabel}>This Month</Text>
          </LinearGradient>
        </View>

        {!landlordApproved ? (
          <TouchableOpacity
            style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginBottom: 20, backgroundColor: 'rgba(242,184,75,0.12)', borderWidth: 1, borderColor: 'rgba(242,184,75,0.4)', borderRadius: 18, padding: 16, gap: 12 }}
            onPress={() => setScreen(landlordKycStatus === 'pending' ? 'landlordReview' : 'landlordVerify')}
          >
            <Feather name={landlordKycStatus === 'pending' ? 'clock' : 'shield'} size={20} color={COLORS.amber} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 14 }}>
                {landlordKycStatus === 'pending' ? 'Account under review' : landlordKycStatus === 'rejected' ? 'Verification rejected' : 'Verify your account'}
              </Text>
              <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY_REGULAR, fontSize: 12, marginTop: 2 }}>
                {landlordKycStatus === 'pending'
                  ? 'Your listings stay hidden from tenants until you are approved'
                  : landlordKycStatus === 'rejected'
                    ? 'Tap to see why and submit again'
                    : 'Required before tenants can see your listings or pay you'}
              </Text>
            </View>
            <Feather name="chevron-right" size={17} color={COLORS.textMuted} />
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginBottom: 20, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, padding: 16, gap: 12, ...CARD_SHADOW }}
          onPress={() => setScreen(landlordApproved && payoutStatus !== 'active' ? 'payoutDetails' : 'payouts')}
        >
          <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(52,211,153,0.14)', alignItems: 'center', justifyContent: 'center' }}>
            <Feather name="credit-card" size={18} color={COLORS.emerald} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.statLabel}>Payouts and payments</Text>
            <Text style={[s.statNumber, { fontSize: 14 }]}>
              {landlordApproved && payoutStatus !== 'active' ? 'Add your payout details to get paid' : 'Paid to your mobile money the next working day'}
            </Text>
          </View>
          <Feather name="chevron-right" size={17} color={COLORS.textMuted} />
        </TouchableOpacity>

        <Text style={s.sectionTitle}>Your Properties</Text>
  
        {landlordLoading ? (
          <View style={{ alignItems: 'center', padding: 40 }}>
            <ActivityIndicator size="large" color={COLORS.emerald} />
            <Text style={{ color: COLORS.textMuted, marginTop: 12, fontFamily: FONT_BODY_REGULAR }}>Loading properties…</Text>
          </View>
        ) : properties.length === 0 ? (
          <View style={{ alignItems: 'center', padding: 40 }}>
            <Feather name="home" size={40} color={COLORS.textMuted} />
            <Text style={{ color: COLORS.text, fontSize: 16, marginTop: 16, textAlign: 'center', fontFamily: FONT_DISPLAY }}>No properties yet</Text>
            <Text style={{ color: COLORS.textMuted, textAlign: 'center', marginTop: 8, fontFamily: FONT_BODY_REGULAR }}>Tap the button below to add your first property.</Text>
          </View>
        ) : (
          properties.map(p => {
            const propRooms = landlordRooms.filter(r => r.property_id === p.id);
            const occupied = propRooms.filter(r => r.is_occupied).length;
            const paidCount = propRooms.filter(r => r.is_occupied && paidAmountForRoom(r.id) >= r.rent_amount).length;
            const pendingCount = roomRequests.filter(rq => propRooms.some(r => r.id === rq.room_id)).length;
            const overdueCount = propRooms.filter(r => {
              if (!r.is_occupied || paidAmountForRoom(r.id) >= r.rent_amount) return false;
              const occupant = roomTenants.find(t => t.room_id === r.id);
              if (!occupant) return false;
              const paidMonths = paidMonthsAtOrAboveRent(landlordPaymentHistory.filter(pay => pay.room_id === r.id), r.rent_amount);
              return computeOverdueMonths(paidMonths, occupant.room_assigned_at) > 1;
            }).length;
            return (
              <TouchableOpacity key={p.id} style={s.propertyCard} onPress={() => openPropertyDetail(p)}>
                {p.photo_url && !brokenImageIds.has(p.id) ? (
                  <Image source={{ uri: p.photo_url }} style={s.propertyThumb} onError={() => markImageBroken(p.id)} />
                ) : (
                  <LinearGradient colors={[COLORS.surface3, COLORS.surface2]} start={{ x: 0, y: 0 }} end={{ x: 0.7, y: 1 }} style={s.propertyThumbPlaceholder}>
                    <Feather name="home" size={22} color="rgba(245,247,250,0.85)" />
                  </LinearGradient>
                )}
                <View style={s.propertyInfo}>
                  <Text style={s.propertyName}>{p.name}</Text>
                  <View style={s.iconRow}>
                    <Feather name="map-pin" size={11} color={COLORS.textMuted} />
                    <Text style={s.propertyLocation}>{p.location}</Text>
                  </View>
                  <View style={s.occupancyRow}>
                    <View style={s.occupancyBar}>
                      <View style={[s.occupancyFill, { width: `${propRooms.length ? (occupied / propRooms.length) * 100 : 0}%` as any }]} />
                    </View>
                    <Text style={s.occupancyText}>{occupied}/{propRooms.length}</Text>
                  </View>
                  {occupied > 0 ? (
                    <View style={s.iconRow}>
                      <Feather name="trending-up" size={11} color={COLORS.emerald} />
                      <Text style={s.collectionText}>{paidCount}/{occupied} paid this month</Text>
                    </View>
                  ) : null}
                  <View style={s.propertyBadgeRow}>
                    {pendingCount > 0 ? (
                      <View style={[s.pill, { backgroundColor: 'rgba(167,139,250,0.14)' }]}>
                        <Feather name="bell" size={10} color={COLORS.violet} />
                        <Text style={s.propertyBadgePending}>{pendingCount} request{pendingCount > 1 ? 's' : ''}</Text>
                      </View>
                    ) : null}
                    {overdueCount > 0 ? (
                      <View style={[s.pill, { backgroundColor: 'rgba(239,90,90,0.14)' }]}>
                        <Feather name="alert-triangle" size={10} color={COLORS.red} />
                        <Text style={s.propertyBadgeOverdue}>{overdueCount} overdue</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
                <Feather name="chevron-right" size={17} color={COLORS.textMuted} style={{ marginTop: 6 }} />
              </TouchableOpacity>
            );
          })
        )}
        <TouchableOpacity style={s.addButton} onPress={() => setScreen('addProperty')}>
          <Feather name="plus" size={16} color={COLORS.emerald} />
          <Text style={s.addButtonText}>Add Property</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  if (screen === 'editLandlordProfile') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('landlordDashboard')}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ alignItems: 'center', paddingTop: 60, paddingBottom: 24 }}>
          <Text style={s.heading}>Edit Profile</Text>

          <TouchableOpacity style={s.photoPicker} onPress={handlePickPhotoForLandlord} disabled={photoUploading}>
            {editLandlordPhotoUri ? (
              <Image source={{ uri: editLandlordPhotoUri }} style={s.photoPickerPreview} />
            ) : (
              <Feather name="camera" size={28} color={COLORS.textSecondary} style={s.photoPickerIcon} />
            )}
            <Text style={s.photoPickerText}>
              {photoUploading ? 'Uploading…' : editLandlordPhotoUri ? 'Change Photo' : 'Add Photo'}
            </Text>
          </TouchableOpacity>

          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>First Name</Text>
            <TextInput style={s.input} placeholder="e.g. Kwame" placeholderTextColor={COLORS.textMuted} value={editLandlordFirstName} onChangeText={setEditLandlordFirstName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Last Name</Text>
            <TextInput style={s.input} placeholder="e.g. Mensah" placeholderTextColor={COLORS.textMuted} value={editLandlordLastName} onChangeText={setEditLandlordLastName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Phone Number</Text>
            <View style={s.phoneRow}>
              <View style={s.flag}><Text style={s.flagText}>🇬🇭 +233</Text></View>
              <TextInput style={[s.input, s.inputSpaced]} placeholder="XX XXX XXXX" placeholderTextColor={COLORS.textMuted} keyboardType="phone-pad" value={phone} onChangeText={setPhone} maxLength={15} />
            </View>
          </View>

          {editLandlordError ? <Text style={s.errorText}>{editLandlordError}</Text> : null}
          <TouchableOpacity
            style={[s.button, (editLandlordSaving || photoUploading || !editLandlordFirstName.trim()) && s.buttonDisabled]}
            disabled={editLandlordSaving || photoUploading || !editLandlordFirstName.trim()}
            onPress={handleUpdateLandlordProfile}
          >
            <Text style={s.buttonText}>{editLandlordSaving ? 'Saving…' : 'Save Changes'}</Text>
          </TouchableOpacity>
          {deleteAccountSection}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'requests') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('landlordDashboard')}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ paddingTop: 60, paddingBottom: 40, paddingHorizontal: 16 }}>
          <Text style={[s.heading, { alignSelf: 'center' }]}>Room Requests</Text>
          {roomRequests.length === 0 ? (
            <Text style={s.historyEmptyText}>No pending requests right now.</Text>
          ) : (
            roomRequests.map(rq => {
              const room = landlordRooms.find(r => r.id === rq.room_id);
              const property = room ? properties.find(p => p.id === room.property_id) : undefined;
              return (
                <View key={rq.id} style={s.requestCard}>
                  <Text style={s.requestCardRoom}>
                    {room ? `${room.unit_type ?? 'Unit'} ${room.room_number}` : 'Unknown room'} — {property?.name ?? 'Unknown property'}
                  </Text>
                  <View style={s.iconRow}>
                    <Feather name="user-plus" size={12} color={COLORS.textSecondary} />
                    <Text style={s.requestText}>
                      {rq.tenants ? formatFullName(rq.tenants.first_name, rq.tenants.last_name) || rq.tenant_name : rq.tenant_name} · {rq.tenants?.phone ?? rq.tenant_phone}
                    </Text>
                  </View>
                  <Text style={s.requestSubText}>
                    {calculateAge(rq.tenants?.date_of_birth) !== null ? `${calculateAge(rq.tenants?.date_of_birth)} yrs old` : 'Age not set'} · {rq.tenants?.occupation ?? 'Occupation not set'}
                  </Text>
                  <View style={s.roomEditActions}>
                    <TouchableOpacity style={s.roomEditSaveBtn} onPress={() => handleApproveRequestGlobal(rq)} disabled={requestActionId === rq.id}>
                      {requestActionId === rq.id ? <Text style={s.roomEditSaveBtnText}>…</Text> : (
                        <>
                          <Feather name="check" size={13} color="#06251C" />
                          <Text style={s.roomEditSaveBtnText}>Approve</Text>
                        </>
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity style={s.roomEditDeleteBtn} onPress={() => handleDeclineRequestGlobal(rq)} disabled={requestActionId === rq.id}>
                      <Feather name="x" size={13} color={COLORS.textSecondary} />
                      <Text style={s.roomEditDeleteBtnText}>Decline</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'payouts') {
    const holdText = payoutRequest ? new Date(payoutRequest.hold_until).toLocaleString() : '';
    const holdPassed = payoutRequest ? new Date(payoutRequest.hold_until).getTime() <= nowMs : false;
    return (
      <ScrollView style={{ flex: 1, backgroundColor: COLORS.bg }} contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={s.dashHeader}>
          <TouchableOpacity onPress={() => setScreen('landlordDashboard')}>
            <Text style={s.backText}>Back</Text>
          </TouchableOpacity>
          <Text style={s.heading}>Payouts</Text>
          <View style={{ width: 50 }} />
        </View>

        <View style={{ marginHorizontal: 16, marginBottom: 16, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: 'rgba(52,211,153,0.35)', borderRadius: 22, padding: 20 }}>
          <Text style={s.paymentLabel}>Paid to your mobile money the next working day</Text>
          {payoutStatus === 'active' ? (
            <>
              <Text style={[s.paymentAmount, { fontSize: 22 }]}>{payoutInfo.network} {payoutInfo.number}</Text>
              <Text style={s.paymentRoom}>{payoutInfo.name}</Text>
            </>
          ) : (
            <Text style={s.paymentRoom}>
              {landlordApproved ? 'You have not added payout details yet. Tenants cannot pay you until you do.' : 'Payouts start once your account is approved.'}
            </Text>
          )}
        </View>

        <View style={{ marginHorizontal: 16, marginBottom: 16, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface }}>
          <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 14 }}>Fees</Text>
          <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY_REGULAR, fontSize: 13, marginTop: 4 }}>
            CasaRentPay charges a {PLATFORM_FEE_DISPLAY_PERCENT}% platform fee on each rent payment.
          </Text>
          <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY_REGULAR, fontSize: 13, marginTop: 4 }}>
            You pay Paystack’s processing fee, which is taken out of each payment before it is paid to you.
          </Text>
        </View>

        {payoutRequest ? (
          <View style={{ marginHorizontal: 16, marginBottom: 16, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: COLORS.amber, backgroundColor: 'rgba(242,184,75,0.12)' }}>
            <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 14 }}>
              {payoutRequest.kind === 'change' ? 'Change waiting for approval' : 'Payout details waiting for approval'}
            </Text>
            <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY_REGULAR, fontSize: 13, marginTop: 4 }}>
              {payoutRequest.network} {payoutRequest.momo_number} ({payoutRequest.account_name})
            </Text>
            <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY_REGULAR, fontSize: 12, marginTop: 4 }}>
              {payoutRequest.kind === 'change' && !holdPassed
                ? `On hold until ${holdText} for your security, then reviewed by us. Your current details stay in use until then.`
                : 'We review this within 1 to 2 business days.'}
            </Text>
            {payoutError ? <Text style={[s.errorText, { marginTop: 8 }]}>{payoutError}</Text> : null}
            <TouchableOpacity style={{ marginTop: 10 }} disabled={payoutBusy} onPress={cancelPayoutRequest}>
              <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 14 }}>{payoutBusy ? 'Cancelling…' : 'Cancel this request'}</Text>
            </TouchableOpacity>
          </View>
        ) : landlordApproved ? (
          <TouchableOpacity style={[s.button, { marginHorizontal: 16 }]} onPress={() => { setPayoutError(''); setPayoutResolvedName(null); setScreen('payoutDetails'); }}>
            <Text style={s.buttonText}>{payoutStatus === 'active' ? 'Change payout details' : 'Add payout details'}</Text>
          </TouchableOpacity>
        ) : null}

        <Text style={[s.sectionTitle, { marginTop: 24 }]}>Payment history</Text>
        {payoutsLoading ? (
          <ActivityIndicator color={COLORS.emerald} style={{ marginTop: 16 }} />
        ) : landlordPaidThroughPaystack.length === 0 ? (
          <Text style={[s.historyEmptyText, { marginHorizontal: 16 }]}>No mobile money payments yet.</Text>
        ) : (
          <View style={[s.historyList, { marginHorizontal: 16 }]}>
            {landlordPaidThroughPaystack.map(p => (
              <View key={p.id} style={s.historyRow}>
                <Text style={s.historyRowMonth}>{new Date(p.paid_at ?? p.created_at ?? 0).toLocaleDateString()}</Text>
                <Text style={s.historyRowAmount}>GH₵ {p.amount}</Text>
                <Text style={[s.historyStatus, p.status === 'paid' ? s.historyStatusPaid : p.status === 'failed' ? s.historyStatusFailed : s.historyStatusPending]}>
                  {p.status}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    );
  }

  if (screen === 'payoutDetails') {
    const numberOk = /^0?\d{9}$/.test(payoutNumber.replace(/\s/g, ''));
    return (
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView style={{ flex: 1, backgroundColor: COLORS.bg }} contentContainerStyle={{ paddingBottom: 40 }}>
          <View style={s.dashHeader}>
            <TouchableOpacity onPress={() => setScreen('payouts')}>
              <Text style={s.backText}>Back</Text>
            </TouchableOpacity>
            <Text style={s.heading}>Payout details</Text>
            <View style={{ width: 50 }} />
          </View>
          <Text style={[s.subtitle, { marginHorizontal: 24, marginBottom: 16 }]}>
            Rent is paid to this mobile money number the next working day. The registered name on the number should match your Ghana Card.
            {payoutStatus === 'active' ? ' Changes are held for 24 hours and then need our approval.' : ' We approve new payout details within 1 to 2 business days.'}
          </Text>
          <Text style={[s.subtitle, { marginHorizontal: 24, marginBottom: 16 }]}>
            Fees: CasaRentPay charges a {PLATFORM_FEE_DISPLAY_PERCENT}% platform fee on each rent payment, and you pay Paystack’s processing fee.
          </Text>
          <View style={{ marginHorizontal: 16 }}>
            <Text style={s.inputLabel}>Mobile money network</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
              {(['MTN', 'Vodafone', 'AirtelTigo'] as const).map(network => (
                <TouchableOpacity
                  key={network}
                  disabled={payoutBusy}
                  onPress={() => { setPayoutNetwork(network); setPayoutResolvedName(null); }}
                  style={{ flex: 1, paddingVertical: 12, borderRadius: 12, borderWidth: 2, alignItems: 'center', borderColor: payoutNetwork === network ? COLORS.emerald : COLORS.border, backgroundColor: COLORS.surface }}
                >
                  <Text style={{ color: payoutNetwork === network ? COLORS.emerald : COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 14 }}>{network}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={[s.inputLabel, { marginTop: 14 }]}>Mobile money number</Text>
            <TextInput
              style={s.input}
              placeholder="0241234567"
              placeholderTextColor={COLORS.textMuted}
              keyboardType="phone-pad"
              maxLength={13}
              value={payoutNumber}
              onChangeText={text => { setPayoutNumber(text); setPayoutResolvedName(null); }}
              editable={!payoutBusy}
            />
          </View>

          {payoutResolvedName ? (
            <View style={{ marginHorizontal: 16, marginTop: 16, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: COLORS.emerald, backgroundColor: COLORS.surface }}>
              <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>Registered name on this number</Text>
              <Text style={{ color: COLORS.emerald, fontFamily: FONT_DISPLAY, fontSize: 18, marginTop: 4 }}>{payoutResolvedName}</Text>
              <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY_REGULAR, fontSize: 12, marginTop: 6 }}>Is this you? If not, go back and check the number and network.</Text>
            </View>
          ) : null}

          {payoutError ? <Text style={[s.errorText, { marginHorizontal: 16, marginTop: 12 }]}>{payoutError}</Text> : null}

          {payoutResolvedName ? (
            <TouchableOpacity style={[s.button, { margin: 16 }, payoutBusy && s.buttonDisabled]} disabled={payoutBusy} onPress={confirmPayoutDetails}>
              {payoutBusy ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>Yes, this is me. Submit</Text>}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={[s.button, { margin: 16 }, (payoutBusy || !payoutNetwork || !numberOk) && s.buttonDisabled]} disabled={payoutBusy || !payoutNetwork || !numberOk} onPress={checkPayoutNumber}>
              {payoutBusy ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>Check this number</Text>}
            </TouchableOpacity>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'addProperty') {
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('landlordDashboard')}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ alignItems: 'center', paddingTop: 60, paddingBottom: 24 }}>
          <Text style={s.heading}>Add Property</Text>
          <Text style={s.subtitle}>Enter the details of your new property</Text>

          <TouchableOpacity style={s.photoPicker} onPress={handlePickPhoto} disabled={photoUploading}>
            {newPropertyPhotoUri ? (
              <Image source={{ uri: newPropertyPhotoUri }} style={s.photoPickerPreview} />
            ) : (
              <Feather name="camera" size={28} color={COLORS.textSecondary} style={s.photoPickerIcon} />
            )}
            <Text style={s.photoPickerText}>
              {photoUploading ? 'Uploading…' : newPropertyPhotoUri ? 'Change Photo' : 'Add Photo'}
            </Text>
          </TouchableOpacity>

          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Property Name</Text>
            <TextInput style={s.input} placeholder="e.g. Sunshine Hostel" placeholderTextColor={COLORS.textMuted} value={newPropertyName} onChangeText={setNewPropertyName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Location</Text>
            <TextInput style={s.input} placeholder="e.g. East Legon, Accra" placeholderTextColor={COLORS.textMuted} value={newPropertyLocation} onChangeText={setNewPropertyLocation} autoCorrect={false} />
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
            <TextInput style={s.input} placeholder="e.g. 4" placeholderTextColor={COLORS.textMuted} keyboardType="number-pad" value={newPropertyRoomCount} onChangeText={setNewPropertyRoomCount} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Rent per Unit (GH₵ / month)</Text>
            <TextInput style={s.input} placeholder="e.g. 800" placeholderTextColor={COLORS.textMuted} keyboardType="decimal-pad" value={newPropertyRent} onChangeText={setNewPropertyRent} />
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
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ alignItems: 'center', paddingTop: 60, paddingBottom: 40 }}>
          <Text style={s.heading}>Edit Property</Text>

          <TouchableOpacity style={s.photoPicker} onPress={handlePickPhotoForEdit} disabled={photoUploading}>
            {editPropertyPhotoUri ? (
              <Image source={{ uri: editPropertyPhotoUri }} style={s.photoPickerPreview} />
            ) : (
              <Feather name="camera" size={28} color={COLORS.textSecondary} style={s.photoPickerIcon} />
            )}
            <Text style={s.photoPickerText}>{photoUploading ? 'Uploading…' : 'Change Photo'}</Text>
          </TouchableOpacity>

          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Property Name</Text>
            <TextInput style={s.input} placeholderTextColor={COLORS.textMuted} value={editPropertyName} onChangeText={setEditPropertyName} autoCorrect={false} />
          </View>
          <View style={s.inputContainer}>
            <Text style={s.inputLabel}>Location</Text>
            <TextInput style={s.input} placeholderTextColor={COLORS.textMuted} value={editPropertyLocation} onChangeText={setEditPropertyLocation} autoCorrect={false} />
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
            const roomOwed = occupant
              ? computeTotalOwed(landlordPaymentHistory.filter(p => p.room_id === room.id), room.rent_amount, occupant.room_assigned_at)
              : { total: 0, months: [] };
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
                  placeholderTextColor={COLORS.textMuted}
                  autoCorrect={false}
                />
                <TextInput
                  style={s.roomEditInput}
                  value={String(room.rent_amount)}
                  onChangeText={v => updateEditRoomField(room.id, 'rent_amount', v)}
                  keyboardType="decimal-pad"
                  placeholder="Rent"
                  placeholderTextColor={COLORS.textMuted}
                />
              </View>

              {room.is_occupied && occupant ? (
                <View style={s.iconRow}>
                  <Feather name="user" size={12} color={COLORS.textSecondary} />
                  <Text style={s.roomTenantInfo}>{formatFullName(occupant.first_name, occupant.last_name)} · {occupant.phone}</Text>
                </View>
              ) : null}

              {room.is_occupied && occupant && roomOwed.months.length > 1 ? (
                <View style={s.iconRow}>
                  <Feather name="alert-triangle" size={12} color={COLORS.red} />
                  <Text style={s.overdueBadge}>
                    Overdue by {roomOwed.months.length} months — GH₵{roomOwed.total} owed
                  </Text>
                </View>
              ) : null}
              {room.is_occupied && occupant ? <RentOwedBreakdown breakdown={roomOwed} textStyle={s.roomTenantInfo} /> : null}

              {room.is_occupied && occupant ? (
                paidAmountForRoom(room.id) >= room.rent_amount ? (
                  <View style={s.iconRow}>
                    <Feather name="check-circle" size={12} color={COLORS.emerald} />
                    <Text style={s.paidBadge}>Paid (this month)</Text>
                  </View>
                ) : logPaymentRoomId === room.id ? (
                  <View style={s.logPaymentForm}>
                    {roomOwed.months.length <= 1 && paidAmountForRoom(room.id) > 0 ? (
                      <Text style={s.roomTenantInfo}>GH₵ {paidAmountForRoom(room.id)} of GH₵ {room.rent_amount} paid so far</Text>
                    ) : null}
                    <TextInput
                      style={s.roomEditInput}
                      value={logPaymentAmount}
                      onChangeText={setLogPaymentAmount}
                      keyboardType="decimal-pad"
                      placeholder="Amount"
                      placeholderTextColor={COLORS.textMuted}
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
                        disabled={
                          logPaymentSaving ||
                          !(parseFloat(logPaymentAmount) > 0) ||
                          parseFloat(logPaymentAmount) > room.rent_amount - paidAmountForRoom(room.id)
                        }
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
                    onPress={() => { setLogPaymentRoomId(room.id); setLogPaymentAmount(String(room.rent_amount - paidAmountForRoom(room.id))); setLogPaymentMethod('Mobile Money'); }}
                  >
                    <Feather name="credit-card" size={13} color="#06251C" />
                    <Text style={s.logPaymentBtnText}>Log Payment</Text>
                  </TouchableOpacity>
                )
              ) : null}

              {room.is_occupied && occupant ? (
                <TouchableOpacity
                  style={s.historyToggleBtn}
                  onPress={() => setExpandedHistoryRoomIds(prev => {
                    const next = new Set(prev);
                    if (next.has(room.id)) next.delete(room.id); else next.add(room.id);
                    return next;
                  })}
                >
                  <Feather name="clock" size={12} color={COLORS.textSecondary} />
                  <Text style={s.historyToggleBtnText}>Payment History</Text>
                  <Feather name={expandedHistoryRoomIds.has(room.id) ? 'chevron-up' : 'chevron-down'} size={13} color={COLORS.textMuted} />
                </TouchableOpacity>
              ) : null}
              {expandedHistoryRoomIds.has(room.id) ? (
                <View style={s.historyList}>
                  {landlordPaymentHistory.filter(p => p.room_id === room.id).length === 0 ? (
                    <Text style={s.historyEmptyText}>No payments recorded yet.</Text>
                  ) : (
                    landlordPaymentHistory
                      .filter(p => p.room_id === room.id)
                      .sort((a, b) => b.paid_for_month.localeCompare(a.paid_for_month))
                      .map(p => (
                        <View key={p.id} style={s.historyRow}>
                          <Text style={s.historyRowMonth}>{p.paid_for_month.slice(0, 7)}</Text>
                          <Text style={s.historyRowAmount}>GH₵ {p.amount}</Text>
                          <Text style={s.historyRowMethod}>{p.method}</Text>
                        </View>
                      ))
                  )}
                </View>
              ) : null}

              {!room.is_occupied && roomRequests.filter(rq => rq.room_id === room.id).length > 0 ? (
                <View style={s.requestsList}>
                  {roomRequests.filter(rq => rq.room_id === room.id).map(rq => (
                    <View key={rq.id} style={s.requestRow}>
                      <View style={s.iconRow}>
                        <Feather name="user-plus" size={12} color={COLORS.textSecondary} />
                        <Text style={s.requestText}>
                          {rq.tenants ? formatFullName(rq.tenants.first_name, rq.tenants.last_name) || rq.tenant_name : rq.tenant_name} · {rq.tenants?.phone ?? rq.tenant_phone}
                        </Text>
                      </View>
                      <Text style={s.requestSubText}>
                        {calculateAge(rq.tenants?.date_of_birth) !== null ? `${calculateAge(rq.tenants?.date_of_birth)} yrs old` : 'Age not set'} · {rq.tenants?.occupation ?? 'Occupation not set'}
                      </Text>
                      <View style={s.roomEditActions}>
                        <TouchableOpacity style={s.roomEditSaveBtn} onPress={() => handleApproveRequest(rq)} disabled={requestActionId === rq.id}>
                          {requestActionId === rq.id ? <Text style={s.roomEditSaveBtnText}>…</Text> : (
                            <>
                              <Feather name="check" size={13} color="#06251C" />
                              <Text style={s.roomEditSaveBtnText}>Approve</Text>
                            </>
                          )}
                        </TouchableOpacity>
                        <TouchableOpacity style={s.roomEditDeleteBtn} onPress={() => handleDeclineRequest(rq)} disabled={requestActionId === rq.id}>
                          <Feather name="x" size={13} color={COLORS.textSecondary} />
                          <Text style={s.roomEditDeleteBtnText}>Decline</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}

              {confirmDeleteRoomId === room.id ? (
                <View>
                  <Text style={s.confirmDeleteText}>Remove Room {room.room_number}? This can’t be undone.</Text>
                  <View style={s.roomEditActions}>
                    <TouchableOpacity style={s.roomEditSaveBtn} onPress={() => setConfirmDeleteRoomId(null)}>
                      <Text style={s.roomEditSaveBtnText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={s.roomEditDeleteBtn} onPress={() => handleDeleteRoom(room)} disabled={savingRoomId === room.id}>
                      <Text style={s.roomEditDeleteBtnText}>{savingRoomId === room.id ? '…' : 'Confirm Delete'}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : confirmVacateRoomId === room.id ? (
                <View>
                  <Text style={s.confirmDeleteText}>End tenancy for {occupant ? (formatFullName(occupant.first_name, occupant.last_name) || 'this tenant') : 'this tenant'}? They’ll be free to request a new room.</Text>
                  <View style={s.roomEditActions}>
                    <TouchableOpacity style={s.roomEditSaveBtn} onPress={() => setConfirmVacateRoomId(null)}>
                      <Text style={s.roomEditSaveBtnText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={s.roomEditDeleteBtn} onPress={() => handleVacateRoom(room)} disabled={savingRoomId === room.id}>
                      <Text style={s.roomEditDeleteBtnText}>{savingRoomId === room.id ? '…' : 'Confirm Vacate'}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={s.roomEditActions}>
                  <TouchableOpacity
                    style={[s.roomEditToggle, room.is_occupied && s.roomEditToggleTaken]}
                    onPress={() => (room.is_occupied && occupant ? setConfirmVacateRoomId(room.id) : toggleEditRoomOccupied(room.id))}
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
              <TextInput style={s.roomEditInput} value={newRoomNumber} onChangeText={setNewRoomNumber} placeholder="No." placeholderTextColor={COLORS.textMuted} autoCorrect={false} />
              <TextInput style={s.roomEditInput} value={newRoomRent} onChangeText={setNewRoomRent} keyboardType="decimal-pad" placeholder="Rent" placeholderTextColor={COLORS.textMuted} />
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
      <ScrollView style={{ flex: 1, backgroundColor: COLORS.bg }}>
        <View style={s.dashHeader}>
          <View>
            <Text style={s.dashGreeting}>Good morning</Text>
            <Text style={s.dashName}>{tenantName || 'Tenant'}</Text>
            <TouchableOpacity onPress={openEditProfile} style={s.iconRow}>
              <Feather name="edit-2" size={11} color={COLORS.emerald} />
              <Text style={s.editProfileLink}>Edit Profile</Text>
            </TouchableOpacity>
          </View>
          <View style={s.dashHeaderActions}>
            <TouchableOpacity style={s.bellButton} onPress={handleSignOut}>
              <Feather name="log-out" size={18} color={COLORS.textSecondary} />
            </TouchableOpacity>
            <Avatar label={tenantName || 'T'} colors={[COLORS.violet, COLORS.violetDeep]} />
          </View>
        </View>
        {tenantRoomLoading ? (
          <ActivityIndicator color={COLORS.violet} style={{ marginTop: 20 }} />
        ) : tenantRoomInfo ? (
          <LinearGradient
            colors={tenantOverdueMonths > 1 ? ['rgba(239,90,90,0.14)', COLORS.surface] : tenantRoomPaid ? ['rgba(52,211,153,0.16)', COLORS.surface] : [COLORS.surface, COLORS.surface]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={[s.rentCard, tenantOverdueMonths > 1 && { borderColor: 'rgba(239,90,90,0.35)' }]}
          >
            <View style={s.rentCardTop}>
              {tenantOverdueMonths > 1 ? (
                <View style={s.iconRow}>
                  <Feather name="alert-triangle" size={12} color={COLORS.red} />
                  <Text style={[s.rentCardLabel, { color: COLORS.red }]}>Overdue by {tenantOverdueMonths} months</Text>
                </View>
              ) : (
                <Text style={s.rentCardLabel}>
                  {tenantRoomPaid ? 'Rent Status' : tenantPaidThisMonth > 0 ? 'Partially Paid' : 'Rent Due'}
                </Text>
              )}
              {!tenantRoomPaid && tenantOverdueMonths <= 1 ? <Text style={s.rentCardDate}>This month</Text> : null}
            </View>
            <Text style={s.rentCardAmount}>
              GH₵ {tenantRoomPaid ? tenantRoomInfo.rent_amount : tenantOwed.total}
            </Text>
            {!tenantRoomPaid && tenantOwed.months.length > 1 ? (
              <Text style={s.rentCardRoom}>owed across {tenantOwed.months.length} months</Text>
            ) : !tenantRoomPaid && tenantPaidThisMonth > 0 ? (
              <Text style={s.rentCardRoom}>of GH₵ {tenantRoomInfo.rent_amount} rent — GH₵ {tenantPaidThisMonth} paid so far</Text>
            ) : null}
            {!tenantRoomPaid ? <RentOwedBreakdown breakdown={tenantOwed} textStyle={s.rentCardRoom} /> : null}
            <Text style={s.rentCardRoom}>{tenantRoomInfo.unit_type ?? 'Unit'} {tenantRoomInfo.room_number} — {tenantRoomInfo.property_name}</Text>
            {tenantRoomPaid ? (
              <View style={s.iconRow}>
                <Feather name="check-circle" size={13} color={COLORS.emerald} />
                <Text style={s.paidBadge}>Paid this month</Text>
              </View>
            ) : (
              <>
                <TouchableOpacity
                  style={s.payButton}
                  onPress={() => {
                    if (tenantNeedsVerification) {
                      startVerification('tenant');
                      return;
                    }
                    const remaining = Math.max(0, tenantRoomInfo.rent_amount - tenantPaidThisMonth);
                    setMomoProvider('MTN');
                    setMomoNumber('');
                    setPaymentAmount(String(remaining));
                    setPaymentError('');
                    setPaymentSuccess(false);
                    setPaymentConfirmed(false);
                    setPaymentId(null);
                    setOtpRequired(false);
                    setOtpCode('');
                    setScreen('payment');
                  }}
                >
                  <Feather name={tenantNeedsVerification ? 'shield' : 'credit-card'} size={16} color="#06251C" />
                  <Text style={s.payButtonText}>
                    {tenantNeedsVerification
                      ? 'Verify Identity to Pay'
                      : `Pay ${tenantPaidThisMonth > 0 ? 'Remaining' : 'Rent'} — GH₵ ${Math.max(0, tenantRoomInfo.rent_amount - tenantPaidThisMonth)}`}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </LinearGradient>
        ) : (
          <View style={s.rentCard}>
            <Text style={s.rentCardLabel}>No room yet</Text>
            <Text style={s.rentCardRoom}>Browse available rooms to get started.</Text>
            <TouchableOpacity style={s.payButton} onPress={() => setScreen('browseRooms')}>
              <Feather name="search" size={15} color="#06251C" />
              <Text style={s.payButtonText}>Browse Available Rooms</Text>
            </TouchableOpacity>
          </View>
        )}
        <Text style={s.sectionTitle}>Properties Near You</Text>
        <Text style={[s.propertyLocation, { paddingHorizontal: 16, marginTop: -8, marginBottom: 12 }]}>Based on your area</Text>
        {tenantLoading ? (
          <ActivityIndicator color={COLORS.violet} style={{ marginBottom: 12 }} />
        ) : (
          groupRoomsByProperty(tenantRooms)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .slice(0, 5)
            .map(p => (
              <TouchableOpacity
                key={p.propertyId}
                style={s.propertyCard}
                onPress={() => { setSelectedBrowsePropertyId(p.propertyId); setScreen('browsePropertyRooms'); }}
              >
                {p.photo_url && !brokenImageIds.has(p.propertyId) ? (
                  <Image source={{ uri: p.photo_url }} style={s.propertyThumb} onError={() => markImageBroken(p.propertyId)} />
                ) : (
                  <LinearGradient colors={[COLORS.surface3, COLORS.surface2]} start={{ x: 0, y: 0 }} end={{ x: 0.7, y: 1 }} style={s.propertyThumbPlaceholder}>
                    <Feather name="home" size={22} color="rgba(245,247,250,0.85)" />
                  </LinearGradient>
                )}
                <View style={s.propertyInfo}>
                  <Text style={s.propertyName}>{p.name}</Text>
                  <View style={s.iconRow}>
                    <Feather name="map-pin" size={11} color={COLORS.textMuted} />
                    <Text style={s.propertyLocation}>{p.location}</Text>
                  </View>
                  <Text style={s.roomUnitNumber}>{p.availableCount} of {p.totalCount} rooms available</Text>
                </View>
              </TouchableOpacity>
            ))
        )}
        {tenantRoomInfo && tenantPaymentHistory.length > 0 ? (
          <>
            <Text style={s.sectionTitle}>Payment History</Text>
            {!tenantRoomPaid ? (
              <Text style={[s.rentCardRoom, { paddingHorizontal: 16, marginBottom: 12 }]}>
                {tenantOwed.months.length > 1
                  ? `GH₵ ${tenantOwed.total} owed across ${tenantOwed.months.length} months`
                  : `GH₵ ${tenantOwed.total} remaining of GH₵ ${tenantRoomInfo.rent_amount} for this month`}
              </Text>
            ) : null}
            <View style={s.historyList}>
              {tenantPaymentHistory
                .slice()
                .sort((a, b) => b.paid_for_month.localeCompare(a.paid_for_month))
                .map(p => (
                  <View key={p.id} style={s.historyRow}>
                    <Text style={s.historyRowMonth}>{p.paid_for_month.slice(0, 7)}</Text>
                    <Text style={s.historyRowAmount}>GH₵ {p.amount}</Text>
                    <Text
                      style={[
                        s.historyStatus,
                        p.status === 'paid' ? s.historyStatusPaid : p.status === 'failed' ? s.historyStatusFailed : s.historyStatusPending,
                      ]}
                    >
                      {p.status}
                    </Text>
                  </View>
                ))}
            </View>
          </>
        ) : null}
        {tenantRoomInfo ? (
          <TouchableOpacity style={s.historyToggleBtn} onPress={() => setScreen('browseRooms')}>
            <Feather name="search" size={12} color={COLORS.textSecondary} />
            <Text style={s.historyToggleBtnText}>Browse Other Rooms</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    );
  }

  if (screen === 'browseRooms') {
    const query = propertySearchQuery.trim().toLowerCase();
    const properties = groupRoomsByProperty(tenantRooms).filter(p =>
      !query || p.name.toLowerCase().includes(query) || p.location.toLowerCase().includes(query)
    );
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('tenantDashboard')}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <ScrollView style={{ flex: 1, width: '100%', backgroundColor: COLORS.bg }} contentContainerStyle={{ paddingTop: 60, paddingBottom: 24 }}>
          <Text style={[s.heading, { alignSelf: 'center' }]}>Available Properties</Text>
          <View style={s.searchBarWrap}>
            <Feather name="search" size={16} color={COLORS.textMuted} />
            <TextInput
              style={s.searchInput}
              placeholder="Search by property name or location"
              placeholderTextColor={COLORS.textMuted}
              value={propertySearchQuery}
              onChangeText={setPropertySearchQuery}
              autoCorrect={false}
            />
          </View>
          {tenantLoading ? (
            <ActivityIndicator color={COLORS.violet} style={{ marginTop: 20 }} />
          ) : properties.length === 0 ? (
            <Text style={[s.propertyLocation, { paddingHorizontal: 16 }]}>No properties match your search.</Text>
          ) : (
            properties.map(p => (
              <TouchableOpacity
                key={p.propertyId}
                style={s.propertyCard}
                onPress={() => { setSelectedBrowsePropertyId(p.propertyId); setScreen('browsePropertyRooms'); }}
              >
                {p.photo_url && !brokenImageIds.has(p.propertyId) ? (
                  <Image source={{ uri: p.photo_url }} style={s.propertyThumb} onError={() => markImageBroken(p.propertyId)} />
                ) : (
                  <LinearGradient colors={[COLORS.surface3, COLORS.surface2]} start={{ x: 0, y: 0 }} end={{ x: 0.7, y: 1 }} style={s.propertyThumbPlaceholder}>
                    <Feather name="home" size={22} color="rgba(245,247,250,0.85)" />
                  </LinearGradient>
                )}
                <View style={s.propertyInfo}>
                  <Text style={s.propertyName}>{p.name}</Text>
                  <View style={s.iconRow}>
                    <Feather name="map-pin" size={11} color={COLORS.textMuted} />
                    <Text style={s.propertyLocation}>{p.location}</Text>
                  </View>
                  <Text style={s.roomUnitNumber}>{p.availableCount} of {p.totalCount} rooms available</Text>
                </View>
              </TouchableOpacity>
            ))
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'browsePropertyRooms') {
    const propertyRoomsList = tenantRooms.filter(r => r.property_id === selectedBrowsePropertyId);
    const property = propertyRoomsList[0]?.properties ?? null;
    const mapUrl = property?.location
      ? `https://maps.google.com/maps?q=${encodeURIComponent(property.location)}&z=15&output=embed`
      : null;
    return (
      <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity style={s.back} onPress={() => setScreen('browseRooms')}>
          <Feather name="chevron-left" size={18} color={COLORS.text} />
        </TouchableOpacity>
        <ScrollView style={{ flex: 1, width: '100%', backgroundColor: COLORS.bg }} contentContainerStyle={{ paddingTop: 60, paddingBottom: 24 }}>
          <Text style={[s.heading, { alignSelf: 'center' }]}>{property?.name ?? 'Property'}</Text>
          {property ? (
            <View style={[s.iconRow, { alignSelf: 'center', marginBottom: 16 }]}>
              <Feather name="map-pin" size={12} color={COLORS.textMuted} />
              <Text style={s.propertyLocation}>{property.location}</Text>
            </View>
          ) : null}
          {mapUrl ? (
            <View style={s.mapCard}>
              <WebView source={{ uri: mapUrl }} style={s.mapWebview} />
            </View>
          ) : null}
          {propertyRoomsList.map(r => (
            <View key={r.id} style={s.roomCard}>
              <View style={s.roomInfo}>
                <View style={s.roomHeader}>
                  <Text style={s.roomName}>{r.unit_type ?? 'Unit'} {r.room_number}</Text>
                  <Text style={[s.roomBadge, r.is_occupied && s.roomBadgeTaken]}>
                    {r.is_occupied ? 'Taken' : 'Available'}
                  </Text>
                </View>
                <Text style={s.roomPrice}>GH₵ {r.rent_amount}<Text style={s.roomPer}>/month</Text></Text>

                {!r.is_occupied && !tenantRoomId ? (
                  sentRequestRoomIds.has(r.id) ? (
                    <View style={s.iconRow}>
                      <Feather name="check" size={13} color={COLORS.emerald} />
                      <Text style={s.requestSentText}>Request Sent</Text>
                    </View>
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
          ))}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // ==================== PAYMENT SCREEN ====================
  if (screen === 'payment') {
    const remainingBalance = Math.max(0, (tenantRoomInfo?.rent_amount ?? 0) - tenantPaidThisMonth);
    return (
      <ScrollView style={{ flex: 1, backgroundColor: COLORS.bg }}>
        <View style={s.dashHeader}>
          <TouchableOpacity onPress={() => setScreen('tenantDashboard')}>
            <Feather name="chevron-left" size={18} color={COLORS.text} />
          </TouchableOpacity>
          <Text style={s.heading}>Pay Rent</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={s.paymentSummary}>
          <Text style={s.paymentLabel}>Amount to Pay</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={[s.paymentAmount, { marginBottom: 0 }]}>GH₵</Text>
            <TextInput
              style={[s.paymentAmount, { marginBottom: 0, padding: 0, minWidth: 80, textAlign: 'center' }]}
              keyboardType="decimal-pad"
              value={paymentAmount}
              onChangeText={setPaymentAmount}
              editable={!paymentSubmitting && !paymentSuccess && !otpRequired}
            />
          </View>
          <Text style={s.paymentRoom}>
            {tenantOwed.months.length > 1
              ? `GH₵ ${tenantOwed.total} owed across ${tenantOwed.months.length} months — this payment applies to ${formatMonthLabel(getCurrentMonthStart())}`
              : `GH₵ ${remainingBalance} remaining of GH₵ ${tenantRoomInfo?.rent_amount ?? 0} rent`}
          </Text>
          <RentOwedBreakdown breakdown={tenantOwed} textStyle={s.paymentRoom} />
          <Text style={s.paymentRoom}>{tenantRoomInfo?.unit_type ?? 'Unit'} {tenantRoomInfo?.room_number} — {tenantRoomInfo?.property_name}</Text>
        </View>
        <Text style={s.sectionTitle}>Choose Payment Method</Text>
        <TouchableOpacity
          style={[s.momoCard, momoProvider !== 'MTN' && s.momoCardInactive]}
          onPress={() => setMomoProvider('MTN')}
          disabled={paymentSubmitting || paymentSuccess || otpRequired}
        >
          <Feather name="smartphone" size={24} color={COLORS.textSecondary} style={s.momoIcon} />
          <View style={s.momoInfo}>
            <Text style={s.momoName}>MTN Mobile Money</Text>
            <Text style={s.momoDesc}>Pay with MTN MoMo</Text>
          </View>
          {momoProvider === 'MTN' ? <Feather name="check-circle" size={20} color={COLORS.emerald} /> : null}
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.momoCard, momoProvider !== 'Vodafone' && s.momoCardInactive]}
          onPress={() => setMomoProvider('Vodafone')}
          disabled={paymentSubmitting || paymentSuccess || otpRequired}
        >
          <Feather name="smartphone" size={24} color={COLORS.textSecondary} style={s.momoIcon} />
          <View style={s.momoInfo}>
            <Text style={s.momoName}>Vodafone Cash</Text>
            <Text style={s.momoDesc}>Pay with Vodafone Cash</Text>
          </View>
          {momoProvider === 'Vodafone' ? <Feather name="check-circle" size={20} color={COLORS.emerald} /> : null}
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.momoCard, momoProvider !== 'AirtelTigo' && s.momoCardInactive]}
          onPress={() => setMomoProvider('AirtelTigo')}
          disabled={paymentSubmitting || paymentSuccess || otpRequired}
        >
          <Feather name="smartphone" size={24} color={COLORS.textSecondary} style={s.momoIcon} />
          <View style={s.momoInfo}>
            <Text style={s.momoName}>AirtelTigo Money</Text>
            <Text style={s.momoDesc}>Pay with AirtelTigo</Text>
          </View>
          {momoProvider === 'AirtelTigo' ? <Feather name="check-circle" size={20} color={COLORS.emerald} /> : null}
        </TouchableOpacity>
        <View style={s.momoNumberContainer}>
          <Text style={s.inputLabel}>{momoProvider} MoMo Number</Text>
          <View style={s.phoneRow}>
            <View style={s.flag}><Text style={s.flagText}>🇬🇭 +233</Text></View>
            <TextInput
              style={[s.input, s.inputSpaced]}
              placeholder="XX XXX XXXX"
              placeholderTextColor={COLORS.textMuted}
              keyboardType="phone-pad"
              maxLength={10}
              value={momoNumber}
              onChangeText={setMomoNumber}
              editable={!paymentSubmitting && !paymentSuccess && !otpRequired}
            />
          </View>
        </View>
        {paymentSuccess ? (
          <>
            <View style={[s.iconRow, { justifyContent: 'center', marginTop: 16 }]}>
              <Feather name="check-circle" size={20} color={COLORS.emerald} />
              <Text style={s.paymentSuccessText}>{paymentConfirmed ? 'Payment confirmed!' : 'Payment request sent'}</Text>
            </View>
            <Text style={s.paymentNote}>
              {paymentConfirmed
                ? 'Paystack has confirmed this payment. Your rent status is now up to date.'
                : `Approve the prompt on your ${momoProvider} Mobile Money line to complete this payment. This screen will update automatically once Paystack confirms it.`}
            </Text>
            {!paymentConfirmed ? <ActivityIndicator color={COLORS.emerald} style={{ marginBottom: 16 }} /> : null}
            <TouchableOpacity style={s.confirmPayButton} onPress={() => setScreen('tenantDashboard')}>
              <Text style={s.confirmPayText}>Back to Dashboard</Text>
            </TouchableOpacity>
          </>
        ) : otpRequired ? (
          <>
            <Text style={s.sectionTitle}>Enter the code sent to your phone</Text>
            {paymentError ? <Text style={s.errorText}>{paymentError}</Text> : null}
            <TextInput
              style={[s.input, { marginHorizontal: 16, marginBottom: 16, textAlign: 'center', letterSpacing: 6 }]}
              placeholder="123456"
              placeholderTextColor={COLORS.textMuted}
              keyboardType="number-pad"
              maxLength={6}
              value={otpCode}
              onChangeText={setOtpCode}
              editable={!paymentSubmitting}
            />
            <TouchableOpacity
              style={[s.confirmPayButton, (paymentSubmitting || otpCode.length < 4) && s.buttonDisabled]}
              onPress={handleSubmitOtp}
              disabled={paymentSubmitting || otpCode.length < 4}
            >
              <Text style={s.confirmPayText}>{paymentSubmitting ? 'Confirming…' : 'Confirm Code'}</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            {paymentError ? <Text style={s.errorText}>{paymentError}</Text> : null}
            <TouchableOpacity
              style={[
                s.confirmPayButton,
                (paymentSubmitting || momoNumber.length < 9 || !(parseFloat(paymentAmount) > 0) || parseFloat(paymentAmount) > remainingBalance) && s.buttonDisabled,
                { flexDirection: 'row', justifyContent: 'center', gap: 8 },
              ]}
              onPress={handleConfirmPayment}
              disabled={paymentSubmitting || momoNumber.length < 9 || !(parseFloat(paymentAmount) > 0) || parseFloat(paymentAmount) > remainingBalance}
            >
              {!paymentSubmitting ? <Feather name="credit-card" size={16} color="#06251C" /> : null}
              <Text style={s.confirmPayText}>
                {paymentSubmitting ? 'Processing…' : `Confirm Payment — GH₵ ${paymentAmount || 0}`}
              </Text>
            </TouchableOpacity>
            <View style={[s.iconRow, { justifyContent: 'center', paddingHorizontal: 24, marginBottom: 32 }]}>
              <Feather name="lock" size={12} color={COLORS.textMuted} />
              <Text style={[s.paymentNote, { marginBottom: 0, paddingHorizontal: 0 }]}>
                Secured by Paystack. You’ll receive a prompt on your phone to approve the payment.
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    );
  }

  if (DOJAH_ENABLED && screen === 'verifyIdentity') {
    const backScreen: Screen = verifyRole === 'landlord' ? 'landlordDashboard' : 'tenantDashboard';

    if (verifySuccess) {
      return (
        <View style={[s.container, { justifyContent: 'center' }]}>
          <Text style={{ fontSize: 60, textAlign: 'center' }}>✅</Text>
          <Text style={[s.heading, { marginTop: 16 }]}>Verified!</Text>
          <Text style={s.subtitle}>Your identity has been confirmed.</Text>
          <TouchableOpacity style={s.button} onPress={() => setScreen(backScreen)}>
            <Text style={s.buttonText}>Back to Dashboard</Text>
          </TouchableOpacity>
        </View>
      );
    }

    const photoTile = (label: string, photo: { uri: string } | null, onPress: () => void) => (
      <TouchableOpacity onPress={onPress} style={{ margin: 16, marginBottom: 0, backgroundColor: COLORS.surface, borderRadius: 16, padding: photo ? 8 : 32, alignItems: 'center', borderWidth: 2, borderColor: COLORS.amber, borderStyle: 'dashed' }}>
        {photo ? (
          <Image source={{ uri: photo.uri }} style={{ width: 260, height: 170, borderRadius: 12 }} />
        ) : (
          <>
            <Feather name="camera" size={36} color={COLORS.amber} />
            <Text style={{ color: COLORS.amber, marginTop: 10, fontSize: 15, fontFamily: FONT_BODY, textAlign: 'center' }}>{label}</Text>
          </>
        )}
      </TouchableOpacity>
    );

    const canSubmit = !verifyLoading && GHANA_CARD_NUMBER_PATTERN.test(verifyCardNumber.trim().toUpperCase()) && !!verifyIdPhoto && !!verifySelfie;

    return (
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView style={{ flex: 1, backgroundColor: COLORS.bg }}>
          <View style={s.dashHeader}>
            <TouchableOpacity onPress={() => setScreen(backScreen)}>
              <Text style={s.backText}>← Back</Text>
            </TouchableOpacity>
            <Text style={s.heading}>Verify Identity</Text>
            <View style={{ width: 40 }} />
          </View>
          <Text style={[s.subtitle, { marginHorizontal: 24 }]}>
            We check your Ghana Card against the national ID database and confirm your selfie matches it. This only takes a minute.
          </Text>

          <View style={{ marginHorizontal: 16 }}>
            <Text style={s.inputLabel}>Ghana Card Number</Text>
            <TextInput
              style={s.input}
              placeholder="GHA-123456789-0"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="characters"
              value={verifyCardNumber}
              onChangeText={setVerifyCardNumber}
            />
          </View>

          {photoTile('Take a photo of the front of your Ghana Card', verifyIdPhoto, pickVerifyIdPhoto)}
          {photoTile('Take a selfie of yourself', verifySelfie, pickVerifySelfie)}

          {verifyError ? <Text style={[s.errorText, { marginHorizontal: 16, marginTop: 12 }]}>{verifyError}</Text> : null}

          <TouchableOpacity style={[s.button, { margin: 16 }, !canSubmit && s.buttonDisabled]} disabled={!canSubmit} onPress={submitVerification}>
            {verifyLoading ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>Verify Identity</Text>}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'landlordVerify') {
    const cardOk = GHANA_CARD_NUMBER_PATTERN.test(lvCard.trim().toUpperCase());
    const detailsOk = lvFirstName.trim().length >= 2 && lvLastName.trim().length >= 2 && !!lvNetwork && /^0?\d{9}$/.test(lvPayout.replace(/\s/g, ''));
    const canSubmit = !lvSubmitting && cardOk && detailsOk && !!lvFront && !!lvBack && !!lvSelfie && !!lvDoc;
    const tile = (label: string, file: PickedFile | null, icon: React.ComponentProps<typeof Feather>['name'], onPress: () => void) => {
      const isPdf = file?.mimeType === 'application/pdf';
      return (
        <TouchableOpacity onPress={onPress} style={{ marginHorizontal: 16, marginTop: 14, backgroundColor: COLORS.surface, borderRadius: 16, padding: file && !isPdf ? 8 : 22, alignItems: 'center', borderWidth: 2, borderColor: file ? COLORS.emerald : COLORS.amber, borderStyle: 'dashed' }}>
          {file && !isPdf ? (
            <Image source={{ uri: file.uri }} style={{ width: 240, height: 150, borderRadius: 12 }} />
          ) : (
            <>
              <Feather name={file ? 'file-text' : icon} size={30} color={file ? COLORS.emerald : COLORS.amber} />
              <Text style={{ color: file ? COLORS.emerald : COLORS.amber, marginTop: 8, fontSize: 14, fontFamily: FONT_BODY, textAlign: 'center' }}>
                {file ? file.name : label}
              </Text>
            </>
          )}
          {file && !isPdf ? <Text style={{ color: COLORS.textMuted, marginTop: 6, fontSize: 12, fontFamily: FONT_BODY }}>Tap to change</Text> : null}
        </TouchableOpacity>
      );
    };
    return (
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView style={{ flex: 1, backgroundColor: COLORS.bg }} contentContainerStyle={{ paddingBottom: 40 }}>
          <View style={s.dashHeader}>
            <TouchableOpacity onPress={() => setScreen('landlordDashboard')}>
              <Text style={s.backText}>Do this later</Text>
            </TouchableOpacity>
            <Text style={s.heading}>Verify your account</Text>
            <View style={{ width: 80 }} />
          </View>
          <Text style={[s.subtitle, { marginHorizontal: 24, marginBottom: 16 }]}>
            Submit your details once. We review every landlord by hand, usually within 1 to 2 business days. Until you are approved your listings are hidden from tenants and tenants cannot pay you.
          </Text>

          {landlordKycStatus === 'rejected' && landlordKycReason ? (
            <View style={{ marginHorizontal: 16, marginBottom: 8, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: COLORS.red, backgroundColor: 'rgba(239,68,68,0.08)' }}>
              <Text style={{ color: COLORS.red, fontFamily: FONT_DISPLAY, fontSize: 14 }}>Your last submission was rejected</Text>
              <Text style={{ color: COLORS.text, fontFamily: FONT_BODY_REGULAR, fontSize: 13, marginTop: 4 }}>{landlordKycReason}</Text>
              <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY_REGULAR, fontSize: 12, marginTop: 6 }}>Fix this and submit again below.</Text>
            </View>
          ) : null}

          <View style={{ marginHorizontal: 16 }}>
            <Text style={s.inputLabel}>Ghana Card Number</Text>
            <TextInput
              style={s.input}
              placeholder="GHA-123456789-0"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="characters"
              value={lvCard}
              onChangeText={setLvCard}
              editable={!lvSubmitting}
            />
            <Text style={[s.inputLabel, { marginTop: 14 }]}>First name (as on your Ghana Card)</Text>
            <TextInput
              style={s.input}
              placeholder="First name"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="words"
              value={lvFirstName}
              onChangeText={setLvFirstName}
              editable={!lvSubmitting}
            />
            <Text style={[s.inputLabel, { marginTop: 14 }]}>Last name (as on your Ghana Card)</Text>
            <TextInput
              style={s.input}
              placeholder="Last name"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="words"
              value={lvLastName}
              onChangeText={setLvLastName}
              editable={!lvSubmitting}
            />
            <Text style={[s.inputLabel, { marginTop: 14 }]}>Where should your rent be paid? Mobile money network</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
              {(['MTN', 'Vodafone', 'AirtelTigo'] as const).map(network => (
                <TouchableOpacity
                  key={network}
                  disabled={lvSubmitting}
                  onPress={() => setLvNetwork(network)}
                  style={{ flex: 1, paddingVertical: 12, borderRadius: 12, borderWidth: 2, alignItems: 'center', borderColor: lvNetwork === network ? COLORS.emerald : COLORS.border, backgroundColor: COLORS.surface }}
                >
                  <Text style={{ color: lvNetwork === network ? COLORS.emerald : COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 14 }}>{network}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={[s.inputLabel, { marginTop: 14 }]}>Mobile money number for payouts</Text>
            <TextInput
              style={s.input}
              placeholder="0241234567"
              placeholderTextColor={COLORS.textMuted}
              keyboardType="phone-pad"
              maxLength={13}
              value={lvPayout}
              onChangeText={setLvPayout}
              editable={!lvSubmitting}
            />
            <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY_REGULAR, fontSize: 12, marginTop: 6 }}>
              The registered name on this number should match your Ghana Card. We check it before approving your account.
            </Text>
          </View>

          {tile('Ghana Card front photo', lvFront, 'credit-card', () => pickVerificationPhoto('front'))}
          {tile('Ghana Card back photo', lvBack, 'credit-card', () => pickVerificationPhoto('back'))}
          {tile('Take a selfie', lvSelfie, 'user', () => pickVerificationPhoto('selfie'))}
          {tile('Proof of ownership or authority to let (photo or PDF)', lvDoc, 'file-text', pickVerificationDocument)}

          {lvError ? <Text style={[s.errorText, { marginHorizontal: 16, marginTop: 12 }]}>{lvError}</Text> : null}

          <TouchableOpacity style={[s.button, { margin: 16 }, !canSubmit && s.buttonDisabled]} disabled={!canSubmit} onPress={submitLandlordVerification}>
            {lvSubmitting ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>Submit for review</Text>}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (screen === 'landlordReview') {
    return (
      <View style={[s.container, { justifyContent: 'center' }]}>
        <Feather name="clock" size={56} color={COLORS.amber} />
        <Text style={[s.heading, { marginTop: 16 }]}>Under review</Text>
        <Text style={s.subtitle}>
          We are checking your documents. This usually takes 1 to 2 business days, and we will email you the result.
        </Text>
        {landlordKycSubmittedAt ? (
          <Text style={[s.subtitle, { marginTop: -24 }]}>
            Submitted on {new Date(landlordKycSubmittedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}
          </Text>
        ) : null}
        <TouchableOpacity style={s.button} onPress={() => setScreen('landlordDashboard')}>
          <Text style={s.buttonText}>Continue to dashboard</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (screen === 'adminReview' && isAdmin) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: COLORS.bg }} contentContainerStyle={{ paddingBottom: 40, paddingTop: 40 }}>
        <View style={s.dashHeader}>
          <TouchableOpacity onPress={handleSignOut}>
            <Text style={s.backText}>Sign out</Text>
          </TouchableOpacity>
          <Text style={s.heading}>Landlord approvals</Text>
          <TouchableOpacity onPress={loadAdminQueue}>
            <Text style={s.backText}>Refresh</Text>
          </TouchableOpacity>
        </View>
        {adminError ? <Text style={[s.errorText, { marginHorizontal: 16 }]}>{adminError}</Text> : null}
        {adminLoading ? <ActivityIndicator color={COLORS.emerald} style={{ marginTop: 24 }} /> : null}
        {!adminLoading && adminQueue.length === 0 ? (
          <Text style={[s.subtitle, { marginHorizontal: 24 }]}>No landlords are waiting for approval.</Text>
        ) : null}
        {adminQueue.map(item => {
          const docs = adminDocs[item.landlord_id];
          const busy = adminBusyId === item.landlord_id;
          const rejecting = adminRejectingId === item.landlord_id;
          const approving = adminApprovingId === item.landlord_id;
          const nameMismatch = !!item.payout_account_name && !legalNameMatchesResolved(item.legal_first_name, item.legal_last_name, item.payout_account_name);
          return (
            <View key={item.landlord_id} style={{ marginHorizontal: 16, marginBottom: 16, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: nameMismatch ? COLORS.red : COLORS.border, borderRadius: 18, padding: 16 }}>
              {nameMismatch ? renderNameWarning('Legal name typed by the landlord', formatFullName(item.legal_first_name, item.legal_last_name), item.payout_account_name ?? '') : null}
              <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 16 }}>{formatFullName(item.legal_first_name, item.legal_last_name)}</Text>
              <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>Name typed by the landlord</Text>
              <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13, marginTop: 4 }}>{item.email ?? 'No email'}</Text>
              <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 }}>{item.phone || 'No phone'}</Text>
              <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 }}>Ghana Card: {item.ghana_card_number}</Text>
              <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13, marginTop: 6 }}>Payout: {item.payout_network} {item.payout_momo_number}</Text>
              {item.payout_account_name ? (
                <Text style={{ color: COLORS.emerald, fontFamily: FONT_DISPLAY, fontSize: 14 }}>Paystack name: {item.payout_account_name}</Text>
              ) : (
                <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 13 }}>
                  Paystack could not resolve this number{item.payout_resolve_error ? `: ${item.payout_resolve_error}` : ''}. Approval is blocked.
                </Text>
              )}
              <TouchableOpacity disabled={busy} onPress={() => recheckPayout(item.landlord_id)}>
                <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 13, marginTop: 4 }}>Check the number again</Text>
              </TouchableOpacity>
              <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12, marginTop: 4 }}>
                Submitted {new Date(item.submitted_at).toLocaleString()}
              </Text>

              {docs ? (
                <View style={{ marginTop: 10, gap: 6 }}>
                  {docs.map(d => (
                    <TouchableOpacity key={d.label} onPress={() => Linking.openURL(d.url)}>
                      <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 14 }}>{d.label} ↗</Text>
                    </TouchableOpacity>
                  ))}
                  <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY_REGULAR, fontSize: 11 }}>Links expire after 5 minutes.</Text>
                </View>
              ) : (
                <TouchableOpacity style={{ marginTop: 10 }} onPress={() => viewAdminDocuments(item)}>
                  <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 14 }}>View documents</Text>
                </TouchableOpacity>
              )}

              {rejecting ? (
                <View style={{ marginTop: 12 }}>
                  <TextInput
                    style={[s.input, { fontSize: 14, minHeight: 70 }]}
                    placeholder="Reason shown to the landlord"
                    placeholderTextColor={COLORS.textMuted}
                    multiline
                    value={adminReason}
                    onChangeText={setAdminReason}
                  />
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                    <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.red }, busy && s.buttonDisabled]} disabled={busy} onPress={() => reviewLandlord(item.landlord_id, 'rejected')}>
                      <Text style={s.buttonText}>{busy ? 'Saving…' : 'Confirm reject'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} onPress={() => { setAdminRejectingId(null); setAdminReason(''); }}>
                      <Text style={[s.buttonText, { color: COLORS.text }]}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : approving ? (
                renderMismatchConfirm(busy, () => reviewLandlord(item.landlord_id, 'approved'))
              ) : (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                  <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0 }, (busy || !item.payout_account_name) && s.buttonDisabled]} disabled={busy || !item.payout_account_name} onPress={() => (nameMismatch ? startMismatchApproval(item.landlord_id) : reviewLandlord(item.landlord_id, 'approved'))}>
                    <Text style={s.buttonText}>{busy ? 'Saving…' : 'Approve'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} disabled={busy} onPress={() => { setAdminRejectingId(item.landlord_id); setAdminApprovingId(null); setAdminReason(''); setAdminError(''); }}>
                    <Text style={[s.buttonText, { color: COLORS.text }]}>Reject</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          );
        })}

        <Text style={[s.sectionTitle, { marginTop: 12 }]}>Payout details to review</Text>
        {adminPayoutQueue.length === 0 ? (
          <Text style={[s.subtitle, { marginHorizontal: 24 }]}>No payout changes are waiting.</Text>
        ) : null}
        {adminPayoutQueue.map(item => {
          const busy = adminBusyId === item.request_id;
          const rejecting = adminRejectingId === item.request_id;
          const approving = adminApprovingId === item.request_id;
          const onHold = new Date(item.hold_until).getTime() > nowMs;
          const nameMismatch = !legalNameMatchesResolved(item.legal_first_name ?? item.first_name, item.legal_last_name ?? item.last_name, item.account_name);
          return (
            <View key={item.request_id} style={{ marginHorizontal: 16, marginBottom: 16, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: nameMismatch ? COLORS.red : COLORS.border, borderRadius: 18, padding: 16 }}>
              {nameMismatch ? renderNameWarning('Landlord legal name', formatFullName(item.legal_first_name ?? item.first_name, item.legal_last_name ?? item.last_name), item.account_name) : null}
              <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 16 }}>{formatFullName(item.legal_first_name ?? item.first_name, item.legal_last_name ?? item.last_name)}</Text>
              <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 }}>{item.email ?? 'No email'}</Text>
              <Text style={{ color: COLORS.amber, fontFamily: FONT_BODY, fontSize: 12, marginTop: 6 }}>{item.kind === 'change' ? 'CHANGE of payout details' : 'First payout details'}</Text>
              <Text style={{ color: COLORS.emerald, fontFamily: FONT_DISPLAY, fontSize: 14, marginTop: 4 }}>New: {item.network} {item.momo_number}</Text>
              <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 13 }}>Paystack name: {item.account_name}</Text>
              {item.kind === 'change' ? (
                <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13, marginTop: 4 }}>
                  Previous: {item.previous_network} {item.previous_momo_number} ({item.previous_account_name})
                </Text>
              ) : null}
              <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12, marginTop: 4 }}>
                Requested {new Date(item.requested_at).toLocaleString()}{onHold ? ` · on hold until ${new Date(item.hold_until).toLocaleString()}` : ''}
              </Text>
              {rejecting ? (
                <View style={{ marginTop: 12 }}>
                  <TextInput
                    style={[s.input, { fontSize: 14, minHeight: 70 }]}
                    placeholder="Reason shown to the landlord"
                    placeholderTextColor={COLORS.textMuted}
                    multiline
                    value={adminReason}
                    onChangeText={setAdminReason}
                  />
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                    <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.red }, busy && s.buttonDisabled]} disabled={busy} onPress={() => reviewPayout(item.request_id, 'rejected')}>
                      <Text style={s.buttonText}>{busy ? 'Saving…' : 'Confirm reject'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} onPress={() => { setAdminRejectingId(null); setAdminReason(''); }}>
                      <Text style={[s.buttonText, { color: COLORS.text }]}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : approving ? (
                renderMismatchConfirm(busy, () => reviewPayout(item.request_id, 'approved'))
              ) : (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                  <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0 }, (busy || onHold) && s.buttonDisabled]} disabled={busy || onHold} onPress={() => (nameMismatch ? startMismatchApproval(item.request_id) : reviewPayout(item.request_id, 'approved'))}>
                    <Text style={s.buttonText}>{busy ? 'Saving…' : onHold ? 'On hold' : 'Approve'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} disabled={busy} onPress={() => { setAdminRejectingId(item.request_id); setAdminApprovingId(null); setAdminReason(''); setAdminError(''); }}>
                    <Text style={[s.buttonText, { color: COLORS.text }]}>Reject</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          );
        })}

        <Text style={[s.sectionTitle, { marginTop: 12 }]}>Payments to review</Text>
        {adminPaymentsError ? <Text style={[s.errorText, { marginHorizontal: 16 }]}>{adminPaymentsError}</Text> : null}
        {!adminPaymentsError && adminPayments.length === 0 ? (
          <Text style={[s.subtitle, { marginHorizontal: 24 }]}>No flagged, failed or stuck payments.</Text>
        ) : null}
        {adminPayments.map(item => {
          const money = (value: number | string | null) => (value === null || value === undefined ? 'n/a' : `GH₵${Number(value).toFixed(2)}`);
          const label = item.flagged_at ? 'Flagged' : item.status === 'failed' ? 'Failed' : 'Pending over 15 minutes';
          const labelColor = item.flagged_at || item.status === 'failed' ? COLORS.red : COLORS.textSecondary;
          const line = { color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 } as const;
          return (
            <View key={item.payment_id} style={{ marginHorizontal: 16, marginBottom: 12, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, padding: 16 }}>
              <Text style={{ color: labelColor, fontFamily: FONT_DISPLAY, fontSize: 14 }}>{label}</Text>
              <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 18, marginTop: 2 }}>{money(item.amount)}</Text>
              <Text style={line}>{new Date(item.created_at).toLocaleString('en-GB', { timeZone: 'Africa/Accra' })}</Text>
              <Text style={[line, { marginTop: 6 }]}>Status: {item.status}</Text>
              {item.flag_reason ? <Text style={[line, { color: COLORS.red }]}>Reason: {item.flag_reason}</Text> : null}
              <Text style={[line, { marginTop: 6 }]}>Tenant: {item.tenant_name ?? 'unknown'}</Text>
              <Text style={line}>Landlord: {item.landlord_name ?? 'unknown'}</Text>
              <Text style={line}>Room: {[item.property_name, item.room_number ? `Room ${item.room_number}` : null].filter(Boolean).join(', ') || 'unknown'}</Text>
              <Text style={line}>Month: {item.paid_for_month ?? 'n/a'}</Text>
              <Text style={[line, { marginTop: 6 }]}>Reference: {item.reference ?? 'none'}</Text>
              <Text style={line}>Platform: {money(item.platform_share)}</Text>
              <Text style={line}>Paystack fee: {money(item.paystack_fee)}</Text>
              <Text style={line}>Landlord share: {money(item.landlord_share)}</Text>
            </View>
          );
        })}
      </ScrollView>
    );
  }

}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg, alignItems: 'center', justifyContent: 'center', padding: 24 },
  title: { fontSize: 48, fontFamily: FONT_DISPLAY_BOLD, color: COLORS.text, letterSpacing: 3 },
  heading: { fontSize: 26, fontFamily: FONT_DISPLAY_BOLD, color: COLORS.text, textAlign: 'center', marginBottom: 8 },
  subtitle: { fontSize: 15, fontFamily: FONT_BODY_REGULAR, color: COLORS.textSecondary, textAlign: 'center', marginBottom: 40, marginTop: 8, lineHeight: 22 },
  onboardingIconWrap: { width: 88, height: 88, borderRadius: 24, backgroundColor: COLORS.surface, borderWidth: 1.5, borderColor: COLORS.emerald, alignItems: 'center', justifyContent: 'center', marginBottom: 32 },
  onboardingDots: { flexDirection: 'row', gap: 8, marginBottom: 32 },
  onboardingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.surface3 },
  onboardingDotActive: { width: 24, backgroundColor: COLORS.emerald },
  cardLandlord: { width: '100%', backgroundColor: COLORS.surface, borderRadius: 20, padding: 24, marginBottom: 16, borderWidth: 1.5, borderColor: COLORS.emerald, alignItems: 'center', ...CARD_SHADOW },
  cardTenant: { width: '100%', backgroundColor: COLORS.surface, borderRadius: 20, padding: 24, marginBottom: 16, borderWidth: 1.5, borderColor: COLORS.violet, alignItems: 'center', ...CARD_SHADOW },
  cardIcon: { marginBottom: 12 },
  cardTitle: { fontSize: 20, fontFamily: FONT_DISPLAY_BOLD, color: COLORS.text, marginBottom: 6 },
  cardDesc: { fontSize: 14, fontFamily: FONT_BODY_REGULAR, color: COLORS.textSecondary, textAlign: 'center' },
  back: { position: 'absolute', top: 56, left: 20, zIndex: 10, elevation: 10, width: 36, height: 36, borderRadius: 11, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, alignItems: 'center', justifyContent: 'center' },
  backText: { color: COLORS.textSecondary, fontSize: 16, fontFamily: FONT_BODY },
  inputContainer: { width: '100%', marginBottom: 24 },
  inputLabel: { color: COLORS.textSecondary, fontSize: 14, fontFamily: FONT_BODY, marginBottom: 8 },
  phoneRow: { flexDirection: 'row', alignItems: 'center' },
  flag: { backgroundColor: COLORS.surface, borderRadius: 14, padding: 16, marginRight: 8, borderWidth: 1, borderColor: COLORS.border },
  flagText: { color: COLORS.text, fontSize: 16, fontFamily: FONT_BODY },
  input: { flex: 1, backgroundColor: COLORS.surface, borderRadius: 14, padding: 16, color: COLORS.text, fontSize: 18, fontFamily: FONT_BODY, borderWidth: 1, borderColor: COLORS.border },
  inputSpaced: { letterSpacing: 2 },
  button: { width: '100%', backgroundColor: COLORS.emerald, borderRadius: 16, padding: 18, alignItems: 'center', marginBottom: 16 },
  buttonDisabled: { backgroundColor: COLORS.surface3 },
  buttonText: { color: '#06251C', fontSize: 16, fontFamily: FONT_DISPLAY },
  terms: { color: COLORS.textMuted, fontSize: 12, fontFamily: FONT_BODY_REGULAR, textAlign: 'center', lineHeight: 18 },
  errorText: { color: COLORS.red, fontSize: 13, fontFamily: FONT_BODY, textAlign: 'center', marginBottom: 16 },
  passwordCheckText: { color: COLORS.textMuted, fontSize: 13, fontFamily: FONT_BODY },
  passwordCheckTextDone: { color: COLORS.textSecondary },
  passwordHint: { color: COLORS.textMuted, fontSize: 11, fontFamily: FONT_BODY_REGULAR, marginTop: 6 },
  photoPicker: { width: 120, height: 120, borderRadius: 18, backgroundColor: COLORS.surface, borderWidth: 2, borderColor: COLORS.border, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'flex-end', marginBottom: 24, overflow: 'hidden' },
  photoPickerPreview: { width: '100%', height: '100%', position: 'absolute' },
  photoPickerIcon: { marginBottom: 4 },
  photoPickerText: { color: COLORS.text, fontSize: 12, fontFamily: FONT_BODY, textAlign: 'center', paddingHorizontal: 6, paddingVertical: 4, width: '100%', backgroundColor: 'rgba(11, 18, 32, 0.75)' },
  otpRow: { flexDirection: 'row', justifyContent: 'space-between', width: '100%', marginBottom: 32 },
  otpBox: { width: 38, height: 52, backgroundColor: COLORS.surface, borderRadius: 14, borderWidth: 2, borderColor: COLORS.border, color: COLORS.text, fontSize: 20, fontFamily: FONT_DISPLAY_BOLD },
  otpBoxFilled: { borderColor: COLORS.emerald },
  termsLink: { color: COLORS.violet, fontFamily: FONT_BODY },
  legalHeading: { fontSize: 17, fontFamily: FONT_DISPLAY, color: COLORS.text, marginBottom: 6 },
  legalBody: { fontSize: 14, fontFamily: FONT_BODY_REGULAR, color: COLORS.textSecondary, lineHeight: 21 },
  resend: { color: COLORS.violet, fontSize: 14, fontFamily: FONT_BODY, marginTop: 8 },
  dashHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 24, paddingTop: 60 },
  dashGreeting: { color: COLORS.textMuted, fontSize: 13, fontFamily: FONT_BODY },
  dashName: { color: COLORS.text, fontSize: 23, fontFamily: FONT_DISPLAY, letterSpacing: -0.2 },
  dashHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bellButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: COLORS.surface, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: COLORS.border },
  bellIcon: {},
  bellBadge: { position: 'absolute', top: -4, right: -4, backgroundColor: COLORS.red, borderRadius: 9, minWidth: 18, height: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, borderWidth: 3, borderColor: COLORS.bg },
  bellBadgeText: { color: '#FFFFFF', fontSize: 10, fontFamily: FONT_DISPLAY_BOLD },
  avatar: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#06251C', fontSize: 16, fontFamily: FONT_DISPLAY_BOLD },
  statsRow: { flexDirection: 'row', paddingHorizontal: 16, gap: 10, marginBottom: 24 },
  statCard: { flex: 1, backgroundColor: COLORS.surface, borderRadius: 16, padding: 14, gap: 6, borderWidth: 1, borderColor: COLORS.border, ...CARD_SHADOW },
  statNumber: { color: COLORS.text, fontSize: 19, fontFamily: FONT_DISPLAY },
  statLabel: { color: COLORS.textMuted, fontSize: 11, fontFamily: FONT_BODY },
  sectionTitle: { color: COLORS.text, fontSize: 16, fontFamily: FONT_DISPLAY, paddingHorizontal: 24, marginBottom: 12 },
  searchBarWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: COLORS.surface, marginHorizontal: 16, marginBottom: 16, borderRadius: 14, paddingHorizontal: 14, borderWidth: 1, borderColor: COLORS.border },
  searchInput: { flex: 1, paddingVertical: 14, color: COLORS.text, fontSize: 15, fontFamily: FONT_BODY },
  mapCard: { marginHorizontal: 16, marginBottom: 16, borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: COLORS.border, height: 180 },
  mapWebview: { flex: 1 },
  propertyCard: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: COLORS.surface, marginHorizontal: 16, marginBottom: 12, borderRadius: 20, borderWidth: 1, borderColor: COLORS.border, padding: 14, ...CARD_SHADOW },
  propertyThumb: { width: 56, height: 56, borderRadius: 14, marginRight: 12, backgroundColor: COLORS.surface2 },
  propertyThumbPlaceholder: { width: 56, height: 56, borderRadius: 14, marginRight: 12, backgroundColor: COLORS.surface2, alignItems: 'center', justifyContent: 'center' },
  propertyThumbPlaceholderIcon: {},
  propertyInfo: { flex: 1 },
  propertyName: { color: COLORS.text, fontSize: 15, fontFamily: FONT_DISPLAY, marginBottom: 4 },
  propertyLocation: { color: COLORS.textMuted, fontSize: 12.5, fontFamily: FONT_BODY_REGULAR, marginBottom: 8 },
  occupancyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  occupancyBar: { flex: 1, height: 5, backgroundColor: COLORS.surface2, borderRadius: 3 },
  occupancyFill: { height: 5, backgroundColor: COLORS.emerald, borderRadius: 3 },
  occupancyText: { color: COLORS.textSecondary, fontSize: 11.5, fontFamily: FONT_BODY_BOLD },
  collectionText: { color: COLORS.emerald, fontSize: 12, fontFamily: FONT_BODY, marginTop: 6 },
  arrow: { color: COLORS.textMuted },
  addButton: { margin: 16, backgroundColor: 'transparent', borderRadius: 16, padding: 14, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 8, borderWidth: 1.5, borderColor: COLORS.border, borderStyle: 'dashed' },
  addButtonText: { color: COLORS.emerald, fontSize: 13.5, fontFamily: FONT_DISPLAY },
  roomEditRow: { width: '100%', backgroundColor: COLORS.surface, borderRadius: 18, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: COLORS.border, ...CARD_SHADOW },
  roomEditFields: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  roomEditInput: { flex: 1, backgroundColor: COLORS.bg, borderRadius: 10, padding: 10, color: COLORS.text, fontSize: 14, fontFamily: FONT_BODY, borderWidth: 1, borderColor: COLORS.border },
  roomEditToggle: { flex: 1, backgroundColor: 'rgba(52,211,153,0.14)', borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  roomEditToggleTaken: { backgroundColor: 'rgba(239,90,90,0.14)' },
  roomEditToggleText: { color: COLORS.emerald, fontSize: 12, fontFamily: FONT_DISPLAY },
  roomEditToggleTextTaken: { color: COLORS.red },
  roomEditActions: { flexDirection: 'row', gap: 8 },
  deleteAccountSection: { width: '100%', marginTop: 32, paddingTop: 20, borderTopWidth: 1, borderTopColor: COLORS.border },
  deleteAccountLink: { color: COLORS.red, fontSize: 14, fontFamily: FONT_BODY, textAlign: 'center' },
  confirmDeleteText: { color: COLORS.red, fontSize: 13, fontFamily: FONT_BODY, marginBottom: 8 },
  roomEditSaveBtn: { flex: 1, backgroundColor: COLORS.emerald, borderRadius: 10, paddingVertical: 8, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 6 },
  roomEditSaveBtnText: { color: '#06251C', fontSize: 12.5, fontFamily: FONT_DISPLAY },
  roomEditDeleteBtn: { flex: 1, backgroundColor: 'transparent', borderRadius: 10, paddingVertical: 8, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: COLORS.border },
  roomEditDeleteBtnText: { color: COLORS.textSecondary, fontSize: 12.5, fontFamily: FONT_DISPLAY },
  addRoomRow: { width: '100%', backgroundColor: COLORS.surface, borderRadius: 18, padding: 14, marginTop: 8, borderWidth: 1.5, borderColor: COLORS.border, borderStyle: 'dashed' },
  addRoomBtn: { backgroundColor: COLORS.emerald, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  addRoomBtnText: { color: '#06251C', fontSize: 14, fontFamily: FONT_DISPLAY },
  roomTenantInfo: { color: COLORS.textSecondary, fontSize: 12.5, fontFamily: FONT_BODY, marginBottom: 8 },
  paidBadge: { color: COLORS.emerald, fontSize: 12, fontFamily: FONT_BODY_BOLD, marginBottom: 8 },
  logPaymentBtn: { backgroundColor: COLORS.emerald, borderRadius: 12, paddingVertical: 10, alignItems: 'center', marginBottom: 8, flexDirection: 'row', justifyContent: 'center', gap: 6 },
  logPaymentBtnText: { color: '#06251C', fontSize: 13, fontFamily: FONT_DISPLAY },
  logPaymentForm: { marginBottom: 8, gap: 8 },
  unitTypeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  unitTypeChip: { backgroundColor: COLORS.surface2, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, borderWidth: 1, borderColor: COLORS.border },
  unitTypeChipActive: { backgroundColor: 'rgba(52,211,153,0.14)', borderColor: COLORS.emerald },
  unitTypeChipText: { color: COLORS.textSecondary, fontSize: 12, fontFamily: FONT_BODY },
  unitTypeChipTextActive: { color: COLORS.emerald, fontFamily: FONT_BODY_BOLD },
  methodRow: { flexDirection: 'row', gap: 6 },
  methodChip: { flex: 1, backgroundColor: COLORS.bg, borderRadius: 10, paddingVertical: 8, alignItems: 'center', borderWidth: 1, borderColor: COLORS.border },
  methodChipActive: { backgroundColor: 'rgba(52,211,153,0.14)', borderColor: COLORS.emerald },
  methodChipText: { color: COLORS.textSecondary, fontSize: 11, fontFamily: FONT_BODY },
  methodChipTextActive: { color: COLORS.emerald, fontFamily: FONT_BODY_BOLD },
  requestsList: { marginBottom: 8, gap: 8 },
  requestRow: { backgroundColor: COLORS.bg, borderRadius: 14, padding: 12 },
  requestText: { color: COLORS.text, fontSize: 12.5, fontFamily: FONT_BODY, marginBottom: 2 },
  requestSubText: { color: COLORS.textMuted, fontSize: 11.5, fontFamily: FONT_BODY_REGULAR, marginBottom: 6 },
  requestButton: { marginTop: 10, backgroundColor: COLORS.violet, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  requestButtonText: { color: '#1C1035', fontSize: 13, fontFamily: FONT_DISPLAY },
  requestSentText: { marginTop: 10, color: COLORS.emerald, fontSize: 13, fontFamily: FONT_BODY_BOLD },
  requestForm: { marginTop: 10, gap: 8 },
  rentCard: { margin: 16, backgroundColor: COLORS.surface, borderRadius: 22, padding: 22, borderWidth: 1, borderColor: 'rgba(52,211,153,0.35)', ...CARD_SHADOW },
  rentCardTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 },
  rentCardLabel: { color: COLORS.textSecondary, fontSize: 12.5, fontFamily: FONT_BODY_BOLD, textTransform: 'uppercase', letterSpacing: 0.4 },
  rentCardDate: { color: COLORS.red, fontSize: 13, fontFamily: FONT_BODY },
  rentCardAmount: { color: COLORS.text, fontSize: 38, fontFamily: FONT_DISPLAY_BOLD, letterSpacing: -0.5, marginBottom: 6 },
  rentCardRoom: { color: COLORS.textMuted, fontSize: 13, fontFamily: FONT_BODY_REGULAR, marginBottom: 16 },
  payButton: { backgroundColor: COLORS.emerald, borderRadius: 14, padding: 16, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 8 },
  payButtonText: { color: '#06251C', fontSize: 15, fontFamily: FONT_DISPLAY },
  roomCard: { backgroundColor: COLORS.surface, marginHorizontal: 16, marginBottom: 12, borderRadius: 18, borderWidth: 1, borderColor: COLORS.border, padding: 16, ...CARD_SHADOW },
  roomThumb: { width: '100%', height: 140, borderRadius: 14, marginBottom: 12 },
  roomInfo: { flex: 1 },
  roomHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  roomName: { color: COLORS.text, fontSize: 15.5, fontFamily: FONT_DISPLAY },
  roomUnitNumber: { color: COLORS.violet, fontSize: 11, fontFamily: FONT_BODY, marginBottom: 6 },
  roomBadge: { backgroundColor: 'rgba(52,211,153,0.16)', color: COLORS.emerald, fontSize: 11, fontFamily: FONT_BODY_BOLD, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  roomBadgeTaken: { backgroundColor: 'rgba(239,90,90,0.16)', color: COLORS.red },
  roomProperty: { color: COLORS.textMuted, fontSize: 12.5, fontFamily: FONT_BODY_REGULAR, marginBottom: 2 },
  roomLocation: { color: COLORS.textMuted, fontSize: 12.5, fontFamily: FONT_BODY_REGULAR, marginBottom: 8 },
  roomPrice: { color: COLORS.text, fontSize: 17, fontFamily: FONT_DISPLAY },
  roomPer: { color: COLORS.textMuted, fontSize: 13, fontFamily: FONT_BODY_REGULAR },
  paymentSummary: { margin: 16, backgroundColor: COLORS.surface, borderRadius: 22, padding: 20, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(167,139,250,0.35)', ...CARD_SHADOW },
  paymentLabel: { color: COLORS.textSecondary, fontSize: 13, fontFamily: FONT_BODY, marginBottom: 8 },
  paymentAmount: { color: COLORS.text, fontSize: 40, fontFamily: FONT_DISPLAY_BOLD, letterSpacing: -0.5, marginBottom: 4 },
  paymentRoom: { color: COLORS.textMuted, fontSize: 14, fontFamily: FONT_BODY_REGULAR },
  momoCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.surface, marginHorizontal: 16, marginBottom: 10, borderRadius: 18, padding: 16, borderWidth: 1.5, borderColor: COLORS.emerald },
  momoCardInactive: { borderColor: COLORS.border },
  momoIcon: { marginRight: 12 },
  momoInfo: { flex: 1 },
  momoName: { color: COLORS.text, fontSize: 15, fontFamily: FONT_DISPLAY },
  momoDesc: { color: COLORS.textMuted, fontSize: 12.5, fontFamily: FONT_BODY_REGULAR },
  momoCheck: { color: COLORS.emerald },
  momoNumberContainer: { marginHorizontal: 16, marginTop: 8, marginBottom: 16 },
  confirmPayButton: { margin: 16, backgroundColor: COLORS.emerald, borderRadius: 16, padding: 18, alignItems: 'center' },
  confirmPayText: { color: '#06251C', fontSize: 16, fontFamily: FONT_DISPLAY },
  paymentNote: { color: COLORS.textMuted, fontSize: 12, fontFamily: FONT_BODY_REGULAR, textAlign: 'center', paddingHorizontal: 24, marginBottom: 32, lineHeight: 18 },
  paymentSuccessText: { color: COLORS.emerald, fontSize: 18, fontFamily: FONT_DISPLAY, textAlign: 'center', marginTop: 16 },
  editProfileLink: { color: COLORS.emerald, fontSize: 12.5, fontFamily: FONT_BODY_BOLD, marginTop: 4 },
  overdueBadge: { color: COLORS.red, fontSize: 12, fontFamily: FONT_BODY_BOLD, marginBottom: 8 },
  historyToggleBtn: { paddingVertical: 8, marginBottom: 4, flexDirection: 'row', alignItems: 'center', gap: 6 },
  historyToggleBtnText: { color: COLORS.textSecondary, fontSize: 12, fontFamily: FONT_BODY_BOLD },
  historyList: { marginHorizontal: 16, marginBottom: 16, backgroundColor: COLORS.surface, borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, padding: 10, gap: 8 },
  historyEmptyText: { color: COLORS.textMuted, fontSize: 12, fontFamily: FONT_BODY_REGULAR },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: COLORS.bg, borderRadius: 12, padding: 10 },
  historyRowMonth: { color: COLORS.text, fontSize: 13, fontFamily: FONT_BODY_BOLD, flex: 1 },
  historyRowAmount: { color: COLORS.text, fontSize: 13.5, fontFamily: FONT_DISPLAY, flex: 1, textAlign: 'center' },
  historyRowMethod: { color: COLORS.textMuted, fontSize: 11, fontFamily: FONT_BODY_REGULAR, flex: 1, textAlign: 'right' },
  historyStatus: { fontSize: 10.5, fontFamily: FONT_BODY_BOLD, textTransform: 'capitalize', flex: 1, textAlign: 'right' },
  historyStatusPaid: { color: COLORS.emerald },
  historyStatusPending: { color: COLORS.amber },
  historyStatusFailed: { color: COLORS.red },
  propertyBadgeRow: { flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' },
  propertyBadgePending: { color: COLORS.violet, fontSize: 10.5, fontFamily: FONT_BODY_BOLD },
  propertyBadgeOverdue: { color: COLORS.red, fontSize: 10.5, fontFamily: FONT_BODY_BOLD },
  requestCard: { width: '100%', backgroundColor: COLORS.surface, borderRadius: 20, borderWidth: 1, borderColor: COLORS.border, padding: 16, marginBottom: 12, ...CARD_SHADOW },
  requestCardRoom: { color: COLORS.violet, fontSize: 12.5, fontFamily: FONT_BODY_BOLD, marginBottom: 6 },
  iconRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4, alignSelf: 'flex-start' },
});
