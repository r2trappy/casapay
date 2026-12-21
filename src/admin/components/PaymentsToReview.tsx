import { Text, View, ScrollView } from 'react-native';
import { COLORS, FONT_DISPLAY, FONT_BODY } from '../../theme';
import { s } from '../styles';
import StatusBadge, { type BadgeStatus } from './StatusBadge';
import type { AdminPaymentReview } from '../types';

type Props = { payments: AdminPaymentReview[]; error: string };

export default function PaymentsToReview({ payments, error }: Props) {
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={s.sectionTitle}>Payments to review</Text>
      {error ? <Text style={[s.errorText, { marginHorizontal: 16 }]}>{error}</Text> : null}
      {!error && payments.length === 0 ? (
        <Text style={[s.subtitle, { marginHorizontal: 24 }]}>No flagged, failed or stuck payments.</Text>
      ) : null}
      {payments.map(item => {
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
