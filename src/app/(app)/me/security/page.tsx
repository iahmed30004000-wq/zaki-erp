import { SecurityScreen } from '@/components/screens/SecurityScreen';
import { requireUser } from '@/core/auth/guard';
import { totpIsOn } from '@/core/auth/totp-setup';
import { db } from '@/core/db';
import { beginAction, disableAction, enableAction } from './actions';

// Clarity check. Seen first: الخطوة التانية لتسجيل الدخول شغّالة أو لا · Behind a tap: التشغيل (مفتاح للتطبيق ورمز تأكيد) والإطفاء (كلمة المرور ورمز).
export default async function SecurityPage() {
  const me = await requireUser();
  const on = await totpIsOn(db, me.id);
  return (
    <div className="page">
      <div className="page-head">
        <h1>أمان حسابي</h1>
        <p>الخطوة التانية: بعد كلمة المرور بيطلب رمز من 6 أرقام من تطبيق على جوالك. هاد بيحمي حسابك لو كلمة المرور انسرقت.</p>
      </div>
      <SecurityScreen on={on} begin={beginAction} enable={enableAction} disable={disableAction} />
    </div>
  );
}
