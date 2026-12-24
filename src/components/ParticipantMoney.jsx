import { useState } from 'react'
import { adjustPaid, updateExhibitor } from '../api/exhibitors.js'
import { deletePayment, listExhibitorPayments, recordPayment, updatePayment } from '../api/payments.js'
import { confirmIfPaid } from '../api/registration.js'
import { useCan } from '../context/AuthContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { PAYMENT_METHODS } from '../lib/constants.js'
import { isConfirmed, paymentTypeFor, planPaidChange } from '../lib/finance.js'
import { formatDate, formatOMR, num, todayISO } from '../lib/format.js'
import { tr } from '../lib/i18n.js'
import { useData } from '../lib/useData.js'
import Button from './Button.jsx'
import { Loading } from './Feedback.jsx'
import Field, { SelectOptions } from './Field.jsx'
import Modal from './Modal.jsx'

const EPS = 0.0005

/**
 * Correct a participant's contract value and paid total in one place. The paid total is set
 * through the payment log (a settlement payment, or the newest payments lowered), so the
 * receipts and the total always agree.
 */
export default function ParticipantMoney({ exhibitor, onClose, onSaved }) {
  const toast = useToast()
  const canPay = useCan('payments.write')
  const { data: payments, loading } = useData(() => listExhibitorPayments(exhibitor.id), null)
  const [contract, setContract] = useState(String(num(exhibitor.contract)))
  const [paidTarget, setPaidTarget] = useState(null) // null until loaded / typed
  const [method, setMethod] = useState(PAYMENT_METHODS[0])
  const [saving, setSaving] = useState(false)

  const plan = payments ? planPaidChange({ paid: exhibitor.paid, payments, target: paidTarget ?? num(exhibitor.paid) }) : null
  const target = plan ? plan.target : num(exhibitor.paid)
  const remaining = num(contract) - target
  const contractChanged = Math.abs(num(contract) - num(exhibitor.contract)) > EPS
  const paidSteps = canPay && plan && paidTarget !== null ? plan.steps : []
  const nothing = !contractChanged && !paidSteps.length

  const describe = (s) =>
    s.kind === 'add'
      ? tr('تُسجَّل دفعة تسوية بمبلغ {0}', [formatOMR(s.amount)])
      : s.kind === 'delete'
        ? tr('تُحذف دفعة {0} بتاريخ {1} ({2})', [formatOMR(s.payment.amount), formatDate(s.payment.date), s.payment.invoice_no || '—'])
        : s.kind === 'edit'
          ? tr('تُعدَّل دفعة {0} بتاريخ {1} إلى {2}', [formatOMR(s.payment.amount), formatDate(s.payment.date), formatOMR(s.amount)])
          : tr('يُصحَّح المدفوع المحفوظ ليطابق الدفعات ({0})', [formatOMR(plan.actual)])

  const submit = async () => {
    if (num(contract) < 0 || num(paidTarget ?? 0) < 0) return toast(tr('المبالغ لا تكون سالبة'), 'error')
    if (paidSteps.some((s) => s.kind === 'delete') && !confirm(tr('سيُحذف إيصال أو أكثر من سجل الدفعات ({0}). متابعة؟', [paidSteps.filter((s) => s.kind === 'delete').length]))) return
    setSaving(true)
    try {
      if (contractChanged) await updateExhibitor(exhibitor.id, { contract: +num(contract).toFixed(3) })
      for (const s of paidSteps) {
        if (s.kind === 'sync') await adjustPaid(exhibitor.id, s.delta)
        else if (s.kind === 'add')
          await recordPayment({
            exhibitor_id: exhibitor.id,
            amount: s.amount,
            method,
            type: paymentTypeFor({ contract: num(contract), paid: plan.actual }, s.amount),
            date: todayISO(),
            note: tr('تسوية: تعديل المدفوع'),
          })
        else if (s.kind === 'delete') await deletePayment(s.payment)
        else if (s.kind === 'edit') await updatePayment(s.payment, { ...s.payment, amount: s.amount })
      }
      await confirmIfPaid(exhibitor.id)
      toast(tr('✅ حُفظ: العقد {0} • المدفوع {1} • المتبقي {2}', [formatOMR(contract), formatOMR(target), formatOMR(Math.max(0, remaining))]))
      onSaved()
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={tr('تعديل العقد والمدفوع')}
      subtitle={exhibitor.brand}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr('إلغاء')}
          </Button>
          <Button onClick={submit} disabled={saving || loading || nothing}>
            {saving ? tr('جاري...') : tr('حفظ')}
          </Button>
        </>
      }
    >
      {loading || !payments ? (
        <Loading />
      ) : (
        <>
          <div className="form-grid">
            <Field label={tr('قيمة العقد (ر.ع)')}>
              <input className="input" type="number" inputMode="decimal" min="0" step="0.001" value={contract} onChange={(e) => setContract(e.target.value)} />
            </Field>
            <Field label={tr('المدفوع (ر.ع)')} hint={canPay ? tr('اكتب المدفوع الصحيح — يُعدَّل سجل الدفعات ليطابقه') : tr('تعديل المدفوع للإدارة والمالية فقط')}>
              <input
                className="input"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.001"
                disabled={!canPay}
                value={paidTarget ?? String(num(exhibitor.paid))}
                onChange={(e) => setPaidTarget(e.target.value)}
              />
            </Field>
          </div>
          <div className={`money-remaining ${remaining > EPS ? 'is-due' : remaining < -EPS ? 'is-over' : 'is-paid'}`}>
            <span>{remaining < -EPS ? tr('زيادة عن العقد') : tr('المتبقي')}</span>
            <strong className="num">{formatOMR(Math.abs(remaining))}</strong>
            {Math.abs(remaining) <= EPS && num(contract) > 0 && <span>{tr('✅ مدفوع بالكامل')}</span>}
          </div>
          {paidSteps.some((s) => s.kind === 'add') && (
            <Field label={tr('طريقة الدفع (لدفعة التسوية)')}>
              <SelectOptions options={PAYMENT_METHODS} placeholder={null} value={method} onChange={(e) => setMethod(e.target.value)} />
            </Field>
          )}
          {paidSteps.length > 0 && (
            <div className="alert alert-info small mt-8">
              <strong>{tr('ما سيحدث في سجل الدفعات:')}</strong>
              <ul className="plain-list mt-8">
                {paidSteps.map((s, i) => (
                  <li key={i}>• {describe(s)}</li>
                ))}
              </ul>
            </div>
          )}
          {payments.length > 0 && (
            <details className="mt-12">
              <summary className="small muted">{tr('سجل الدفعات ({0})', [payments.length])}</summary>
              <ul className="plain-list small mt-8">
                {payments.map((p) => (
                  <li key={p.id}>
                    {formatDate(p.date)} — <strong>{formatOMR(p.amount)}</strong> {p.invoice_no ? `(${p.invoice_no})` : ''} {!isConfirmed(p) ? tr('— بانتظار التأكيد') : ''}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </Modal>
  )
}
