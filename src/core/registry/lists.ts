/**
 * الإدارة العامة: the seven lists every form names (02 §6). Each is described here as DATA — its fields, its words and the key that guards it —
 * so one screen, one set of actions and one API serve all of them, and a later step adds a field in one place.
 * Values travel as strings (forms and JSON alike); the service turns them into typed rows.
 */
export const LIST_KEYS = ['countries', 'warehouses', 'units', 'categories', 'suppliers', 'cost-types', 'expense-types', 'damage-reasons'] as const;
export type ListKey = (typeof LIST_KEYS)[number];
export const isListKey = (v: string): v is ListKey => (LIST_KEYS as readonly string[]).includes(v);

export interface Opt {
  id: string;
  label: string;
}

export type FieldKind = 'text' | 'int' | 'decimal' | 'select' | 'ref' | 'user';

export interface FieldDef {
  id: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  /** for `select` */
  options?: Opt[];
  /** for `ref`: the list this field points at */
  ref?: ListKey;
  /** an identifier, a code or a number: drawn left-to-right */
  ltr?: boolean;
  hint?: string;
}

export interface ListDef {
  key: ListKey;
  label: string;
  /** «جديد» sentence: «بلد جديد», «مخزن جديد» … */
  newLabel: string;
  model: 'country' | 'warehouse' | 'unit' | 'category' | 'supplier' | 'costType' | 'expenseType' | 'damageReason';
  permission: string;
  /** What the owner calls an empty list. */
  emptyTitle: string;
  emptySentence: string;
  fields: FieldDef[];
}

export const LEVELS: Opt[] = [
  { id: 'GENERAL', label: 'كل البلدان' },
  { id: 'COUNTRY', label: 'بلد' },
  { id: 'WAREHOUSE', label: 'مخزن' },
  { id: 'STORE', label: 'متجر' },
];
export const SPLITS: Opt[] = [
  { id: 'EQUAL', label: 'بالتساوي' },
  { id: 'BY_ORDERS', label: 'حسب عدد الطلبات' },
  { id: 'BY_SALES', label: 'حسب المبيعات' },
  { id: 'PERCENT', label: 'نسبة بيكتبها المالك' },
];
export const CATEGORY_KINDS: Opt[] = [
  { id: 'MATERIAL', label: 'مكوّنات' },
  { id: 'PRODUCT', label: 'منتجات' },
  { id: 'BOTH', label: 'الاثنين' },
];
export const SUPPLIER_KINDS: Opt[] = [
  { id: 'SUPPLIER', label: 'مورّد' },
  { id: 'FACTORY', label: 'مصنع' },
];

export const DAMAGE_OUTCOMES: Opt[] = [
  { id: 'LOSS', label: 'خسارة علينا' },
  { id: 'COMPENSATED', label: 'معوَّض' },
  { id: 'EXPENSE', label: 'مصروف' },
  { id: 'SOLD_OUTSIDE', label: 'انباع برّا النظام' },
  { id: 'PARTNER', label: 'سحب شريك' },
];
export const YES_NO: Opt[] = [
  { id: 'no', label: 'لا' },
  { id: 'yes', label: 'إي' },
];

