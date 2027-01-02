/**
 * The owner's day-one acceptance (03-build-plan.md S00) and the look rules, driven in a real browser at 360 px:
 * the owner logs in, uses «أمين مستودع», hides a menu line for it; a user of that role sees the arrangement and can
 * change only her own. On every page: right-to-left, no sideways scroll, targets ≥ 44 px, one filled button, no English word.
 *
 * Needs a fresh database (migrations deployed, nobody set up yet) and DATABASE_URL, ENCRYPTION_KEY, BOOTSTRAP_TOKEN.
 */
import { expect, test, type Page } from '@playwright/test';

const TOKEN = process.env.BOOTSTRAP_TOKEN ?? '';
const OWNER = { name: 'مالك تجريبي', email: 'owner@example.test', password: 'test-owner-password-1' };
const KEEPER = { name: 'أمينة تجريبية', email: 'keeper@example.test', password: 'test-keeper-password-1' };
const shots = process.env.SCREENSHOTS === '1';

async function checkLook(page: Page, name: string, step = 's00') {
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  // against clientWidth, not innerWidth: a phone zooms out to fit a page that is too wide, and innerWidth grows with it (that hid a too-wide bottom bar)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${name}: sideways scroll`).toBeLessThanOrEqual(0);
  const filled = await page.locator('.btn-primary:visible').count();
  expect(filled, `${name}: filled buttons`).toBeLessThanOrEqual(1);
  const small = await page.evaluate(() => {
    const out: string[] = [];
    document.querySelectorAll<HTMLElement>('button, a.btn, a.chipbtn, a.navitem, .railbtn, .bottombar a, input:not([type=hidden]):not([type=checkbox]), select').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      if (r.height < 43.5) out.push(`${el.tagName} ${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 20)} h=${r.height}`);
    });
    return out;
  });
  expect(small, `${name}: targets under 44 px`).toEqual([]);
  const latin = await page.evaluate(() => {
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[dir="ltr"], script, style, svg').forEach((n) => n.remove());
    return (clone.innerText || clone.textContent || '').match(/[A-Za-z]{2,}/g) ?? [];
  });
  expect(latin, `${name}: English words on screen`).toEqual([]);
  const input16 = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('input:not([type=hidden]):not([type=checkbox]), select, textarea')].filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).length,
  );
  expect(input16, `${name}: inputs under 16 px`).toBe(0);
  if (shots) {
    await page.waitForTimeout(450); // let the soft rise-in finish before the picture
    await page.screenshot({ path: `docs/screens/${step}-${name}.png`, fullPage: false });
  }
}

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('الإيميل').fill(who.email);
  await page.getByLabel('كلمة المرور', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: 'ادخل' }).click();
}

test.describe.configure({ mode: 'serial' });

test('first run: the setup link creates the owner, once', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' }); // day only (1/1/2027): a device in night mode still gets a light page
  await page.goto('/setup?token=wrong');
  await expect(page.getByText('الرابط مو صح')).toBeVisible();
  await page.goto(`/setup?token=${TOKEN}`);
  await checkLook(page, 'setup');
  await page.getByLabel('الاسم').fill(OWNER.name);
  await page.getByLabel('الإيميل').fill(OWNER.email);
  await page.getByLabel('كلمة المرور (10 أحرف أو أكتر)').fill(OWNER.password);
  await page.getByRole('button', { name: 'ابدأ' }).click();
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(245, 247, 250)');
  await page.context().clearCookies();
  await page.goto(`/setup?token=${TOKEN}`);
  await expect(page.getByText('النظام جاهز')).toBeVisible();
});

test('login: wrong password says one line, the eye shows it, right password enters', async ({ page }) => {
  await page.goto('/login');
  await checkLook(page, 'login');
  await page.getByLabel('الإيميل').fill(OWNER.email);
  await page.getByLabel('كلمة المرور', { exact: true }).fill('not-the-password');
  await page.getByRole('button', { name: 'إظهار كلمة المرور' }).click();
  await expect(page.getByLabel('كلمة المرور', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'ادخل' }).click();
  await expect(page.getByText('الإيميل أو كلمة المرور مو صح')).toBeVisible();
  await page.getByLabel('كلمة المرور', { exact: true }).fill(OWNER.password);
  await page.getByRole('button', { name: 'ادخل' }).click();
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
});

test('owner day one: arranges the keeper role, adds a keeper; she sees it and changes only her own', async ({ page, browser }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await checkLook(page, 'home');

  // roles page
  await page.goto('/admin/roles');
  await checkLook(page, 'roles');
  await expect(page.getByRole('tab', { name: /أمين مستودع/ })).toBeVisible();

  // arrange the keeper's menu: hide «الثيمات»
  await page.getByRole('tab', { name: /أمين مستودع/ }).click();
  await page.goto('/admin/layout');
  await page.getByRole('tab', { name: 'أمين مستودع' }).click();
  await checkLook(page, 'layout-admin');
  await page.getByRole('button', { name: 'خبّي الثيمات' }).click();
  await page.getByRole('button', { name: 'احفظ' }).click();
  await expect(page.getByText('انحفظ')).toBeVisible();

  // add the keeper
  await page.goto('/admin/users');
  await checkLook(page, 'users');
  await page.getByRole('button', { name: 'مستخدم جديد' }).click();
  await page.getByLabel('الاسم').fill(KEEPER.name);
  await page.getByLabel('الإيميل').fill(KEEPER.email);
  await page.getByLabel('كلمة المرور (10 أحرف أو أكتر)').fill(KEEPER.password);
  await page.getByLabel('الدور').selectOption({ label: 'أمين مستودع' });
  await page.getByRole('button', { name: 'أضف' }).click();
  await expect(page.getByText(KEEPER.name)).toBeVisible();
  // every person can be edited from here: the button was once the table's sixth column, which is never drawn
  await expect(page.getByRole('button', { name: 'عدّل' })).toHaveCount(2);

  // the keeper
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const k = await ctx.newPage();
  await login(k, KEEPER);
  await expect(k.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await checkLook(k, 'keeper-home');
  await k.getByRole('button', { name: 'المزيد' }).click();
  await expect(k.getByRole('dialog').getByText('ترتيبي')).toBeVisible();
  await expect(k.getByRole('dialog').getByText('الثيمات')).toHaveCount(0);
  await k.keyboard.press('Escape');

  // she is refused an owner's screen, and the page says why
  const refused = await k.goto('/admin/users');
  expect(refused?.status()).toBe(403);
  await expect(k.getByText('ما عندك صلاحية')).toBeVisible();

  // she changes only her own: hide «الرئيسية» for herself
  await k.goto('/me/layout');
  await checkLook(k, 'mine');
  await k.getByRole('button', { name: 'خبّي الرئيسية' }).click();
  await k.getByRole('button', { name: 'احفظ' }).click();
  await expect(k.getByText('انحفظ')).toBeVisible();
  await k.goto('/me/layout');
  // Gone from both places a line can be on a phone: the bottom bar, and «المزيد» (which holds what the bar does not).
  const bar = k.getByRole('navigation', { name: 'الشاشات الأساسية' });
  await expect(bar.getByText('الرئيسية')).toHaveCount(0);
  await k.getByRole('button', { name: 'المزيد' }).click();
  await expect(k.getByRole('dialog').getByText('الرئيسية')).toHaveCount(0);
  await k.keyboard.press('Escape');

  // «ارجع لترتيب المالك» — the line is back, first on her bar
  await k.getByRole('button', { name: 'ارجع لترتيب المالك' }).click();
  await k.waitForLoadState('networkidle');
  await expect(bar.getByText('الرئيسية')).toBeVisible();
  await ctx.close();

  // the owner's other pages
  for (const [path, name] of [['/admin/themes', 'themes'], ['/admin/audit', 'audit'], ['/me/layout', 'mine-owner']] as const) {
    await page.goto(path);
    await checkLook(page, name);
  }
});

test('S01: the owner types today’s rate and it shows as typed; the ledger screen is calm when empty', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/admin/rates');
  await checkLook(page, 'rates-empty', 's01');
  const jod = page.locator('tr', { hasText: 'JOD' });
  await expect(jod.getByText('ما في سعر لليوم')).toBeVisible();
  await expect(page.locator('tr', { hasText: 'SYP' }).getByText('اكتبه بإيدك')).toBeVisible();
  await jod.getByRole('button', { name: 'اكتب السعر' }).click();
  await page.getByLabel(/كم بتسوى/).fill('1,41');
  await page.getByRole('button', { name: 'احفظ السعر' }).click();
  await expect(page.getByText('اكتب السعر أرقام بس')).toBeVisible();
  await page.getByLabel(/كم بتسوى/).fill('1.41');
  await page.getByRole('button', { name: 'احفظ السعر' }).click();
  await expect(jod.getByText('يدوي')).toBeVisible();
  await expect(jod.getByText('1.41')).toBeVisible();
  await checkLook(page, 'rates', 's01');
  // the past days are one tap behind «عدّل سعر اليوم»
  await jod.getByRole('button', { name: 'عدّل سعر اليوم' }).click();
  await expect(page.getByRole('dialog').getByText('الأيام اللي فاتت')).toBeVisible();
  await page.waitForTimeout(600); // the sheet finishes sliding in
  if (shots) await page.screenshot({ path: 'docs/screens/s01-rates-sheet.png' });
  await page.keyboard.press('Escape');

  await page.goto('/money/ledger');
  await expect(page.getByText('ما في قيود لسا')).toBeVisible();
  await checkLook(page, 'ledger-empty', 's01');
});

