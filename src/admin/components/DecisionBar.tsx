import { Text, View, TouchableOpacity, TextInput } from 'react-native';
import { MIN_APPROVAL_REASON_LENGTH, type LandlordDecision } from '../../../supabase/functions/_shared/nameMatch';
import { COLORS, FONT_BODY } from '../../theme';
import { s } from '../styles';

export type DecisionMode = LandlordDecision | null;

type Props = {
  mode: DecisionMode;
  reason: string;
  busy: boolean;
  error: string;
  canApprove: boolean;
  onChangeReason: (value: string) => void;
  onApprove: () => void;
  onStart: (mode: 'rejected' | 'more_info') => void;
  onConfirm: () => void;
  onCancel: () => void;
};

const PROMPTS: Record<LandlordDecision, { placeholder: string; confirm: string; note: string }> = {
  approved: { placeholder: 'Reason for approving', confirm: 'Confirm approve', note: `The names do not all match. Type why you are approving anyway (at least ${MIN_APPROVAL_REASON_LENGTH} characters). It is saved with the approval.` },
  rejected: { placeholder: 'Reason shown to the landlord', confirm: 'Confirm reject', note: 'The landlord sees this reason and can submit again.' },
  more_info: { placeholder: 'What information do you need?', confirm: 'Send request', note: 'The landlord is emailed this and can submit again. This is not a rejection.' },
};

export default function DecisionBar({ mode, reason, busy, error, canApprove, onChangeReason, onApprove, onStart, onConfirm, onCancel }: Props) {
  const trimmed = reason.trim().length;
  const confirmDisabled = busy || (mode === 'approved' ? trimmed < MIN_APPROVAL_REASON_LENGTH : trimmed === 0);
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: COLORS.border, backgroundColor: COLORS.surface, padding: 12 }}>
      {error ? <Text style={[s.errorText, { marginBottom: 8 }]}>{error}</Text> : null}
      {mode ? (
        <View>
          <Text style={{ color: mode === 'approved' ? COLORS.red : COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13, marginBottom: 6 }}>{PROMPTS[mode].note}</Text>
          <TextInput
            style={[s.input, { fontSize: 14, minHeight: 60, flex: 0 }]}
            placeholder={PROMPTS[mode].placeholder}
            placeholderTextColor={COLORS.textMuted}
            multiline
            value={reason}
            onChangeText={onChangeReason}
          />
          {mode === 'approved' ? <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>{trimmed}/{MIN_APPROVAL_REASON_LENGTH}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
            <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0 }, mode === 'rejected' && { backgroundColor: COLORS.red }, mode === 'more_info' && { backgroundColor: COLORS.amber }, confirmDisabled && s.buttonDisabled]} disabled={confirmDisabled} onPress={onConfirm}>
              <Text style={s.buttonText}>{busy ? 'Saving…' : PROMPTS[mode].confirm}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} disabled={busy} onPress={onCancel}>
              <Text style={[s.buttonText, { color: COLORS.text }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0 }, (busy || !canApprove) && s.buttonDisabled]} disabled={busy || !canApprove} onPress={onApprove}>
            <Text style={s.buttonText}>{busy ? 'Saving…' : 'Approve'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} disabled={busy} onPress={() => onStart('more_info')}>
            <Text style={[s.buttonText, { color: COLORS.text }]}>Request more info</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} disabled={busy} onPress={() => onStart('rejected')}>
            <Text style={[s.buttonText, { color: COLORS.text }]}>Reject</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}
