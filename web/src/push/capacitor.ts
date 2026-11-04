import { registerPlugin } from '@capacitor/core';
import type { FirebaseStatusPlugin, NativePushPlugin } from './plugin';

/** The real plugin in the Android app; never touched by the PWA build at runtime. */
export const nativePushPlugin = (): NativePushPlugin => registerPlugin<NativePushPlugin>('PushNotifications');

/** The app's Firebase configuration check, registered in MainActivity. */
export const firebaseStatusPlugin = (): FirebaseStatusPlugin => registerPlugin<FirebaseStatusPlugin>('SambandhFirebase');
