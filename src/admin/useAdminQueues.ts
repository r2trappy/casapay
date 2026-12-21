import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../supabase';
import { supabaseErrorMessage } from '../../supabaseErrors';
import type { AdminPaymentReview, AdminPayoutRequest, AdminPending } from './types';

type Access = { landlords: boolean; payouts: boolean; payments: boolean };

const fetchLandlords = async () => {
  const { data, error } = await supabase.rpc('admin_list_pending_landlords');
  return { rows: (data as AdminPending[] | null) ?? [], error: error ? supabaseErrorMessage(error, 'Could not load the review queue.') : '' };
};

const fetchPayouts = async () => {
  const { data } = await supabase.rpc('admin_list_payout_requests');
  return (data as AdminPayoutRequest[] | null) ?? [];
};

const fetchPayments = async () => {
  const { data, error } = await supabase.rpc('admin_list_payments_to_review');
  return { rows: (data as AdminPaymentReview[] | null) ?? [], error: error ? supabaseErrorMessage(error, 'Could not load the payments to review.') : '' };
};

export function useAdminQueues(access: Access) {
  const [landlords, setLandlords] = useState<AdminPending[]>([]);
  const [landlordsLoading, setLandlordsLoading] = useState(access.landlords);
  const [landlordsError, setLandlordsError] = useState('');
  const [payouts, setPayouts] = useState<AdminPayoutRequest[]>([]);
  const [payments, setPayments] = useState<AdminPaymentReview[]>([]);
  const [paymentsError, setPaymentsError] = useState('');

  const loadAll = useCallback(() => {
    return Promise.all([
      access.landlords ? fetchLandlords() : Promise.resolve({ rows: [] as AdminPending[], error: '' }),
      access.payouts ? fetchPayouts() : Promise.resolve([] as AdminPayoutRequest[]),
      access.payments ? fetchPayments() : Promise.resolve({ rows: [] as AdminPaymentReview[], error: '' }),
    ]);
  }, [access.landlords, access.payouts, access.payments]);

  useEffect(() => {
    let cancelled = false;
    loadAll().then(([l, p, m]) => {
      if (cancelled) return;
      setLandlords(l.rows);
      setLandlordsError(l.error);
      setLandlordsLoading(false);
      setPayouts(p);
      setPayments(m.rows);
      setPaymentsError(m.error);
    });
    return () => { cancelled = true; };
  }, [loadAll]);

  const refreshAll = () => {
    setLandlordsLoading(true);
    setLandlordsError('');
    setPaymentsError('');
    loadAll().then(([l, p, m]) => {
      setLandlords(l.rows);
      setLandlordsError(l.error);
      setLandlordsLoading(false);
      setPayouts(p);
      setPayments(m.rows);
      setPaymentsError(m.error);
    });
  };

  const refreshLandlords = async () => {
    const l = await fetchLandlords();
    if (!l.error) setLandlords(l.rows);
  };

  const removeLandlord = (landlordId: string) => setLandlords(prev => prev.filter(x => x.landlord_id !== landlordId));
  const removePayout = (requestId: string) => setPayouts(prev => prev.filter(x => x.request_id !== requestId));

  return {
    landlords: access.landlords ? landlords : [],
    landlordsLoading,
    landlordsError,
    payouts: access.payouts ? payouts : [],
    payments: access.payments ? payments : [],
    paymentsError,
    refreshAll,
    refreshLandlords,
    removeLandlord,
    removePayout,
  };
}
