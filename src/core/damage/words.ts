/** The words of damage «إتلاف» (02 §4.7): no import here, so a screen on the phone can use them without pulling the server code. */
export const TARGET_LABEL: Record<string, string> = {
  MATERIAL: 'من المخزون',
  BATCH_WHOLE: 'دفعة كاملة',
  BATCH_PART: 'جزء من دفعة',
  BATCH_COMPONENT: 'مكوّن داخل دفعة',
  TRANSFER_SHORTFALL: 'ناقص بالنقل',
  RETURNED_LOTS: 'مرتجع تالف أو ناقص',
  ORDER_COMPONENT: 'مكوّن بأمر تجميع مفتوح',
};
export const OUTCOME_LABEL: Record<string, string> = {
  LOSS: 'خسارة علينا',
  COMPENSATED: 'معوَّض',
  EXPENSE: 'مصروف',
  SOLD_OUTSIDE: 'انباع برّا النظام',
  PARTNER: 'سحب شريك',
};
export const OUTCOMES = Object.keys(OUTCOME_LABEL);
export const STATUS_LABEL: Record<string, string> = { PENDING: 'بانتظار الاعتماد', APPROVED: 'معتمد', REJECTED: 'مرفوض' };
export const DEBTOR_LABEL: Record<string, string> = { COURIER: 'شركة شحن', SUPPLIER: 'مورّد', OTHER: 'غيره' };

/** What each outcome does to the books, in one plain sentence (shown to the person who decides). */
export const EFFECT_TEXT: Record<string, string> = {
  LOSS: 'بتنقص من رأس المال وبتطلع خسارة بالتقرير',
  COMPENSATED: 'رأس المال ما بيتغير، وبينفتح مستحق لحد ما يوصل التعويض',
  EXPENSE: 'بتنحسب هدر بسعر التكلفة على المنتج والدفعة (مو مصروف بينقسم على المتاجر)',
  SOLD_OUTSIDE: 'بتطلع من المخزون بسعر التكلفة، والمبلغ اللي انقبض بينزل بمحفظة',
  PARTNER: 'سحب من الشريك بسعر التكلفة، وبيظهر بكشف حسابه',
};
