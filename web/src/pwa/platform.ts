/** The parts of `navigator` and `window` that tell the platform apart (§0.2). */
export interface PlatformEnv {
  navigator: { userAgent: string; platform: string; maxTouchPoints: number; standalone?: boolean };
  matchMedia?: (query: string) => { matches: boolean };
}

export const browserPlatform = (): PlatformEnv => ({
  navigator: navigator as PlatformEnv['navigator'],
  matchMedia: (q) => window.matchMedia(q),
});

/** iPhone, iPod or iPad (an iPad asks for desktop pages and calls itself a Mac with touch). */
export function isIos(env: PlatformEnv): boolean {
  const nav = env.navigator;
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

/** Running as the installed app (Home Screen or app window), not in a browser tab. */
export function isStandalone(env: PlatformEnv): boolean {
  return env.navigator.standalone === true || env.matchMedia?.('(display-mode: standalone)').matches === true;
}
