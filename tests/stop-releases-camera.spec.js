// Drives the real Start camera / I'm in position / Stop flow of Colour Finder
// against a fake camera, and checks that Stop releases the camera and leaves
// the stage clean for the next attempt.
//
// Set COLOUR_FINDER_HTML to an absolute path to test another copy of the page.
const path = require('path');
const { test, expect } = require('@playwright/test');

const PAGE_URL = 'file://' + (process.env.COLOUR_FINDER_HTML || path.resolve(__dirname, '../colour-finder/index.html'));

// 3-2-1 countdown at 800 ms a digit, then 2100 ms per colour.
const COUNTDOWN_MS = 2400;
const HOLD_MS = 2100;

let pageErrors;

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.addInitScript(() => {
    window.__tracks = [];
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    setInterval(() => {
      // A colour the app's skin rule accepts, plus a small changing patch so
      // the captured stream keeps producing frames.
      ctx.fillStyle = 'rgb(180,130,100)';
      ctx.fillRect(0, 0, 640, 480);
      ctx.fillStyle = 'rgb(' + (Date.now() % 50) + ',0,0)';
      ctx.fillRect(0, 0, 4, 4);
    }, 50);
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = canvas.captureStream(20);
      stream.getTracks().forEach((track) => window.__tracks.push(track));
      return stream;
    };
    Element.prototype.requestFullscreen = function () {
      return Promise.resolve();
    };
  });
  await page.goto(PAGE_URL);
});

test.afterEach(() => {
  expect(pageErrors, 'uncaught errors on the page').toEqual([]);
});

const trackStates = (page) => page.evaluate(() => window.__tracks.map((track) => track.readyState));

async function startCamera(page) {
  await page.click('#startBtn');
  await expect(page.locator('#stage')).toBeVisible();
}

async function stop(page) {
  await page.click('#abortBtn');
  await expect(page.locator('#introView')).toBeVisible();
}

test('Stop during the countdown releases the camera and hides the countdown', async ({ page }) => {
  await startCamera(page);
  await page.click('#readyBtn');
  await page.waitForTimeout(1000);
  await stop(page);

  const afterStop = await trackStates(page);
  expect(afterStop).toHaveLength(1);
  expect.soft(afterStop, 'camera tracks after Stop').toEqual(['ended']);
  await expect.soft(page.locator('#countdown'), 'countdown after Stop').toHaveClass(/(^|\s)hidden(\s|$)/);
  expect.soft(await page.evaluate(() => document.getElementById('video').srcObject), 'video.srcObject after Stop').toBeNull();

  await startCamera(page);
  await expect.soft(page.locator('#countdown'), 'countdown on the restarted stage').not.toBeVisible();
  const afterRestart = await trackStates(page);
  expect.soft(afterRestart.filter((state) => state === 'live'), 'live camera tracks after restart').toHaveLength(1);
  expect.soft(afterRestart, 'camera tracks after restart').toEqual(['ended', 'live']);
});

test('Stop mid-run releases the camera and resets the progress bar', async ({ page }) => {
  await startCamera(page);
  await page.click('#readyBtn');
  await page.waitForTimeout(COUNTDOWN_MS + HOLD_MS * 2 + 400);
  expect(await page.evaluate(() => document.getElementById('progressInner').style.width), 'progress before Stop').not.toBe('0%');
  await stop(page);

  expect.soft(await trackStates(page), 'camera tracks after Stop').toEqual(['ended']);

  await startCamera(page);
  expect.soft(await page.evaluate(() => document.getElementById('progressInner').style.width), 'progress bar on the restarted stage').toBe('0%');
  await expect.soft(page.locator('#countdown'), 'countdown on the restarted stage').not.toBeVisible();
  const afterRestart = await trackStates(page);
  expect.soft(afterRestart.filter((state) => state === 'live'), 'live camera tracks after restart').toHaveLength(1);
});

test('a double click on Start camera leaves one live stream', async ({ page }) => {
  await page.evaluate(() => {
    document.getElementById('startBtn').click();
    document.getElementById('startBtn').click();
  });
  await expect(page.locator('#stage')).toBeVisible();
  await expect.poll(async () => (await trackStates(page)).length).toBe(2);
  await expect.poll(() => trackStates(page), 'camera tracks after a double click').toEqual(['ended', 'live']);
  expect(await page.evaluate(() => {
    const video = document.getElementById('video');
    return video.srcObject.getTracks()[0] === window.__tracks[1];
  }), 'the video shows the stream that is still live').toBe(true);
});

test('a full run after Stop and restart reaches the results view', async ({ page }) => {
  // Same state the mid-run case leaves behind: stopped part-way, camera restarted.
  await startCamera(page);
  await page.click('#readyBtn');
  await page.waitForTimeout(COUNTDOWN_MS + HOLD_MS * 2 + 400);
  await stop(page);
  await startCamera(page);

  await page.click('#readyBtn');
  await expect.poll(() => page.evaluate(() => document.getElementById('video').videoWidth), 'video width during the run').toBe(640);
  await page.waitForTimeout(COUNTDOWN_MS + HOLD_MS * 3);
  expect(await page.evaluate(() => document.getElementById('video').videoWidth), 'video width mid-run').toBe(640);

  await expect(page.locator('#resultsView')).toBeVisible({ timeout: 60000 });
  const verdict = (await page.locator('#verdict').textContent()).trim();
  expect(verdict, 'verdict text').not.toBe('');
  expect(verdict, 'verdict text').not.toBe('—');
});
