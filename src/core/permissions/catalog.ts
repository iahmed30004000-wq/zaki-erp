/**
 * The one catalogue of permission keys (02-architecture.md §9). One screen, «الأدوار والصلاحيات», edits who holds what.
 * A key is code (it names a door); who holds it is data (RolePermission rows the owner edits).
 */
export interface PermissionGroup {
  key: string;
  label: string;
  keys: { key: string; label: string }[];
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  { key: 'home', label: 'الرئيسية', keys: [{ key: 'dashboard.view', label: 'شوف الرئيسية' }] },
  {
    key: 'admin',
    label: 'الإدارة العامة',
    keys: [
      { key: 'admin.countries', label: 'الدول' },
      { key: 'admin.warehouses', label: 'المخازن' },
      { key: 'admin.links', label: 'الربط مع الأنظمة' },
      { key: 'admin.units', label: 'الوحدات والتصنيفات' },
      { key: 'admin.suppliers', label: 'الموردين والمصانع' },
      { key: 'admin.expense_types', label: 'أنواع المصاريف' },
      { key: 'admin.damage_reasons', label: 'أسباب الإتلاف' },
      { key: 'admin.cost_types', label: 'أنواع تكاليف الدفعة' },
    ],
  },
  {
    key: 'items',
    label: 'المنتجات والمكوّنات',
    keys: [
      { key: 'items.view', label: 'شوف المنتجات والمكوّنات' },
      { key: 'items.manage', label: 'عدّل المنتجات والوصفات' },
      { key: 'costs.view', label: 'شوف الأسعار والكلف' },
    ],
  },
  {
    key: 'stock',
    label: 'المخزون',
    keys: [
      { key: 'batches.receive', label: 'استلام دفعة' },
      { key: 'batches.add_cost', label: 'أضف كلفة على دفعة' },
      { key: 'assembly.open', label: 'افتح أمر تجميع' },
      { key: 'assembly.pull', label: 'اسحب مكوّنات' },
      { key: 'assembly.finish', label: 'خلّص أمر تجميع' },
      { key: 'transfers.send', label: 'أرسل تحويل' },
      { key: 'transfers.receive', label: 'استلم تحويل' },
      { key: 'damage.request', label: 'اطلب إتلاف' },
      { key: 'damage.approve', label: 'وافق على الإتلاف' },
      { key: 'counts.count', label: 'اعمل جرد' },
      { key: 'counts.approve', label: 'وافق على الجرد' },
    ],
  },
  {
    key: 'money',
    label: 'المال',
    keys: [
      { key: 'wallets.view', label: 'شوف المحافظ' },
      { key: 'wallets.manage', label: 'ادِر المحافظ' },
      { key: 'wallets.move', label: 'حرّك مبلغ' },
      { key: 'wallets.transfer', label: 'حوّل بين المحافظ' },
      { key: 'closing.record', label: 'سجّل الإقفال اليومي' },
      { key: 'closing.approve', label: 'وافق على الإقفال' },
      { key: 'expenses.create', label: 'سجّل مصروف' },
      { key: 'expenses.void', label: 'ألغِ مصروف' },
      { key: 'ads.topup', label: 'اشحن حساب إعلانات' },
      { key: 'ads.approve', label: 'وافق على الإعلانات' },
      { key: 'receivables.view', label: 'شوف المستحقات' },
      { key: 'receivables.settle', label: 'سوّي المستحقات' },
      { key: 'partners.manage', label: 'ادِر الشركاء' },
      { key: 'partners.draw', label: 'سحب شريك' },
      { key: 'rates.view', label: 'شوف أسعار الصرف' },
      { key: 'rates.manage', label: 'اكتب أسعار الصرف' },
      { key: 'accounting.manage', label: 'قواعد الحساب (تشغيل وإطفاء)' },
    ],
  },
  {
    key: 'reports',
    label: 'التقارير',
    keys: [
      { key: 'capital.view', label: 'شوف رأس المال' },
      { key: 'profit.view', label: 'شوف الربح' },
      { key: 'analytics.view', label: 'شوف التحليلات' },
      { key: 'ledger.view', label: 'شوف دفتر القيود' },
    ],
  },
  {
    key: 'ai',
    label: 'الذكاء الاصطناعي',
    keys: [
      { key: 'ai.use', label: 'استخدم المساعد' },
      { key: 'ai.settings', label: 'إعدادات المساعد' },
      { key: 'proposals.decide', label: 'قرّر بالمقترحات' },
    ],
  },
  {
    key: 'system',
    label: 'النظام',
    keys: [
      { key: 'links.manage', label: 'ادِر الروابط' },
      { key: 'tokens.manage', label: 'ادِر مفاتيح الربط' },
      { key: 'users.manage', label: 'ادِر المستخدمين' },
      { key: 'roles.manage', label: 'ادِر الأدوار والصلاحيات' },
      { key: 'layout.manage', label: 'رتّب الواجهة للأدوار' },
      { key: 'audit.view', label: 'شوف سجل التدقيق' },
    ],
  },
];

export const ALL_PERMISSION_KEYS: string[] = PERMISSION_GROUPS.flatMap((g) => g.keys.map((k) => k.key));

export function isPermissionKey(k: string): boolean {
  return ALL_PERMISSION_KEYS.includes(k);
}

export function permissionLabel(key: string): string {
  for (const g of PERMISSION_GROUPS) for (const k of g.keys) if (k.key === key) return k.label;
  return key;
}

/**
 * The seeded system roles. Names and sets are DATA from the first save on: the owner renames, copies and edits them,
 * and «إرجاع للافتراضي» restores exactly what is written here.
 */
export interface SystemRoleSeed {
  code: string;
  name: string;
  keys: string[];
}

const READ = ['dashboard.view', 'items.view'];

export const SYSTEM_ROLE_SEEDS: SystemRoleSeed[] = [
  { code: 'owner', name: 'المالك', keys: ALL_PERMISSION_KEYS },
  {
    code: 'accountant',
    name: 'محاسب',
    keys: [
      ...READ, 'costs.view', 'wallets.view', 'wallets.manage', 'wallets.move', 'wallets.transfer', 'closing.record', 'closing.approve',
      'admin.expense_types', 'admin.cost_types', 'admin.damage_reasons', 'expenses.create', 'expenses.void', 'ads.topup', 'ads.approve', 'receivables.view', 'receivables.settle', 'partners.manage',
      'partners.draw', 'rates.view', 'rates.manage', 'capital.view', 'profit.view', 'analytics.view', 'ledger.view', 'audit.view',
    ],
  },
  {
    code: 'keeper',
    name: 'أمين مستودع',
    keys: [...READ, 'batches.receive', 'transfers.send', 'transfers.receive', 'damage.request', 'counts.count'],
  },
  {
    code: 'assembler',
    name: 'مسؤول تجميع',
    keys: [...READ, 'assembly.open', 'assembly.pull', 'assembly.finish', 'batches.add_cost'],
  },
  { code: 'checker', name: 'مدقّق (اليد الثانية)', keys: [...READ, 'damage.approve', 'counts.approve', 'closing.approve'] },
  { code: 'viewer', name: 'قراءة فقط', keys: READ },
];

export function hasPermission(held: ReadonlySet<string> | readonly string[], key: string): boolean {
  return Array.isArray(held) ? held.includes(key) : (held as ReadonlySet<string>).has(key);
}
