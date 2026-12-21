import { Text, View, TouchableOpacity, ScrollView, ActivityIndicator } from 'react-native';
import { legalNameMatchesResolved } from '../../../supabase/functions/_shared/nameMatch';
import { COLORS, FONT_DISPLAY, FONT_BODY } from '../../theme';
import { formatFullName } from '../../format';
import { s } from '../styles';
import StatusBadge from './StatusBadge';
import type { AdminPending } from '../types';

type Props = { queue: AdminPending[]; loading: boolean; error: string; onOpen: (landlordId: string) => void };

export default function LandlordApprovals({ queue, loading, error, onOpen }: Props) {
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={s.sectionTitle}>Landlord approvals</Text>
      {error ? <Text style={[s.errorText, { marginHorizontal: 16 }]}>{error}</Text> : null}
      {loading ? <ActivityIndicator color={COLORS.emerald} style={{ marginTop: 24 }} /> : null}
      {!loading && queue.length === 0 ? (
        <Text style={[s.subtitle, { marginHorizontal: 24 }]}>No landlords are waiting for approval.</Text>
      ) : null}
      {queue.map(item => {
        const legalName = formatFullName(item.legal_first_name, item.legal_last_name);
        const nameMismatch = !!item.payout_account_name && !legalNameMatchesResolved(item.legal_first_name, item.legal_last_name, item.payout_account_name);
        return (
          <TouchableOpacity key={item.landlord_id} onPress={() => onOpen(item.landlord_id)} style={{ marginHorizontal: 16, marginBottom: 12, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: nameMismatch ? COLORS.red : COLORS.border, borderRadius: 18, padding: 16 }}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 6 }}>
              <StatusBadge status="pending" />
              {nameMismatch ? <StatusBadge status="flagged" label="Wallet name differs" /> : null}
              {!item.payout_account_name ? <StatusBadge status="failed" label="Wallet not resolved" /> : null}
            </View>
            {legalName ? (
              <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 16 }}>{legalName}</Text>
            ) : (
              <Text style={{ color: COLORS.red, fontFamily: FONT_DISPLAY, fontSize: 16 }}>No legal name submitted</Text>
            )}
            <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13, marginTop: 4 }}>{item.email ?? 'No email'}</Text>
            <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12, marginTop: 4 }}>
              Submitted {new Date(item.submitted_at).toLocaleString()}
            </Text>
            <Text style={{ color: COLORS.emerald, fontFamily: FONT_BODY, fontSize: 13, marginTop: 8 }}>Open to review</Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}
