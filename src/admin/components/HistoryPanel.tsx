import { Text, View, ActivityIndicator } from 'react-native';
import { COLORS, FONT_DISPLAY, FONT_BODY } from '../../theme';
import { s } from '../styles';
import { buildHistory, type HistoryRow } from '../history';

type Props = { rows: HistoryRow[] | null; error: string };

export default function HistoryPanel({ rows, error }: Props) {
  const entries = buildHistory(rows);
  return (
    <View style={{ marginHorizontal: 16, marginBottom: 16, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, padding: 16 }}>
      <Text style={[s.sectionTitle, { paddingHorizontal: 0 }]}>Decision history</Text>
      {error ? <Text style={[s.errorText, { textAlign: 'left' }]}>{error}</Text> : null}
      {!error && rows === null ? <ActivityIndicator color={COLORS.emerald} /> : null}
      {!error && rows !== null && entries.length === 0 ? (
        <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 }}>Nothing recorded for this landlord yet.</Text>
      ) : null}
      {entries.map(entry => (
        <View key={entry.key} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: COLORS.border }}>
          <Text style={{ color: entry.kind === 'decision' ? COLORS.text : COLORS.textSecondary, fontFamily: FONT_DISPLAY, fontSize: 14 }}>{entry.title}</Text>
          <Text style={{ color: COLORS.textMuted, fontFamily: FONT_BODY, fontSize: 12 }}>
            {entry.adminEmail} · {new Date(entry.at).toLocaleString()}
          </Text>
          {entry.idName ? <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13, marginTop: 2 }}>Name on the ID: {entry.idName}</Text> : null}
          {entry.reason ? <Text style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13, marginTop: 2 }}>Reason: {entry.reason}</Text> : null}
        </View>
      ))}
    </View>
  );
}
