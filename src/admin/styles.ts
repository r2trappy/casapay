import { StyleSheet } from 'react-native';
import { COLORS, FONT_DISPLAY, FONT_DISPLAY_BOLD, FONT_BODY, FONT_BODY_REGULAR } from '../theme';

export const s = StyleSheet.create({
  heading: { fontSize: 26, fontFamily: FONT_DISPLAY_BOLD, color: COLORS.text, textAlign: 'center', marginBottom: 8 },
  subtitle: { fontSize: 15, fontFamily: FONT_BODY_REGULAR, color: COLORS.textSecondary, textAlign: 'center', marginBottom: 40, marginTop: 8, lineHeight: 22 },
  backText: { color: COLORS.textSecondary, fontSize: 16, fontFamily: FONT_BODY },
  input: { flex: 1, backgroundColor: COLORS.surface, borderRadius: 14, padding: 16, color: COLORS.text, fontSize: 18, fontFamily: FONT_BODY, borderWidth: 1, borderColor: COLORS.border },
  button: { width: '100%', backgroundColor: COLORS.emerald, borderRadius: 16, padding: 18, alignItems: 'center', marginBottom: 16 },
  buttonDisabled: { backgroundColor: COLORS.surface3 },
  buttonText: { color: '#06251C', fontSize: 16, fontFamily: FONT_DISPLAY },
  errorText: { color: COLORS.red, fontSize: 13, fontFamily: FONT_BODY, textAlign: 'center', marginBottom: 16 },
  sectionTitle: { color: COLORS.text, fontSize: 16, fontFamily: FONT_DISPLAY, paddingHorizontal: 24, marginBottom: 12 },
  dashHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 24, paddingTop: 60 },
});