export const LISTS: Record<ListKey, ListDef> = {
  countries: {
    key: 'countries',
    label: 'البلدان',
    newLabel: 'بلد جديد',
    model: 'country',
    permission: 'admin.countries',
    emptyTitle: 'ما في بلدان',
    emptySentence: 'أضف أول بلد: اسمه وعملته.',
    fields: [
      { id: 'name', label: 'اسم البلد', kind: 'text', required: true },
      { id: 'code', label: 'الرمز (حرفين أو ثلاثة)', kind: 'text', required: true, ltr: true },
      { id: 'currencyCode', label: 'رمز العملة', kind: 'text', required: true, ltr: true },
      { id: 'minorUnit', label: 'كم خانة بعد الفاصلة بعملته؟', kind: 'int', required: true, ltr: true },
      { id: 'timezone', label: 'المنطقة الزمنية', kind: 'text', ltr: true, hint: 'بتحدد وين بيبدأ اليوم. إذا تركتها فاضية بنستعمل المنطقة الأساسية من الإعدادات' },
    ],
  },
  warehouses: {
    key: 'warehouses',
    label: 'المخازن',
    newLabel: 'مخزن جديد',
    model: 'warehouse',
    permission: 'admin.warehouses',
    emptyTitle: 'ما في مخازن',
    emptySentence: 'أضف أول مخزن: اسمه وبأي بلد.',
    fields: [
      { id: 'name', label: 'اسم المخزن', kind: 'text', required: true },
      { id: 'countryId', label: 'البلد', kind: 'ref', ref: 'countries', required: true },
      { id: 'place', label: 'المكان', kind: 'text' },
      { id: 'keeperUserId', label: 'الأمين (إذا إله دخول)', kind: 'user' },
      { id: 'keeperName', label: 'أو اسم الأمين مكتوب', kind: 'text' },
    ],
  },
  units: {
    key: 'units',
    label: 'الوحدات',
    newLabel: 'وحدة جديدة',
    model: 'unit',
    permission: 'admin.units',
    emptyTitle: 'ما في وحدات',
    emptySentence: 'أضف وحدة، مثل عدد أو لتر.',
    fields: [
      { id: 'name', label: 'اسم الوحدة', kind: 'text', required: true },
      { id: 'baseUnitId', label: 'بتتحول لأي وحدة أصغر؟', kind: 'ref', ref: 'units', hint: 'مثلاً اللتر بيتحول لمل' },
      { id: 'factor', label: 'كم وحدة صغيرة بالواحدة؟', kind: 'decimal', ltr: true, hint: 'مثلاً 1000 لكل لتر' },
    ],
  },
  categories: {
    key: 'categories',
    label: 'التصنيفات',
    newLabel: 'تصنيف جديد',
    model: 'category',
    permission: 'admin.units',
    emptyTitle: 'ما في تصنيفات',
    emptySentence: 'أضف تصنيف، مثل عطور أو علب.',
    fields: [
      { id: 'name', label: 'اسم التصنيف', kind: 'text', required: true },
      { id: 'kind', label: 'لأي شي؟', kind: 'select', required: true, options: CATEGORY_KINDS },
    ],
  },
  suppliers: {
    key: 'suppliers',
    label: 'الموردون والمصانع',
    newLabel: 'مورّد جديد',
    model: 'supplier',
    permission: 'admin.suppliers',
    emptyTitle: 'ما في موردين',
    emptySentence: 'أضف أول مورّد أو مصنع.',
    fields: [
      { id: 'name', label: 'الاسم', kind: 'text', required: true },
      { id: 'kind', label: 'نوعه', kind: 'select', required: true, options: SUPPLIER_KINDS },
      { id: 'countryId', label: 'البلد', kind: 'ref', ref: 'countries' },
      { id: 'contact', label: 'كيف نتواصل معه', kind: 'text' },
      { id: 'note', label: 'ملاحظة', kind: 'text' },
    ],
  },
  'cost-types': {
    key: 'cost-types',
    label: 'أنواع تكاليف الدفعة',
    newLabel: 'نوع تكلفة جديد',
    model: 'costType',
    permission: 'admin.cost_types',
    emptyTitle: 'ما في أنواع تكاليف',
    emptySentence: 'أضف نوع، مثل شحن أو تغليف.',
    fields: [
      { id: 'name', label: 'الاسم', kind: 'text', required: true },
      { id: 'sortOrder', label: 'الترتيب', kind: 'int', ltr: true, hint: 'الأصغر بيطلع أول' },
    ],
  },
  'expense-types': {
    key: 'expense-types',
    label: 'أنواع المصاريف',
    newLabel: 'نوع مصروف جديد',
    model: 'expenseType',
    permission: 'admin.expense_types',
    emptyTitle: 'ما في أنواع مصاريف',
    emptySentence: 'أضف نوع، مثل إيجار أو رواتب.',
    fields: [
      { id: 'name', label: 'الاسم', kind: 'text', required: true },
      { id: 'group', label: 'المجموعة', kind: 'text', required: true },
      { id: 'defaultLevel', label: 'بيتسجّل على', kind: 'select', required: true, options: LEVELS },
      { id: 'defaultSplit', label: 'وبيتوزّع', kind: 'select', required: true, options: SPLITS },
    ],
  },
  'damage-reasons': {
    key: 'damage-reasons',
    label: 'أسباب الإتلاف',
    newLabel: 'سبب جديد',
    model: 'damageReason',
    permission: 'admin.damage_reasons',
    emptyTitle: 'ما في أسباب',
    emptySentence: 'أضف سبب، مثل تالف أو عيّنات.',
    fields: [
      { id: 'name', label: 'السبب', kind: 'text', required: true },
      { id: 'defaultOutcome', label: 'غالباً بيصير', kind: 'select', required: true, options: DAMAGE_OUTCOMES },
      { id: 'expenseTypeId', label: 'نوع المصروف (إذا مصروف)', kind: 'ref', ref: 'expense-types' },
      { id: 'needsNote', label: 'لازم ملاحظة؟', kind: 'select', required: true, options: YES_NO },
      { id: 'sortOrder', label: 'الترتيب', kind: 'int', ltr: true },
    ],
  },
};

export const listOf = (key: string): ListDef | null => (isListKey(key) ? LISTS[key] : null);

/** A name as it is compared: trimmed, inner spaces collapsed. */
export const normName = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim();
