import type { ReactNode } from 'react';
import { Text, View, TouchableOpacity } from 'react-native';
import { COLORS, FONT_DISPLAY, FONT_DISPLAY_BOLD, FONT_BODY } from '../../theme';

export type AdminTab = { key: string; label: string; count?: number };

type Props = {
  email: string;
  tabs: AdminTab[];
  activeTab: string;
  onSelectTab: (key: string) => void;
  onRefresh: () => void;
  onSignOut: () => void;
  children: ReactNode;
};

export default function AdminLayout({ email, tabs, activeTab, onSelectTab, onRefresh, onSignOut, children }: Props) {
  return (
    <View style={{ flex: 1, backgroundColor: COLORS.bg }}>
      <View style={{ paddingTop: 48, paddingHorizontal: 16, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: COLORS.text, fontFamily: FONT_DISPLAY_BOLD, fontSize: 20 }}>CasaRentPay admin</Text>
          <Text numberOfLines={1} style={{ color: COLORS.textSecondary, fontFamily: FONT_BODY, fontSize: 13 }}>{email || 'Signed in'}</Text>
        </View>
        <TouchableOpacity onPress={onRefresh}>
          <Text style={{ color: COLORS.textSecondary, fontSize: 15, fontFamily: FONT_BODY }}>Refresh</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onSignOut}>
          <Text style={{ color: COLORS.textSecondary, fontSize: 15, fontFamily: FONT_BODY }}>Sign out</Text>
        </TouchableOpacity>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingBottom: 12 }}>
        {tabs.map(tab => {
          const active = tab.key === activeTab;
          return (
            <TouchableOpacity
              key={tab.key}
              onPress={() => onSelectTab(tab.key)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: active ? COLORS.emerald : COLORS.border, backgroundColor: active ? 'rgba(52,211,153,0.14)' : COLORS.surface }}
            >
              <Text style={{ color: active ? COLORS.emerald : COLORS.text, fontFamily: FONT_DISPLAY, fontSize: 14 }}>{tab.label}</Text>
              {tab.count !== undefined ? (
                <View style={{ minWidth: 22, alignItems: 'center', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999, backgroundColor: tab.count > 0 ? COLORS.amber : COLORS.surface3 }}>
                  <Text style={{ color: tab.count > 0 ? '#1F1600' : COLORS.textSecondary, fontFamily: FONT_DISPLAY, fontSize: 12 }}>{tab.count}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          );
        })}
      </View>
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}
