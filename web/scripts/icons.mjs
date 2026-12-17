// Renders the app icons in public/icons, and the Android launcher icons and splash, from the SVG sources,
// with the project's Playwright Chromium.
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const dir = new URL('../public/icons/', import.meta.url);
const jobs = [
  ['icon.svg', 192, 'icon-192.png'],
  ['icon.svg', 512, 'icon-512.png'],
  ['maskable.svg', 512, 'maskable-512.png'],
  ['maskable.svg', 180, 'apple-touch-icon.png'],
];

const res = new URL('../../android/app/src/main/res/', import.meta.url);
const GROUND = '#171d4b';
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const SPLASHES = {
  'drawable': [480, 320],
  'drawable-land-mdpi': [480, 320], 'drawable-land-hdpi': [800, 480], 'drawable-land-xhdpi': [1280, 720],
  'drawable-land-xxhdpi': [1600, 960], 'drawable-land-xxxhdpi': [1920, 1280],
  'drawable-port-mdpi': [320, 480], 'drawable-port-hdpi': [480, 800], 'drawable-port-xhdpi': [720, 1280],
  'drawable-port-xxhdpi': [960, 1600], 'drawable-port-xxxhdpi': [1280, 1920],
};

const browser = await chromium.launch();
const shot = async (html, width, height, target) => {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${html}`);
  await page.screenshot({ path: target.pathname, omitBackground: true });
  await page.close();
};
const sized = (svg, size, extra = '') => svg.replace('<svg ', `<svg width="${size}" height="${size}" style="${extra}" `);

// The Android launcher (adaptive foreground on the indigo ground, plus the square and round fallbacks) and the splash.
const tile = await readFile(new URL('icon.svg', dir), 'utf8');
const full = await readFile(new URL('maskable.svg', dir), 'utf8');
const rings = full.replace(/\s*<rect[^>]*\/>/, '');
for (const [name, scale] of Object.entries(DENSITIES)) {
  const out = new URL(`mipmap-${name}/`, res);
  await shot(sized(rings, 108 * scale), 108 * scale, 108 * scale, new URL('ic_launcher_foreground.png', out));
  await shot(sized(tile, 48 * scale), 48 * scale, 48 * scale, new URL('ic_launcher.png', out));
  await shot(sized(full, 48 * scale, 'border-radius:50%'), 48 * scale, 48 * scale, new URL('ic_launcher_round.png', out));
}
for (const [folder, [width, height]] of Object.entries(SPLASHES)) {
  const mark = Math.round(Math.min(width, height) * 0.62);
  const html = `<div style="width:${width}px;height:${height}px;background:${GROUND};display:grid;place-items:center">${sized(rings, mark)}</div>`;
  await shot(html, width, height, new URL(`${folder}/splash.png`, res));
}

for (const [source, size, target] of jobs) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const svg = await readFile(new URL(source, dir), 'utf8');
  await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: new URL(target, dir).pathname, omitBackground: true });
  await page.close();
}
await browser.close();