test('S02: the owner builds the registry — a warehouse with its keeper and place, a country added from inside it, a unit, a supplier', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();

  // countries start empty and calm
  await page.goto('/general/countries');
  await expect(page.getByText('ما في بلدان')).toBeVisible();
  await checkLook(page, 'countries-empty', 's02');
  await page.getByRole('button', { name: 'بلد جديد' }).click();
  const country = page.getByRole('dialog', { name: 'بلد جديد' });
  await country.getByLabel('اسم البلد').fill('الأردن');
  await country.getByLabel('الرمز (حرفين أو ثلاثة)').fill('jo');
  await country.getByLabel('رمز العملة').fill('jod');
  await country.getByLabel('كم خانة بعد الفاصلة بعملته؟').fill('3');
  await country.getByRole('button', { name: 'أضف', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'الأردن' })).toHaveCount(0); // list view shows rows, not headings
  await expect(page.getByText('الأردن')).toBeVisible();

  // a warehouse; the second country is created from inside the warehouse form
  await page.goto('/general/warehouses');
  await page.getByRole('button', { name: 'مخزن جديد' }).click();
  const w = page.getByRole('dialog', { name: 'مخزن جديد' });
  await w.getByLabel('اسم المخزن', { exact: true }).fill('مخزن عين ترما');
  await w.getByLabel('المكان').fill('ريف دمشق');
  await w.getByLabel('أو اسم الأمين مكتوب').fill('أبو أحمد');
  await w.getByRole('combobox', { name: 'البلد' }).click();
  await w.getByRole('combobox', { name: 'البلد' }).fill('سوريا');
  await w.getByRole('button', { name: '+ جديد: سوريا' }).click();
  const inline = page.getByRole('dialog', { name: 'جديد: سوريا' });
  await inline.getByLabel('الرمز (حرفين أو ثلاثة)').fill('SY');
  await inline.getByLabel('رمز العملة').fill('SYP');
  await inline.getByLabel('كم خانة بعد الفاصلة بعملته؟').fill('0');
  await inline.getByRole('button', { name: 'أضف' }).click();
  await expect(w.getByRole('combobox', { name: 'البلد' })).toHaveValue('سوريا');
  await w.getByRole('button', { name: 'أضف', exact: true }).click();
  await expect(page.getByText('مخزن عين ترما')).toBeVisible();
  await expect(page.getByText('سوريا · ريف دمشق')).toBeVisible();
  await checkLook(page, 'warehouses', 's02');

  // the same list as a grid, and the choice is remembered
  const saved = page.waitForResponse((r) => r.url().includes('/api/me/view') && r.request().method() === 'PUT');
  await page.getByRole('button', { name: 'شبكة' }).click();
  await expect(page.locator('.grid')).toBeVisible();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(page.locator('.grid')).toBeVisible();
  await checkLook(page, 'warehouses-grid', 's02');

  // a duplicate name in the same country is refused with a sentence
  await page.getByRole('button', { name: 'مخزن جديد' }).click();
  const dup = page.getByRole('dialog', { name: 'مخزن جديد' });
  await dup.getByLabel('اسم المخزن', { exact: true }).fill('مخزن عين ترما');
  await dup.getByRole('combobox', { name: 'البلد' }).click();
  await dup.getByRole('option', { name: 'سوريا' }).click();
  await dup.getByRole('button', { name: 'أضف', exact: true }).click();
  await expect(dup.getByText('فيه مخزن بهالاسم بنفس البلد')).toBeVisible();
  await page.keyboard.press('Escape');

  // a unit that converts, a supplier
  await page.goto('/general/units');
  await page.getByRole('button', { name: 'وحدة جديدة' }).click();
  const u = page.getByRole('dialog', { name: 'وحدة جديدة' });
  await u.getByLabel('اسم الوحدة').fill('علبة');
  await u.getByRole('combobox', { name: 'بتتحول لأي وحدة أصغر؟' }).click();
  await u.getByRole('option', { name: 'مل' }).click();
  await u.getByLabel('كم وحدة صغيرة بالواحدة؟').fill('30');
  await u.getByRole('button', { name: 'أضف', exact: true }).click();
  await expect(page.getByText('30 مل')).toBeVisible();
  await expect(page.getByText('1000 مل')).toBeVisible(); // the seeded لتر
  await checkLook(page, 'units', 's02');

  await page.goto('/general/suppliers');
  await page.getByRole('button', { name: 'مورّد جديد' }).click();
  const sup = page.getByRole('dialog', { name: 'مورّد جديد' });
  await sup.getByLabel('الاسم', { exact: true }).fill('مصنع النور');
  await sup.getByLabel('نوعه').selectOption('FACTORY');
  await sup.getByRole('button', { name: 'أضف', exact: true }).click();
  await expect(page.getByText('مصنع النور')).toBeVisible();

  // the seeded lists are there, editable
  await page.goto('/general/expense-types');
  await expect(page.getByText('إيجار مخزن')).toBeVisible();
  await checkLook(page, 'expense-types', 's02');

  // stopping: a country with a working warehouse is refused, naming the count; the empty warehouse stops and says «موقوف»
  await page.goto('/general/countries');
  await page.getByRole('button', { name: 'عدّل' }).last().click();
  await page.getByRole('dialog').getByRole('button', { name: 'وقّفه' }).click();
  await expect(page.getByText('فيه 1 مخزن شغّال')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/general/warehouses');
  await page.getByRole('button', { name: 'عدّل' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'وقّفه' }).click();
  await expect(page.getByText('موقوف').first()).toBeVisible();
});

test('S03: the owner links the order system (the stand-in), sees its sample stores, cuts the link and gets it back', async ({ page }) => {
  const FAKE = 'http://127.0.0.1:4010';
  const fakeKey = { headers: { authorization: 'Bearer test-fake-oms-key' } };
  await page.request.post(`${FAKE}/__fake/reset`, fakeKey);
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/links');
  const card = page.getByRole('article', { name: 'مدير الطلبات' });
  await expect(card.getByText('غير مربوط')).toBeVisible();
  await expect(page.getByRole('article', { name: 'مدير الردود' }).getByText('قريبًا')).toBeVisible();
  await checkLook(page, 'links-empty', 's03');

  await card.getByRole('button', { name: 'اربطه' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('عنوان النظام').fill(FAKE);
  await sheet.getByLabel('المفتاح', { exact: true }).fill('test-fake-oms-key');
  await sheet.getByLabel(/سر التوقيع/).fill('test-fake-oms-signing');
  await sheet.getByLabel('شغّل الربط').check();
  await page.waitForTimeout(500); // the sheet finishes sliding in
  if (shots) await page.screenshot({ path: 'docs/screens/s03-links-sheet.png' });
  await sheet.getByRole('button', { name: 'احفظ' }).click();
  await expect(sheet).toBeHidden();

  // the key is never shown back: only its last four characters when it is opened again
  await card.getByRole('button', { name: 'الإعدادات' }).click();
  await expect(page.getByRole('dialog').getByText(/محفوظ ومخفي \(آخره .{4}\)/).first()).toBeVisible();
  await expect(page.getByRole('dialog').getByText('test-fake-oms-key')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'جرّب الاتصال' }).click();
  await expect(page.getByRole('dialog').getByText('الاتصال شغّال (الطرف الثاني تجريبي)')).toBeVisible();
  await page.keyboard.press('Escape');

  await card.getByRole('button', { name: 'اجلب هسا' }).click();
  await expect(card.getByText('شغّال', { exact: true })).toBeVisible();
  await expect(card.getByText('عيّنة تجريبية')).toBeVisible();
  await checkLook(page, 'links', 's03');

  // the stand-in's sample stores, read-only, tagged
  await page.goto('/general/stores');
  await expect(page.locator('tr', { hasText: 'متجر تجريبي أ' }).getByText('عيّنة تجريبية')).toBeVisible();
  await expect(page.getByText('متجر تجريبي ب').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /عدّل|جديد/ })).toHaveCount(0);
  await checkLook(page, 'stores', 's03');

  // the link is cut: events happen on the other side, the card turns «مقطوع», and nothing is lost when it comes back
  await page.request.post(`${FAKE}/__fake/outage?on=1`, fakeKey);
  await page.request.post(`${FAKE}/__fake/play`, fakeKey);
  await page.request.post(`${FAKE}/__fake/play`, fakeKey);
  await page.goto('/links');
  await card.getByRole('button', { name: 'اجلب هسا' }).click();
  await expect(card.getByText(/مقطوع/).first()).toBeVisible();
  await checkLook(page, 'links-cut', 's03');
  await page.request.post(`${FAKE}/__fake/outage?on=0`, fakeKey);
  await card.getByRole('button', { name: 'اجلب هسا' }).click();
  await expect(card.getByText('انجاب')).toBeVisible();
  await expect(card.getByText('شغّال', { exact: true })).toBeVisible();
});

test('S04: the stand-in’s products become items, a material is added, and a recipe is built by dragging a component onto the product', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/stock/items');
  // the same SKU in two stores is one item; the bench product is hidden from the owner's day
  await expect(page.getByRole('heading', { name: 'الأصناف' })).toBeVisible();
  await page.getByRole('button', { name: 'قائمة' }).click();
  await expect(page.locator('.rowitem', { hasText: 'منتج تجريبي ١' })).toHaveCount(1);
  await expect(page.getByText('منتج للتجربة')).toHaveCount(0);
  await expect(page.locator('.rowitem', { hasText: 'منتج تجريبي ١' }).getByText('عيّنة تجريبية')).toBeVisible();
  await checkLook(page, 'items', 's04');

  // the filters: two chips, the rest behind «فلاتر (n)»
  await page.getByRole('button', { name: /فلاتر/ }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'تصنيع عنا' })).toBeVisible();
  await page.keyboard.press('Escape');

  // a material
  await page.getByRole('button', { name: 'مواد وإكسسوارات' }).click();
  await expect(page).toHaveURL(/tab=materials/);
  await page.getByRole('button', { name: 'صنف جديد' }).click();
  await page.waitForTimeout(500);
  await page.getByRole('dialog').getByLabel('الاسم').fill('علبة تجريبية');
  if (shots) await page.screenshot({ path: 'docs/screens/s04-item-new.png' });
  await page.getByRole('dialog').getByRole('button', { name: 'أضف' }).click();
  await expect(page.getByRole('heading', { name: 'علبة تجريبية' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'بيستعمل لـ' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'منتج تجريبي ١' }).check();
  await checkLook(page, 'material', 's04');

  // the recipe: drag the component onto the product, type its quantity per piece, save
  await page.goto('/stock/items');
  await page.getByRole('button', { name: 'قائمة' }).click();
  await page.locator('.rowitem', { hasText: 'منتج تجريبي ١' }).getByRole('link').click();
  await expect(page.getByRole('heading', { name: 'منتج تجريبي ١' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'الوصفة' })).toBeVisible();
  const comp = page.locator('[data-component]').first();
  const target = page.locator('.rb-product, [data-zone="product"]').first();
  await expect(comp).toBeVisible();
  const from = await comp.boundingBox();
  const to = await target.boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 12 });
  await page.mouse.up();
  const qty = page.getByLabel('كم علبة تجريبية لكل قطعة');
  await expect(qty).toBeVisible();
  await qty.fill('1/2');
  await checkLook(page, 'recipe', 's04');
  await page.getByRole('button', { name: 'احفظ الوصفة' }).click();
  await expect(page.getByText('انحفظت الوصفة (النسخة 1)')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('كم علبة تجريبية لكل قطعة')).toHaveValue('1/2');

  // products with no item: all tied, so the screen says so
  await page.goto('/stock/unlinked');
  await expect(page.getByText('كل المنتجات مربوطة')).toBeVisible();
  await checkLook(page, 'unlinked', 's04');
});

