import { useState, useEffect } from 'react';
import { Text, View, TouchableOpacity, TextInput, ScrollView, ActivityIndicator, Linking } from 'react-native';
import { supabase } from '../../supabase';
import { supabaseErrorMessage, edgeFunctionErrorMessage } from '../../supabaseErrors';
import { legalNameMatchesResolved, MIN_APPROVAL_REASON_LENGTH } from '../../supabase/functions/_shared/nameMatch';
import { COLORS, FONT_DISPLAY, FONT_BODY, FONT_BODY_REGULAR } from '../theme';
import { formatFullName } from '../format';
import { s } from './styles';
import { hasAdminPermission } from './permissions';
import { maskGhanaCard } from './mask';
import StatusBadge, { type BadgeStatus } from './components/StatusBadge';
import type { AdminPaymentReview, AdminPayoutRequest, AdminPending } from './types';

type Props = { role: string | null; onSignOut: () => void };

export default function AdminApp({ role, onSignOut }: Props) {
  const canReviewLandlords = hasAdminPermission(role, 'review_landlords');
  const canReviewPayouts = hasAdminPermission(role, 'review_payouts');
  const canViewPayments = hasAdminPermission(role, 'view_payments');
  const canViewDocuments = hasAdminPermission(role, 'view_documents');
  const canRevealCard = hasAdminPermission(role, 'reveal_ghana_card');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [revealedCards, setRevealedCards] = useState<Record<string, string>>({});
  const [adminQueue, setAdminQueue] = useState<AdminPending[]>([]);
  const [adminLoading, setAdminLoading] = useState(true);
  const [adminError, setAdminError] = useState('');
  const [adminDocs, setAdminDocs] = useState<Record<string, { label: string; url: string }[]>>({});
  const [adminBusyId, setAdminBusyId] = useState<string | null>(null);
  const [adminRejectingId, setAdminRejectingId] = useState<string | null>(null);
  const [adminReason, setAdminReason] = useState('');
  const [adminApprovingId, setAdminApprovingId] = useState<string | null>(null);
  const [adminPayoutQueue, setAdminPayoutQueue] = useState<AdminPayoutRequest[]>([]);
  const [adminPayments, setAdminPayments] = useState<AdminPaymentReview[]>([]);
  const [adminPaymentsError, setAdminPaymentsError] = useState('');

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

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
  }, []);

  const viewAdminDocuments = async (item: AdminPending) => {
    setAdminError('');
    const { data, error } = await supabase.functions.invoke('admin-landlord-documents', {
      body: { landlordId: item.landlord_id },
    });
    if (error || !data?.documents) {
      setAdminError(await edgeFunctionErrorMessage(error, 'Could not open the documents.'));
      return;
    }
    const links = (data.documents as { label: string; url: string }[]).filter(l => l.url);
    setAdminDocs(prev => ({ ...prev, [item.landlord_id]: links }));
  };

  const revealGhanaCard = async (landlordIdToReveal: string) => {
    setAdminError('');
    const { data, error } = await supabase.rpc('admin_reveal_ghana_card', { p_landlord_id: landlordIdToReveal });
    if (error || typeof data !== 'string') {
      setAdminError(supabaseErrorMessage(error, 'Could not show the Ghana Card number.'));
      return;
    }
    setRevealedCards(prev => ({ ...prev, [landlordIdToReveal]: data }));
    setTimeout(() => {
      setRevealedCards(prev => {
        const { [landlordIdToReveal]: _removed, ...rest } = prev;
        return rest;
      });
    }, 30000);
  };

  const hideGhanaCard = (landlordIdToHide: string) => {
    setRevealedCards(prev => {
      const { [landlordIdToHide]: _removed, ...rest } = prev;
      return rest;
    });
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

  if (!hasAdminPermission(role, 'access_admin')) return null;

  const queue = canReviewLandlords ? adminQueue : [];
  const payoutQueue = canReviewPayouts ? adminPayoutQueue : [];
  const paymentsToReview = canViewPayments ? adminPayments : [];

  return (
    <ScrollView style={{ flex: 1, backgroundColor: COLORS.bg }} contentContainerStyle={{ paddingBottom: 40, paddingTop: 40 }}>
      <View style={s.dashHeader}>
        <TouchableOpacity onPress={onSignOut}>
          <Text style={s.backText}>Sign out</Text>
        </TouchableOpacity>
        <Text style={s.heading}>Landlord approvals</Text>
        <TouchableOpacity onPress={loadAdminQueue}>
          <Text style={s.backText}>Refresh</Text>
        </TouchableOpacity>
      </View>
      {adminError ? <Text style={[s.errorText, { marginHorizontal: 16 }]}>{adminError}</Text> : null}
      {adminLoading ? <ActivityIndicator color={COLORS.emerald} style={{ marginTop: 24 }} /> : null}
      {!adminLoading && queue.length === 0 ? (
        <Text style={[s.subtitle, { marginHorizontal: 24 }]}>No landlords are waiting for approval.</Text>
      ) : null}
      {queue.map(item => {
        const docs = adminDocs[item.landlord_id];
        const busy = adminBusyId === item.landlord_id;
        const rejecting = adminRejectingId === item.landlord_id;
        const approving = adminApprovingId === item.landlord_id;
        const nameMismatch = !!item.payout_account_name && !legalNameMatchesResolved(item.legal_first_name, item.legal_last_name, item.payout_account_name);
        return (
          <View key={item.landlord_id} style={{ marginHorizontal: 16, marginBottom: 16, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: nameMismatch ? COLORS.red : COLORS.border, borderRadius: 18, padding: 16 }}>
            {nameMismatch ? renderNameWarning('Legal name typed by the landlord', formatFullName(item.legal_first_name, item.legal_last_name), item.payout_account_name ?? '') : null}
            <View style={{ marginBottom: 8 }}><StatusBadge status="pending" /></View>
            <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>Name typed by the landlord</Text>
            {formatFullName(item.legal_first_name, item.legal_last_name) ? (
              <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 16 }}>{formatFullName(item.legal_first_name, item.legal_last_name)}</Text>
            ) : (
              <Text style={{ color: COLORS.red, fontFamily: FONT_DISPLAY, fontSize: 16 }}>No legal name submitted</Text>
            )}
            <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13, marginTop: 4 }}>{item.email ?? 'No email'}</Text>
            <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 }}>{item.phone || 'No phone'}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 }}>
                Ghana Card: {revealedCards[item.landlord_id] ?? maskGhanaCard(item.ghana_card_number)}
              </Text>
              {canRevealCard ? (
                revealedCards[item.landlord_id] ? (
                  <TouchableOpacity onPress={() => hideGhanaCard(item.landlord_id)}>
                    <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 13 }}>Hide</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity onPress={() => revealGhanaCard(item.landlord_id)}>
                    <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 13 }}>Show full number (logged)</Text>
                  </TouchableOpacity>
                )
              ) : null}
            </View>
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
            ) : canViewDocuments ? (
              <TouchableOpacity style={{ marginTop: 10 }} onPress={() => viewAdminDocuments(item)}>
                <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 14 }}>View documents (logged)</Text>
              </TouchableOpacity>
            ) : null}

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
      {payoutQueue.length === 0 ? (
        <Text style={[s.subtitle, { marginHorizontal: 24 }]}>No payout changes are waiting.</Text>
      ) : null}
      {payoutQueue.map(item => {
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
      {!adminPaymentsError && paymentsToReview.length === 0 ? (
        <Text style={[s.subtitle, { marginHorizontal: 24 }]}>No flagged, failed or stuck payments.</Text>
      ) : null}
      {paymentsToReview.map(item => {
        const money = (value: number | string | null) => (value === null || value === undefined ? 'n/a' : `GH₵${Number(value).toFixed(2)}`);
        const label = item.flagged_at ? 'Flagged' : item.status === 'failed' ? 'Failed' : 'Pending over 15 minutes';
        const badgeStatus: BadgeStatus = item.flagged_at ? 'flagged' : item.status === 'failed' ? 'failed' : 'stuck';
        const line = { color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 } as const;
        return (
          <View key={item.payment_id} style={{ marginHorizontal: 16, marginBottom: 12, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, padding: 16 }}>
            <StatusBadge status={badgeStatus} label={label} />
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
