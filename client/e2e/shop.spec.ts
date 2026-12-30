import { expect, test, type Page } from '@playwright/test';
import JsBarcode from 'jsbarcode';
import { mockApi, mockSession, type Answers } from './mock-api';

test.use({ storageState: async ({ baseURL }, provide) => provide(mockSession(baseURL!)) });

const PACK = '4006381333931';
const order = (n: number) => ({
  id: `o${n}`,
  number: `O-10${n}`,
  ordered_on: '2026-01-05',
  status: n % 2 ? 'Accepted' : 'Ready',
  paid: n % 3 ? 'Paid' : 'Not paid',
  fulfilment: 'Delivery',
  address: 'St 271, Phnom Penh',
  total: 12.5 * n,
  customer_name: `Customer ${n}`,
  customer_phone: '012345678',
  lines: [{ name: 'Milo', quantity: n, price: 12.5, amount: 12.5 * n }],
});
const MONEY = {
  currency: 'USD',
  second_currency: 'KHR',
  fx_rate: 1 / 4100,
  own_rate: 1 / 4100,
  published: { KHR: 1 / 4078, THB: 0.03 },
};

const ANSWERS: Answers = {
  'GET /shop': {
    app: { id: 'shop-e2e', name: 'Test shop' },
    can_open_app: true,
    telegram_linked: false,
    tips: [],
    missing_photo_products: [],
    setup: {
      done: 5,
      total: 6,
      next: 'qr',
      steps: [
        { key: 'products', done: true },
        { key: 'qr', done: false },
      ],
    },
    figures: {
      shop: 'Test shop',
      currency: 'USD',
      today: { sales: 120.5, count: 7, profit: 31, share_known: 1, on_sales: true, by_method: {} },
      last_7_days: { sales: 700, profit: 200, complete: true, on_sales: true },
      owed_to_you: { total: 40, people: [{ name: 'Dara', owes: 40, phone: '012' }] },
      you_owe: { total: 15, suppliers: [{ name: 'Sok', owed: 15 }] },
      low_stock: [{ name: 'Milo', on_hand: 2 }],
      best_sellers: [{ name: 'Milo', amount: 300 }],
    },
  },
  'GET /shop/currency': MONEY,
  'GET /shop/orders': { orders: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(order) },
  'GET /shop/customers': {
    waiting: [],
    blocked: [],
    results: {
      days: 7,
      customers: 0,
      messages: 0,
      assistant_replies: 0,
      passed_on: 0,
      answered: 0,
      minutes_to_answer: null,
      orders: 0,
      order_value: 0,
      delivered: 0,
      paid_value: 0,
    },
  },
  'GET /shop/categories': {
    items: [{ id: 'c1', name: 'Drinks', photo: null, cover: null, products: 1 }],
    default: null,
    uncategorised: 0,
  },
  [`GET /shop/barcode/${PACK}`]: {
    found: true,
    barcode: PACK,
    product: { id: 'p1', name: 'Milo', price: 12.5, available: true },
  },
  'GET /shop/stock': {
    items: [{ id: 'p2', name: 'Handmade bag', price: 9, barcode: null, options: [], unit: 'each' }],
    total: 1,
    totals: {},
    pace_days: 7,
  },
  'PUT /shop/products/p2/barcode': ({ body }: { body: unknown }) => ({ id: 'p2', ...(body as object) }),
  'POST /shop/products': { product: { id: 'p9', name: 'New', price: 2.44 } },
};

/** A camera that shows a printed barcode. */
async function fakeCamera(page: Page, code: string) {
  const drawn: { encodings?: { data: string }[] } = {};
  JsBarcode(drawn, code, { format: 'EAN13', flat: true });
  const bits = (drawn.encodings ?? []).map((e) => e.data).join('');
  await page.addInitScript((bars: string) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const draw = canvas.getContext('2d')!;
    const paint = () => {
      draw.fillStyle = '#fff';
      draw.fillRect(0, 0, 640, 480);
      draw.fillStyle = '#000';
      [...bars].forEach((b, i) => {
        if (b === '1') draw.fillRect(130 + i * 4, 140, 4, 200);
      });
    };
    paint();
    setInterval(paint, 100);
    const devices = { getUserMedia: async () => canvas.captureStream(10), enumerateDevices: async () => [] };
    Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true });
  }, bits);
}