test('S05: the owner makes two wallets, counts the opening, moves money, reverses a mistake, transfers between them and closes the day', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/money/wallets');
  await expect(page.getByText('ما في محافظ')).toBeVisible();
  await checkLook(page, 'wallets-empty', 's05');

  // a wallet, with its country and the store it serves
  await page.getByRole('button', { name: /جديد/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'محفظة جديدة' }).click();
  await page.waitForTimeout(500);
  const nw = page.getByRole('dialog', { name: 'محفظة جديدة' });
  await nw.getByLabel('اسم المحفظة').fill('بنك تجريبي أ');
  await nw.getByLabel('العملة').fill('jod');
  await nw.getByLabel('البلد').selectOption({ label: 'الأردن' });
  await nw.getByRole('checkbox', { name: 'متجر تجريبي أ' }).check();
  if (shots) await page.screenshot({ path: 'docs/screens/s05-wallet-new.png' });
  await nw.getByRole('button', { name: 'أضف' }).click();
  await expect(page.getByRole('heading', { name: 'بنك تجريبي أ' })).toBeVisible();

  // the signed opening count, once
  await page.getByRole('button', { name: 'رصيد افتتاحي' }).click();
  await page.waitForTimeout(500);
  const oc = page.getByRole('dialog', { name: 'رصيد افتتاحي' });
  await oc.getByLabel(/المبلغ المعدود/).fill('1000');
  await oc.getByLabel('مين عدّه؟').fill('أبو أحمد');
  await oc.getByRole('button', { name: 'سجّل الرصيد الافتتاحي' }).click();
  await expect(page.getByLabel('الرصيد').getByText('1,000.00')).toBeVisible();
  await expect(page.getByRole('button', { name: 'رصيد افتتاحي' })).toHaveCount(0);

  // a movement in: the wallet has one store, so it is tagged by itself
  await page.getByRole('button', { name: 'حركة جديدة' }).click();
  await page.waitForTimeout(500);
  const mv = page.getByRole('dialog', { name: 'حركة جديدة' });
  await mv.getByLabel(/^المبلغ/).fill('250.5');
  await mv.getByRole('button', { name: 'سجّل' }).click();
  await expect(page.getByLabel('الرصيد').getByText('1,250.50')).toBeVisible();
  const first = page.getByRole('listitem').filter({ hasText: 'داخل آخر' }).first();
  await first.getByText('تفاصيل').click();
  await expect(first.getByText('المتجر: متجر تجريبي أ')).toBeVisible();
  await checkLook(page, 'wallet', 's05');

  // a mistake is not deleted: it is reversed, with a reason
  await first.getByRole('button', { name: 'عكس' }).click();
  await page.waitForTimeout(500);
  await page.getByRole('dialog', { name: 'عكس الحركة' }).getByLabel('ليش؟').fill('كتبت مبلغ غلط');
  await page.getByRole('dialog', { name: 'عكس الحركة' }).getByRole('button', { name: 'اعكسها' }).click();
  await expect(page.getByLabel('الرصيد').getByText('1,000.00')).toBeVisible();
  await expect(page.getByText('معكوسة')).toBeVisible();
  await page.getByText('كيف انحسب؟').click();
  await expect(page.getByRole('dialog').getByText(/الرصيد الافتتاحي: 1,000.000/)).toBeVisible();
  await page.keyboard.press('Escape');

  // a second wallet, in the base currency
  await page.goto('/money/wallets');
  await page.getByRole('button', { name: /جديد/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'محفظة جديدة' }).click();
  await page.waitForTimeout(500);
  const nw2 = page.getByRole('dialog', { name: 'محفظة جديدة' });
  await nw2.getByLabel('اسم المحفظة').fill('دولار تجريبي');
  await nw2.getByLabel('العملة').fill('usd');
  await nw2.getByLabel('البلد').selectOption({ label: 'الأردن' });
  await nw2.getByRole('button', { name: 'أضف' }).click();
  await expect(page.getByRole('heading', { name: 'دولار تجريبي' })).toBeVisible();

  // the transfer: out, then the rate OR the amount in — the other is worked out and shown
  await page.goto('/money/transfers');
  await expect(page.getByText('ما في تحويلات')).toBeVisible();
  await checkLook(page, 'transfers-empty', 's05');
  await page.getByRole('button', { name: 'تحويل جديد' }).click();
  await page.waitForTimeout(500);
  const nt = page.getByRole('dialog', { name: 'تحويل جديد' });
  await nt.getByLabel('من', { exact: true }).selectOption({ label: 'بنك تجريبي أ (JOD)' });
  await nt.getByLabel('إلى', { exact: true }).selectOption({ label: 'دولار تجريبي (USD)' });
  await nt.getByLabel(/المبلغ الطالع/).fill('100');
  await nt.getByLabel('السعر', { exact: true }).fill('1.41');
  await expect(nt.getByLabel(/المبلغ الواصل/)).toHaveValue('141.000');
  await expect(nt.getByLabel(/المبلغ الواصل/)).toBeDisabled();
  if (shots) await page.screenshot({ path: 'docs/screens/s05-transfer-new.png' });
  await nt.getByRole('button', { name: 'حوّل' }).click();
  await expect(page.getByText('T-000001')).toBeVisible();
  await checkLook(page, 'transfers', 's05');

  // the wallets under a store filter: the movement of that store, and the real balance beside it
  await page.goto('/money/wallets');
  await expect(page.getByText('بنك تجريبي أ').first()).toBeVisible();
  await page.getByRole('button', { name: 'متجر', exact: true }).click();
  await page.getByLabel('أي متجر؟').selectOption({ label: 'متجر تجريبي أ' });
  await expect(page.getByText(/حركة المتجر على هالمحفظة/).first()).toBeVisible();
  await expect(page.getByText(/الرصيد الحقيقي/).first()).toBeVisible();
  await checkLook(page, 'wallets-store', 's05');

  // the daily closing: today's counted money; a matching count needs no words, and the recorder cannot approve
  await page.goto('/money/closing');
  const row = page.locator('form', { hasText: 'بنك تجريبي أ' });
  await row.getByLabel('المعدود').fill('899');
  await expect(row.getByText(/الفرق/)).toBeVisible();
  await expect(row.getByLabel('ليش في فرق؟')).toBeVisible();
  await row.getByLabel('المعدود').fill('900');
  await expect(row.getByLabel('ليش في فرق؟')).toHaveCount(0);
  await checkLook(page, 'closing', 's05');
  await row.getByRole('button', { name: 'سجّل الإقفال' }).click();
  await expect(page.getByText('بانتظار شخص تاني يوافق.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'وافق' })).toHaveCount(0);
});

test('S06: the owner types an expense once, sees where it lands, opens «كيف انقسم؟», cancels it, and links a store to a warehouse', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/money/expenses');
  await expect(page.getByText('ما في مصاريف', { exact: true })).toBeVisible();
  await checkLook(page, 'expenses-empty', 's06');

  await page.getByRole('button', { name: 'مصروف جديد' }).click();
  await page.waitForTimeout(500);
  const ne = page.getByRole('dialog', { name: 'مصروف جديد' });
  await ne.getByRole('combobox', { name: 'نوع المصروف' }).click();
  await ne.getByRole('combobox', { name: 'نوع المصروف' }).fill('إشراف');
  await ne.getByRole('option', { name: 'رواتب — إشراف' }).click();
  await ne.getByLabel(/^المبلغ/).fill('100');
  await ne.getByLabel('انحسب من محفظة').selectOption({ label: 'دولار تجريبي (USD)' });
  // the type brought its own level and method; the owner picks «عام» and «بالتساوي», and the split is drawn before anything is saved: two countries, 50 each
  await ne.getByRole('button', { name: 'عام', exact: true }).click();
  await ne.getByLabel('كيف ينقسم').selectOption({ label: 'بالتساوي' });
  await expect(ne.getByText('50.00').first()).toBeVisible();
  await expect(ne.getByText(/انقسم بالتساوي/).first()).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s06-expense-new.png' });
  await ne.getByRole('button', { name: 'سجّل المصروف' }).click();
  await expect(page.getByText('رواتب — إشراف').first()).toBeVisible();
  await checkLook(page, 'expenses', 's06');

  // «كيف انقسم؟» names every step
  const row = page.getByRole('listitem').filter({ hasText: 'رواتب — إشراف' }).first();
  await row.getByText('تفاصيل').click();
  await row.getByRole('button', { name: 'كيف انقسم؟' }).click();
  await page.waitForTimeout(500);
  const why = page.getByRole('dialog', { name: 'كيف انقسم؟' });
  await expect(why.getByText(/انقسم بالتساوي/).first()).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s06-expense-why.png' });
  await page.keyboard.press('Escape');

  // the month's cost per place, one tap away
  await page.getByText(/كلفة كل مكان/).click();
  await expect(page.getByText(/كتبته هون/).first()).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s06-expenses-costs.png' });

  // a mistake is not deleted: it is cancelled with a reason, stays on the list marked, and leaves every sum
  await row.getByRole('button', { name: 'ألغِ' }).click();
  await page.waitForTimeout(500);
  await page.getByRole('dialog', { name: 'ألغِ المصروف' }).getByLabel('السبب').fill('مكرر');
  await page.getByRole('dialog', { name: 'ألغِ المصروف' }).getByRole('button', { name: 'ألغِ المصروف' }).click();
  await expect(page.getByText('ملغي', { exact: true })).toBeVisible();
  await expect(page.getByText('ما في مصاريف هالشهر بعد.')).toBeVisible();

  // the store↔warehouse link (a warehouse first, from the warehouses screen)
  await page.goto('/general/warehouses');
  await page.getByRole('button', { name: 'مخزن جديد' }).click();
  const wh = page.getByRole('dialog', { name: 'مخزن جديد' });
  await wh.getByLabel('اسم المخزن', { exact: true }).fill('مخزن الربط');
  await wh.getByRole('combobox', { name: 'البلد' }).click();
  await wh.getByRole('option', { name: 'الأردن' }).click();
  await wh.getByRole('button', { name: 'أضف', exact: true }).click();
  await expect(page.getByText('مخزن الربط')).toBeVisible();
  await page.goto('/general/links');
  await expect(page.getByText('مو مربوط بأي مخزن').first()).toBeVisible();
  await checkLook(page, 'store-links', 's06');
  await page.getByRole('button', { name: 'عدّل' }).first().click();
  await page.waitForTimeout(500);
  const sl = page.getByRole('dialog');
  await sl.getByLabel('أضف مخزن').selectOption({ label: 'مخزن الربط' });
  if (shots) await page.screenshot({ path: 'docs/screens/s06-store-links-edit.png' });
  await sl.getByRole('button', { name: 'احفظ' }).click();
  await expect(page.getByText('1. مخزن الربط')).toBeVisible();
});

test('S07: the owner types the partners and their shares (100 exactly), records a draw, sees it on the card, and reverses it', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/money/partners');
  await expect(page.getByText('ما في شركاء', { exact: true })).toBeVisible();
  await checkLook(page, 'partners-empty', 's07');

  // the shares: 50 / 30 / 19 is refused (the button waits and the total says so), 50 / 30 / 20 saves
  await page.getByRole('button', { name: 'أضف الشركاء' }).click();
  await page.waitForTimeout(500);
  const sh = page.getByRole('dialog', { name: 'الشركاء ونسبهم' });
  for (let i = 0; i < 3; i++) await sh.getByRole('button', { name: '+ شريك' }).click();
  const names = ['شريك تجريبي أ', 'شريك تجريبي ب', 'شريك تجريبي ج'];
  const shares = ['50', '30', '19'];
  for (let i = 0; i < 3; i++) {
    await sh.getByLabel(/^اسم الشريك/).nth(i).fill(names[i]!);
    await sh.getByLabel('نسبته (٪)').nth(i).fill(shares[i]!);
  }
  await expect(sh.getByText(/المجموع: 99/)).toBeVisible();
  await expect(sh.getByRole('button', { name: 'احفظ' })).toBeDisabled();
  if (shots) await page.screenshot({ path: 'docs/screens/s07-shares-99.png' });
  await sh.getByLabel('نسبته (٪)').nth(2).fill('20');
  await expect(sh.getByText(/المجموع: 100/)).toBeVisible();
  await sh.getByRole('button', { name: 'احفظ' }).click();
  await expect(page.getByRole('listitem', { name: 'شريك تجريبي أ' })).toBeVisible();
  await expect(page.getByText(/نصيب كل شريك بيظهر لما يتحسب الربح الحقيقي/)).toHaveCount(0); // since S16 the real profit is known, so the share is a number
  await checkLook(page, 'partners', 's07');

  // a draw: the wallet moves, the card shows it, and «بعد هالحركة» is drawn before it is saved
  await page.getByRole('button', { name: 'سحب جديد' }).click();
  await page.waitForTimeout(500);
  const dr = page.getByRole('dialog', { name: 'سحب جديد' });
  await dr.getByLabel('الشريك').selectOption({ label: 'شريك تجريبي أ' });
  await dr.getByLabel('من محفظة').selectOption({ label: 'دولار تجريبي (USD)' });
  await dr.getByLabel(/^المبلغ/).fill('100');
  await expect(dr.getByText(/سحوباته بتصير/)).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s07-draw-new.png' });
  await dr.getByRole('button', { name: 'سجّل السحب' }).click();
  const card = page.getByRole('listitem', { name: 'شريك تجريبي أ' });
  await expect(card.getByText('100.00').first()).toBeVisible();
  await expect(card.getByText('مكسور عليه')).toBeVisible(); // his share of a profit that is not there yet is 0, so the draw is over it — shown, never refused
  await expect(card.getByText('نصيبه')).toBeVisible();
  await expect(card.getByText('—')).toHaveCount(0);

  // a mistake is not deleted: it is reversed with a reason, stays on the list marked, and the card goes back
  await page.getByText(/السحوبات والإيداعات/).click();
  const mv = page.getByRole('listitem').filter({ hasText: 'سحب' }).filter({ hasText: 'دولار تجريبي' }).first();
  await mv.getByRole('button', { name: 'عكس' }).click();
  await page.waitForTimeout(500);
  await page.getByRole('dialog', { name: 'عكس الحركة' }).getByLabel('ليش؟').fill('مبلغ غلط');
  await page.getByRole('dialog', { name: 'عكس الحركة' }).getByRole('button', { name: 'اعكسها' }).click();
  await expect(page.getByText('معكوس', { exact: true })).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'شريك تجريبي أ' }).getByText('0.00').first()).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s07-draw-reversed.png' });
});

