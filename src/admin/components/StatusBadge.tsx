import { Text, View } from 'react-native';
import { COLORS, FONT_DISPLAY } from '../../theme';

export type BadgeStatus = 'pending' | 'approved' | 'rejected' | 'suspended' | 'paid' | 'failed' | 'stuck' | 'flagged' | 'on_hold';

const BADGES: Record<BadgeStatus, { label: string; color: string; background: string }> = {
  pending: { label: 'Pending', color: COLORS.amber, background: 'rgba(242,184,75,0.14)' },
  approved: { label: 'Approved', color: COLORS.emerald, background: 'rgba(52,211,153,0.14)' },
  rejected: { label: 'Rejected', color: COLORS.red, background: 'rgba(239,90,90,0.14)' },
  suspended: { label: 'Suspended', color: COLORS.violet, background: 'rgba(167,139,250,0.14)' },
  paid: { label: 'Paid', color: COLORS.emerald, background: 'rgba(52,211,153,0.14)' },
  failed: { label: 'Failed', color: COLORS.red, background: 'rgba(239,90,90,0.14)' },
  stuck: { label: 'Stuck', color: COLORS.amber, background: 'rgba(242,184,75,0.14)' },
  flagged: { label: 'Flagged', color: COLORS.red, background: 'rgba(239,90,90,0.14)' },
  on_hold: { label: 'On hold', color: COLORS.amber, background: 'rgba(242,184,75,0.14)' },
};

export default function StatusBadge({ status, label }: { status: BadgeStatus; label?: string }) {
  const badge = BADGES[status];
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: badge.background, borderColor: badge.color, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
      <Text style={{ color: badge.color, fontFamily: FONT_DISPLAY, fontSize: 12 }}>{label ?? badge.label}</Text>
    </View>
  );
}
