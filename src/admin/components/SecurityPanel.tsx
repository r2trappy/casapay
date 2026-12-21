import { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { supabase } from '../../../supabase';
import { COLORS, FONT_BODY, FONT_BODY_REGULAR, FONT_DISPLAY, FONT_DISPLAY_BOLD } from '../../theme';
import { canRemoveFactor, mfaErrorMessage, verifiedTotpFactors, type MfaFactor } from '../mfaGate';
import MfaEnroll from './MfaEnroll';

type Row = MfaFactor & { created_at?: string };

async function fetchFactors(): Promise<{ rows: Row[]; error: string }> {
  const listed = await supabase.auth.mfa.listFactors();
  if (listed.error) return { rows: [], error: mfaErrorMessage(listed.error, 'Could not load your authenticators.') };
  return { rows: verifiedTotpFactors(listed.data.all as Row[]), error: '' };
}

export default function SecurityPanel() {
  const [factors, setFactors] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const next = await fetchFactors();
    setError(next.error);
    if (!next.error) setFactors(next.rows);
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchFactors().then(next => {
      if (cancelled) return;
      setError(next.error);
      if (!next.error) setFactors(next.rows);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const remove = async (factorId: string) => {
    setRemovingId(factorId);
    setError('');
    setNotice('');
    const fresh = await supabase.auth.mfa.listFactors();
    if (fresh.error) {
      setError(mfaErrorMessage(fresh.error, 'Could not check your authenticators. Nothing was removed.'));
      setRemovingId(null);
      return;
    }
    if (!canRemoveFactor(fresh.data.all, factorId)) {
      setError('You cannot remove your only authenticator. Add another one first.');
      setConfirmId(null);
      setRemovingId(null);
      await load();
      return;
    }
    const result = await supabase.auth.mfa.unenroll({ factorId });
    if (result.error) {
      setError(mfaErrorMessage(result.error, 'Could not remove that authenticator.'));
      setRemovingId(null);
      return;
    }
    await supabase.auth.refreshSession();
    setConfirmId(null);
    setRemovingId(null);
    setNotice('Authenticator removed.');
    await load();
  };

  const onlyOne = factors.length <= 1;

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
      <View style={{ backgroundColor: COLORS.surface, borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, padding: 16, gap: 12 }}>
        <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY_BOLD, fontSize: 18 }}>Two-factor authentication</Text>
        <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY_REGULAR, fontSize: 14, lineHeight: 21 }}>
          Keep at least two authenticators, for example your phone and a second device, so losing one does not lock you out.
        </Text>
        {loading ? <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 14 }}>Loading...</Text> : null}
        {factors.map(f => (
          <View key={f.id} style={{ borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 12, gap: 8 }}>
            <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 15 }}>{f.friendly_name || 'Authenticator'}</Text>
            {f.created_at ? <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>Added {new Date(f.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</Text> : null}
            {onlyOne ? (
              <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>This is your only authenticator, so it cannot be removed.</Text>
            ) : confirmId === f.id ? (
              <View style={{ flexDirection: 'row', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                <Text style={{ color: COLORS.text, fontFamily: FONT_BODY, fontSize: 13 }}>Remove this authenticator?</Text>
                <TouchableOpacity disabled={removingId !== null} onPress={() => remove(f.id)}>
                  <Text style={{ color: COLORS.red, fontFamily: FONT_DISPLAY, fontSize: 14 }}>{removingId === f.id ? 'Removing...' : 'Yes, remove'}</Text>
                </TouchableOpacity>
                <TouchableOpacity disabled={removingId !== null} onPress={() => setConfirmId(null)}>
                  <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 14 }}>Keep</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity onPress={() => { setConfirmId(f.id); setNotice(''); setError(''); }}>
                <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 14 }}>Remove</Text>
              </TouchableOpacity>
            )}
          </View>
        ))}
        {error ? <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 13 }}>{error}</Text> : null}
        {notice ? <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 13 }}>{notice}</Text> : null}
        {!adding ? (
          <TouchableOpacity onPress={() => { setAdding(true); setNotice(''); setError(''); }} style={{ alignSelf: 'flex-start', backgroundColor: COLORS.emerald, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 20 }}>
            <Text style={{ color: '#06251C', fontFamily: FONT_DISPLAY, fontSize: 15 }}>Add another authenticator</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {adding ? (
        <View style={{ backgroundColor: COLORS.surface, borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, padding: 16 }}>
          <MfaEnroll
            onCancel={() => setAdding(false)}
            onVerified={() => { setAdding(false); setNotice('Authenticator added.'); load(); }}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}
