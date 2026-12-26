// Use synthetic pixels and the page's own scoring and results code. No camera.
const path = require('path');
const { test, expect } = require('@playwright/test');

const PAGE_URL = 'file://' + (process.env.COLOUR_FINDER_HTML || path.resolve(__dirname, '../colour-finder/index.html'));

test.beforeEach(async ({ page }) => {
  await page.goto(PAGE_URL);
});

test('frame and zone statistics match a full numeric sort at the sample cutoffs', async ({ page }) => {
  const cases = await page.evaluate(() => {
    const frame = document.createElement('canvas');
    frame.width = 320;
    frame.height = 240;

    // Supply the pixels after resizing so interpolation cannot move a cutoff.
    const image = new ImageData(180, 357);
    CanvasRenderingContext2D.prototype.getImageData = () => image;
    const sorted = values => values.slice().sort((a, b) => a - b);
    function middle(values) {
      const a = sorted(values);
      return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
    }

    function sample(n, peri, left, right, split = false) {
      image.data.fill(0);
      const reds = [], greens = [], blues = [], ys = [];
      function fill(x, y, count, offset) {
        const zone = [];
        for (let i = 0; i < count; i++) {
          const [r, g, b] = split ? (i % 2 ? [56, 0, 0] : [234, 217, 180])
            : [130 + offset + i % 23, 80 + i % 13, 60 + i % 19];
          image.data.set([r, g, b, 255], 4 * (y * image.width + x + i));
          reds.push(r);
          greens.push(g);
          blues.push(b);
          const value = 0.299 * r + 0.587 * g + 0.114 * b;
          ys.push(value);
          zone.push(value);
        }
        return count >= 30 ? middle(zone) : null;
      }
      fill(0, 0, n - peri - left - right, 0);
      const periY = fill(55, 150, peri, 3);
      const cheeks = [fill(20, 200, left, 6), fill(115, 200, right, 10)].filter(v => v !== null);
      const cheekY = cheeks.length ? middle(cheeks) : null;
      const a = sorted(ys);
      const r = middle(reds), g = middle(greens), b = middle(blues);
      const expected = n < 500 ? null : {
        n, Y: middle(ys),
        iqr: a[Math.floor(n * 0.75)] - a[Math.floor(n * 0.25)],
        rg: r - g, rb: r - b, ...rgb2lab(r, g, b),
        periY, cheekY, shadow: periY === null || cheekY === null ? null : cheekY - periY
      };
      return { actual: skinStats(frame), expected };
    }
    return [
      sample(499, 30, 30, 30), sample(500, 29, 29, 29),
      sample(501, 30, 29, 31), sample(502, 31, 30, 29), sample(503, 30, 31, 30),
      sample(504, 0, 0, 0, true) // Middle ranks fall on opposite sides of a gap.
    ];
  });
  for (const { actual, expected } of cases) {
    if (expected === null) expect(actual).toBeNull();
    else expect(actual).toMatchObject(expected);
  }
});

test('a batch scores each frame independently, including unreadable and resized frames', async ({ page }) => {
  const { actual, expected } = await page.evaluate(() => {
    const expected = {};
    for (const [i, stage] of STAGES.entries()) {
      const frame = document.createElement('canvas');
      frame.width = i % 3 ? 160 : 64;
      frame.height = 120;
      const ctx = frame.getContext('2d');
      if (stage.id !== 'rust') {
        const gradient = ctx.createLinearGradient(0, 0, 0, frame.height);
        gradient.addColorStop(0, 'rgb(' + (140 + i) + ',95,70)');
        gradient.addColorStop(1, 'rgb(220,162,127)');
        ctx.fillStyle = i === 0 ? 'rgb(140,95,70)' : gradient;
        ctx.fillRect(0, 0, i % 3 === 2 ? frame.width / 2 : frame.width, frame.height);
      }
      captures[stage.id] = { canvas: frame, dataUrl: frame.toDataURL() };
      expected[stage.id] = skinStats(frame);
    }
    finish();
    return { actual: results.stats, expected };
  });
  expect(actual).toEqual(expected);
  expect(actual.rust).toBeNull();
  // A single colour can occur more than 65,535 times in a portrait crop.
  expect(actual.grey.n).toBeGreaterThan(65535);
  expect(actual.grey).toMatchObject({ rg: 45, rb: 70, iqr: 0 });
  await expect(page.locator('#resultsView')).toBeVisible();
  await expect(page.locator('#photoGrid img')).toHaveCount(17);
});

test('an unreadable baseline asks for a retake', async ({ page }) => {
  const warning = await page.evaluate(() => {
    let message;
    window.alert = text => { message = text; };
    captures.grey = { canvas: document.createElement('canvas'), dataUrl: 'data:,' };
    finish();
    return message;
  });
  expect(warning).toMatch(/retake/i);
  await expect(page.locator('#resultsView')).toBeHidden();
  await expect(page.locator('#readyBtn')).toBeVisible();
});