test('S08: the owner receives the same item twice at two prices, sees two batches and which one goes out first, adds a cost and reads the moves', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/stock/receive');
  await expect(page.getByRole('heading', { name: 'استلام دفعة' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'احفظ الدفعة' })).toBeDisabled();
  await expect(page.getByText('اختار أو صوّر')).toBeVisible();
  await checkLook(page, 'receive-empty', 's08');

  const receive = async (qty: string, amount: string, shot?: string) => {
    await page.getByLabel('الصنف', { exact: true }).selectOption({ label: 'علبة تجريبية' });
    await page.getByRole('combobox', { name: 'المخزن' }).click();
    await page.getByRole('option', { name: 'مخزن الربط' }).click();
    await page.getByLabel(/^العدد/).fill(qty);
    await page.getByRole('combobox', { name: 'نوع الكلفة' }).click();
    await page.getByRole('option', { name: 'مواد خام' }).click();
    await page.getByLabel(/^المبلغ/).fill(amount);
    await page.getByLabel('انحسب من محفظة').selectOption({ label: 'دولار تجريبي' });
    // no photo and no reason: the button waits
    await expect(page.getByText(/كلفة القطعة/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'احفظ الدفعة' })).toBeDisabled();
    await page.getByLabel('أو اكتب ليش ما في صورة').fill('الفاتورة ورقية');
    await expect(page.getByRole('button', { name: 'احفظ الدفعة' })).toBeEnabled();
    if (shots && shot) await page.screenshot({ path: `docs/screens/${shot}.png`, fullPage: true });
    await page.getByRole('button', { name: 'احفظ الدفعة' }).click();
    await expect(page.getByRole('heading', { name: /انحفظت الدفعة/ })).toBeVisible();
  };
  await receive('1000', '100', 's08-receive-filled');
  await page.getByRole('link', { name: 'استلام دفعة ثانية' }).click();
  await page.reload();
  await receive('500', '75');

  // the item page: two batches, the older first, each with its own unit cost
  await page.goto('/stock/items?tab=materials');
  await page.getByText('علبة تجريبية').first().click();
  await expect(page.getByRole('heading', { name: 'علبة تجريبية' })).toBeVisible();
  const batches = page.getByRole('listitem', { name: /^دفعة/ });
  await expect(batches).toHaveCount(2);
  await expect(batches.nth(0).getByText('الجاي بالدور')).toBeVisible();
  await expect(batches.nth(1).getByText('الجاي بالدور')).toHaveCount(0);
  await expect(batches.nth(0).getByText('0.1', { exact: true })).toBeVisible();
  await expect(batches.nth(1).getByText('0.15', { exact: true })).toBeVisible();
  await checkLook(page, 'item-batches', 's08');

  // a cost that came later rises the units left: 100 + 10 over 1000 = 0.11
  await batches.nth(0).getByText('تفاصيل').click();
  await batches.nth(0).getByRole('button', { name: 'أضف كلفة' }).click();
  await page.waitForTimeout(500);
  const ac = page.getByRole('dialog', { name: /أضف كلفة على/ });
  await ac.getByRole('combobox', { name: 'نوع الكلفة' }).click();
  await ac.getByRole('option', { name: 'مواد خام' }).click();
  await ac.getByLabel(/^المبلغ/).fill('10');
  await ac.getByLabel('انحسب من محفظة').selectOption({ label: 'دولار تجريبي' });
  if (shots) await page.screenshot({ path: 'docs/screens/s08-add-cost.png' });
  await ac.getByRole('button', { name: 'أضف الكلفة' }).click();
  await expect(batches.nth(0).getByText('0.11', { exact: true })).toBeVisible();

  // the moves: read-only, newest first
  await page.goto('/stock/moves');
  await expect(page.getByRole('heading', { name: 'حركات المخزون' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'استلام' }).first()).toBeVisible();
  await checkLook(page, 'moves', 's08');
});

test('S09: the owner opens an assembly order from a product, pulls with the recipe filling the quantity, adds a cost, finishes with the pieces he typed, and is offered «احفظها وصفة» for a product with none', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/stock/assembly');
  await expect(page.getByText('ما في أوامر قيد التجميع')).toBeVisible();
  await checkLook(page, 'assembly-empty', 's09');

  // ① the product, with the same picker as the stock screen
  await page.getByRole('link', { name: 'أمر تجميع جديد' }).click();
  await expect(page.getByRole('heading', { name: 'أمر تجميع جديد' })).toBeVisible();
  await page.getByRole('button', { name: 'قائمة' }).click();
  if (shots) await page.screenshot({ path: 'docs/screens/s09-new-picker.png' });
  await page.getByRole('button', { name: /منتج تجريبي ١/ }).click();
  // ② its components with stock, the lot and the price; the recipe fills the quantity from «كم قطعة؟»
  const line = page.getByRole('listitem', { name: 'علبة تجريبية' });
  await expect(line.getByText(/متاح/)).toBeVisible();
  await page.getByLabel(/^كم قطعة/).fill('10');
  await page.getByLabel(/^كم قطعة/).blur();
  await expect(page.getByLabel('كمية علبة تجريبية')).toHaveValue('5');
  await expect(page.getByText(/قيمة اللي بتسحبه/)).toBeVisible();
  await checkLook(page, 'new', 's09');
  // a quantity above what is there blocks «اسحب» with the sentence
  await page.getByLabel('كمية علبة تجريبية').fill('99999');
  await expect(page.getByText(/المتاح .* بس/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'اسحب', exact: true })).toBeDisabled();
  await page.getByLabel('كمية علبة تجريبية').fill('5');
  await expect(page.getByRole('button', { name: 'اسحب', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'اسحب', exact: true }).click();

  // the order page: «قيد التجميع», the value that left the shelf
  await expect(page.getByText('قيد التجميع').first()).toBeVisible();
  await expect(page.getByText('قيمة اللي انسحب لهلّق')).toBeVisible();
  await checkLook(page, 'order', 's09');
  await expect(page.getByText('علبة تجريبية').first()).toBeVisible(); // the pulled materials open by themselves while it is in progress
  if (shots) await page.screenshot({ path: 'docs/screens/s09-order-pulled.png', fullPage: true });

  // a cost from a wallet
  await page.getByText(/^التكاليف/).click();
  await page.getByRole('button', { name: 'أضف كلفة' }).click();
  await page.waitForTimeout(500);
  const ac = page.getByRole('dialog', { name: 'أضف كلفة' });
  await ac.getByRole('combobox', { name: 'نوع الكلفة' }).click();
  await ac.getByRole('option', { name: 'تصنيع' }).first().click();
  await ac.getByLabel(/^المبلغ/).fill('1');
  await ac.getByLabel('انحسب من محفظة').selectOption({ label: 'دولار تجريبي' });
  await ac.getByRole('button', { name: 'أضف الكلفة' }).click();
  await expect(page.getByText(/تصنيع: 1/)).toBeVisible();

  // «جاهز»: the pieces typed by hand; the recipe only offers its figure
  await page.getByRole('button', { name: 'جاهز', exact: true }).click();
  await page.waitForTimeout(500);
  const fin = page.getByRole('dialog', { name: 'جاهز' });
  await expect(fin.getByRole('button', { name: /حسب الوصفة: 10/ })).toBeVisible();
  await expect(fin.getByLabel('كم قطعة طلعت؟')).toHaveValue('');
  await fin.getByLabel('كم قطعة طلعت؟').fill('8');
  // the stand-in's product has colours: the split must add up to 8 (the sentence says so until it does)
  await expect(fin.getByText(/المجموع 0 والدفعة 8 — الفرق 8/)).toBeVisible();
  await expect(fin.getByRole('button', { name: 'خلّص الأمر' })).toBeDisabled();
  await fin.getByLabel('أزرق').fill('5');
  await fin.getByLabel('أحمر').fill('3');
  await expect(fin.getByText(/كلفة القطعة =/)).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s09-finish.png' });
  await fin.getByRole('button', { name: 'خلّص الأمر' }).click();
  await expect(page.getByText('خلص', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('كلفة القطعة', { exact: true })).toBeVisible();
  await expect(page.getByText('احفظها وصفة')).toHaveCount(0); // this product already has a recipe
  await expect(page.locator('.step[data-done="true"]')).toHaveCount(3); // a finished order lights all three stages
  await checkLook(page, 'order-done', 's09');

  // a product with no recipe: «كل المكوّنات», pull, finish, and the one-time offer
  await page.goto('/stock/assembly/new');
  await page.getByRole('button', { name: 'قائمة' }).click();
  await page.getByRole('button', { name: /منتج تجريبي ٢/ }).click();
  await page.getByRole('button', { name: 'كل المكوّنات' }).click();
  await page.getByLabel('كمية علبة تجريبية').fill('4');
  await page.getByRole('button', { name: 'اسحب', exact: true }).click();
  await expect(page.getByText('قيد التجميع').first()).toBeVisible();
  await page.getByRole('button', { name: 'جاهز', exact: true }).click();
  await page.waitForTimeout(500);
  const fin2 = page.getByRole('dialog', { name: 'جاهز' });
  await fin2.getByLabel('كم قطعة طلعت؟').fill('4');
  if (await fin2.getByLabel('أزرق').count()) await fin2.getByLabel('أزرق').fill('4');
  await fin2.getByRole('button', { name: 'خلّص الأمر' }).click();
  await expect(page.getByText('هالمنتج ما إله وصفة')).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s09-recipe-offer.png' });
  await page.getByRole('button', { name: 'احفظها وصفة' }).click();
  await page.waitForTimeout(500);
  await page.getByRole('dialog', { name: 'احفظها وصفة؟' }).getByRole('button', { name: 'احفظها وصفة' }).click();
  await expect(page.getByRole('heading', { name: 'منتج تجريبي ٢' })).toBeVisible();
  await expect(page.getByLabel('كم علبة تجريبية لكل قطعة')).toHaveValue('1');

  // the list: nothing in progress, two finished
  await page.goto('/stock/assembly?tab=done');
  await expect(page.getByRole('listitem', { name: /^أمر/ })).toHaveCount(2);
  await checkLook(page, 'list-done', 's09');
});

