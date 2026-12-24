import { useState } from 'react'
import { updateExhibitor } from '../api/exhibitors.js'
import { findSamePayment, recordPayment, updatePayment } from '../api/payments.js'
import { confirmIfPaid } from '../api/registration.js'
import { useToast } from '../context/ToastContext.jsx'
import { PAYMENT_METHODS, PAYMENT_TYPES, REFUND_TYPE } from '../lib/constants.js'
import { balanceOf, paymentTypeFor as typeFor, vatEnabled, vatOf, withVat } from '../lib/finance.js'
import { formatOMR, num, todayISO } from '../lib/format.js'
import { tr } from '../lib/i18n.js'
import Button from './Button.jsx'
import DateInput from './DateInput.jsx'
import Field, { SelectOptions } from './Field.jsx'
import Modal from './Modal.jsx'

const EPS = 0.0005
const round3 = (x) => Math.round(x * 1000) / 1000

/**
 * Record (or edit) one payment or refund from a participant.
 * `exhibitorId` opens it for that participant only: no list to search, the amount owed one tap away.
 */
export default function PaymentForm({ exhibitors, payment, exhibitorId, onClose, onSaved }) {
  const toast = useToast()
  const editing = Boolean(payment)
  const preset = !editing && Boolean(exhibitorId)
  const [form, setForm] = useState(
    editing
      ? { ...payment, amount: Math.abs(num(payment.amount)) }
      : { type: 'كامل', method: 'نقد', date: todayISO(), exhibitor_id: exhibitorId || '' },
  )
  const [typeTouched, setTypeTouched] = useState(editing)
  const [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false)
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const refund = form.type === REFUND_TYPE
  const exhibitor = exhibitors.find((e) => e.id === form.exhibitor_id)
  const remaining = exhibitor ? balanceOf(exhibitor) : 0

  // Until the type is picked by hand, it follows the amount (first, part, last or the whole).
  const setAmount = (value) =>
    setForm((f) => ({ ...f, amount: value, ...(typeTouched || f.type === REFUND_TYPE ? {} : { type: typeFor(exhibitor, +value) }) }))
  const pickExhibitor = (id) => {
    const e = exhibitors.find((x) => x.id === id)
    setForm((f) => ({ ...f, exhibitor_id: id, ...(typeTouched || f.type === REFUND_TYPE ? {} : { type: typeFor(e, +f.amount) }) }))
  }

  // A refund to someone who withdrew must lower the contract too, or they show as owing again.
  // Off by default only when the refund just returns an overpayment.
  const [lowerContract, setLowerContract] = useState(null)
  const lowersByDefault = Boolean(exhibitor) && num(exhibitor.paid) - num(form.amount) < num(exhibitor.contract) - EPS
  const lowering = refund && !editing && num(exhibitor?.contract) > 0 && (lowerContract ?? lowersByDefault)
  const newContract = exhibitor ? Math.max(0, num(exhibitor.contract) - num(form.amount)) : 0

  const submit = async () => {
    if (!form.exhibitor_id || !(+form.amount > 0)) return toast(tr('اختر العارض وأدخل المبلغ'), 'error')
    if (refund && exhibitor && +form.amount > num(exhibitor.paid) + (editing ? Math.abs(num(payment.amount)) : 0)) {
      if (!confirm(tr('المبلغ المُرجَع أكبر مما دفعه {0} ({1}). متابعة؟', [exhibitor.brand, formatOMR(exhibitor.paid)]))) return
    }
    if (!refund && !editing && exhibitor && remaining > EPS && +form.amount > remaining + EPS) {
      if (!confirm(tr('الدفعة أكبر من المتبقي على العقد ({0}). متابعة؟', [formatOMR(remaining)]))) return
    }
    setSaving(true) // before the check, so a second click cannot start another save
    if (!editing) {
      const same = await findSamePayment(form)
      if (same && !confirm(tr('سُجّلت لهذا العارض دفعة بنفس المبلغ في نفس اليوم ({0}). هل هذه دفعة أخرى فعلاً؟', [same.invoice_no || formatOMR(Math.abs(num(same.amount)))]))) return setSaving(false)
    }
    try {
      if (editing) {
        await updatePayment(payment, form)
        toast(tr('✅ تم تعديل الدفعة'))
      } else {
        const { invoice_no: invoice } = await recordPayment(form)
        if (!refund) await confirmIfPaid(form.exhibitor_id)
        if (lowering) await updateExhibitor(form.exhibitor_id, { contract: +newContract.toFixed(3) })
        toast(refund ? tr('✅ تم تسجيل الإرجاع — {0}', [invoice]) : tr('✅ تم تسجيل الدفعة — {0}', [invoice]))
      }
      onSaved()
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const methods = PAYMENT_METHODS.includes(form.method) || !form.method ? PAYMENT_METHODS : [...PAYMENT_METHODS, form.method]

  // The picker: those who still owe first, narrowed by name or phone as you type.
  const q = search.trim().toLowerCase()
  const choices = exhibitors
    .filter((e) => !q || [e.brand, e.manager, e.phone].some((v) => String(v || '').toLowerCase().includes(q)) || e.id === form.exhibitor_id)
    .sort((a, b) => (balanceOf(b) > EPS) - (balanceOf(a) > EPS))

  const quick = !refund && !editing && remaining > EPS ? [[tr('المتبقي كاملاً'), round3(remaining)], ...(remaining > 1 ? [[tr('نصف المتبقي'), round3(remaining / 2)]] : [])] : []
  const after = exhibitor && !refund && +form.amount > 0 ? remaining - +form.amount : null

  return (
    <Modal
      title={editing ? tr(refund ? 'تعديل إرجاع {0}' : 'تعديل دفعة {0}', [payment.invoice_no || '']) : refund ? tr('تسجيل مبلغ مُرجَع') : tr('تسجيل دفعة جديدة')}
      subtitle={editing || preset ? exhibitor?.brand : undefined}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr('إلغاء')}
          </Button>
          <Button onClick={submit} disabled={saving} variant={refund ? 'danger' : 'primary'}>
            {saving ? tr('جاري...') : editing ? tr('حفظ التعديل') : refund ? tr('تسجيل الإرجاع') : tr('تسجيل الدفعة')}
          </Button>
        </>
      }
    >
      {!editing && !preset && (
        <Field label={tr('العارض')} required>
          {exhibitors.length > 8 && (
            <input className="input mb-8" type="search" placeholder={tr('🔍 ابحث بالاسم أو الهاتف...')} value={search} onChange={(e) => setSearch(e.target.value)} />
          )}
          <select className="input" value={form.exhibitor_id || ''} onChange={(e) => pickExhibitor(e.target.value)}>
            <option value="">{tr('اختر العارض...')}</option>
            {choices.map((e) => {
              const balance = balanceOf(e)
              return (
                <option key={e.id} value={e.id}>
                  {tr(e.brand)}{' '}{tr('— مدفوع')}{' '}{formatOMR(e.paid)} / {formatOMR(e.contract)} {balance > 0 ? tr('(متبقي {0})', [formatOMR(balance)]) : '✅'}
                </option>
              )
            })}
          </select>
        </Field>
      )}
      {exhibitor && !editing && (
        <div className="summary-box mb-12">
          <div className="kv-row">
            <span>{tr('قيمة العقد')}</span>
            <strong>{formatOMR(exhibitor.contract)}</strong>
          </div>
          <div className="kv-row">
            <span>{tr('المدفوع')}</span>
            <strong className="text-suc">{formatOMR(exhibitor.paid)}</strong>
          </div>
          <div className="kv-row">
            <span>{tr('المتبقي')}</span>
            <strong className={remaining > EPS ? 'text-dng' : ''}>{formatOMR(Math.max(0, remaining))}</strong>
          </div>
        </div>
      )}
      <Field label={refund ? tr('المبلغ المُرجَع (ر.ع)') : tr('المبلغ (ر.ع)')} required>
        <input className="input" type="number" inputMode="decimal" min="0" step="0.001" placeholder="0.000" value={form.amount || ''} onChange={(e) => setAmount(e.target.value)} />
        {quick.length > 0 && (
          <div className="row-actions mt-8">
            {quick.map(([label, value]) => (
              <Button key={label} size="sm" variant={+form.amount === value ? 'primary' : 'outline'} onClick={() => setAmount(String(value))}>
                {label} ({formatOMR(value)})
              </Button>
            ))}
          </div>
        )}
      </Field>
      <div className="form-grid">
        <Field label={tr('طريقة الدفع')}>
          <SelectOptions options={methods} placeholder={null} value={form.method} onChange={set('method')} />
        </Field>
        <Field label={tr('نوع الدفعة')}>
          <SelectOptions
            options={PAYMENT_TYPES}
            placeholder={null}
            value={form.type}
            onChange={(e) => {
              setTypeTouched(true)
              set('type')(e)
            }}
          />
        </Field>
        <Field label={tr('التاريخ')}>
          <DateInput value={form.date || ''} onChange={set('date')} />
        </Field>
      </div>
      <Field label={tr('ملاحظة')}>
        <input className="input" placeholder={refund ? tr('مثال: إرجاع مبلغ المعرض الملغى') : tr('مثال: دفعة مقدمة معرض نزوى')} value={form.note || ''} onChange={set('note')} />
      </Field>
      {refund && <div className="alert alert-warning">{tr('يُسجَّل كمبلغ سالب ويُخصم من إجمالي ما دفعه العارض ومن المحصّل.')}</div>}
      {refund && !editing && num(exhibitor?.contract) > 0 && +form.amount > 0 && (
        <label className="check-row">
          <input type="checkbox" checked={lowering} onChange={(e) => setLowerContract(e.target.checked)} />
          <span>
            {tr('خفّض قيمة العقد بمقدار المبلغ المُرجَع (انسحاب أو إلغاء جزء)')}
            <span className="muted small"> — {formatOMR(exhibitor.contract)} ← {formatOMR(newContract)}</span>
          </span>
        </label>
      )}
      {refund && !editing && num(exhibitor?.contract) > 0 && +form.amount > 0 && !lowering && num(exhibitor.paid) - num(form.amount) < num(exhibitor.contract) - EPS && (
        <div className="alert alert-info small">{tr('بدون تخفيض العقد سيظهر على المشارك متبقٍ {0} وستصله تذكيرات الدفع.', [formatOMR(num(exhibitor.contract) - num(exhibitor.paid) + num(form.amount))])}</div>
      )}
      {+form.amount > 0 && !refund && (
        <div className="summary-box">
          <div className="kv-row">
            <span>{tr('المبلغ')}</span>
            <strong>{formatOMR(form.amount)}</strong>
          </div>
          {vatEnabled() && (
            <div className="kv-row muted small">
              <span>{tr('ضريبة 5%')}</span>
              <span>{formatOMR(vatOf(form.amount))}</span>
            </div>
          )}
          <div className="kv-row kv-total">
            <span>{tr('الإجمالي')}</span>
            <strong className="text-suc">{formatOMR(withVat(form.amount))}</strong>
          </div>
          {after != null && !editing && (
            <div className="kv-row small">
              <span>{tr('المتبقي بعد هذه الدفعة')}</span>
              <strong className={after > EPS ? 'text-dng' : 'text-suc'}>{after > EPS ? formatOMR(after) : tr('✅ مسدّد بالكامل')}</strong>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
