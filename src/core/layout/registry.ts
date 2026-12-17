/**
 * The surfaces a role's layout can arrange (data: LayoutPreset.surface / UserLayout.surface) and the entries each one offers.
 * Screens register here as they are built; an entry is code (a door that exists), its order and visibility are data.
 */
export interface NavItem {
  id: string;
  href: string;
  label: string;
  /** A shorter word for the phone's bottom bar, where a long name is cut off. */
  short?: string;
  icon: string;
  /** Needs this key to appear. Null = every signed-in person. */
  permission: string | null;
  /** Other keys that also show it (a screen two roles share: one asks, one decides). */
  alsoFor?: string[];
  group: string;
}

export const NAV_GROUPS: { key: string; label: string }[] = [
  { key: 'home', label: 'الرئيسية' },
  { key: 'stock', label: 'المخزون' },
  { key: 'general', label: 'الإدارة العامة' },
  { key: 'money', label: 'المال' },
  { key: 'ai', label: 'الذكاء' },
  { key: 'me', label: 'أنا' },
  { key: 'admin', label: 'الإعدادات' },
];

export const NAV_ITEMS: NavItem[] = [
  { id: 'home', href: '/', label: 'الرئيسية', icon: 'bar-chart', permission: 'dashboard.view', group: 'home' },
  { id: 'receive', href: '/stock/receive', label: 'استلام دفعة', short: 'استلام', icon: 'download', permission: 'batches.receive', group: 'stock' },
  { id: 'purchase-drafts', href: '/stock/purchase-drafts', label: 'مسودات الشراء', short: 'مسودات', icon: 'list', permission: 'batches.receive', group: 'stock' },
  { id: 'assembly', href: '/stock/assembly', label: 'أوامر التجميع', short: 'التجميع', icon: 'refresh', permission: 'assembly.open', group: 'stock' },
  { id: 'stock-transfers', href: '/stock/transfers', label: 'النقل بين المخازن', short: 'النقل', icon: 'refresh', permission: 'transfers.send', group: 'stock' },
  { id: 'counts', href: '/stock/counts', label: 'الجرد', icon: 'check', permission: 'counts.count', alsoFor: ['counts.approve'], group: 'stock' },
  { id: 'damage', href: '/stock/damage', label: 'الإتلاف', icon: 'close', permission: 'damage.request', alsoFor: ['damage.approve'], group: 'stock' },
  { id: 'reconcile', href: '/stock/reconcile', label: 'مطابقة المخزون', short: 'المطابقة', icon: 'check', permission: 'links.manage', group: 'stock' },
  { id: 'moves', href: '/stock/moves', label: 'حركات المخزون', short: 'الحركات', icon: 'history', permission: 'items.view', group: 'stock' },
  { id: 'items', href: '/stock/items', label: 'الأصناف', icon: 'database', permission: 'items.view', group: 'stock' },
  { id: 'unlinked', href: '/stock/unlinked', label: 'منتجات بلا ربط', short: 'بلا ربط', icon: 'refresh', permission: 'items.manage', group: 'stock' },
  { id: 'analytics', href: '/analytics', label: 'التحليلات', icon: 'bar-chart', permission: 'analytics.view', group: 'general' },
  { id: 'g-countries', href: '/general/countries', label: 'البلدان', icon: 'cloud', permission: 'admin.countries', group: 'general' },
  { id: 'g-warehouses', href: '/general/warehouses', label: 'المخازن', icon: 'inbox', permission: 'admin.warehouses', group: 'general' },
  { id: 'g-units', href: '/general/units', label: 'الوحدات', icon: 'filter', permission: 'admin.units', group: 'general' },
  { id: 'g-categories', href: '/general/categories', label: 'التصنيفات', icon: 'database', permission: 'admin.units', group: 'general' },
  { id: 'g-suppliers', href: '/general/suppliers', label: 'الموردون والمصانع', short: 'الموردون', icon: 'user', permission: 'admin.suppliers', group: 'general' },
  { id: 'g-cost-types', href: '/general/cost-types', label: 'أنواع تكاليف الدفعة', short: 'التكاليف', icon: 'bar-chart', permission: 'admin.cost_types', group: 'general' },
  { id: 'g-expense-types', href: '/general/expense-types', label: 'أنواع المصاريف', short: 'المصاريف', icon: 'time', permission: 'admin.expense_types', group: 'general' },
  { id: 'g-damage-reasons', href: '/general/damage-reasons', label: 'أسباب الإتلاف', short: 'الإتلاف', icon: 'close', permission: 'admin.damage_reasons', group: 'general' },
  { id: 'g-links', href: '/general/links', label: 'ربط المتاجر بالمخازن', short: 'ربط المخازن', icon: 'refresh', permission: 'admin.warehouses', group: 'general' },
  { id: 'g-stores', href: '/general/stores', label: 'المتاجر', icon: 'cloud', permission: 'links.manage', group: 'general' },
  { id: 'capital', href: '/money/capital', label: 'رأس المال', icon: 'database', permission: 'capital.view', group: 'money' },
  { id: 'profit', href: '/money/profit', label: 'الأرباح', icon: 'bar-chart', permission: 'profit.view', group: 'money' },
  { id: 'wallets', href: '/money/wallets', label: 'المحافظ', icon: 'inbox', permission: 'wallets.view', group: 'money' },
  { id: 'transfers', href: '/money/transfers', label: 'التحويلات', icon: 'arrow-left', permission: 'wallets.view', group: 'money' },
  { id: 'receivables', href: '/money/receivables', label: 'المستحقات', short: 'المستحقات', icon: 'inbox', permission: 'receivables.view', group: 'money' },
  { id: 'closing', href: '/money/closing', label: 'الإغلاق اليومي', short: 'الإغلاق', icon: 'check', permission: 'wallets.view', group: 'money' },
  { id: 'expenses', href: '/money/expenses', label: 'المصاريف', icon: 'arrow-up', permission: 'wallets.view', group: 'money' },
  { id: 'ads', href: '/money/ads', label: 'الإعلانات', icon: 'bar-chart', permission: 'ads.approve', group: 'money' },
  { id: 'partners', href: '/money/partners', label: 'الشركاء', icon: 'group', permission: 'partners.draw', group: 'money' },
  { id: 'rates', href: '/admin/rates', label: 'أسعار الصرف', short: 'الصرف', icon: 'refresh', permission: 'rates.view', group: 'money' },
  { id: 'ledger', href: '/money/ledger', label: 'دفتر القيود', short: 'القيود', icon: 'database', permission: 'ledger.view', group: 'money' },
  { id: 'assistant', href: '/ai/assistant', label: 'المساعد', icon: 'search', permission: 'ai.use', group: 'ai' },
  { id: 'inbox', href: '/ai/inbox', label: 'صندوق الموافقات', short: 'الموافقات', icon: 'inbox', permission: 'proposals.decide', group: 'ai' },
  { id: 'providers', href: '/ai/providers', label: 'المزوّدون', icon: 'cloud', permission: 'ai.settings', group: 'ai' },
  { id: 'mine', href: '/me/layout', label: 'ترتيبي', icon: 'user', permission: null, group: 'me' },
  { id: 'security', href: '/me/security', label: 'أمان حسابي', short: 'أماني', icon: 'lock', permission: null, group: 'me' },
  { id: 'users', href: '/admin/users', label: 'المستخدمين', icon: 'group', permission: 'users.manage', group: 'admin' },
  { id: 'roles', href: '/admin/roles', label: 'الأدوار والصلاحيات', short: 'الأدوار', icon: 'lock', permission: 'roles.manage', group: 'admin' },
  { id: 'layout', href: '/admin/layout', label: 'ترتيب الواجهة', short: 'الترتيب', icon: 'settings', permission: 'layout.manage', group: 'admin' },
  { id: 'links', href: '/links', label: 'الربط', icon: 'refresh', permission: 'links.manage', group: 'admin' },
  { id: 'themes', href: '/admin/themes', label: 'الثيمات', icon: 'image', permission: null, group: 'admin' },
  { id: 'audit', href: '/admin/audit', label: 'سجل التدقيق', icon: 'history', permission: 'audit.view', group: 'admin' },
];

