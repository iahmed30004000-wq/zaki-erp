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

/**
 * The menu's groups, in the plan's order (`docs/plan/04-ui.md` §3): الرئيسية · المخزون · المال · التحليلات · الذكاء ·
 * الإدارة العامة · الربط · الإدارة — then «أنا», a person's own two screens, and «تعرّف أكتر» last. Each screen sits in the group §5 lists it under.
 * The group a line belongs to is code; its order and whether it shows are the owner's data («ترتيب الواجهة»).
 */
export const NAV_GROUPS: { key: string; label: string; /** its picture on the desktop rail (29/12 «شكل جديد») */ icon: string; /** in the second part of the desktop menu, under «الإعدادات» (1/1) */ setup?: boolean }[] = [
  { key: 'home', label: 'الرئيسية', icon: 'rocket' },
  { key: 'stock', label: 'المخزون', icon: 'database' },
  { key: 'money', label: 'المال', icon: 'inbox' },
  { key: 'analytics', label: 'التحليلات', icon: 'bar-chart' },
  { key: 'ai', label: 'الذكاء', icon: 'mic' },
  { key: 'general', label: 'الإدارة العامة', icon: 'cloud', setup: true },
  { key: 'links', label: 'الربط', icon: 'refresh', setup: true },
  { key: 'admin', label: 'الإدارة', icon: 'settings', setup: true },
  { key: 'me', label: 'أنا', icon: 'user', setup: true },
  // 1/1 (owner): one place to press that explains the whole system. A section of one screen, so it is a plain link on the rail.
  { key: 'learn', label: 'تعرّف أكتر', icon: 'information', setup: true },
];

