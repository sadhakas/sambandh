import { registerPlugin } from '@capacitor/core';
import type { LocalNotifyPlugin } from './plugin';

/** The real plugin in the Android app; never touched by the PWA build at runtime. */
export const localNotifyPlugin = (): LocalNotifyPlugin => registerPlugin<LocalNotifyPlugin>('LocalNotifications');
