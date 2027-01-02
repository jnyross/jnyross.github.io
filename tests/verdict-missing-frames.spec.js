// Regression test: frames the page cannot read (too little skin found, e.g. the
// darkest screens in a dim room) must not be scored as zero and flip the verdict.
// Drives the page's own globals (STAGES, captures, results, finish) with synthetic
// flat-colour frames, so no camera is needed.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const PAGE_URL = 'file://' + (process.env.COLOUR_FINDER_HTML || path.resolve(__dirname, '../colour-finder/index.html'));

const DEEP = ['chocolate', 'burgundy', 'black', 'navy'];
const COOL = ['white', 'silver', 'burgundy', 'fuchsia', 'royal'];

let pageErrors;

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err && err.stack ? err.stack : err)));
  await page.goto(PAGE_URL);
});

test.afterEach(async () => {
  expect(pageErrors, 'the page must not throw').toEqual([]);
});

// Fills captures with one flat-colour 640x480 frame per stage, then runs finish().
async function runWith(page, unreadable) {
  return page.evaluate((unreadableIds) => {
    function frame(rgb) {
      var c = document.createElement('canvas');
      c.width = 640; c.height = 480;
      var x = c.getContext('2d');
      x.fillStyle = 'rgb(' + rgb.join(',') + ')';
      x.fillRect(0, 0, 640, 480);
      return c;
    }
    var BASE = [110, 80, 60], MED = [110, 85, 68], BAD = [110, 95, 85], UNREADABLE = [8, 8, 8];
    var map = {
      grey: BASE, grey2: BASE, ivory: BASE, gold: BASE, orange: BASE, coral: BASE,
      chocolate: BASE, burgundy: BASE, black: BASE, navy: BASE,
      fuchsia: MED, royal: MED,
      white: BAD, silver: BAD, rust: BAD, olive: BAD, dusty: BAD
    };
    unreadableIds.forEach(function (id) { map[id] = UNREADABLE; });
    captures = {};
    STAGES.forEach(function (s) {
      if (!map[s.id]) throw new Error('no fixture colour for stage ' + s.id);
      captures[s.id] = { canvas: frame(map[s.id]), dataUrl: 'data:,' };
    });
    finish();
    return {
      season: results.season,
      confidence: results.confidence,
      warmth: results.warmth,
      softness: results.softness,
      valueGap: results.valueGap
    };
  }, unreadable);
}

test('control: every frame readable gives True Spring and no frame warning', async ({ page }) => {
  const r = await runWith(page, []);
  expect.soft(r.season).toBe('True Spring');
  expect.soft(Math.round(r.valueGap)).toBe(-13);
  await expect.soft(page.locator('#frameWarn')).toBeHidden();
});

test('deep frames unreadable: same season, depth unknown, warning names the frames', async ({ page }) => {
  const r = await runWith(page, DEEP);
  expect.soft(r.season).toBe('True Spring');
  expect.soft(r.valueGap).toBeNull();
  expect.soft(r.confidence).not.toBe('Good');
  expect.soft(r.confidence).not.toMatch(/^Moderate/);
  expect.soft(r.confidence).toMatch(/unreadable/i);
  const warn = page.locator('#frameWarn');
  await expect.soft(warn).toBeVisible();
  for (const name of ['Chocolate', 'Burgundy', 'Black', 'Navy']) {
    await expect.soft(warn).toContainText(name);
  }
  await expect.soft(page.locator('#resultsView')).toContainText(/depth[^.]*could not be measured/i);
});

test('cool frames unreadable: warmth unknown, no season claimed, no points margin', async ({ page }) => {
  const r = await runWith(page, COOL);
  expect.soft(r.warmth).toBeNull();
  await expect.soft(page.locator('#verdict')).not.toContainText(/Spring|Summer|Autumn|Winter/);
  await expect.soft(page.locator('#axisSummary')).not.toContainText(/beat cool by/);
  await expect.soft(page.locator('#axisSummary')).not.toContainText(/beat warm by/);
  expect.soft(r.confidence).not.toBe('Good');
  expect.soft(r.confidence).not.toMatch(/^Moderate/);
  const warn = page.locator('#frameWarn');
  await expect.soft(warn).toBeVisible();
  for (const name of ['Pure white', 'Silver', 'Burgundy', 'Fuchsia', 'Royal blue']) {
    await expect.soft(warn).toContainText(name);
  }
});

test('summary download lists unreadable colours and prints no null or NaN', async ({ page }) => {
  await runWith(page, DEEP);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.click('#summaryBtn')
  ]);
  const text = fs.readFileSync(await download.path(), 'utf8');
  const chocolateLines = text.split('\n').filter((line) => line.includes('Chocolate'));
  expect.soft(chocolateLines.some((line) => /unreadable/i.test(line)),
    'a line naming Chocolate says it was unreadable; Chocolate lines: ' + JSON.stringify(chocolateLines)).toBe(true);
  for (const name of ['Burgundy', 'Black', 'Navy']) {
    expect.soft(text.split('\n').some((line) => line.includes(name) && /unreadable/i.test(line)),
      name + ' is listed as unreadable').toBe(true);
  }
  expect.soft(text).not.toContain('null');
  expect.soft(text).not.toContain('NaN');
});
