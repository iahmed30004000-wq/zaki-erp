/**
 * The accounting rules the owner may switch (all OFF = the rule the books have always followed). Each one has the figures of a tiny example so the owner sees what it changes before he switches it.
 * The keys are settings (`SETTING_DEFAULTS`); this list only says which of them are shown on «قواعد الحساب» and in which words.
 */
export interface ExampleRow { label: string; today: string; ifOn: string }
export interface AccountingSwitch {
  key: 'statements.clearAtBookedRate';
  title: string;
  /** What happens today, in one sentence. */
  today: string;
  /** What changes when it is on, in one sentence. */
  ifOn: string;
  /** Three lines of figures: what is written now and what would be written. */
  example: ExampleRow[];
}

export const ACCOUNTING_SWITCHES: AccountingSwitch[] = [
  {
    key: 'statements.clearAtBookedRate',
    title: 'إقفال كشف شركة الشحن بسعر الحجز',
    today: 'الكشف بينحجز بسعر يوم المطابقة وبيندفع بسعر يوم الاستلام. إذا تغيّر السعر بينهم بيضل على «مستحق شركة الشحن» رقم صغير ما حدا بيدفعو.',
    ifOn: 'بعد ما ينقفل الكشف بينكتب قيد واحد زيادة بينقل الرقم الصغير لـ«فرق صرف» (خسارة لو السعر نزل، ربح لو طلع) والمستحق بيرجع صفر. بيصير مرة وحدة عند الاعتماد، وما بيرجع فيه لورا (القيود ما بتتعدّل)، وتصحيح الكشف بعد الاعتماد ما بيدخل فيه.',
    example: [
      { label: 'الكشف انحجز: 100 وحدة بسعر 2.00', today: 'مستحق 200.00', ifOn: 'مستحق 200.00' },
      { label: 'انقبض بالمحفظة: 100 وحدة بسعر 1.50', today: 'محفظة +150.00 · مستحق −150.00', ifOn: 'محفظة +150.00 · مستحق −150.00' },
      { label: 'اللي بيضل على المستحق بعد الإقفال', today: '50.00 للأبد', ifOn: 'صفر · وفرق صرف (خسارة) 50.00' },
    ],
  },
];
