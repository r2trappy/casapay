import { Text, View, TextInput } from 'react-native';
import { checkLandlordNames, MIN_APPROVAL_REASON_LENGTH } from '../../../supabase/functions/_shared/nameMatch';
import { COLORS, FONT_DISPLAY, FONT_BODY } from '../../theme';
import { formatFullName } from '../../format';
import { s } from '../styles';
import type { AdminPending } from '../types';

type Props = { item: AdminPending; idName: string; onChangeIdName: (value: string) => void };

type Verdict = boolean | null;

const verdictText = (verdict: Verdict, missing: string) => (verdict === null ? missing : verdict ? 'Matches the legal name' : 'Does not match the legal name');
const verdictColor = (verdict: Verdict) => (verdict === null ? COLORS.amber : verdict ? COLORS.emerald : COLORS.red);

function NameRow({ label, value, verdict, missing }: { label: string; value: string; verdict?: Verdict; missing?: string }) {
  return (
    <View style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: COLORS.border }}>
      <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>{label}</Text>
      <Text style={{ color: value ? COLORS.text : COLORS.red, fontFamily: FONT_DISPLAY, fontSize: 16 }}>{value || 'Not available'}</Text>
      {verdict !== undefined ? (
        <Text style={{ color: verdictColor(verdict), fontFamily: FONT_BODY, fontSize: 12, marginTop: 2 }}>
          {verdict === true ? '✓ ' : verdict === false ? '✕ ' : ''}{verdictText(verdict, missing ?? '')}
        </Text>
      ) : null}
    </View>
  );
}

export default function NamesPanel({ item, idName, onChangeIdName }: Props) {
  const check = checkLandlordNames(item.legal_first_name, item.legal_last_name, item.payout_account_name, idName);
  const idEntered = idName.trim().length > 0;
  const banner = check.agree
    ? { color: COLORS.emerald, background: 'rgba(52,211,153,0.12)', title: 'All names match', body: 'The legal name, the wallet name and the name on the ID agree.' }
    : !idEntered && check.momoMatchesLegal !== false
      ? { color: COLORS.amber, background: 'rgba(242,184,75,0.12)', title: 'Waiting for the name on the ID', body: 'Type the name exactly as printed on the Ghana Card.' }
      : { color: COLORS.red, background: 'rgba(239,68,68,0.12)', title: 'Names do not match', body: `You can still approve with a typed reason of at least ${MIN_APPROVAL_REASON_LENGTH} characters. It is saved with the decision.` };
  return (
    <View style={{ marginHorizontal: 16, marginBottom: 16, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: banner.color, borderRadius: 18, padding: 16 }}>
      <View style={{ backgroundColor: banner.background, borderRadius: 12, padding: 12, marginBottom: 8 }}>
        <Text style={{ color: banner.color, fontFamily: FONT_DISPLAY, fontSize: 14 }}>{banner.title}</Text>
        <Text style={{ color: banner.color, fontFamily: FONT_BODY, fontSize: 13, marginTop: 2 }}>{banner.body}</Text>
      </View>
      <NameRow label="Name on their account" value={formatFullName(item.first_name, item.last_name)} />
      <NameRow label="Legal name they typed" value={formatFullName(item.legal_first_name, item.legal_last_name)} />
      <NameRow
        label="MoMo account name (resolved by Paystack)"
        value={item.payout_account_name ?? ''}
        verdict={check.momoMatchesLegal}
        missing={`Not resolved${item.payout_resolve_error ? `: ${item.payout_resolve_error}` : ''}. Approval is blocked.`}
      />
      <View style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: COLORS.border }}>
        <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12, marginBottom: 6 }}>Name on the ID (type it as printed on the Ghana Card)</Text>
        <TextInput
          style={[s.input, { fontSize: 15, flex: 0 }]}
          placeholder="Name on the ID"
          placeholderTextColor={COLORS.textMuted}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={200}
          value={idName}
          onChangeText={onChangeIdName}
        />
        <Text style={{ color: verdictColor(check.idMatchesLegal), fontFamily: FONT_BODY, fontSize: 12, marginTop: 4 }}>
          {check.idMatchesLegal === true ? '✓ ' : check.idMatchesLegal === false ? '✕ ' : ''}{verdictText(check.idMatchesLegal, 'Required to approve')}
        </Text>
      </View>
    </View>
  );
}