test('S10: the owner sends units to another warehouse with a cost, the receiver counts blind and finds two missing, the cost lands on the 98, and a second transfer is cancelled on the road', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/general/warehouses');
  await page.getByRole('button', { name: 'مخزن جديد' }).click();
  const wh = page.getByRole('dialog', { name: 'مخزن جديد' });
  await wh.getByLabel('اسم المخزن', { exact: true }).fill('مخزن الوصول');
  await wh.getByRole('combobox', { name: 'البلد' }).click();
  await wh.getByRole('option', { name: 'الأردن' }).click();
  await wh.getByRole('button', { name: 'أضف', exact: true }).click();
  await expect(page.getByText('مخزن الوصول')).toBeVisible();

  await page.goto('/stock/transfers');
  await expect(page.getByText('ما في شي بالطريق')).toBeVisible();
  await checkLook(page, 'empty', 's10');

  await page.getByRole('link', { name: 'نقل جديد' }).click();
  await expect(page.getByRole('heading', { name: 'نقل جديد' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'أرسل', exact: true })).toBeDisabled();
  await page.getByLabel('من مخزن').selectOption({ label: 'مخزن الربط' });
  await page.getByLabel('إلى مخزن').selectOption({ label: 'مخزن الوصول' });
  await page.getByLabel('أضف صنف').selectOption({ label: 'علبة تجريبية' });
  await page.getByLabel('كمية علبة تجريبية').fill('100');
  await page.getByText('التكاليف (شحن، جمرك…)').click();
  await page.getByRole('combobox', { name: 'نوع الكلفة' }).click();
  await page.getByRole('option', { name: 'نقل داخلي' }).click();
  await page.getByLabel(/^المبلغ/).fill('10');
  await page.getByLabel('انحسب من محفظة').selectOption({ label: 'دولار تجريبي' });
  const card = page.getByRole('region', { name: 'قبل وبعد' });
  await expect(card).toBeVisible();
  await expect(card.getByText('0.21', { exact: false }).first()).toBeVisible(); // 100 at 0.11 + 10 over 100
  await expect(page.getByRole('button', { name: 'أرسل', exact: true })).toBeEnabled();
  await checkLook(page, 'new', 's10');
  await page.getByRole('button', { name: 'أرسل', exact: true }).click();

  // on the road: the owner sees what was sent; «استلمت» is the one filled button
  await expect(page.getByText('بالطريق', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'استلمت' })).toBeVisible();
  await checkLook(page, 'road', 's10');

  // the receiver counts without the sent figure on the sheet
  await page.getByRole('button', { name: 'استلمت' }).click();
  await page.waitForTimeout(500);
  const rc = page.getByRole('dialog', { name: 'استلمت' });
  await expect(rc.getByText('100')).toHaveCount(0);
  await expect(rc.getByRole('button', { name: 'سجّل الوصول' })).toBeDisabled();
  await rc.getByLabel(/علبة تجريبية/).fill('98');
  if (shots) await page.screenshot({ path: 'docs/screens/s10-count.png' });
  await rc.getByRole('button', { name: 'سجّل الوصول' }).click();
  await expect(page.getByText('وصل بفرق', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/انبعت 100 ووصل 98/)).toBeVisible();
  await expect(page.getByText('0.212', { exact: false }).first()).toBeVisible(); // (98 × 0.11 + 10) ÷ 98
  await checkLook(page, 'received', 's10');

  // the list: nothing on the road, the old one is under «القديمة»
  await page.goto('/stock/transfers');
  await expect(page.getByText('ما في شي بالطريق')).toBeVisible();
  await page.getByRole('link', { name: 'القديمة' }).click();
  await expect(page.getByRole('listitem', { name: /^نقل/ })).toHaveCount(1);
  await checkLook(page, 'old', 's10');

  // a second one, cancelled on the road: the units come back
  await page.goto('/stock/transfers/new');
  await page.getByLabel('من مخزن').selectOption({ label: 'مخزن الربط' });
  await page.getByLabel('إلى مخزن').selectOption({ label: 'مخزن الوصول' });
  await page.getByLabel('أضف صنف').selectOption({ label: 'علبة تجريبية' });
  await page.getByLabel('كمية علبة تجريبية').fill('10');
  await page.getByRole('button', { name: 'أرسل', exact: true }).click();
  await expect(page.getByRole('button', { name: 'استلمت' })).toBeVisible();
  await page.getByRole('button', { name: 'ألغِ النقل' }).click();
  await page.waitForTimeout(500);
  const cx = page.getByRole('dialog', { name: 'ألغِ النقل' });
  if (shots) await page.screenshot({ path: 'docs/screens/s10-cancel.png' });
  await cx.getByRole('button', { name: 'ألغِ النقل ورجّع القطع' }).click();
  await expect(page.getByRole('heading', { name: 'النقل بين المخازن' })).toBeVisible();
  await page.getByRole('link', { name: 'القديمة' }).click();
  await expect(page.getByText('ملغي', { exact: true }).first()).toBeVisible();

  // the moves show both legs of the first transfer
  await page.goto('/stock/moves');
  await expect(page.getByRole('listitem').filter({ hasText: 'نقل داخل' }).first()).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'نقل طالع' }).first()).toBeVisible();
});

