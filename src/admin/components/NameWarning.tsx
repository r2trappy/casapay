import { Text, View } from 'react-native';
import { COLORS, FONT_DISPLAY, FONT_BODY } from '../../theme';

type Props = { legalLabel: string; legalName: string; walletName: string };

export default function NameWarning({ legalLabel, legalName, walletName }: Props) {
  return (
    <View style={{ backgroundColor: 'rgba(239,68,68,0.12)', borderWidth: 1, borderColor: COLORS.red, borderRadius: 12, padding: 12, marginBottom: 10 }}>
      <Text style={{ color: COLORS.red, fontFamily: FONT_DISPLAY, fontSize: 14 }}>Name does not match</Text>
      <Text style={{ color: COLORS.red, fontFamily: FONT_BODY, fontSize: 13, marginTop: 2 }}>
        This wallet is registered to a different name than the landlord.
      </Text>
      <Text style={{ color: COLORS.text, fontFamily: FONT_BODY, fontSize: 13, marginTop: 6 }}>{legalLabel}: {legalName || 'not provided'}</Text>
      <Text style={{ color: COLORS.text, fontFamily: FONT_BODY, fontSize: 13 }}>Wallet name: {walletName}</Text>
    </View>
  );
}