export const NAV_ITEMS: NavItem[] = [
  // ORDER: the lines' original order — a role with no saved bottom bar gets the first four it may open, unchanged. The group a line shows under is its `group` (NAV_GROUPS), not its place here.
  { id: 'home', href: '/', label: 'الرئيسية', icon: 'rocket', permission: 'dashboard.view', group: 'home' },
  { id: 'receive', href: '/stock/receive', label: 'استلام دفعة', short: 'استلام', icon: 'download', permission: 'batches.receive', group: 'stock' },
  { id: 'purchase-drafts', href: '/stock/purchase-drafts', label: 'مسودات الشراء', short: 'مسودات', icon: 'edit', permission: 'batches.receive', group: 'stock' },
  { id: 'assembly', href: '/stock/assembly', label: 'أوامر التجميع', short: 'التجميع', icon: 'scissors', permission: 'assembly.open', group: 'stock' },
  { id: 'stock-transfers', href: '/stock/transfers', label: 'النقل بين المخازن', short: 'النقل', icon: 'external-link', permission: 'transfers.send', group: 'stock' },
  { id: 'counts', href: '/stock/counts', label: 'الجرد', icon: 'check', permission: 'counts.count', alsoFor: ['counts.approve'], group: 'stock' },
  { id: 'damage', href: '/stock/damage', label: 'الإتلاف', icon: 'delete', permission: 'damage.request', alsoFor: ['damage.approve'], group: 'stock' },
  { id: 'reconcile', href: '/stock/reconcile', label: 'مطابقة المخزون', short: 'المطابقة', icon: 'error-warning', permission: 'links.manage', group: 'stock' },
  { id: 'moves', href: '/stock/moves', label: 'حركات المخزون', short: 'الحركات', icon: 'history', permission: 'items.view', group: 'stock' },
  { id: 'items', href: '/stock/items', label: 'الأصناف', icon: 'database', permission: 'items.view', group: 'stock' },
  { id: 'unlinked', href: '/stock/unlinked', label: 'منتجات بلا ربط', short: 'بلا ربط', icon: 'lock-unlock', permission: 'items.manage', group: 'stock' },
  { id: 'analytics', href: '/analytics', label: 'التحليلات', icon: 'bar-chart', permission: 'analytics.view', group: 'analytics' },
  { id: 'g-countries', href: '/general/countries', label: 'البلدان', icon: 'cloud', permission: 'admin.countries', group: 'general' },
  { id: 'g-warehouses', href: '/general/warehouses', label: 'المخازن', icon: 'inbox', permission: 'admin.warehouses', group: 'general' },
  { id: 'g-units', href: '/general/units', label: 'الوحدات', icon: 'filter', permission: 'admin.units', group: 'general' },
  { id: 'g-categories', href: '/general/categories', label: 'التصنيفات', icon: 'menu', permission: 'admin.units', group: 'general' },
  { id: 'g-suppliers', href: '/general/suppliers', label: 'الموردون والمصانع', short: 'الموردون', icon: 'user', permission: 'admin.suppliers', group: 'general' },
  { id: 'g-cost-types', href: '/general/cost-types', label: 'أنواع تكاليف الدفعة', short: 'التكاليف', icon: 'upload', permission: 'admin.cost_types', group: 'general' },
  { id: 'g-expense-types', href: '/general/expense-types', label: 'أنواع المصاريف', short: 'المصاريف', icon: 'time', permission: 'admin.expense_types', group: 'general' },
  { id: 'g-damage-reasons', href: '/general/damage-reasons', label: 'أسباب الإتلاف', short: 'الإتلاف', icon: 'alert', permission: 'admin.damage_reasons', group: 'general' },
  { id: 'g-links', href: '/general/links', label: 'ربط المتاجر بالمخازن', short: 'ربط المخازن', icon: 'chevron-left', permission: 'admin.warehouses', group: 'general' },
  { id: 'g-stores', href: '/general/stores', label: 'المتاجر', icon: 'eye', permission: 'links.manage', group: 'general' },
  { id: 'capital', href: '/money/capital', label: 'رأس المال', icon: 'information', permission: 'capital.view', group: 'money' },
  { id: 'profit', href: '/money/profit', label: 'الأرباح', icon: 'chevron-up', permission: 'profit.view', group: 'money' },
  { id: 'wallets', href: '/money/wallets', label: 'المحافظ', icon: 'inbox', permission: 'wallets.view', group: 'money' },
  { id: 'transfers', href: '/money/transfers', label: 'التحويلات', icon: 'arrow-left', permission: 'wallets.view', group: 'money' },
  { id: 'receivables', href: '/money/receivables', label: 'المستحقات', short: 'المستحقات', icon: 'arrow-down', permission: 'receivables.view', group: 'money' },
  { id: 'closing', href: '/money/closing', label: 'الإغلاق اليومي', short: 'الإغلاق', icon: 'time', permission: 'wallets.view', group: 'money' },
  { id: 'expenses', href: '/money/expenses', label: 'المصاريف', icon: 'arrow-up', permission: 'wallets.view', group: 'money' },
  { id: 'ads', href: '/money/ads', label: 'الإعلانات', icon: 'film', permission: 'ads.approve', group: 'money' },
  { id: 'partners', href: '/money/partners', label: 'الشركاء', icon: 'group', permission: 'partners.draw', group: 'money' },
  { id: 'oms-figures', href: '/money/oms-figures', label: 'أرقام نظام الطلبات', short: 'الطلبات', icon: 'eye', permission: 'profit.view', group: 'money' },
  { id: 'rates', href: '/admin/rates', label: 'أسعار الصرف', short: 'الصرف', icon: 'refresh', permission: 'rates.view', group: 'general' },
  { id: 'ledger', href: '/money/ledger', label: 'دفتر القيود', short: 'القيود', icon: 'copy', permission: 'ledger.view', group: 'money' },
  { id: 'assistant', href: '/ai/assistant', label: 'المساعد', icon: 'search', permission: 'ai.use', group: 'ai' },
  { id: 'inbox', href: '/ai/inbox', label: 'صندوق الموافقات', short: 'الموافقات', icon: 'play', permission: 'proposals.decide', group: 'ai' },
  { id: 'providers', href: '/ai/providers', label: 'المزوّدون', icon: 'cloud', permission: 'ai.settings', group: 'ai' },
  { id: 'mine', href: '/me/layout', label: 'ترتيبي', icon: 'user', permission: null, group: 'me' },
  { id: 'security', href: '/me/security', label: 'أمان حسابي', short: 'أماني', icon: 'lock', permission: null, group: 'me' },
  { id: 'users', href: '/admin/users', label: 'المستخدمين', icon: 'group', permission: 'users.manage', group: 'admin' },
  { id: 'roles', href: '/admin/roles', label: 'الأدوار والصلاحيات', short: 'الأدوار', icon: 'eye-off', permission: 'roles.manage', group: 'admin' },
  { id: 'layout', href: '/admin/layout', label: 'ترتيب الواجهة', short: 'الترتيب', icon: 'settings', permission: 'layout.manage', group: 'admin' },
  { id: 'links', href: '/links', label: 'الأنظمة', icon: 'refresh', permission: 'links.manage', group: 'links' },
  { id: 'link-tokens', href: '/links/tokens', label: 'رموز الأنظمة', short: 'الرموز', icon: 'lock', permission: 'links.manage', group: 'links' },
  { id: 'link-status', href: '/links/status', label: 'جاهزية الربط', short: 'الجاهزية', icon: 'check', permission: 'links.manage', group: 'links' },
  { id: 'link-workspace', href: '/links/workspace', label: 'مدير المهمات', short: 'المهمات', icon: 'external-link', permission: 'links.manage', group: 'links' },
  { id: 'accounting', href: '/admin/accounting', label: 'قواعد الحساب', short: 'القواعد', icon: 'edit', permission: 'accounting.manage', group: 'admin' },
  { id: 'themes', href: '/admin/themes', label: 'الثيمات', icon: 'image', permission: null, group: 'admin' },
  { id: 'audit', href: '/admin/audit', label: 'سجل التدقيق', icon: 'history', permission: 'audit.view', group: 'admin' },
  { id: 'learn', href: '/learn', label: 'تعرّف أكتر', icon: 'information', permission: null, group: 'learn' },
];

export interface SurfaceDef {
  /** The value stored in `surface`. */
  surface: string;
  label: string;
  note: string;
  entries: { id: string; label: string }[];
}

/** 1/1 (owner): the home is a dashboard — four figures, a drawing beside a breakdown, and a table of the latest moves. */
export const DASHBOARD_CARDS = [
  { id: 'start', label: 'ابدأ من هون' },
  { id: 'capital', label: 'رأس المال' },
  { id: 'sales', label: 'المبيعات' },
  { id: 'expenses', label: 'المصاريف' },
  { id: 'profit', label: 'الربح الحقيقي' },
  { id: 'chart', label: 'رسم المبيعات' },
  { id: 'types', label: 'المصاريف حسب النوع' },
  // 28/12: the link with the orders system, and what waits for this person's decision.
  { id: 'links', label: 'الربط مع نظام الطلبات' },
  { id: 'waiting', label: 'ناطر قرارك' },
  { id: 'moves', label: 'آخر حركات المخزون' },
];
export const USERS_COLUMNS = [
  { id: 'name', label: 'الاسم' },
  { id: 'email', label: 'الإيميل' },
  { id: 'role', label: 'الدور' },
  { id: 'status', label: 'الحالة' },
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
