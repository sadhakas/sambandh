import { describe, expect, it, vi } from 'vitest';
import { BackButton, appBackButton, fakeBackButton } from '@/back';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: () => Promise.resolve({ remove: () => Promise.resolve() }),
    minimizeApp: () => Promise.resolve(),
  },
}));

const settle = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const plugin = fakeBackButton();
  const history = { back: vi.fn() };
  const stop = new BackButton(plugin).start(history);
  return { plugin, history, stop };
}

describe('Android’s back gesture in the app', () => {
  it('goes back through the app’s own screens', async () => {
    const { plugin, history } = setup();
    await settle();
    plugin.press(true);
    expect(history.back).toHaveBeenCalledTimes(1);
    expect(plugin.minimized).toBe(0);
  });

  it('leaves the app from the first screen, to the background as Android does', async () => {
    const { plugin, history } = setup();
    await settle();
    plugin.press(false);
    expect(plugin.minimized).toBe(1);
    expect(history.back).not.toHaveBeenCalled();
  });

  it('stops handling the gesture when stopped', async () => {
    const { plugin, history, stop } = setup();
    await settle();
    expect(plugin.listeners).toBe(1);
    stop();
    await settle();
    expect(plugin.listeners).toBe(0);
    plugin.press(false);
    expect(plugin.minimized).toBe(0);
    expect(history.back).not.toHaveBeenCalled();
  });

  it('is handled only in the Android app; the browser handles its own', () => {
    expect(appBackButton(false)).toBeNull();
    expect(appBackButton(true)).toBeInstanceOf(BackButton);
  });
});
