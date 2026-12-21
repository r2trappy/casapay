import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { supabase } from '../../../supabase';
import { COLORS, FONT_BODY, FONT_BODY_REGULAR, FONT_DISPLAY, FONT_DISPLAY_BOLD } from '../../theme';
import { cleanCode, isValidCode, mfaErrorMessage, newFactorName, qrSvgDataUri, unverifiedTotpFactors } from '../mfaGate';

type Props = { onVerified: () => void; onCancel?: () => void };

type Pending = { factorId: string; qr: string; secret: string };

export default function MfaEnroll({ onVerified, onCancel }: Props) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [starting, setStarting] = useState(true);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const started = useRef(false);

  const begin = useCallback(async () => {
    const listed = await supabase.auth.mfa.listFactors();
    if (listed.error) {
      setError(mfaErrorMessage(listed.error, 'Could not start setup. Check your connection and try again.'));
      setStarting(false);
      return;
    }
    for (const leftover of unverifiedTotpFactors(listed.data.all)) {
      const removed = await supabase.auth.mfa.unenroll({ factorId: leftover.id });
      if (removed.error) {
        setError(mfaErrorMessage(removed.error, 'Could not clear an earlier unfinished setup. Try again.'));
        setStarting(false);
        return;
      }
    }
    const enrolled = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: newFactorName(Date.now(), Math.random()) });
    if (enrolled.error || !enrolled.data) {
      setError(mfaErrorMessage(enrolled.error, 'Could not start setup. Try again.'));
      setStarting(false);
      return;
    }
    setPending({ factorId: enrolled.data.id, qr: enrolled.data.totp.qr_code, secret: enrolled.data.totp.secret });
    setStarting(false);
  }, []);

  const start = () => {
    setStarting(true);
    setError('');
    setPending(null);
    setCode('');
    begin();
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    begin();
  }, [begin]);

  const confirm = async () => {
    if (!pending || busy) return;
    if (!isValidCode(code)) {
      setError('Enter the 6 digit code from your authenticator app.');
      return;
    }
    setBusy(true);
    setError('');
    const challenge = await supabase.auth.mfa.challenge({ factorId: pending.factorId });
    if (challenge.error || !challenge.data) {
      setError(mfaErrorMessage(challenge.error, 'Could not check the code. Try again.'));
      setBusy(false);
      return;
    }
    const verified = await supabase.auth.mfa.verify({ factorId: pending.factorId, challengeId: challenge.data.id, code: cleanCode(code) });
    if (verified.error) {
      setError(mfaErrorMessage(verified.error, 'Could not check the code. Try again.'));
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

  const qrSrc = Platform.OS === 'web' ? qrSvgDataUri(pending?.qr) : '';

  return (
    <View style={{ gap: 14 }}>
      <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY_BOLD, fontSize: 20 }}>Set up an authenticator app</Text>
      <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY_REGULAR, fontSize: 14, lineHeight: 21 }}>
        Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password. Scan the code below, or type the secret in by hand. Then enter the 6 digit code the app shows.
      </Text>
      {starting ? <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 14 }}>Preparing your setup code...</Text> : null}
      {pending ? (
        <View style={{ gap: 12 }}>
          {qrSrc ? (
            <View style={{ alignSelf: 'flex-start', backgroundColor: '#FFFFFF', padding: 10, borderRadius: 12 }}>
              {createElement('img', { src: qrSrc, width: 180, height: 180, alt: 'Authenticator setup QR code', style: { display: 'block', width: 180, height: 180 } })}
            </View>
          ) : null}
          <View style={{ backgroundColor: COLORS.surface, borderRadius: 12, borderWidth: 1, borderColor: COLORS.border, padding: 12, gap: 4 }}>
            <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 12 }}>Secret, if you cannot scan</Text>
            <Text selectable style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 16, letterSpacing: 1 }}>{pending.secret}</Text>
          </View>
          <TextInput
            value={code}
            onChangeText={t => setCode(t.replace(/[^0-9 ]/g, '').slice(0, 7))}
            keyboardType="number-pad"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="6 digit code"
            placeholderTextColor={COLORS.textMuted}
            onSubmitEditing={confirm}
            style={{ backgroundColor: COLORS.surface, borderRadius: 14, padding: 14, color: COLORS.text, fontSize: 20, fontFamily: FONT_BODY, borderWidth: 1, borderColor: COLORS.border, letterSpacing: 4 }}
          />
        </View>
      ) : null}
      {error ? <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 13, lineHeight: 19 }}>{error}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        {pending ? (
          <TouchableOpacity
            disabled={busy || !isValidCode(code)}
            onPress={confirm}
            style={{ backgroundColor: busy || !isValidCode(code) ? COLORS.surface3 : COLORS.emerald, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 22 }}
          >
            <Text style={{ color: '#06251C', fontFamily: FONT_DISPLAY, fontSize: 15 }}>{busy ? 'Checking...' : 'Verify and turn on'}</Text>
          </TouchableOpacity>
        ) : null}
        {!starting && !pending ? (
          <TouchableOpacity onPress={start} style={{ backgroundColor: COLORS.emerald, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 22 }}>
            <Text style={{ color: '#06251C', fontFamily: FONT_DISPLAY, fontSize: 15 }}>Try again</Text>
          </TouchableOpacity>
        ) : null}
        {onCancel ? (
          <TouchableOpacity disabled={busy} onPress={onCancel}>
            <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 15 }}>Cancel</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}