test.describe('Shop', () => {
  for (const [name, width, height] of [
    ['a wide screen', 1600, 600],
    ['a phone', 390, 844],
  ] as const) {
    test(`scrolls to its end on ${name}, with the box always in sight`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await mockApi(page, ANSWERS);
      await page.goto('/shop', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('button', { name: '1 USD = 4,100 KHR' })).toBeVisible();
      const last = page.getByText('Your storefront look', { exact: true });
      const box = page.getByPlaceholder('What happened? Sold, paid, stock in, barcode…');
      await expect(box).toBeInViewport({ ratio: 1 });
      await expect(last).not.toBeInViewport();
      await page.mouse.move(width / 2, height / 2);
      await expect(async () => {
        await page.mouse.wheel(0, 1500);
        await expect(last).toBeInViewport({ timeout: 300 });
      }).toPass({ timeout: 10_000 });
      await expect(box).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }

  test('adds a product priced in riel with a barcode made for it, then offers its label', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    const calls = await mockApi(page, ANSWERS);
    await page.goto('/shop', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Add product' }).click();
    const form = page.getByRole('dialog', { name: 'Add product' });
    await expect(form.getByRole('button', { name: 'Save', exact: true })).toBeInViewport({ ratio: 1 });
    await form.getByLabel('Product name').fill('New');
    await form.getByLabel('Sell price').fill('10000');
    await form.getByLabel('Currency').selectOption('KHR');
    await expect(form.getByText('Saved as')).toContainText('2.44');
    await form.getByRole('button', { name: 'No barcode? Make one to print' }).click();
    await form.getByLabel('How many now').fill('3');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    const labels = page.getByRole('dialog', { name: 'Print barcode labels' });
    await expect(labels.getByRole('button', { name: 'Print 3 labels' })).toBeVisible();
    await expect(labels.getByText(/10,000/)).toBeVisible();
    const sent = calls.find((c) => c.key === 'POST /shop/products')?.body as Record<string, unknown>;
    expect(sent).toMatchObject({ name: 'New', price: 10000, currency: 'KHR', initial_stock: 3 });
    expect(sent.barcode).toMatch(/^2\d{12}$/);
  });

  test('reads a barcode with the camera and says when the product is already there', async ({ page }) => {
    await fakeCamera(page, PACK);
    await mockApi(page, ANSWERS);
    await page.goto('/shop', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Add product' }).click();
    const form = page.getByRole('dialog', { name: 'Add product' });
    await form.getByRole('button', { name: 'Scan', exact: true }).click();
    await expect(form.getByLabel('Barcode or SKU')).toHaveValue(PACK, { timeout: 15_000 });
    await expect(form.getByText('Already in your shop: Milo')).toBeVisible();
    await expect(form.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  });

  test('takes a product photo with the camera, and again if it is not good', async ({ page }) => {
    await fakeCamera(page, PACK);
    let sent = '';
    await mockApi(page, {
      ...ANSWERS,
      'GET /shop': { ...(ANSWERS['GET /shop'] as object), missing_photo_products: [{ id: 'p1', name: 'Milo' }] },
    });
    await page.route('**/shop/products/p1/photo*', async (route) => {
      sent = route.request().postDataBuffer()?.toString('latin1') ?? '';
      await route.fulfill({ json: { saved: true } });
    });
    await page.goto('/shop', { waitUntil: 'domcontentloaded' });
    const camera = page.getByRole('dialog', { name: 'Take a photo' });

    await page.getByRole('button', { name: 'Add photo' }).click();
    await page.getByRole('menuitem', { name: 'Take a photo' }).click();
    await camera.getByRole('button', { name: 'Take', exact: true }).click();
    await camera.getByRole('button', { name: 'Take again' }).click();
    await camera.getByRole('button', { name: 'Take', exact: true }).click();
    await camera.getByRole('button', { name: 'Use this photo' }).click();
    await expect(page.getByText('Photo added to Milo')).toBeVisible();
    await expect(camera).toBeHidden();
    expect(sent).toContain('image/jpeg');

    await page.getByRole('button', { name: 'Add product' }).click();
    const form = page.getByRole('dialog', { name: 'Add product' });
    await form.getByRole('button', { name: 'Photo', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Take a photo' }).click();
    await camera.getByRole('button', { name: 'Take', exact: true }).click();
    await camera.getByRole('button', { name: 'Use this photo' }).click();
    await expect(form.getByRole('button', { name: 'Remove photo' })).toBeVisible();
    await form.getByLabel('Product name').fill('Tea');
    await expect(form.getByLabel('Product name')).toHaveValue('Tea');
  });

  test('still takes a photo from the device when the camera is not allowed', async ({ page }) => {
    await page.addInitScript(() => {
      const refuse = async () => Promise.reject(new DOMException('no', 'NotAllowedError'));
      const devices = { getUserMedia: refuse, enumerateDevices: async () => [] };
      Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true });
    });
    await mockApi(page, ANSWERS);
    await page.goto('/shop', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Add product' }).click();
    const form = page.getByRole('dialog', { name: 'Add product' });
    await form.getByRole('button', { name: 'Photo', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Take a photo' }).click();
    const camera = page.getByRole('dialog', { name: 'Take a photo' });
    await expect(camera.getByText('The camera is not available here.')).toBeVisible();
    const chooser = page.waitForEvent('filechooser');
    await camera.getByRole('button', { name: 'Choose a photo' }).click();
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    await (await chooser).setFiles({ name: 'milo.png', mimeType: 'image/png', buffer: png });
    await expect(camera).toBeHidden();
    await expect(form.getByRole('button', { name: 'Remove photo' })).toBeVisible();
  });

  test('gives a product without a barcode one when its label is printed', async ({ page }) => {
    await page.addInitScript(() => {
      window.print = () => undefined;
    });
    const calls = await mockApi(page, ANSWERS);
    await page.goto('/shop', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Print labels' }).click();
    const labels = page.getByRole('dialog', { name: 'Print barcode labels' });
    await labels.getByRole('button', { name: /Handmade bag/ }).click();
    await labels.getByRole('button', { name: 'Print 1 label' }).click();
    await expect
      .poll(() => calls.find((c) => c.key === 'PUT /shop/products/p2/barcode')?.body)
      .toEqual({ barcode: expect.stringMatching(/^2\d{12}$/) });
  });

  test('is a scanner for the counter on a phone, without signing in', async ({ page, context }) => {
    await context.clearCookies();
    await page.setViewportSize({ width: 390, height: 844 });
    await fakeCamera(page, PACK);
    // The computer's part: it adds what the phone sends and shows the sale back.
    let quantity = 0;
    let shown = -1;
    const sent: string[] = [];
    await page.route('**/api/shop-scanner/phone-key**', async (route) => {
      for (let n = 0; shown === quantity && n < 20; n += 1) await new Promise((done) => setTimeout(done, 100));
      shown = quantity;
      const lines = quantity ? [{ key: 'p1', name: 'Milo', quantity, amount: quantity * 1.5 }] : [];
      const sale = { lines, total: quantity * 1.5, currency: 'USD', paying: false };
      await route
        .fulfill({ json: { shop: 'Test shop', sale, after: String(quantity), counter: true } })
        .catch(() => undefined);
    });
    await page.route('**/api/shop-scanner/phone-key/*', async (route) => {
      const body = route.request().postDataJSON() as { id: string; code?: string; by?: number };
      sent.push(body.id);
      if (sent.length === 1) return route.abort(); // the first one gets lost on the way
      if (body.code && body.code !== PACK) return route.fulfill({ json: { found: false, added: false } });
      quantity += body.by ?? 1;
      const product = { name: 'Milo', price: 1.5, options: [] };
      return route.fulfill({ json: { found: true, added: true, key: 'p1', counter: true, product } });
    });
    await page.goto('/scan/phone-key', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Test shop' })).toBeVisible();
    await page.getByRole('button', { name: 'Start scanning' }).click();
    const sale = page.getByRole('list', { name: 'The sale' });
    await expect(sale.getByText('Milo')).toBeVisible({ timeout: 15_000 });
    expect(sent[1]).toBe(sent[0]);
    await page.waitForTimeout(1500); // still in front of the camera: not another one
    expect(quantity).toBe(1);
    await page.getByRole('button', { name: 'One more Milo' }).click();
    await expect(page.getByText('$3', { exact: true }).first()).toBeVisible();
    await page.getByLabel('Or type the barcode').fill('999');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('No product has the barcode 999.')).toBeVisible();
    await expect(page.getByText('2 items')).toBeInViewport({ ratio: 1 });
  });

  test('changes the exchange rate as people say it', async ({ page }) => {
    const calls = await mockApi(page, { ...ANSWERS, 'PUT /shop/currency': MONEY });
    await page.goto('/shop', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: '1 USD = 4,100 KHR' }).click();
    const dialog = page.getByRole('dialog', { name: 'Exchange rate' });
    await expect(dialog.getByText('Published rate: 1 USD = 4,078 KHR.')).toBeVisible();
    await dialog.getByRole('spinbutton', { name: 'Exchange rate' }).fill('4000');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect
      .poll(() => calls.find((c) => c.key === 'PUT /shop/currency')?.body)
      .toEqual({ second_currency: 'KHR', fx_rate: 1 / 4000 });
  });
});