export interface SurfaceDef {
  /** The value stored in `surface`. */
  surface: string;
  label: string;
  note: string;
  entries: { id: string; label: string }[];
}

export const DASHBOARD_CARDS = [
  { id: 'start', label: 'ابدأ من هون' },
  { id: 'capital', label: 'رأس المال' },
  { id: 'profit', label: 'الربح الحقيقي هالشهر' },
];
export const USERS_COLUMNS = [
  { id: 'name', label: 'الاسم' },
  { id: 'email', label: 'الإيميل' },
  { id: 'role', label: 'الدور' },
  { id: 'status', label: 'الحالة' },
  { id: 'scope', label: 'نطاق المخازن' },
];
export const AUDIT_COLUMNS = [
  { id: 'at', label: 'الوقت' },
  { id: 'who', label: 'مين' },
  { id: 'action', label: 'شو صار' },
  { id: 'entity', label: 'على شو' },
];

export function surfaces(): SurfaceDef[] {
  return [
    { surface: 'SIDEBAR', label: 'القائمة', note: 'أسطر القائمة الجانبية وأزرار الشريط السفلي بالموبايل', entries: NAV_ITEMS.map((n) => ({ id: n.id, label: n.label })) },
    { surface: 'DASHBOARD', label: 'بطاقات الرئيسية', note: 'البطاقات اللي بتظهر بالرئيسية', entries: DASHBOARD_CARDS },
    { surface: 'TABLE:users', label: 'جدول المستخدمين', note: 'أعمدة جدول المستخدمين', entries: USERS_COLUMNS },
    { surface: 'TABLE:audit', label: 'جدول سجل التدقيق', note: 'أعمدة جدول السجل', entries: AUDIT_COLUMNS },
  ];
}

export function surfaceDef(surface: string): SurfaceDef | undefined {
  return surfaces().find((s) => s.surface === surface);
}

/** The menu this person is allowed to see before any arrangement. */
export function visibleNav(permissions: ReadonlySet<string>): NavItem[] {
  return NAV_ITEMS.filter((n) => n.permission === null || permissions.has(n.permission) || (n.alsoFor ?? []).some((k) => permissions.has(k)));
}
