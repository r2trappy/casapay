import { useState, useEffect } from 'react';
import { supabase } from '../../supabase';
import { hasAdminPermission } from './permissions';
import { useAdminQueues } from './useAdminQueues';
import AdminLayout, { type AdminTab } from './components/AdminLayout';
import LandlordApprovals from './components/LandlordApprovals';
import LandlordDetail from './components/LandlordDetail';
import PayoutChanges from './components/PayoutChanges';
import PaymentsToReview from './components/PaymentsToReview';
import SecurityPanel from './components/SecurityPanel';

type Props = { role: string | null; onSignOut: () => void };

export default function AdminWorkspace({ role, onSignOut }: Props) {
  const canReviewLandlords = hasAdminPermission(role, 'review_landlords');
  const canReviewPayouts = hasAdminPermission(role, 'review_payouts');
  const canViewPayments = hasAdminPermission(role, 'view_payments');
  const canViewDocuments = hasAdminPermission(role, 'view_documents');
  const canRevealCard = hasAdminPermission(role, 'reveal_ghana_card');
  const [email, setEmail] = useState('');
  const [selectedTab, setSelectedTab] = useState('landlords');
  const [openLandlordId, setOpenLandlordId] = useState<string | null>(null);
  const queues = useAdminQueues({ landlords: canReviewLandlords, payouts: canReviewPayouts, payments: canViewPayments });

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (!cancelled) setEmail(data.session?.user.email ?? '');
    });
    return () => { cancelled = true; };
  }, []);

  if (!hasAdminPermission(role, 'access_admin')) return null;

  const tabs: AdminTab[] = [];
  if (canReviewLandlords) tabs.push({ key: 'landlords', label: 'Landlord approvals', count: queues.landlords.length });
  if (canReviewPayouts) tabs.push({ key: 'payouts', label: 'Payout changes', count: queues.payouts.length });
  if (canViewPayments) tabs.push({ key: 'payments', label: 'Payments to review', count: queues.payments.length });
  tabs.push({ key: 'security', label: 'Security' });
  const activeTab = tabs.some(t => t.key === selectedTab) ? selectedTab : (tabs[0]?.key ?? '');
  const openLandlord = openLandlordId ? queues.landlords.find(x => x.landlord_id === openLandlordId) : undefined;

  const selectTab = (key: string) => {
    setSelectedTab(key);
    setOpenLandlordId(null);
  };

  return (
    <AdminLayout
      email={email}
      tabs={tabs}
      activeTab={activeTab}
      onSelectTab={selectTab}
      onRefresh={queues.refreshAll}
      onSignOut={onSignOut}
    >
      {activeTab === 'landlords' && openLandlord ? (
        <LandlordDetail
          key={openLandlord.landlord_id}
          item={openLandlord}
          canRevealCard={canRevealCard}
          canViewDocuments={canViewDocuments}
          onBack={() => setOpenLandlordId(null)}
          onDecided={id => { queues.removeLandlord(id); setOpenLandlordId(null); }}
          onRefreshQueue={queues.refreshLandlords}
        />
      ) : null}
      {activeTab === 'landlords' && !openLandlord ? (
        <LandlordApprovals queue={queues.landlords} loading={queues.landlordsLoading} error={queues.landlordsError} onOpen={setOpenLandlordId} />
      ) : null}
      {activeTab === 'payouts' ? <PayoutChanges queue={queues.payouts} onReviewed={queues.removePayout} /> : null}
      {activeTab === 'payments' ? <PaymentsToReview payments={queues.payments} error={queues.paymentsError} /> : null}
      {activeTab === 'security' ? <SecurityPanel /> : null}
    </AdminLayout>
  );
}