test('S11: the keeper reports 3 damaged units, the owner (a second hand) decides «معوَّض», the claim is settled into a wallet; the two missing from S10 wait for another person', async ({ page, browser }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();

  // the reasons are an editable list
  await page.goto('/general/damage-reasons');
  await expect(page.getByText('عيّنات وهدايا').first()).toBeVisible();
  await checkLook(page, 'reasons', 's11');

  await page.goto('/money/receivables');
  await expect(page.getByText('ما في مستحقات')).toBeVisible();
  await checkLook(page, 'receivables-empty', 's11');

  // the keeper reports: four big choices, then what, how many, why
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const k = await ctx.newPage();
  await login(k, KEEPER);
  await expect(k.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await k.goto('/stock/damage');
  // the two missing units of the transfer already wait here, opened when the count was typed
  await expect(k.getByRole('listitem', { name: /^إتلاف/ })).toHaveCount(1);
  await checkLook(k, 'first', 's11');
  await k.getByRole('link', { name: 'بلّغ عن إتلاف' }).click();
  await expect(k.getByRole('heading', { name: 'بلّغ عن إتلاف' })).toBeVisible();
  await expect(k.getByRole('button', { name: 'ابعت للاعتماد' })).toBeDisabled();
  await checkLook(k, 'new-empty', 's11');
  await k.getByRole('button', { name: /قطع من المخزون/ }).click();
  await k.getByLabel('من أي مخزن؟').selectOption({ label: 'مخزن الربط' });
  await k.getByRole('radio', { name: /علبة تجريبية/ }).click();
  await k.getByLabel(/كم قطعة/).fill('3');
  await k.getByLabel('ليش؟').selectOption({ label: 'تالف' });
  await checkLook(k, 'new-filled', 's11');
  await k.getByRole('button', { name: 'ابعت للاعتماد' }).click();
  await expect(k.getByRole('heading', { name: 'الإتلاف', exact: true })).toBeVisible();
  await expect(k.getByRole('listitem', { name: /^إتلاف/ })).toHaveCount(2);
  await checkLook(k, 'pending-keeper', 's11');

  // she cannot approve her own: the sheet says so and offers to withdraw
  await k.getByRole('listitem', { name: /^إتلاف/ }).filter({ hasText: 'تالف' }).click();
  const mine = k.getByRole('dialog', { name: /^إتلاف/ });
  await expect(mine.getByText('ما بتقدر توافق على طلبك')).toBeVisible();
  await expect(mine.getByRole('button', { name: 'وافق' })).toHaveCount(0);
  await expect(mine.getByRole('button', { name: 'اسحب طلبي' })).toBeVisible();
  await ctx.close();

  // the owner decides: two waiting (hers and the shortfall of the transfer the owner counted)
  await page.goto('/stock/damage');
  await expect(page.getByRole('listitem', { name: /^إتلاف/ })).toHaveCount(2);
  await checkLook(page, 'pending-owner', 's11');
  await page.getByRole('listitem', { name: /^إتلاف/ }).filter({ hasText: 'تالف' }).click();
  await page.waitForTimeout(500);
  const d = page.getByRole('dialog', { name: /^إتلاف/ });
  await expect(d.getByText('قيمتها بسعر التكلفة')).toBeVisible();
  await expect(d.getByText('0.33', { exact: false }).first()).toBeVisible(); // 3 at 0.11
  await d.getByLabel('شو صار فيها؟').selectOption({ label: 'معوَّض' });
  await expect(d.getByText('رأس المال ما بيتغير')).toBeVisible();
  await d.getByLabel('اسمه').fill('شركة شحن تجريبية');
  if (shots) await page.screenshot({ path: 'docs/screens/s11-decide.png' });
  await d.getByRole('button', { name: 'وافق' }).click();
  await expect(page.getByRole('listitem', { name: /^إتلاف/ })).toHaveCount(1);

  // the one the owner raised herself (the missing 2) waits for another person
  await page.getByRole('listitem', { name: /^إتلاف/ }).click();
  const own = page.getByRole('dialog', { name: /^إتلاف/ });
  await expect(own.getByText('ناقص بالنقل')).toBeVisible();
  await expect(own.getByRole('button', { name: 'وافق' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // the claim: «استلمت التعويض» puts the money in a wallet and closes it
  await page.goto('/money/receivables');
  await expect(page.getByText('شركة شحن تجريبية')).toBeVisible();
  await checkLook(page, 'receivables', 's11');
  await page.getByRole('button', { name: 'استلمت التعويض' }).click();
  await page.waitForTimeout(500);
  const sh = page.getByRole('dialog', { name: 'استلمت التعويض' });
  await sh.getByLabel('وين نزل المبلغ؟').selectOption({ label: 'دولار تجريبي (USD)' });
  await sh.getByLabel(/كم وصل/).fill('0.33');
  if (shots) await page.screenshot({ path: 'docs/screens/s11-settle.png' });
  await sh.getByRole('button', { name: 'سجّل الاستلام' }).click();
  await expect(page.getByText('ما في مستحقات')).toBeVisible();
  await page.getByRole('link', { name: 'انسدّت' }).click();
  await expect(page.getByText('شركة شحن تجريبية')).toBeVisible();
  await checkLook(page, 'receivables-done', 's11');

  // the decided ones are kept under «القديمة»
  await page.goto('/stock/damage?tab=old');
  await expect(page.getByRole('listitem', { name: /^إتلاف/ })).toHaveCount(1);
  await checkLook(page, 'old', 's11');
});

test('S12: the keeper counts blind (opening count, then a regular one on a number pad); the owner types the costs, approves, and sees only the difference of the second', async ({ page, browser }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/general/warehouses');
  await page.getByRole('button', { name: 'مخزن جديد' }).click();
  const wh = page.getByRole('dialog', { name: 'مخزن جديد' });
  await wh.getByLabel('اسم المخزن', { exact: true }).fill('مخزن الجرد');
  await wh.getByRole('combobox', { name: 'البلد' }).click();
  await wh.getByRole('option', { name: 'الأردن' }).click();
  await wh.getByRole('button', { name: 'أضف', exact: true }).click();
  await expect(page.getByText('مخزن الجرد')).toBeVisible();

  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const k = await ctx.newPage();
  await login(k, KEEPER);
  await expect(k.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  const pad = async (digits: string) => {
    for (const d of digits) await k.getByRole('button', { name: d, exact: true }).click();
  };

  // an opening sheet: she adds what is on the shelf and counts it
  await k.goto('/stock/counts');
  await expect(k.getByText('ما في ورقات مفتوحة')).toBeVisible();
  await checkLook(k, 'empty', 's12');
  await k.getByRole('button', { name: 'ورقة جرد جديدة' }).click();
  await k.waitForTimeout(400);
  const ns = k.getByRole('dialog', { name: 'ورقة جرد جديدة' });
  await ns.getByLabel('أي مخزن؟').selectOption({ label: 'مخزن الجرد' });
  await ns.getByRole('button', { name: 'جرد افتتاحي' }).click();
  if (shots) await k.screenshot({ path: 'docs/screens/s12-new.png' });
  await ns.getByRole('button', { name: 'ابدأ الجرد' }).click();
  await expect(k.getByRole('heading', { name: 'مخزن الجرد' })).toBeVisible();
  await expect(k.getByText('الورقة فاضية')).toBeVisible();
  await k.getByText('صنف لقيته وما كان بالورقة').click();
  await k.getByLabel('اختار الصنف').selectOption({ label: 'علبة تجريبية' });
  await expect(k.getByRole('region', { name: 'البند' })).toBeVisible();
  await pad('10');
  await checkLook(k, 'pad', 's12');
  await k.getByRole('button', { name: 'راجع' }).click();
  await k.getByText('صنف لقيته وما كان بالورقة').click();
  await k.getByLabel('اختار الصنف').selectOption({ label: 'منتج تجريبي ٢' });
  await expect(k.getByRole('region', { name: 'البند' })).toBeVisible();
  await pad('5');
  await k.getByRole('button', { name: 'راجع' }).click();
  await expect(k.getByRole('button', { name: 'قدّم الجرد' })).toBeEnabled();
  await checkLook(k, 'review', 's12');
  await k.getByRole('button', { name: 'قدّم الجرد' }).click();
  await expect(k.getByText('بانتظار شخص ثاني')).toBeVisible();

  // the owner prices and approves
  await page.goto('/stock/counts?status=SUBMITTED');
  await expect(page.getByRole('listitem', { name: /^جرد/ })).toHaveCount(1);
  await checkLook(page, 'submitted', 's12');
  await page.getByRole('listitem', { name: /^جرد/ }).click();
  await expect(page.getByRole('button', { name: 'وافق وطبّق' })).toBeVisible();
  const costs = page.getByLabel('سعر القطعة');
  await expect(costs).toHaveCount(2);
  await costs.nth(0).fill('0.5');
  await costs.nth(1).fill('2');
  await checkLook(page, 'opening-review', 's12');
  await page.getByRole('button', { name: 'وافق وطبّق' }).click();
  await expect(page.getByText('معتمدة', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('15', { exact: false }).first()).toBeVisible(); // 10 × 0.5 + 5 × 2
  await checkLook(page, 'approved', 's12');

  // a regular sheet: she counts 9 where the books say 10 and never sees 10
  await k.goto('/stock/counts');
  await k.getByRole('button', { name: 'ورقة جرد جديدة' }).click();
  await k.waitForTimeout(400);
  const ns2 = k.getByRole('dialog', { name: 'ورقة جرد جديدة' });
  await ns2.getByLabel('أي مخزن؟').selectOption({ label: 'مخزن الجرد' });
  await ns2.getByRole('button', { name: 'ابدأ الجرد' }).click();
  await expect(k.getByRole('heading', { name: 'مخزن الجرد' })).toBeVisible();
  await expect(k.getByRole('region', { name: 'البند' })).toBeVisible();
  await expect(k.getByText('10', { exact: true })).toHaveCount(0);
  await pad('9');
  await k.getByRole('button', { name: 'التالي' }).click();
  await pad('5');
  await k.getByRole('button', { name: 'راجع' }).click();
  await k.getByRole('button', { name: 'قدّم الجرد' }).click();
  await expect(k.getByText('بانتظار شخص ثاني')).toBeVisible();
  await ctx.close();

  // the owner sees the one line that differs, with what it is worth
  await page.goto('/stock/counts?status=SUBMITTED');
  await page.getByRole('listitem', { name: /^جرد/ }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'علبة تجريبية' })).toHaveCount(1);
  await expect(page.getByRole('listitem').filter({ hasText: 'منتج تجريبي ٢' })).toHaveCount(0);
  await expect(page.getByText('بالدفاتر', { exact: false })).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s12-diff.png' });
  await page.getByRole('button', { name: 'وافق وطبّق' }).click();
  await expect(page.getByText('معتمدة', { exact: true }).first()).toBeVisible();

  // the shortage became a damage order, decided by the owner and asked in the keeper's name
  await page.goto('/stock/damage?tab=old');
  await expect(page.getByRole('listitem', { name: /^إتلاف/ }).filter({ hasText: 'فرق جرد' })).toHaveCount(1);
});

test('S13: «مطابقة المخزون» compares with the shop’s counter, lists what differs, and closes a difference with a written reason', async ({ page }) => {
  const FAKE = 'http://127.0.0.1:4010';
  const fakeKey = { headers: { authorization: 'Bearer test-fake-oms-key' } };
  await page.request.post(`${FAKE}/__fake/reset`, fakeKey);
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/stock/reconcile');
  await expect(page.getByRole('heading', { name: 'مطابقة المخزون' })).toBeVisible();
  await expect(page.getByText('لسا ما انفحص')).toBeVisible();
  await checkLook(page, 'never', 's13');
  await page.getByRole('button', { name: 'افحص هلق' }).click();
  // the stand-in counts 10 pieces of a sample item the ERP does not hold: one difference, shown with both numbers
  await expect(page.getByText(/لقينا \d+ فرق/)).toBeVisible();
  const rows = page.getByRole('listitem', { name: '' }).filter({ hasText: 'الموجود' });
  await expect(rows.first()).toBeVisible();
  await checkLook(page, 'diffs', 's13');
  // close every difference the stand-in shows, each with its written reason (usually one; the loop is for a slower start)
  for (let i = 0; i < 5; i++) {
    if (await page.getByRole('heading', { name: 'ما في فرق' }).isVisible()) break;
    await rows.first().locator('summary').click();
    await page.getByLabel('ليش الفرق مقبول؟').first().fill('عدّة تجريبية من المتجر');
    if (shots && i === 0) await page.screenshot({ path: 'docs/screens/s13-close.png' });
    await page.getByRole('button', { name: 'سكّر الفرق' }).first().click();
    await page.waitForTimeout(800);
  }
  await expect(page.getByRole('heading', { name: 'ما في فرق' })).toBeVisible();
  await checkLook(page, 'clean', 's13');
});

test('S14: the receivables screen gains «مستحق على شركات الشحن» and says plainly what it waits for', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/money/receivables');
  await expect(page.getByRole('heading', { name: 'المستحقات' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'مستحق على شركات الشحن' })).toBeVisible();
  await checkLook(page, 'all', 's14');
  await page.getByRole('link', { name: 'مستحق على شركات الشحن' }).click();
  await expect(page).toHaveURL(/kind=COURIER/);
  await expect(page.getByText('ما في مستحقات')).toBeVisible();
  await checkLook(page, 'courier', 's14');
  await page.getByRole('link', { name: 'انسدّت' }).click();
  await expect(page.getByRole('list', { name: 'المستحقات' }).or(page.getByText('ما في شي انسدّ'))).toBeVisible();
  await checkLook(page, 'done', 's14');
});

test('S15: «الإعلانات» says plainly it waits for a day of spend, opens the hand-typed sheet and the top-up sheet, and lists top-ups', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/money/ads');
  await expect(page.getByRole('heading', { name: 'الإعلانات' })).toBeVisible();
  // the stand-in's day may or may not have been pulled yet (the job runs at its time of day): both states are plain
  await expect(page.getByRole('button', { name: 'اعتمد الكل' }).or(page.getByText('ما في صرف بانتظارك'))).toBeVisible();
  await checkLook(page, 'pending', 's15');
  if (await page.getByRole('button', { name: 'اعتمد الكل' }).isVisible()) {
    await expect(page.getByText('بدّها ربط بمنتج')).toBeVisible();
    await page.getByRole('button', { name: 'ارفض' }).first().click();
    const rej = page.getByRole('dialog', { name: 'ارفض هالصرف' });
    await expect(rej).toBeVisible();
    await expect(rej.getByLabel('ليش؟')).toBeVisible(); // a reason is asked for, never optional
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'صرف بإيدي' }).first().click();
  await expect(page.getByRole('dialog', { name: 'صرف بإيدي' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/money/ads?tab=topups');
  await expect(page.getByText('ما في شحن لسا')).toBeVisible();
  await checkLook(page, 'topups', 's15');
  await page.goto('/money/ads?tab=approved');
  await expect(page.getByText('ما في معتمد لسا')).toBeVisible();
  await checkLook(page, 'approved', 's15');
});

test('S16: the owner reads the capital and opens a row, taps «كيف انحسب؟», reads the real profit by store and by product, and sees both on the home screen', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'رأس المال' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^الربح الحقيقي: / })).toBeVisible();
  await expect(page.getByRole('alert', { name: 'تنبيه الدفاتر' })).toHaveCount(0); // the books close
  await checkLook(page, 'home', 's16');

  await page.goto('/money/capital');
  await expect(page.getByRole('heading', { name: 'رأس المال', level: 1 })).toBeVisible();
  await expect(page.getByRole('list', { name: 'مكوّنات رأس المال' }).getByRole('listitem')).toHaveCount(6);
  await expect(page.getByText('تحت الرقم، ما بينضاف عليه')).toBeVisible();
  await checkLook(page, 'capital', 's16');
  await page.getByRole('listitem').filter({ hasText: 'المحافظ' }).first().click();
  await expect(page).toHaveURL(/open=wallets/);
  await expect(page.getByRole('region', { name: 'صفوف البند' })).toBeVisible();
  await checkLook(page, 'capital-open', 's16');
  await page.getByRole('button', { name: 'كيف انحسب؟' }).first().click();
  const how = page.getByRole('dialog', { name: 'كيف انحسب؟' });
  await expect(how.getByText(/رأس المال = المحافظ/)).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/money/profit');
  await expect(page.getByRole('heading', { name: 'الأرباح', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'من شو انحسب' })).toBeVisible();
  await checkLook(page, 'profit', 's16');
  await page.getByRole('link', { name: 'حسب المنتج' }).click();
  await expect(page).toHaveURL(/by=ITEM/);
  await page.getByRole('link', { name: 'من البداية' }).click();
  await expect(page.getByRole('region', { name: 'الربح الحقيقي' })).toBeVisible();
  await checkLook(page, 'profit-all', 's16');
  await page.getByRole('button', { name: 'كيف انحسب؟' }).first().click();
  await expect(page.getByRole('dialog', { name: 'كيف انحسب؟' }).getByText(/الربح الحقيقي =/)).toBeVisible();
});

test('«أرقام نظام الطلبات»: the order system’s own figures, live and only to read; a key without the right says which key to make', async ({ page }) => {
  const FAKE = 'http://127.0.0.1:4010';
  const fakeKey = { headers: { authorization: 'Bearer test-fake-oms-key' } };
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();

  // the key the ERP held before this screen: it is refused, and the screen says what to do
  await page.request.post(`${FAKE}/__fake/books-right?on=0`, fakeKey);
  await page.goto('/money/oms-figures');
  await expect(page.getByText('المفتاح ما بيسمح بقراءة الأرقام')).toBeVisible();
  await checkLook(page, 'no-right', 'oms-figures');
  await page.request.post(`${FAKE}/__fake/books-right?on=1`, fakeKey);

  await page.goto('/money/oms-figures');
  await expect(page.getByRole('region', { name: 'صافي الربح' })).toContainText('-70');
  await expect(page.getByRole('list', { name: 'شهر بشهر' }).getByRole('listitem')).toHaveCount(3);
  await checkLook(page, 'profit', 'oms-figures');
  await page.getByRole('button', { name: 'كيف انحسب؟' }).first().click();
  await expect(page.getByRole('dialog', { name: 'كيف انحسب؟' }).getByText(/هاد حساب نظام الطلبات نفسه/)).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('group', { name: 'شو بدك تشوف' }).getByRole('link', { name: 'الشركاء' }).click();
  await expect(page.getByRole('listitem', { name: 'شريك تجريبي أ' })).toContainText('90');
  await checkLook(page, 'partners', 'oms-figures');
  await page.goto('/money/oms-figures?tab=goods');
  await expect(page.getByRole('list', { name: 'المنتجات' }).getByRole('listitem')).toHaveCount(2);
  await checkLook(page, 'goods', 'oms-figures');

  await page.goto('/money/oms-figures?tab=wallets');
  await expect(page.getByRole('region', { name: 'مجموع المحافظ' })).toBeVisible();
  await checkLook(page, 'wallets', 'oms-figures');
  await page.getByRole('listitem').filter({ hasText: 'صندوق تجريبي' }).click();
  await expect(page.getByRole('heading', { name: 'صندوق تجريبي' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'الحركات' }).getByRole('listitem')).toHaveCount(3);
  await expect(page.getByText('معكوسة')).toBeVisible();
  await checkLook(page, 'wallet', 'oms-figures');

  // a store the other side does not know: a clear sentence, never a broken page
  await page.goto('/money/oms-figures?store=store-b1');
  await expect(page.getByText('هاد الشي مش موجود بنظام الطلبات')).toBeVisible();
});

