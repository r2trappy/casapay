import { useState, useEffect } from 'react';
import { Text, View, TouchableOpacity, TextInput, ScrollView } from 'react-native';
import { supabase } from '../../../supabase';
import { edgeFunctionErrorMessage } from '../../../supabaseErrors';
import { legalNameMatchesResolved } from '../../../supabase/functions/_shared/nameMatch';
import { COLORS, FONT_DISPLAY, FONT_BODY } from '../../theme';
import { formatFullName } from '../../format';
import { s } from '../styles';
import StatusBadge from './StatusBadge';
import NameWarning from './NameWarning';
import MismatchConfirm from './MismatchConfirm';
import type { AdminPayoutRequest } from '../types';

type Props = { queue: AdminPayoutRequest[]; onReviewed: (requestId: string) => void };

export default function PayoutChanges({ queue, onReviewed }: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  const reviewPayout = async (requestId: string, decision: 'approved' | 'rejected') => {
    if (decision === 'rejected' && !reason.trim()) {
      setError('Enter a reason for the rejection.');
      return;
    }
    setBusyId(requestId);
    setError('');
    const { error: invokeError } = await supabase.functions.invoke('review-payout-change', {
      body: { requestId, decision, reason: reason.trim() },
    });
    setBusyId(null);
    if (invokeError) {
      setError(await edgeFunctionErrorMessage(invokeError, 'Could not save the decision. Please try again.'));
      return;
    }
    onReviewed(requestId);
    setRejectingId(null);
    setApprovingId(null);
    setReason('');
  };

  const startMismatchApproval = (id: string) => {
    setApprovingId(id);
    setRejectingId(null);
    setReason('');
    setError('');
  };

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={s.sectionTitle}>Payout details to review</Text>
      {error ? <Text style={[s.errorText, { marginHorizontal: 16 }]}>{error}</Text> : null}
      {queue.length === 0 ? (
        <Text style={[s.subtitle, { marginHorizontal: 24 }]}>No payout changes are waiting.</Text>
      ) : null}
      {queue.map(item => {
        const busy = busyId === item.request_id;
        const rejecting = rejectingId === item.request_id;
        const approving = approvingId === item.request_id;
        const onHold = new Date(item.hold_until).getTime() > nowMs;
        const nameMismatch = !legalNameMatchesResolved(item.legal_first_name ?? item.first_name, item.legal_last_name ?? item.last_name, item.account_name);
        return (
          <View key={item.request_id} style={{ marginHorizontal: 16, marginBottom: 16, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: nameMismatch ? COLORS.red : COLORS.border, borderRadius: 18, padding: 16 }}>
            {nameMismatch ? <NameWarning legalLabel="Landlord legal name" legalName={formatFullName(item.legal_first_name ?? item.first_name, item.legal_last_name ?? item.last_name)} walletName={item.account_name} /> : null}
            <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 16 }}>{formatFullName(item.legal_first_name ?? item.first_name, item.legal_last_name ?? item.last_name)}</Text>
            <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 }}>{item.email ?? 'No email'}</Text>
            <View style={{ marginTop: 6, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <StatusBadge status="pending" />
              {onHold ? <StatusBadge status="on_hold" /> : null}
              <Text style={{ color: COLORS.amber, fontFamily: FONT_BODY, fontSize: 12 }}>{item.kind === 'change' ? 'CHANGE of payout details' : 'First payout details'}</Text>
            </View>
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
                  value={reason}
                  onChangeText={setReason}
                />
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                  <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.red }, busy && s.buttonDisabled]} disabled={busy} onPress={() => reviewPayout(item.request_id, 'rejected')}>
                    <Text style={s.buttonText}>{busy ? 'Saving…' : 'Confirm reject'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} onPress={() => { setRejectingId(null); setReason(''); }}>
                    <Text style={[s.buttonText, { color: COLORS.text }]}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : approving ? (
              <MismatchConfirm busy={busy} reason={reason} onChangeReason={setReason} onConfirm={() => reviewPayout(item.request_id, 'approved')} onCancel={() => { setApprovingId(null); setReason(''); }} />
            ) : (
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0 }, (busy || onHold) && s.buttonDisabled]} disabled={busy || onHold} onPress={() => (nameMismatch ? startMismatchApproval(item.request_id) : reviewPayout(item.request_id, 'approved'))}>
                  <Text style={s.buttonText}>{busy ? 'Saving…' : onHold ? 'On hold' : 'Approve'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} disabled={busy} onPress={() => { setRejectingId(item.request_id); setApprovingId(null); setReason(''); setError(''); }}>
                  <Text style={[s.buttonText, { color: COLORS.text }]}>Reject</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}
