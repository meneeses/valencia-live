/**
 * Takes the pictures in docs/ and the social card from a running dev server.
 *   npm run dev, then npm run shots, or npm run shots -- night for some of them
 * Uses the Microsoft Edge that is already installed instead of downloading a browser.
 */
import { chromium, type Page } from 'playwright-core';

const URL_BASE = process.env.SHOTS_URL ?? 'http://localhost:5303/';

interface Shot {
  path: string;
  width: number;
  height: number;
  /** Time of day for the light, in minutes. */
  minutes: number;
  view?: { x: number; z: number; distance: number; from: number; pitch: number };
  /** Added just before the picture. */
  css?: string;
  unplug?: RegExp[];
  /** Opens the panel with the sources. */
  panel?: boolean;
  /** Travels with the first live train that is between two stations. */
  follow?: boolean;
  /** Looks for this and opens the first answer. */
  search?: string;
  /** Opens this line. */
  line?: string;
  /** Plans a trip between these two. */
  trip?: [string, string];
  /** Opens the falles in the panel about the city. */
  terreta?: boolean;
}

const LAPTOP = { width: 1440, height: 810 };
const SHOTS: Shot[] = [
  { path: 'docs/day.png', ...LAPTOP, minutes: 15 * 60 },
  { path: 'docs/dusk.png', ...LAPTOP, minutes: 17 * 60 + 42, view: { x: 100, z: 200, distance: 2_300, from: 140, pitch: 24 } },
  { path: 'docs/night.png', ...LAPTOP, minutes: 23 * 60, view: { x: -100, z: -100, distance: 3_400, from: 245, pitch: 26 } },
  { path: 'docs/region.png', ...LAPTOP, minutes: 12 * 60, view: { x: -1_000, z: -3_000, distance: 26_000, from: 140, pitch: 42 } },
  { path: 'docs/sagunto.png', ...LAPTOP, minutes: 11 * 60, view: { x: 7_560, z: -23_230, distance: 900, from: 118, pitch: 20 } },
  { path: 'docs/south.png', ...LAPTOP, minutes: 11 * 60, view: { x: -3_000, z: 8_300, distance: 3_600, from: 320, pitch: 24 } },
  { path: 'docs/catarroja.png', ...LAPTOP, minutes: 11 * 60, view: { x: -2_650, z: 7_050, distance: 1_350, from: 35, pitch: 32 } },
  { path: 'docs/port.png', ...LAPTOP, minutes: 16 * 60, view: { x: 3_900, z: 3_700, distance: 900, from: 285, pitch: 20 } },
  { path: 'docs/train.png', ...LAPTOP, minutes: 13 * 60, follow: true },
  { path: 'docs/search.png', ...LAPTOP, minutes: 11 * 60, search: 'estació del nord' },
  { path: 'docs/line.png', ...LAPTOP, minutes: 11 * 60, line: 'bus-95' },
  { path: 'docs/trip.png', ...LAPTOP, minutes: 11 * 60, trip: ['estació del nord', 'malvarrosa'] },
  { path: 'docs/terreta.png', ...LAPTOP, minutes: 11 * 60, terreta: true },
  { path: 'docs/unplugged.png', ...LAPTOP, minutes: 12.5 * 60, panel: true, unplug: [/Renfe live map/, /Renfe open feed/, /Valenbisi/] },
  { path: 'docs/mobile-trip.png', width: 390, height: 844, minutes: 11 * 60, trip: ['estació del nord', 'malvarrosa'] },
  { path: 'docs/mobile.png', width: 390, height: 844, minutes: 12.5 * 60 },
  {
    path: 'public/og.jpg',
    width: 1200,
    height: 630,
    minutes: 15 * 60,
    css: '.panel, .tools, .map-tools, .credits { display: none !important } .headline { zoom: 1.25 }',
  },
];

/** What the dev server leaves on `window` for tools like this one. */
type Hook = Window & { scene: { rig: { view: Shot['view'] } } };