test('S17: «التحليلات» has five tabs, a level chip and a period; each tab says its finding (or that there is nothing yet) and keeps the table and the formula behind a tap', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/analytics');
  await expect(page).toHaveURL(/\/analytics\/products/);
  await expect(page.getByRole('heading', { name: 'التحليلات', level: 1 })).toBeVisible();
  const tabs = page.getByRole('group', { name: 'التبويب' });
  for (const name of ['المنتجات', 'الإعلانات', 'المخزون والعمر', 'الهدر', 'المصاريف']) await expect(tabs.getByRole('link', { name })).toBeVisible();
  const findingOrEmpty = page.getByRole('region', { name: 'الخلاصة' }).or(page.getByRole('heading', { name: /ما في/ }));
  await expect(findingOrEmpty.first()).toBeVisible();
  await checkLook(page, 'products', 's17');

  // the level chip: بلد shows the countries of the registry; the page keeps its tab
  await page.getByRole('group', { name: 'المستوى' }).getByRole('link', { name: 'بلد' }).click();
  await expect(page).toHaveURL(/level=COUNTRY/);
  await expect(page.getByRole('group', { name: 'بلد' }).getByRole('link').first()).toBeVisible();
  await checkLook(page, 'level', 's17');

  // the stock tab always has buckets once something was received; the formula is one tap away
  await page.goto('/analytics/stock');
  await expect(page.getByRole('region', { name: 'الخلاصة' }).or(page.getByRole('heading', { name: /ما في/ })).first()).toBeVisible();
  const behind = page.getByText('الجداول والمعادلة');
  if (await behind.count()) {
    await behind.click();
    await expect(page.getByLabel('المعادلة')).toContainText('عمر التخزين');
  }
  await checkLook(page, 'stock', 's17');

  for (const [path, shot] of [['ads', 'ads'], ['waste', 'waste'], ['expenses', 'expenses']] as const) {
    await page.goto(`/analytics/${path}`);
    await expect(page.getByRole('region', { name: 'الخلاصة' }).or(page.getByRole('heading', { name: /ما في/ })).first()).toBeVisible();
    await checkLook(page, shot, 's17');
  }
});

test('S18: keys of the systems are made once and revoked; the task link opens one task per document; an approved request waits as a draft until a person registers it', async ({ page }) => {
  const WS = 'http://127.0.0.1:4011';
  const wsKey = { headers: { authorization: 'Bearer test-fake-workspace-key' } };
  await page.request.post(`${WS}/__fake/reset`, wsKey);
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();

  // «رموز الأنظمة»: a key is shown once, opens its door, and stops opening it when revoked
  await page.goto('/links/tokens');
  await expect(page.getByRole('heading', { name: 'رموز الأنظمة', level: 1 })).toBeVisible();
  await expect(page.getByText('لسا ما عملت أي مفتاح.')).toBeVisible();
  await checkLook(page, 'tokens-empty', 's18');
  await page.getByRole('button', { name: 'مفتاح جديد' }).click();
  await page.waitForTimeout(500);
  const sheet = page.getByRole('dialog', { name: 'مفتاح جديد' });
  await sheet.getByLabel('اسم المفتاح').fill('مفتاح المهام');
  await sheet.getByLabel('لأي نظام؟').selectOption({ label: 'مدير المهمات' });
  await sheet.getByLabel('يقرا المخزون وأوامر التجميع').check();
  if (shots) await page.screenshot({ path: 'docs/screens/s18-token-new.png' });
  await sheet.getByRole('button', { name: 'اعمل المفتاح' }).click();
  await expect(sheet.getByText(/ما رح تقدر تشوفه مرة ثانية/)).toBeVisible();
  const key = (await sheet.locator('bdi').first().innerText()).trim();
  expect(key).toMatch(/^zk_/);
  if (shots) await page.screenshot({ path: 'docs/screens/s18-token-once.png' });
  await sheet.getByRole('button', { name: 'نسخته، سكّر' }).click();
  const door = (k?: string) => page.request.get('/api/v1/workspace/stock', k ? { headers: { authorization: `Bearer ${k}` } } : {});
  expect((await door()).status()).toBe(401);
  const got = await door(key);
  expect(got.status()).toBe(200);
  expect(JSON.stringify(await got.json())).not.toMatch(/value_base|unit_cost_base/); // made without the cost mark
  const row = page.getByRole('listitem').filter({ hasText: 'مفتاح المهام' });
  await expect(row.getByText('شغّال')).toBeVisible();
  await checkLook(page, 'tokens', 's18');
  await row.getByRole('button', { name: 'شو بيقدر يقرا؟' }).click();
  await expect(row.getByText('يقرا المخزون وأوامر التجميع')).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s18-token-open.png' });
  await row.getByRole('button', { name: 'إلغاء' }).click();
  await expect(row.getByText('ملغي')).toBeVisible();
  expect((await door(key)).status()).toBe(401);

  // the link's switches: every client is off until ticked
  await page.goto('/links/workspace');
  await expect(page.getByRole('heading', { name: 'مدير المهمات', level: 1 })).toBeVisible();
  await expect(page.getByLabel(/افتح مهام للأمين/)).not.toBeChecked();
  await expect(page.getByLabel(/استقبل الطلبات المعتمدة/)).not.toBeChecked();
  await checkLook(page, 'workspace', 's18');
  await page.getByLabel(/افتح مهام للأمين/).check();
  await page.getByLabel(/استقبل الطلبات المعتمدة/).check();
  await page.getByText('اللوحات والإعدادات').click();
  await page.getByLabel('لوحة الباقي').fill('board-1');
  if (shots) await page.screenshot({ path: 'docs/screens/s18-workspace-settings.png' });
  await page.getByRole('button', { name: 'احفظ', exact: true }).click();
  await expect(page.getByText('انحفظ')).toBeVisible();

  // link the task system (the stand-in): saving the card runs a pass that opens the periodic count of each warehouse, once
  await page.goto('/links');
  const card = page.getByRole('article', { name: 'مدير المهمات' });
  await expect(card.getByText('غير مربوط')).toBeVisible();
  await card.getByRole('button', { name: 'اربطه' }).click();
  const link = page.getByRole('dialog');
  await link.getByLabel('عنوان النظام').fill(WS);
  await link.getByLabel('المفتاح', { exact: true }).fill('test-fake-workspace-key');
  await link.getByLabel(/سر التوقيع/).fill('test-fake-workspace-signing');
  await link.getByLabel('شغّل الربط').check();
  await link.getByRole('button', { name: 'احفظ' }).click();
  await expect(link).toBeHidden();
  // wait for the count task itself: another task can land first, and «any task yet» then read too early (it failed once that way)
  await expect
    .poll(async () => ((await (await page.request.get(`${WS}/__fake/state`, wsKey)).json()) as { tasks: { title: string }[] }).tasks.some((t) => t.title.startsWith('جرد دوري')), { timeout: 30_000 })
    .toBe(true);
  // and for the first pass to finish: its tasks land one by one, and a count taken mid-pass made «nothing opens twice» look like it did
  const taskCount = async () => ((await (await page.request.get(`${WS}/__fake/state`, wsKey)).json()) as { tasks: unknown[] }).tasks.length;
  let settled = await taskCount();
  await expect
    .poll(async () => { await page.waitForTimeout(1200); const n = await taskCount(); const same = n === settled; settled = n; return same; }, { timeout: 30_000, intervals: [0] })
    .toBe(true);
  const first = (await (await page.request.get(`${WS}/__fake/state`, wsKey)).json()) as { tasks: { title: string }[] };
  await card.getByRole('button', { name: 'الإعدادات' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'جرّب الاتصال' }).click();
  await expect(page.getByRole('dialog').getByText(/اتصل تمام/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'احفظ' }).click(); // another pass: nothing opens twice
  await page.waitForTimeout(2500);
  const second = (await (await page.request.get(`${WS}/__fake/state`, wsKey)).json()) as { tasks: unknown[] };
  expect(second.tasks.length).toBe(first.tasks.length);

  // an approved request: the stand-in delivers it signed; it waits as a draft, and only saving it posts the expense
  const sent = await page.request.post(`${WS}/__fake/approve?request_id=req-e2e-1&purpose=expense&amount_minor=500&currency=USD&box=${encodeURIComponent('الصندوق الأول')}`, wsKey);
  expect((await sent.json()).delivered).toBe(201);
  const repeat = await page.request.post(`${WS}/__fake/approve?request_id=req-e2e-1&purpose=expense&amount_minor=500&currency=USD&box=${encodeURIComponent('الصندوق الأول')}`, wsKey);
  expect((await repeat.json()).delivered).toBe(200);
  await page.goto('/money/expenses');
  await page.getByRole('link', { name: /مصاريف بانتظار التسجيل \(1\)/ }).click();
  await expect(page.getByRole('heading', { name: 'مصاريف بانتظار التسجيل', level: 1 })).toBeVisible();
  await expect(page.getByText('طلب مصروف', { exact: true })).toHaveCount(1);
  await expect(page.getByText(/اختر المحفظة/)).toBeVisible();
  await checkLook(page, 'drafts', 's18');
  await page.getByRole('button', { name: 'سجّله مصروف' }).click();
  await page.waitForTimeout(500);
  const ne = page.getByRole('dialog', { name: 'سجّل المصروف' });
  await ne.getByRole('combobox', { name: 'نوع المصروف' }).click();
  await ne.getByRole('combobox', { name: 'نوع المصروف' }).fill('إشراف');
  await ne.getByRole('option', { name: 'رواتب — إشراف' }).click();
  await ne.getByLabel(/^المبلغ/).fill('5');
  await ne.getByLabel('انحسب من محفظة').selectOption({ label: 'دولار تجريبي (USD)' });
  await ne.getByRole('button', { name: 'عام', exact: true }).click();
  await ne.getByLabel('كيف ينقسم').selectOption({ label: 'بالتساوي' });
  if (shots) await page.screenshot({ path: 'docs/screens/s18-draft-save.png' });
  await ne.getByRole('button', { name: 'سجّل المصروف' }).click();
  await expect(page.getByText('ما في مصاريف بانتظار التسجيل.')).toBeVisible();
  await page.goto('/money/expenses');
  await expect(page.getByRole('link', { name: /مصاريف بانتظار التسجيل/ })).toHaveCount(0);
  expect(await page.getByText(/من طلب بتيم ذكي/).count()).toBeGreaterThan(0); // the note, behind «تفاصيل»
});

