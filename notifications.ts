import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Alert, Platform } from 'react-native';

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

// 2. Schedules all rent reminders based on due date
export async function scheduleRentReminders(rentAmount: number, dueDate: Date, tenantName: string) {
  await Notifications.cancelAllScheduledNotificationsAsync();

  const reminders = [
    { days: -7, title: 'Rent Reminder', body: `Hi ${tenantName}, your rent of GHS ${rentAmount} is due in 7 days` },
    { days: -3, title: 'Rent Reminder', body: `Hi ${tenantName}, your rent of GHS ${rentAmount} is due in 3 days` },
    { days: -2, title: 'Rent Reminder', body: `Hi ${tenantName}, your rent of GHS ${rentAmount} is due in 2 days` },
    { days: -1, title: 'Rent Due Tomorrow', body: `Hi ${tenantName}, your rent of GHS ${rentAmount} is due tomorrow` },
    { days: 0, title: 'Rent Due Today', body: `Hi ${tenantName}, your rent of GHS ${rentAmount} is due today` },
    { days: 2, title: 'Rent Overdue', body: `Hi ${tenantName}, your rent of GHS ${rentAmount} is 2 days overdue` },
    { days: 4, title: 'Rent Overdue', body: `Hi ${tenantName}, your rent of GHS ${rentAmount} is 4 days overdue` },
  ];

  for (const reminder of reminders) {
    const triggerDate = new Date(dueDate);
    triggerDate.setDate(dueDate.getDate() + reminder.days);
    triggerDate.setHours(9, 0, 0, 0);

    if (triggerDate > new Date()) {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: reminder.title,
          body: reminder.body,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: triggerDate,
        },
      });
    }
  }
}

// 3. Clears every scheduled rent reminder (used when the account is deleted)
export async function cancelRentReminders() {
  await Notifications.cancelAllScheduledNotificationsAsync();
}
