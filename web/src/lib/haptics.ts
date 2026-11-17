/** A short tick on devices that can vibrate; silently nothing elsewhere. */
export function tick(): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(8);
  } catch {
    // Vibration is a nicety; a browser that refuses it is not an error.
  }
}
