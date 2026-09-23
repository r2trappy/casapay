import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Alert, Platform } from 'react-native';
import type { PlannedReminder } from './rentReminders';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// 1. Asks for permission
export async function registerForPushNotifications() {
  if (!Device.isDevice) {
    Alert.alert('Error', 'Notifications only work on a real phone');
    return;
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    Alert.alert('Notifications Disabled', 'Enable notifications so CasaRentPay can remind you about rent');
    return;
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: Notifications.AndroidImportance.MAX,
    });
  }
}

// 2. Replaces every scheduled rent reminder with the given plan (see
// rentReminders.ts for how the plan is built)
export async function scheduleRentReminders(reminders: PlannedReminder[]) {
  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const reminder of reminders) {
    await Notifications.scheduleNotificationAsync({
      content: { title: reminder.title, body: reminder.body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: reminder.date },
    });
  }
}

// 3. Clears every scheduled rent reminder (used when the account is deleted)
export async function cancelRentReminders() {
  await Notifications.cancelAllScheduledNotificationsAsync();
}
