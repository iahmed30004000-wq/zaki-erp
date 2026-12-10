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
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `${name}: sideways scroll`).toBeLessThanOrEqual(0);
  const filled = await page.locator('.btn-primary:visible').count();
  expect(filled, `${name}: filled buttons`).toBeLessThanOrEqual(1);
  const small = await page.evaluate(() => {
    const out: string[] = [];
    document.querySelectorAll<HTMLElement>('button, a.btn, a.chipbtn, a.navitem, .bottombar a, input:not([type=hidden]):not([type=checkbox]), select').forEach((el) => {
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
  if (shots) await page.screenshot({ path: `docs/screens/${step}-${name}.png`, fullPage: false });
}

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('الإيميل').fill(who.email);
  await page.getByLabel('كلمة المرور', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: 'ادخل' }).click();
}

test.describe.configure({ mode: 'serial' });

test('first run: the setup link creates the owner, once', async ({ page }) => {
  await page.goto('/setup?token=wrong');
  await expect(page.getByText('الرابط مو صح')).toBeVisible();
  await page.goto(`/setup?token=${TOKEN}`);
  await checkLook(page, 'setup');
  await page.getByLabel('الاسم').fill(OWNER.name);
  await page.getByLabel('الإيميل').fill(OWNER.email);
  await page.getByLabel('كلمة المرور (10 أحرف أو أكتر)').fill(OWNER.password);
  await page.getByRole('button', { name: 'ابدأ' }).click();
  await expect(page.getByRole('heading', { name: /أهلين/ })).toBeVisible();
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
  await k.getByRole('button', { name: 'المزيد' }).click();
  await expect(k.getByRole('dialog').getByText('الرئيسية')).toHaveCount(0);
  await k.keyboard.press('Escape');

  // «ارجع لترتيب المالك»
  await k.getByRole('button', { name: 'ارجع لترتيب المالك' }).click();
  await k.waitForLoadState('networkidle');
  await k.getByRole('button', { name: 'المزيد' }).click();
  await expect(k.getByRole('dialog').getByText('الرئيسية')).toBeVisible();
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

test('five wrong passwords lock that account with a countdown, and the button waits', async ({ page }) => {
  for (let i = 0; i < 5; i++) await login(page, { email: KEEPER.email, password: `wrong-${i}-password` });
  await expect(page.getByText(/استنى \d+ ثانية/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'ادخل' })).toBeDisabled();
  await checkLook(page, 'login-locked');
});
