import { registerPlugin } from '@capacitor/core';
import type { NativePushPlugin } from './plugin';

/** The real plugin in the Android app; never touched by the PWA build at runtime. */
export const nativePushPlugin = (): NativePushPlugin => registerPlugin<NativePushPlugin>('PushNotifications');
