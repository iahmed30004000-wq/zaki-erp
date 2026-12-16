/**
 * The accounting rules the owner may switch (all OFF = the rule the books have always followed). Each one has the figures of a tiny example so the owner sees what it changes before he switches it.
 * The keys are settings (`SETTING_DEFAULTS`); this list only says which of them are shown on «قواعد الحساب» and in which words.
 */
export interface ExampleRow { label: string; today: string; ifOn: string }
export interface AccountingSwitch {
  key: 'statements.clearAtBookedRate' | 'stock.valueShippedLotsAtLatePrice' | 'ledger.sweepRoundingResidue' | 'expenses.rebuildOnStatement';
  /** A number that goes with the switch (a limit the owner edits). */
  number?: { key: 'ledger.roundingResidueMax'; label: string; hint: string };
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
  {
    key: 'stock.valueShippedLotsAtLatePrice',
    title: 'كلفة القطع اللي انشحنت قبل ما الدفعة تتسعّر',
    today: 'القطع اللي طلعت على طلبات من دفعة بدون سعر بتضل بلا كلفة للأبد. لما يجي السعر، حصتها بتنكتب «فرق أسعار الدفعات» كمصروف، ولو رجعت القطعة بتدخل المخزن بقيمة صفر.',
    ifOn: 'حصة القطع اللي على الطريق بتروح لـ«مشحون» وحصة المسلَّمة لكلفة البضاعة، والقطعة بتعرف كلفتها (فلو رجعت بترجع بقيمتها). القطع اللي أخدها التجميع أو الإتلاف بتضل بفرق الأسعار.',
    example: [
      { label: 'وصلت دفعة 10 قطع بدون سعر، وطلع منها 4 (3 على الطريق و1 مسلَّمة)', today: 'ما انكتب شي لهالقطع', ifOn: 'ما انكتب شي لهالقطع' },
      { label: 'وصل السعر: 100 للدفعة (10 للقطعة)', today: 'المخزن 60 · مصروف فرق أسعار 40', ifOn: 'المخزن 60 · مشحون 30 · كلفة بضاعة 10 · مصروف فرق أسعار صفر' },
      { label: 'كلفة القطعة بسجل الشحن', today: 'بلا كلفة', ifOn: '10 للقطعة' },
    ],
  },
  {
    key: 'ledger.sweepRoundingResidue',
    title: 'كسور التقريب بقيد فيه 3 أسطر أو أكتر',
    today: 'قيد انكتب بلا سعر صرف وفيه 3 أسطر أو أكتر بنفس العملة: لما ينكتب السعر، تقريب كل سطر لحاله ممكن يخلّي المجموع بعيد عن الصفر بجزء من المليون، فالقيد بيضل بلا سعر وبيتبلّغ عنو.',
    ifOn: 'الكسر الصغير (لحد الحد اللي بتكتبو تحت) بينحط على أكبر سطر بالقيد، وسعر هالسطر بيختلف عن سعر اليوم بآخر منازل. أكبر من الحد ما بينلمس.',
    number: { key: 'ledger.roundingResidueMax', label: 'أقصى كسر ينحط على أكبر سطر (بعملة الأساس)', hint: 'مثال: 0.00001' },
    example: [
      { label: 'ثلاث أسطر: 1.001 و1.001 و−2.002 بسعر 0.5005', today: 'الأول 0.501001 · التاني 0.501001 · التالت −1.002001', ifOn: 'الأول 0.501001 · التاني 0.501001 · التالت −1.002002' },
      { label: 'مجموع الأسطر', today: '0.000001 (مو صفر)', ifOn: 'صفر' },
      { label: 'شو بيصير بالقيد', today: 'بيضل بلا سعر ومبلَّغ عنو', ifOn: 'بيتسعّر وبيتقفل' },
    ],
  },
  {
    key: 'expenses.rebuildOnStatement',
    title: 'إعادة توزيع مصاريف الشهر لما ينحجز كشف',
    today: 'المصروف اللي بيتقسم «حسب المبيعات» أو «حسب الطلبات» بيشوف الكشف الجديد بس لما يصير الفحص الليلي (أو لما ينكتب مصروف جديد).',
    ifOn: 'بعد كل كشف أو تصحيح أو تحصيل يدوي بيوصل من نظام الطلبات، توزيع الشهر الحالي بيتعاد فوراً. الأرقام اللي انحسبت ما بتتعدّل؛ بس توزيع المصاريف (محسوب مو مكتوب) بيتحدّث.',
    example: [
      { label: 'مصروف 100 على البلد «حسب المبيعات»، متجرين ما إلهم مبيعات', today: 'متجر أ 50 · متجر ب 50', ifOn: 'متجر أ 50 · متجر ب 50' },
      { label: 'وصل كشف فيه مبيعات 27 لمتجر أ', today: 'لسا 50 / 50 للمساء', ifOn: 'متجر أ 100 · متجر ب 0 على طول' },
      { label: 'الفحص الليلي بعدها', today: 'متجر أ 100 · متجر ب 0', ifOn: 'ما بيتغيّر شي' },
    ],
  },
];
