import { useState, useEffect, useRef } from 'react';
import { Text, View, TouchableOpacity, ScrollView, Linking } from 'react-native';
import { supabase } from '../../../supabase';
import { supabaseErrorMessage, edgeFunctionErrorMessage } from '../../../supabaseErrors';
import { checkLandlordNames, nameTokens, validateLandlordDecision } from '../../../supabase/functions/_shared/nameMatch';
import { COLORS, FONT_DISPLAY, FONT_BODY, FONT_BODY_REGULAR } from '../../theme';
import { formatFullName } from '../../format';
import { maskGhanaCard } from '../mask';
import type { HistoryRow } from '../history';
import StatusBadge from './StatusBadge';
import NamesPanel from './NamesPanel';
import HistoryPanel from './HistoryPanel';
import DecisionBar, { type DecisionMode } from './DecisionBar';
import type { AdminPending } from '../types';

type Props = {
  item: AdminPending;
  canRevealCard: boolean;
  canViewDocuments: boolean;
  onBack: () => void;
  onDecided: (landlordId: string) => void;
  onRefreshQueue: () => Promise<void>;
};

export default function LandlordDetail({ item, canRevealCard, canViewDocuments, onBack, onDecided, onRefreshQueue }: Props) {
  const landlordId = item.landlord_id;
  const [idName, setIdName] = useState('');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<DecisionMode>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [docs, setDocs] = useState<{ label: string; url: string }[] | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [historyTick, setHistoryTick] = useState(0);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    supabase.rpc('admin_landlord_history', { p_landlord_id: landlordId }).then(({ data, error: rpcError }) => {
      if (cancelled) return;
      if (rpcError) {
        setHistoryError(supabaseErrorMessage(rpcError, 'Could not load the decision history.'));
        return;
      }
      setHistoryError('');
      setHistory((data as HistoryRow[] | null) ?? []);
    });
    return () => { cancelled = true; };
  }, [landlordId, historyTick]);

  useEffect(() => () => {
    if (revealTimer.current) clearTimeout(revealTimer.current);
  }, []);

  const hideCard = () => {
    if (revealTimer.current) clearTimeout(revealTimer.current);
    setRevealed(null);
  };

  const revealCard = async () => {
    setError('');
    const { data, error: rpcError } = await supabase.rpc('admin_reveal_ghana_card', { p_landlord_id: landlordId });
    if (rpcError || typeof data !== 'string') {
      setError(supabaseErrorMessage(rpcError, 'Could not show the Ghana Card number.'));
      return;
    }
    setRevealed(data);
    setHistoryTick(n => n + 1);
    if (revealTimer.current) clearTimeout(revealTimer.current);
    revealTimer.current = setTimeout(() => setRevealed(null), 30000);
  };

  const viewDocuments = async () => {
    setError('');
    const { data, error: invokeError } = await supabase.functions.invoke('admin-landlord-documents', { body: { landlordId } });
    if (invokeError || !data?.documents) {
      setError(await edgeFunctionErrorMessage(invokeError, 'Could not open the documents.'));
      return;
    }
    setDocs((data.documents as { label: string; url: string }[]).filter(l => l.url));
    setHistoryTick(n => n + 1);
  };

  const recheckPayout = async () => {
    setBusy(true);
    setError('');
    const { error: invokeError } = await supabase.functions.invoke('review-landlord', { body: { landlordId, decision: 'recheck' } });
    if (invokeError) setError(await edgeFunctionErrorMessage(invokeError, 'Could not check the payout number. Please try again.'));
    await onRefreshQueue();
    setBusy(false);
  };

  const submit = async (decision: 'approved' | 'rejected' | 'more_info', typedReason: string) => {
    const checked = validateLandlordDecision({
      decision,
      reason: typedReason,
      idName,
      legalFirstName: item.legal_first_name,
      legalLastName: item.legal_last_name,
      momoName: item.payout_account_name,
    });
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    setBusy(true);
    setError('');
    const { error: invokeError } = await supabase.functions.invoke('review-landlord', {
      body: { landlordId, decision, reason: checked.reason, idName: checked.idName },
    });
    setBusy(false);
    if (invokeError) {
      setError(await edgeFunctionErrorMessage(invokeError, 'Could not save the decision. Please try again.'));
      await onRefreshQueue();
      return;
    }
    onDecided(landlordId);
  };

  const names = checkLandlordNames(item.legal_first_name, item.legal_last_name, item.payout_account_name, idName);
  const canApprove = !!item.payout_account_name && nameTokens(idName).length > 0;
  const text = { color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 } as const;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }}>
        <TouchableOpacity onPress={onBack} style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
          <Text style={{ color: COLORS.textSecondary, fontSize: 15, fontFamily: FONT_BODY }}>← Back to approvals</Text>
        </TouchableOpacity>
        <View style={{ paddingHorizontal: 16, marginBottom: 12 }}>
          <StatusBadge status="pending" />
          <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 20, marginTop: 6 }}>
            {formatFullName(item.legal_first_name, item.legal_last_name) || 'No legal name submitted'}
          </Text>
          <Text style={[text, { marginTop: 4 }]}>{item.email ?? 'No email'}</Text>
          <Text style={text}>{item.phone || 'No phone'}</Text>
          <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12, marginTop: 4 }}>Submitted {new Date(item.submitted_at).toLocaleString()}</Text>
        </View>

        <NamesPanel item={item} idName={idName} onChangeIdName={setIdName} />

        <View style={{ marginHorizontal: 16, marginBottom: 16, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, padding: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Text style={text}>Ghana Card: {revealed ?? maskGhanaCard(item.ghana_card_number)}</Text>
            {canRevealCard ? (
              revealed ? (
                <TouchableOpacity onPress={hideCard}>
                  <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 13 }}>Hide</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity onPress={revealCard}>
                  <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 13 }}>Show full number (logged)</Text>
                </TouchableOpacity>
              )
            ) : null}
          </View>
          <Text style={[text, { marginTop: 6 }]}>Payout: {item.payout_network} {item.payout_momo_number}</Text>
          {item.payout_account_name ? (
            <Text style={{ color: COLORS.emerald, fontFamily: FONT_DISPLAY, fontSize: 14 }}>Paystack name: {item.payout_account_name}</Text>
          ) : (
            <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 13 }}>
              Paystack could not resolve this number{item.payout_resolve_error ? `: ${item.payout_resolve_error}` : ''}. Approval is blocked.
            </Text>
          )}
          <TouchableOpacity disabled={busy} onPress={recheckPayout}>
            <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 13, marginTop: 4 }}>Check the number again</Text>
          </TouchableOpacity>
          {docs ? (
            <View style={{ marginTop: 10, gap: 6 }}>
              {docs.map(d => (
                <TouchableOpacity key={d.label} onPress={() => Linking.openURL(d.url)}>
                  <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 14 }}>{d.label} ↗</Text>
                </TouchableOpacity>
              ))}
              <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY_REGULAR, fontSize: 11 }}>Links expire after 5 minutes.</Text>
            </View>
          ) : canViewDocuments ? (
            <TouchableOpacity style={{ marginTop: 10 }} onPress={viewDocuments}>
              <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 14 }}>View documents (logged)</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <HistoryPanel rows={history} error={historyError} />
      </ScrollView>
      <DecisionBar
        mode={mode}
        reason={reason}
        busy={busy}
        error={error}
        canApprove={canApprove}
        onChangeReason={setReason}
        onApprove={() => {
          if (names.agree) {
            submit('approved', '');
          } else {
            setReason('');
            setError('');
            setMode('approved');
          }
        }}
        onStart={next => { setMode(next); setReason(''); setError(''); }}
        onConfirm={() => { if (mode) submit(mode, reason); }}
        onCancel={() => { setMode(null); setReason(''); setError(''); }}
      />
    </View>
  );
}
