import { useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { supabase } from '../../supabase';
import { COLORS, FONT_BODY, FONT_DISPLAY } from '../theme';
import { chooseGateState, verifiedTotpFactors, type GateState, type MfaFactor } from './mfaGate';
import { hasAdminPermission } from './permissions';
import AdminWorkspace from './AdminWorkspace';
import MfaChallenge from './components/MfaChallenge';
import MfaEnroll from './components/MfaEnroll';

type Props = { role: string | null; onSignOut: () => void };

type Gate = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: GateState; factors: MfaFactor[] };

const checkFailed: Gate = { kind: 'error', message: 'Could not check your two-factor status. Check your connection and try again.' };

async function checkGate(): Promise<Gate> {
  try {
    const [level, listed] = await Promise.all([supabase.auth.mfa.getAuthenticatorAssuranceLevel(), supabase.auth.mfa.listFactors()]);
    if (level.error || listed.error) return checkFailed;
    return { kind: chooseGateState(listed.data.all, level.data.currentLevel), factors: verifiedTotpFactors(listed.data.all) };
  } catch {
    return checkFailed;
  }
}

export default function AdminApp({ role, onSignOut }: Props) {
  const [gate, setGate] = useState<Gate>({ kind: 'loading' });
  const allowed = hasAdminPermission(role, 'access_admin');

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    checkGate().then(next => {
      if (!cancelled) setGate(next);
    });
    return () => { cancelled = true; };
  }, [allowed]);

  if (!allowed) return null;
  if (gate.kind === 'ready') return <AdminWorkspace role={role} onSignOut={onSignOut} />;

  const recheck = () => {
    setGate({ kind: 'loading' });
    checkGate().then(setGate);
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.bg }}>
      <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 64, alignItems: 'center' }}>
        <View style={{ width: '100%', maxWidth: 480, gap: 20 }}>
          <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 }}>CasaRentPay admin</Text>
          {gate.kind === 'loading' ? <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 15 }}>Checking your sign-in...</Text> : null}
          {gate.kind === 'error' ? (
            <View style={{ gap: 14 }}>
              <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 14, lineHeight: 20 }}>{gate.message}</Text>
              <TouchableOpacity onPress={recheck} style={{ alignSelf: 'flex-start', backgroundColor: COLORS.emerald, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 20 }}>
                <Text style={{ color: '#06251C', fontFamily: FONT_DISPLAY, fontSize: 15 }}>Try again</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {gate.kind === 'enroll' ? <MfaEnroll onVerified={recheck} /> : null}
          {gate.kind === 'challenge' ? <MfaChallenge factors={gate.factors} onVerified={recheck} /> : null}
          <TouchableOpacity onPress={onSignOut} style={{ alignSelf: 'flex-start' }}>
            <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 15 }}>Sign out</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}