async function followTrain(page: Page): Promise<void> {
  await page.waitForTimeout(20_000);
  await page.evaluate(async () => {
    const at = (path: string) => import(/* @vite-ignore */ path);
    const [{ city, loadNetwork }, { distanceAt }, { pointOn }] = [await at('/src/app.ts'), await at('/src/domain/transit.ts'), await at('/src/domain/track.ts')];
    const network = await loadNetwork();
    for (const { motion } of city.feeds.trains.state.reading?.data ?? []) {
      const track = motion.kind === 'fix' && motion.speed > 3 && network.tracks[motion.track?.id];
      const distance = track && distanceAt(motion, Date.now());
      if (!distance) continue;
      const { x, z } = pointOn(track, distance);
      (window as unknown as Hook).scene.rig.view = { x, z, distance: 420, from: 160, pitch: 40 };
      return;
    }
  });
  await page.waitForTimeout(3_000);
  const { width, height } = page.viewportSize()!;
  // The train has moved on since its last known position: look for it from the middle outwards.
  for (let radius = 0; radius < 260; radius += 18) {
    for (let turn = 0; turn < 6.28; turn += 0.4) {
      const [x, y] = [width / 2 + Math.cos(turn) * radius, height / 2 + Math.sin(turn) * radius];
      await page.mouse.move(x, y);
      await page.waitForTimeout(20);
      if ((await page.locator('canvas').evaluate((canvas) => canvas.style.cursor)) !== 'pointer') continue;
      await page.mouse.click(x, y);
      const button = page.locator('.card .wide').first();
      if (await button.isVisible().catch(() => false)) {
        await button.click();
        await page.waitForTimeout(3_000);
        return;
      }
    }
  }
}

const only = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const { path, width, height, minutes, view, css, unplug = [], panel, follow, search, line, trip, terreta } of SHOTS) {
  if (only.length && !only.some((name) => path.includes(name))) continue;
  const page = await browser.newPage({ viewport: { width, height }, locale: 'en-GB' });
  await page.goto(`${URL_BASE}?notour`);
  await page.waitForSelector('[data-ready=true]');
  await page.locator('.map-tools button').nth(1).click();
  await page.locator('.track input').fill(String(minutes));
  await page.locator('.city .quiet').click();
  if (panel) {
    await page.locator('.menu-button').click();
    await page.locator('.menu li button').nth(5).click();
  }
  if (view) await page.evaluate((next) => void ((window as unknown as Hook).scene.rig.view = next), view);
  await page.waitForTimeout(8_000);
  if (follow) await followTrain(page);
  if (search) {
    await page.getByRole('combobox').fill(search);
    await page.waitForTimeout(1_500);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(7_000);
  }
  if (line) {
    await page.getByRole('combobox').fill(line.replace('-', ' '));
    await page.waitForTimeout(1_500);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(7_000);
  }
  if (trip) {
    await page.getByRole('combobox').fill(trip[1]);
    await page.waitForTimeout(1_500);
    await page.keyboard.press('Enter');
    await page.locator('.trip input').first().fill(trip[0]);
    await page.waitForTimeout(1_500);
    await page.keyboard.press('Enter');
    await page.locator('.journeys button').first().click();
    await page.waitForTimeout(6_000);
  }
  if (terreta) {
    await page.locator('.ways-in button').nth(4).click();
    await page.locator('.terreta .chips button').first().click();
    await page.waitForTimeout(4_000);
    await page.locator('.terreta .spots button').nth(1).click();
    await page.waitForTimeout(4_000);
  }
  for (const name of unplug) await page.getByRole('switch', { name }).first().click();
  if (unplug.length) await page.waitForTimeout(12_000);
  if (css) await page.addStyleTag({ content: css });
  await page.screenshot(path.endsWith('.jpg') ? { path, type: 'jpeg', quality: 86 } : { path });
  await page.close();
  console.log(path);
}
await browser.close();
