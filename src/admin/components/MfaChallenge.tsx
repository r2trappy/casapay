import { useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { supabase } from '../../../supabase';
import { COLORS, FONT_BODY, FONT_BODY_REGULAR, FONT_DISPLAY, FONT_DISPLAY_BOLD } from '../../theme';
import { cleanCode, isValidCode, mfaErrorMessage, type MfaFactor } from '../mfaGate';

type Props = { factors: MfaFactor[]; onVerified: () => void };

export default function MfaChallenge({ factors, onVerified }: Props) {
  const [index, setIndex] = useState(0);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const factor = factors[index % factors.length];

  const submit = async () => {
    if (busy || !factor) return;
    if (!isValidCode(code)) {
      setError('Enter the 6 digit code from your authenticator app.');
      return;
    }
    setBusy(true);
    setError('');
    const challenge = await supabase.auth.mfa.challenge({ factorId: factor.id });
    if (challenge.error || !challenge.data) {
      setError(mfaErrorMessage(challenge.error, 'Could not check the code. Try again.'));
      setBusy(false);
      return;
    }
    const verified = await supabase.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.data.id, code: cleanCode(code) });
    if (verified.error) {
      setError(mfaErrorMessage(verified.error, 'Could not check the code. Try again.'));
      setCode('');
      setBusy(false);
      return;
    }
    const refreshed = await supabase.auth.refreshSession();
    if (refreshed.error) {
      setError(mfaErrorMessage(refreshed.error, 'The code was accepted but your session could not refresh. Sign out and sign in again.'));
      setBusy(false);
      return;
    }
    setBusy(false);
    onVerified();
  };

  return (
    <View style={{ gap: 14 }}>
      <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY_BOLD, fontSize: 20 }}>Enter your code</Text>
      <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY_REGULAR, fontSize: 14, lineHeight: 21 }}>
        Open your authenticator app and enter the 6 digit code for CasaRentPay.
      </Text>
      {factor?.friendly_name ? <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>Using {factor.friendly_name}</Text> : null}
      <TextInput
        value={code}
        onChangeText={t => setCode(t.replace(/[^0-9 ]/g, '').slice(0, 7))}
        keyboardType="number-pad"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        placeholder="6 digit code"
        placeholderTextColor={COLORS.textMuted}
        onSubmitEditing={submit}
        style={{ backgroundColor: COLORS.surface, borderRadius: 14, padding: 14, color: COLORS.text, fontSize: 20, fontFamily: FONT_BODY, borderWidth: 1, borderColor: COLORS.border, letterSpacing: 4 }}
      />
      {error ? <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 13, lineHeight: 19 }}>{error}</Text> : null}
      <TouchableOpacity
        disabled={busy || !isValidCode(code)}
        onPress={submit}
        style={{ backgroundColor: busy || !isValidCode(code) ? COLORS.surface3 : COLORS.emerald, borderRadius: 14, paddingVertical: 14, alignItems: 'center' }}
      >
        <Text style={{ color: '#06251C', fontFamily: FONT_DISPLAY, fontSize: 15 }}>{busy ? 'Checking...' : 'Continue'}</Text>
      </TouchableOpacity>
      {factors.length > 1 ? (
        <TouchableOpacity disabled={busy} onPress={() => { setIndex(i => i + 1); setCode(''); setError(''); }}>
          <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 14 }}>Use a different authenticator</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
