import { Text, View, TouchableOpacity, TextInput } from 'react-native';
import { MIN_APPROVAL_REASON_LENGTH } from '../../../supabase/functions/_shared/nameMatch';
import { COLORS, FONT_BODY } from '../../theme';
import { s } from '../styles';

type Props = { busy: boolean; reason: string; onChangeReason: (value: string) => void; onConfirm: () => void; onCancel: () => void };

export default function MismatchConfirm({ busy, reason, onChangeReason, onConfirm, onCancel }: Props) {
  const tooShort = reason.trim().length < MIN_APPROVAL_REASON_LENGTH;
  return (
    <View style={{ marginTop: 12 }}>
      <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 13, marginBottom: 6 }}>
        The names do not match. Type why you are approving anyway (at least {MIN_APPROVAL_REASON_LENGTH} characters). It is saved with the approval.
      </Text>
      <TextInput
        style={[s.input, { fontSize: 14, minHeight: 70 }]}
        placeholder="Reason for approving"
        placeholderTextColor={COLORS.textMuted}
        multiline
        value={reason}
        onChangeText={onChangeReason}
      />
      <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>{reason.trim().length}/{MIN_APPROVAL_REASON_LENGTH}</Text>
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
        <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0 }, (busy || tooShort) && s.buttonDisabled]} disabled={busy || tooShort} onPress={onConfirm}>
          <Text style={s.buttonText}>{busy ? 'Saving…' : 'Confirm approve'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.button, { flex: 1, marginBottom: 0, backgroundColor: COLORS.surface3 }]} onPress={onCancel}>
          <Text style={[s.buttonText, { color: COLORS.text }]}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
