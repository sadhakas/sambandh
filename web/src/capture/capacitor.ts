import { registerPlugin } from '@capacitor/core';
import type { QuickCapturePlugin } from './plugin';

/** The real plugin in the Android app; never touched by the PWA build at runtime. */
export const quickCapturePlugin = (): QuickCapturePlugin => registerPlugin<QuickCapturePlugin>('SambandhCapture');