test('S19: with no provider the ready questions still answer and each number explains itself; a provider is linked, asked, its proposal waits in the inbox, is stopped by the red switch, approved once and taken back', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();

  // no provider: the page says so, the ready questions answer from the ERP itself, every number opens its formula
  await page.goto('/ai/assistant');
  await expect(page.getByRole('heading', { name: 'المساعد', level: 1 })).toBeVisible();
  await expect(page.getByText('ما في مزوّد ذكاء مربوط — الأرقام والشرح شغّالين عادي.')).toBeVisible();
  await checkLook(page, 'assistant-empty', 's19');
  await page.getByRole('button', { name: 'قديش رأس المال هلّق؟' }).click();
  const ans = page.getByRole('region', { name: 'الجواب' });
  await expect(ans.getByText(/رأس المال هلّق/)).toBeVisible();
  await expect(ans.getByText('من وين الأرقام؟')).toBeVisible();
  await ans.getByRole('button', { name: 'كيف انحسب؟' }).first().click();
  await expect(page.getByRole('dialog').getByText(/رأس المال = المحافظ/)).toBeVisible();
  await page.keyboard.press('Escape');
  await checkLook(page, 'assistant-ready', 's19');
  await page.getByLabel('سؤالك').fill('شو وضع المخزون؟');
  await page.getByRole('button', { name: 'اسأل', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'اربط مزوّد' })).toBeVisible();

  // the providers screen: empty, then one local stand-in is linked (the key is write-only)
  await page.goto('/ai/providers');
  await expect(page.getByRole('heading', { name: 'المزوّدون', level: 1 })).toBeVisible();
  await expect(page.getByText('ما في مزوّد مربوط')).toBeVisible();
  await expect(page.getByText(/تسجيل الدخول بحساب بدل المفتاح/)).toBeVisible();
  await checkLook(page, 'providers-empty', 's19');
  await page.getByRole('button', { name: 'مزوّد جديد' }).click();
  await page.waitForTimeout(500);
  const f = page.getByRole('dialog', { name: 'مزوّد جديد' });
  await f.getByLabel('الاسم', { exact: true }).fill('مزوّد تجريبي');
  await f.getByLabel('اسم الموديل').fill('test-model');
  await f.getByLabel(/العنوان/).fill('http://127.0.0.1:4012');
  await f.getByLabel('المفتاح', { exact: true }).fill('test-fake-ai-key');
  await f.getByLabel('ميزانية الشهر', { exact: false }).fill('50');
  await f.getByLabel(/محلّي/).check();
  if (shots) await page.screenshot({ path: 'docs/screens/s19-provider-new.png' });
  await f.getByRole('button', { name: 'احفظ' }).click();
  const row = page.getByRole('listitem').filter({ hasText: 'مزوّد تجريبي' });
  await expect(row.getByText('شغّال').first()).toBeVisible();
  await checkLook(page, 'providers', 's19');
  await row.getByRole('button', { name: 'التفاصيل' }).click();
  await expect(row.getByText(/محفوظ/)).toBeVisible();
  await expect(row.getByText('test-fake-ai-key')).toHaveCount(0);
  await row.getByRole('button', { name: 'جرّب' }).click();
  await expect(row.getByText('المزوّد ردّ — شغّال')).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s19-provider-open.png' });

  // a free question through the provider: it reads, proposes, and the proposal only waits
  await page.goto('/ai/assistant');
  await expect(page.getByText('ما في مزوّد ذكاء مربوط')).toHaveCount(0);
  await page.getByLabel('سؤالك').fill('اقترح شراء منتج تجريبي ١');
  await page.getByRole('button', { name: 'اسأل', exact: true }).click();
  const a2 = page.getByRole('region', { name: 'الجواب' });
  await expect(a2.getByText('اقترحت مسودة شراء 25 قطعة، وبتنتظر موافقتك.')).toBeVisible();
  await expect(a2.getByText('اقتراح انضاف لصندوق الموافقات')).toBeVisible();
  await checkLook(page, 'assistant-answer', 's19');

  // the inbox: one card, the red switch stops «وافق», resuming lets it through once, «تراجع» takes it back
  await a2.getByRole('link', { name: 'افتح صندوق الموافقات' }).click();
  await expect(page.getByRole('heading', { name: 'صندوق الموافقات', level: 1 })).toBeVisible();
  const card = page.getByRole('region', { name: 'اقتراح' });
  await expect(card.getByText(/مسودة شراء: منتج تجريبي ١ 25/)).toBeVisible();
  await expect(card.getByText(/المتاح قليل مقارنة بالطلب/)).toBeVisible();
  await checkLook(page, 'inbox', 's19');
  await card.getByRole('button', { name: 'كيف انحسب؟' }).click();
  await expect(page.getByRole('dialog').getByText(/المتاح = الموجود بالمخازن/)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'وقّف التنفيذ' }).click();
  await expect(page.getByText(/التنفيذ موقوف/)).toBeVisible();
  await expect(card.getByRole('button', { name: 'وافق' })).toBeDisabled();
  if (shots) await page.screenshot({ path: 'docs/screens/s19-inbox-stopped.png' });
  await page.getByRole('button', { name: 'شغّل التنفيذ' }).click();
  await expect(page.getByText(/التنفيذ موقوف/)).toHaveCount(0);
  await card.getByRole('button', { name: 'وافق' }).click();
  await expect(page.getByText('ما في شي بانتظارك')).toBeVisible();
  await page.getByRole('button', { name: 'شو انعمل قبل؟' }).click();
  const done = page.getByRole('listitem').filter({ hasText: 'مسودة شراء' });
  await expect(done.getByText('انعمل')).toBeVisible();
  await checkLook(page, 'inbox-done', 's19');
  await done.getByRole('button', { name: 'تراجع' }).click();
  await expect(done.getByText('تراجعنا عنه')).toBeVisible();
  if (shots) await page.screenshot({ path: 'docs/screens/s19-inbox-undone.png' });
});

test('the dashboard look: on a desktop the bar says where you are and «روح لشاشة…» opens a screen; the home is a dashboard, and the menu folds', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const page = await ctx.newPage();
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  const bar = page.locator('header.deskbar');
  await expect(bar).toBeVisible();
  const menu = page.getByRole('complementary', { name: 'القائمة' });
  await expect(menu.getByText(OWNER.name)).toBeVisible();
  // the home (1/1): four figures, the sales drawn beside the expenses by type, and the latest moves
  const home = page.locator('main');
  for (const name of ['رأس المال', 'المبيعات', 'المصاريف', 'الربح الحقيقي']) await expect(home.getByRole('link', { name: new RegExp(`^${name}: `) })).toBeVisible();
  await expect(home.getByRole('region', { name: 'المصاريف حسب النوع' })).toBeVisible();
  const chart = home.getByRole('region', { name: 'المبيعات', exact: true });
  await chart.getByRole('group', { name: /استعمل السهمين/ }).press('End');
  await expect(chart.locator('.tip')).toContainText('اللي قبلها');
  if (shots) await page.screenshot({ path: 'docs/screens/dashboard-home-desktop.png', fullPage: true });
  await chart.getByRole('button', { name: 'جدول' }).click();
  await expect(chart.getByRole('row')).toHaveCount(31); // a line per day and the head
  // the range lives in the address, and the table follows its filter
  await home.getByRole('navigation', { name: 'المدة' }).getByRole('link', { name: 'آخر 7 أيام' }).click();
  await page.waitForURL('**/?r=7d');
  await expect(home.getByText('آخر 7 أيام، مقارنة بالمدة اللي قبلها.')).toBeVisible();
  const moves = home.getByRole('region', { name: 'آخر حركات المخزون' });
  await moves.getByRole('button', { name: /^طلع/ }).click();
  await expect(moves.locator('tbody tr').first()).toBeVisible();
  for (const q of await moves.locator('tbody td:last-child').allInnerTexts()) expect(q.trim().startsWith('-')).toBe(true);
  await moves.getByLabel('دوّر على صنف أو مخزن').fill('ما في هيك صنف');
  await moves.getByRole('button', { name: 'شيل الفلتر' }).click();
  await expect(moves.locator('tbody tr')).not.toHaveCount(0);
  // the bell lists what waits; Escape closes it
  await bar.getByRole('button', { name: /ناطر قرارك/ }).click();
  await expect(bar.locator('.bell-pop')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar.locator('.bell-pop')).toHaveCount(0);
  // the menu folds to its pictures, and a reload keeps it so
  await menu.getByRole('button', { name: 'صغّر القائمة' }).click();
  await expect(menu).toHaveAttribute('data-mini', 'true');
  await page.reload();
  await expect(menu).toHaveAttribute('data-mini', 'true');
  if (shots) {
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(800); // the cards have risen in
    await page.screenshot({ path: 'docs/screens/dashboard-home-folded.png' });
  }
  await menu.getByRole('button', { name: 'كبّر القائمة' }).click();
  await expect(menu).not.toHaveAttribute('data-mini', 'true');
  await bar.getByLabel('روح لشاشة').fill('الاصناف');
  await expect(bar.getByRole('link', { name: /الأصناف/ })).toBeVisible();
  await bar.getByLabel('روح لشاشة').press('Enter');
  await page.waitForURL('**/stock/items');
  await expect(bar.locator('.where b')).toHaveText('الأصناف');
  await checkLook(page, 'dashboard-items-desktop');
  // the menu (1/1): the screen's section is open under its name; pressing another section opens it instead, a one-screen section is a link
  const rail = page.getByRole('navigation', { name: 'الأقسام' });
  await expect(page.getByRole('navigation', { name: 'المخزون' }).getByRole('link', { name: 'الأصناف' })).toHaveAttribute('aria-current', 'page');
  await rail.getByRole('button', { name: 'المال' }).click();
  await expect(page.getByRole('navigation', { name: 'المال' }).getByRole('link', { name: 'المحافظ' })).toBeVisible();
  await rail.getByRole('link', { name: 'الرئيسية' }).click();
  await page.waitForURL((u) => u.pathname === '/');
  await expect(page.locator('#side-panel')).toHaveCount(0);
  await ctx.close();
  // on the phone (the default 360) the desk bar is not there; the phone bars are
  const pctx = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const phone = await pctx.newPage();
  await login(phone, OWNER);
  await expect(phone.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await expect(phone.locator('header.deskbar')).toBeHidden();
  await expect(phone.getByRole('navigation', { name: 'الشاشات الأساسية' })).toBeVisible();
  await checkLook(phone, 'dashboard-home-phone');
  await pctx.close();
});

test('link readiness: a card per country with ticked lines, fits 360, and switches nothing', async ({ page }) => {
  await login(page, OWNER);
  // wait for the sign-in to land: going on at once beat the session cookie and opened the login page (zero cards)
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.goto('/links/status');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // a card per active country, six lines each
  const cards = page.locator('main section.card');
  await expect(cards.first()).toBeVisible();
  await expect(cards.first().locator('li')).toHaveCount(6);
  // read-only: no switch of any kind on this screen
  await expect(page.locator('input[type="checkbox"], [role="switch"]')).toHaveCount(0);
  await checkLook(page, 'link-readiness', 'step4');
  if (shots) await page.screenshot({ path: 'docs/screens/step4-link-readiness.png', fullPage: true });
});

test('«تعرّف أكتر»: one press from the menu explains every section, and a screen opens from its explanation', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
  await page.getByRole('button', { name: 'المزيد' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'تعرّف أكتر' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'تعرّف أكتر' })).toBeVisible();
  await checkLook(page, 'learn-more', 'step5');
  // closed at first; a press opens one section in place
  const screens = page.getByRole('region', { name: 'كل شاشة شو بتعمل' });
  const wallets = screens.getByRole('link', { name: /^المحافظ/ });
  await expect(wallets).toBeHidden();
  await screens.locator('summary').filter({ hasText: 'المال' }).first().click();
  await expect(wallets).toBeVisible();
  // everything open at once still fits the phone
  await page.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
  await checkLook(page, 'learn-more-open', 'step5');
  await wallets.click();
  await expect(page).toHaveURL(/\/money\/wallets$/);
});

// Keep this one LAST: after five wrong passwords the next sign-in from the same browser waits out the lock, so any test after
// it that signs in lands on the login page (that is how «link readiness» once saw no cards).
test('five wrong passwords lock that account with a countdown, and the button waits', async ({ page }) => {
  for (let i = 0; i < 5; i++) {
    await login(page, { email: KEEPER.email, password: `wrong-${i}-password` });
    // Each answer lands before the next try: opening the page again mid-answer drops that try, and four tries lock nothing.
    await expect(page.locator('form [role="alert"]')).toBeVisible();
  }
  await expect(page.getByText(/استنى \d+ ثانية/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'ادخل' })).toBeDisabled();
  await checkLook(page, 'login-locked');
});
