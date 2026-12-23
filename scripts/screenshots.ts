/**
 * Takes the pictures in docs/ and the social card from a running dev server.
 *   npm run dev, then npm run shots
 * Uses the Microsoft Edge that is already installed instead of downloading a browser.
 */
import { chromium } from 'playwright-core';

const URL_BASE = process.env.SHOTS_URL ?? 'http://localhost:5303/';
const NOON = 12.5 * 60;
const NIGHT = 23 * 60;

interface Shot {
  path: string;
  width: number;
  height: number;
  minutes: number;
  /** Added just before the picture. */
  css?: string;
  unplug?: RegExp[];
}

const SHOTS: Shot[] = [
  { path: 'docs/day.png', width: 1440, height: 900, minutes: 15 * 60 },
  { path: 'docs/night.png', width: 1440, height: 900, minutes: NIGHT },
  { path: 'docs/unplugged.png', width: 1440, height: 900, minutes: NOON, unplug: [/Bikes: Valenbisi/, /^Traffic/] },
  { path: 'docs/mobile.png', width: 390, height: 844, minutes: NOON },
  {
    path: 'public/og.jpg',
    width: 1200,
    height: 630,
    minutes: 15 * 60,
    css: '.corner, .panel, .tools, .credits { display: none !important } .headline { zoom: 1.25 }',
  },
];

const only = process.argv[2];
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const { path, width, height, minutes, css, unplug = [] } of SHOTS) {
  if (only && !path.includes(only)) continue;
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${URL_BASE}?notour`);
  await page.waitForSelector('[data-ready=true]');
  await page.locator('.track input').fill(String(minutes));
  await page.waitForTimeout(3_500);
  for (const name of unplug) await page.getByRole('switch', { name }).click();
  if (unplug.length) await page.waitForTimeout(3_500);
  if (css) await page.addStyleTag({ content: css });
  await page.screenshot(path.endsWith('.jpg') ? { path, type: 'jpeg', quality: 86 } : { path });
  await page.close();
  console.log(path);
}
await browser.close();
