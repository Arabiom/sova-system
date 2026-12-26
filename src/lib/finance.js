import { PAYMENT_PENDING, VAT_RATE } from './constants.js'
import { num, percent, todayISO } from './format.js'

export const sumBy = (rows, key) => rows.reduce((total, row) => total + num(row[key]), 0)

/** A payment counts as collected unless it is still waiting for finance to confirm it. */
export const isConfirmed = (payment) => payment.status !== PAYMENT_PENDING

/** Round to the baisa (3 decimals) so sums of prices never show floating-point noise. */
const baisa = (value) => Math.round(num(value) * 1000) / 1000

/**
 * The money that has left the company for a company expense: each part recorded as paid (on
 * its own date, migration 033), plus the rest of one marked paid without them (on its date).
 */
export function companyOutflows(x) {
  const out = (x.payments || []).map((p) => ({ id: p.id, date: p.date, amount: num(p.amount), part: true }))
  const recorded = baisa(out.reduce((t, p) => t + p.amount, 0))
  if (x.paid !== false && !isSettled(x) && num(x.amount) - recorded > 0.0005) out.push({ id: 'rest', date: x.date, amount: baisa(num(x.amount) - recorded), part: false })
  return out
}

/** A fixed expense's own record closed at what was paid (a deduction): the rest is not owed. */
export const isSettled = (x) => x.paid !== false && String(x.notes || '').split(' • ').some((n) => n.startsWith('تسوية نهائية'))

/** What a company expense costs: its amount, or what was paid of it once settled for less. */
export const companyCostOf = (x) => (isSettled(x) ? companyPaidOf(x) : num(x.amount))

/** What has been paid of a company expense so far (all of it once marked paid). */
export const companyPaidOf = (x) => baisa(companyOutflows(x).reduce((t, p) => t + p.amount, 0))

/** Staff claims that count as company money spent (approved, or already paid back). */
export const APPROVED_CLAIMS = ['معتمد', 'تم التعويض']
const CLAIM_REIMBURSED = 'تم التعويض'

/** Approved staff claims of one exhibition (or, with no id, those not tied to any exhibition). */
export const claimsOf = (staffExpenses, exhibitionId) =>
  staffExpenses.filter((x) => APPROVED_CLAIMS.includes(x.status) && (exhibitionId ? x.exhibition_id === exhibitionId : !x.exhibition_id))

/** Name of the discount line kept with a participant's extras (a negative price). */
export const DISCOUNT_ITEM = 'خصم'

/**
 * Charges on a registration: booth package + extras (+ any other extras) − discount, VAT 5% on top.
 * `extras` is [{ name, price, qty }]; a discount is an item with a negative price.
 */
export function registrationTotals({ boothPrice = 0, extras = [], otherAmount = 0 }) {
  const line = (x) => num(x.price) * Math.max(0, num(x.qty))
  const extrasTotal = baisa(extras.filter((x) => num(x.price) >= 0).reduce((t, x) => t + line(x), 0) + num(otherAmount))
  const discount = baisa(-extras.filter((x) => num(x.price) < 0).reduce((t, x) => t + line(x), 0))
  const subtotal = baisa(Math.max(0, num(boothPrice) + extrasTotal - discount))
  const vat = baisa(vatOf(subtotal))
  return { boothPrice: num(boothPrice), extrasTotal, discount, subtotal, vat, total: baisa(subtotal + vat) }
}

// VAT applies only while the company is registered for it (company settings, migration 014).
let vatRate = VAT_RATE

/** Turn VAT on (registered: 5%) or off (not registered: no VAT anywhere). */
export function setVatEnabled(on) {
  vatRate = on ? VAT_RATE : 0
}
export const vatEnabled = () => vatRate > 0

export const vatOf = (amount) => num(amount) * vatRate
export const withVat = (amount) => num(amount) * (1 + vatRate)
export const withoutVat = (gross) => Math.round((num(gross) / (1 + vatRate)) * 1000) / 1000

/** What an exhibitor still owes on their contract. */
export const balanceOf = (exhibitor) => num(exhibitor.contract) - num(exhibitor.paid)

/** The payment type that fits an amount: the whole contract, the first part, a middle part or the last. */
export function paymentTypeFor(exhibitor, amount) {
  const paid = num(exhibitor?.paid)
  const remaining = balanceOf(exhibitor || {})
  if (!(amount > 0) || !(remaining > 0.0005)) return 'كامل'
  if (amount >= remaining - 0.0005) return paid > 0.0005 ? 'أخيرة' : 'كامل'
  return paid > 0.0005 ? 'جزئية' : 'مقدمة'
}

/** Booth capacity of an exhibition: the total entered on the exhibition, else the sum of its tiers. */
export function boothCapacity(exhibition) {
  return num(exhibition.booths) || planningTiers(exhibition).reduce((t, x) => t + x.count, 0)
}

/** Booked / total sites of an exhibition: from its site map when it has one, else exhibitors vs. planned tiers. */
export function occupancyOf(exhibition, sites, exhibitors) {
  const own = sites.filter((x) => x.exhibition_id === exhibition.id)
  if (own.length) return { booked: own.filter((x) => x.exhibitor_id).length, capacity: own.length }
  return { booked: exhibitors.filter((e) => e.exhibition_id === exhibition.id).length, capacity: boothCapacity(exhibition) }
}

/** Headline figures for a set of exhibitors (contract value vs. collected). */
export function summarize(exhibitors) {
  const contract = sumBy(exhibitors, 'contract')
  const paid = sumBy(exhibitors, 'paid')
  const vat = vatOf(paid)
  return {
    count: exhibitors.length,
    contract,
    paid,
    remaining: contract - paid,
    vat,
    paidWithVat: paid + vat,
    collectionRate: percent(paid, contract),
  }
}

/** Per-exhibition figures: booked booths, contract value and what the payment log says was collected. */
export function exhibitionStats(exhibition, exhibitors, payments) {
  const own = exhibitors.filter((e) => e.exhibition_id === exhibition.id)
  const ownIds = new Set(own.map((e) => e.id))
  const collected = payments.filter((p) => ownIds.has(p.exhibitor_id) && isConfirmed(p)).reduce((t, p) => t + num(p.amount), 0)
  const contract = sumBy(own, 'contract')
  return {
    booked: own.length,
    capacity: boothCapacity(exhibition),
    contract,
    collected,
    paidOnRecord: sumBy(own, 'paid'),
    remaining: contract - collected,
  }
}

/** Group rows by a key and add up a numeric field (or count rows when no field is given). */
export function groupTotals(rows, keyOf, valueOf = () => 1) {
  const totals = {}
  for (const row of rows) {
    const key = keyOf(row)
    totals[key] = (totals[key] || 0) + valueOf(row)
  }
  return Object.entries(totals).sort((a, b) => b[1] - a[1])
}

/**
 * Planning tiers of an exhibition: the `tiers` list (any number of tiers), else the three
 * legacy tier columns. Legacy names/prices missing on a row fall back to `defaults`.
 */
export function planningTiers(exhibition, defaults = []) {
  if (Array.isArray(exhibition.tiers) && exhibition.tiers.length) {
    return exhibition.tiers.map((t) => ({ name: t.name || '', price: num(t.price), count: num(t.count) }))
  }
  return [1, 2, 3].map((i, idx) => ({
    name: exhibition[`booth_tier${i}_name`] || defaults[idx]?.name || '',
    price: exhibition[`booth_tier${i}_price`] || defaults[idx]?.price || 0,
    count: num(exhibition[`booth_tier${i}_count`]),
  }))
}

/** Tier rows of an exhibition (see planningTiers). */
export const tiersOf = (exhibition, defaults) => planningTiers(exhibition, defaults)

/**
 * Invoice / contract reference: PREFIX-YYMMDD-XXXX (date + 4 random characters).
 * The old PREFIX-<last 6 digits of the clock> format repeated every ~17 minutes.
 */
export function newReference(prefix, now = new Date()) {
  const d = todayISO(now).slice(2).replace(/-/g, '') // the Oman day, like the payment's own date
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0')
  return `${prefix}-${d}-${rand}`
}

/**
 * Everything the exhibition file shows, from the exhibition and its related rows.
 * When the site map exists it is the source of truth for capacity and full revenue;
 * otherwise the three planning tiers stored on the exhibition are used.
 */
export function exhibitionFinancials({ exhibition, sites = [], exhibitors = [], payments = [], expenses = [], sponsors = [], staffExpenses = [] }, defaults) {
  const own = exhibitors.filter((e) => e.exhibition_id === exhibition.id)
  const ownIds = new Set(own.map((e) => e.id))
  const hasSites = sites.length > 0

  const planTiers = hasSites ? [] : tiersOf(exhibition, defaults)
  const tierCount = planTiers.reduce((t, x) => t + x.count, 0)
  const capacity = hasSites ? sites.length : num(exhibition.booths) || tierCount
  // Full sale: a booked site counts what its participant's contract says (after any discount),
  // a free one its price. Each participant holding sites counts once, however many sites.
  const listRevenue = hasSites ? sumBy(sites, 'price') : planTiers.reduce((t, x) => t + x.count * num(x.price), 0)
  let fullRevenue = listRevenue
  if (hasSites) {
    const ownById = new Map(own.map((e) => [e.id, e]))
    const holders = new Set()
    let free = 0
    for (const s of sites) {
      if (s.exhibitor_id && ownById.has(s.exhibitor_id)) holders.add(s.exhibitor_id)
      else free += num(s.price)
    }
    fullRevenue = free + [...holders].reduce((t, id) => t + num(ownById.get(id).contract), 0)
  }
  // Average price over the booths that have a price (the entered total may include unpriced ones).
  const pricedCount = hasSites ? sites.length : tierCount
  const booked = hasSites ? sites.filter((s) => s.exhibitor_id).length : own.length

  const contract = sumBy(own, 'contract')
  const collected = payments.filter((p) => ownIds.has(p.exhibitor_id) && isConfirmed(p)).reduce((t, p) => t + num(p.amount), 0)
  const sponsorship = sumBy(sponsors, 'amount')
  const sponsorshipPaid = sumBy(sponsors.filter((s) => s.status === 'مدفوع'), 'amount')
  // Staff claims approved for this exhibition are part of its cost (paid once reimbursed).
  const claims = claimsOf(staffExpenses, exhibition.id)
  const claimsTotal = sumBy(claims, 'amount')
  const expensesTotal = sumBy(expenses, 'amount') + claimsTotal
  const expensesPaid = sumBy(expenses.filter((x) => x.paid), 'amount') + sumBy(claims.filter((x) => x.status === CLAIM_REIMBURSED), 'amount')

  // Break-even: sites to sell (at the average list price) to cover expenses not covered by sponsors.
  // Sites still to sell go at their list price, so break-even works on the list average.
  const avgPrice = pricedCount ? listRevenue / pricedCount : 0
  const toCover = Math.max(0, expensesTotal - sponsorship)
  const breakEven = avgPrice ? Math.ceil(toCover / avgPrice - 1e-9) : 0

  return {
    hasSites,
    capacity,
    booked,
    available: Math.max(0, capacity - booked),
    occupancy: percent(booked, capacity),
    fullRevenue,
    listRevenue,
    // list price minus what was agreed with the participants (discounts; negative when extras cost more)
    discounts: listRevenue - fullRevenue,
    avgPrice,
    contract,
    collected,
    outstanding: contract - collected,
    sponsorship,
    sponsorshipPaid,
    expensesTotal,
    expensesPaid,
    claimsTotal,
    netAtFull: fullRevenue + sponsorship - expensesTotal,
    netOnContracts: contract + sponsorship - expensesTotal,
    cashPosition: collected + sponsorshipPaid - expensesPaid,
    breakEven,
    breakEvenPct: percent(breakEven, capacity),
  }
}

/** A client's history across exhibitions. */
export function clientHistory(client, exhibitors, exhibitions) {
  return historyOf(
    exhibitors.filter((e) => e.client_id === client.id),
    new Map(exhibitions.map((x) => [x.id, x])),
  )
}

/**
 * clientHistory for every client at once — the exhibitors are grouped by client in one pass, so
 * a database of thousands of clients is not scanned once per client. Returns Map(id → history).
 */
export function clientHistories(clients, exhibitors, exhibitions) {
  const byId = new Map(exhibitions.map((x) => [x.id, x]))
  const byClient = new Map()
  for (const e of exhibitors) {
    if (!e.client_id) continue
    if (!byClient.has(e.client_id)) byClient.set(e.client_id, [])
    byClient.get(e.client_id).push(e)
  }
  return new Map(clients.map((c) => [c.id, historyOf(byClient.get(c.id) || [], byId)]))
}

function historyOf(own, exhibitionsById) {
  const rows = own
    .map((e) => ({ ...e, exhibition: exhibitionsById.get(e.exhibition_id) }))
    .sort((a, b) => String(b.exhibition?.date_from || '').localeCompare(String(a.exhibition?.date_from || '')))
  const contract = sumBy(rows, 'contract')
  const paid = sumBy(rows, 'paid')
  return {
    participations: rows,
    count: rows.length,
    contract,
    paid,
    outstanding: contract - paid,
    lastExhibition: rows[0]?.exhibition || null,
  }
}

/** Participants who still owe money (contract − confirmed paid), largest balance first. */
export function receivables(exhibitors, exhibitions) {
  return exhibitors
    .map((e) => ({ exhibitor: e, exhibition: exhibitions.find((x) => x.id === e.exhibition_id), remaining: balanceOf(e) }))
    .filter((r) => r.remaining > 0.0005)
    .sort((a, b) => b.remaining - a.remaining)
}


/**
 * The whole company's money in one place: what was sold, collected and is still owed, and
 * every kind of expense (exhibitions, company overheads, staff claims). Amounts before VAT.
 */
export function companyOverview({ exhibitors = [], payments = [], expenses = [], sponsors = [], companyExpenses = [], staffExpenses = [], obligations = [] }) {
  const contracts = sumBy(exhibitors, 'contract')
  const collected = sumBy(payments.filter(isConfirmed), 'amount')
  const awaiting = sumBy(payments.filter((p) => !isConfirmed(p)), 'amount')
  const sponsorship = sumBy(sponsors, 'amount')
  const sponsorshipPaid = sumBy(sponsors.filter((s) => s.status === 'مدفوع'), 'amount')

  const exhibitionExpenses = sumBy(expenses, 'amount')
  const exhibitionExpensesPaid = sumBy(expenses.filter((x) => x.paid), 'amount')
  const company = companyExpenses.reduce((t, x) => t + companyCostOf(x), 0)
  // a salary paid in parts counts what was paid so far
  const companyPaid = companyExpenses.reduce((t, x) => t + companyPaidOf(x), 0)
  const claims = staffExpenses.filter((x) => APPROVED_CLAIMS.includes(x.status))
  const staffClaims = sumBy(claims, 'amount')
  const staffReimbursed = sumBy(claims.filter((x) => x.status === CLAIM_REIMBURSED), 'amount')

  const expensesAll = exhibitionExpenses + company + staffClaims
  const expensesPaidAll = exhibitionExpensesPaid + companyPaid + staffReimbursed
  // Obligations (postponed cheques, supplier payments, loans…) are not expenses, but once paid
  // the money has left — cash counts them, as the ledger does. A participant refund is already
  // in the payments (as a negative payment), so it is not counted twice.
  const obligationsPaid = sumBy(obligations.filter((x) => x.status === 'مدفوع' && !x.refund_invoice), 'amount')
  const obligationsOpen = sumBy(obligations.filter((x) => x.status !== 'مدفوع'), 'amount')
  return {
    contracts,
    collected,
    // what participants still owe — the same list the «المتبقي للتحصيل» tab shows (an
    // overpaid participant does not cancel out someone else's balance)
    receivable: exhibitors.reduce((t, e) => t + Math.max(0, balanceOf(e)), 0),
    awaiting,
    collectionRate: percent(collected, contracts),
    sponsorship,
    sponsorshipPaid,
    exhibitionExpenses,
    exhibitionExpensesPaid,
    company,
    companyPaid,
    staffClaims,
    staffReimbursed,
    staffOwed: staffClaims - staffReimbursed,
    expensesAll,
    expensesPaidAll,
    payable: expensesAll - expensesPaidAll,
    // on paper: everything sold and sponsored minus every expense
    net: contracts + sponsorship - expensesAll,
    obligationsPaid,
    obligationsOpen,
    // in hand: money received minus money already paid out — the ledger's final balance
    cash: collected + sponsorshipPaid - expensesPaidAll - obligationsPaid,
  }
}

/**
 * Money in and out per month (YYYY-MM), newest first. In: confirmed payments by payment date.
 * Out: paid company expenses by date, paid exhibition expenses by due date (else when added),
 * staff claims reimbursed by the review date.
 */
export function monthlyFlow({ payments = [], sponsors = [], expenses = [], companyExpenses = [], staffExpenses = [], obligations = [] }) {
  const months = {}
  const add = (date, key, amount) => {
    const m = String(date || '').slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(m)) return
    months[m] ||= { month: m, in: 0, exhibitions: 0, company: 0, staff: 0, obligations: 0 }
    months[m][key] += num(amount)
  }
  payments.filter(isConfirmed).forEach((p) => add(p.date || p.created_at, 'in', p.amount))
  expenses.filter((x) => x.paid).forEach((x) => add(x.due_date || x.created_at, 'exhibitions', x.amount))
  companyExpenses.forEach((x) => companyOutflows(x).forEach((o) => add(o.date, 'company', o.amount)))
  staffExpenses.filter((x) => x.status === 'تم التعويض').forEach((x) => add(x.reviewed_at || x.date, 'staff', x.amount))
  // Same money as the ledger: paid sponsorships come in, paid obligations (not refunds) go out.
  sponsors.filter((s) => s.status === 'مدفوع').forEach((s) => add(s.created_at, 'in', s.amount))
  obligations.filter((x) => x.status === 'مدفوع' && !x.refund_invoice).forEach((x) => add(x.paid_at || x.due_date, 'obligations', x.amount))
  return Object.values(months)
    .map((m) => {
      const out = m.exhibitions + m.company + m.staff + m.obligations
      return { ...m, out, net: m.in - out }
    })
    .sort((a, b) => b.month.localeCompare(a.month))
}

// ── Collection deadline ─────────────────────────────────────────────────────
/** Every fee must be collected by the exhibition's first day (0 = the opening day itself). */
export const PAYMENT_DEADLINE_DAYS = 0
/** The dashboard starts warning this many days before the deadline. */
export const DEADLINE_WARNING_DAYS = 7

const DAY_MS = 86_400_000
const dayNumber = (iso) => Math.floor(Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) / DAY_MS)
const isoOfDay = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10)

/** Last day to collect every fee of an exhibition (ISO date), or '' without an opening date. */
export function paymentDeadline(exhibition) {
  if (!exhibition?.date_from || Number.isNaN(dayNumber(exhibition.date_from))) return ''
  return isoOfDay(dayNumber(exhibition.date_from) - PAYMENT_DEADLINE_DAYS)
}

/** Whole days from `today` to `date` (negative once it has passed). */
export const daysBetween = (today, date) => dayNumber(date) - dayNumber(today)

/**
 * Exhibitions whose collection deadline is near or past while participants still owe money:
 * from DEADLINE_WARNING_DAYS before the deadline until the exhibition ends. Cancelled and
 * finished exhibitions are left out. Soonest first.
 */
/**
 * Participants whose stored paid total no longer matches their confirmed payments (it is kept as a
 * running total, so an old edit, an import or a half-finished save can leave it off). Each entry
 * has the stored `paid`, the `actual` sum of confirmed payments and the `diff` to apply.
 */
export function paidMismatches(exhibitors, payments) {
  const sums = new Map()
  for (const p of payments) {
    if (!p.exhibitor_id || !isConfirmed(p)) continue
    sums.set(p.exhibitor_id, (sums.get(p.exhibitor_id) || 0) + num(p.amount))
  }
  return exhibitors
    .map((e) => {
      const actual = baisa(Math.max(0, sums.get(e.id) || 0))
      return { exhibitor: e, paid: baisa(num(e.paid)), actual, diff: baisa(actual - num(e.paid)) }
    })
    .filter((m) => Math.abs(m.diff) > 0.0005)
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
}

/**
 * How to bring a participant's paid total to `target` while the payment log stays the record:
 *  - `sync`: the stored total first goes back to what the confirmed payments add up to;
 *  - `add`: a settlement payment for what is missing;
 *  - `edit` / `delete`: the newest confirmed payments are lowered (or removed) by what is too much.
 * Pending payments and refunds are never touched. Steps run in the order given.
 */
export function planPaidChange({ paid, payments, target }) {
  const confirmed = payments.filter((p) => isConfirmed(p))
  const actual = baisa(Math.max(0, confirmed.reduce((t, p) => t + num(p.amount), 0)))
  const want = baisa(Math.max(0, num(target)))
  const steps = []
  if (Math.abs(actual - num(paid)) > 0.0005) steps.push({ kind: 'sync', delta: baisa(actual - num(paid)) })
  if (want > actual + 0.0005) steps.push({ kind: 'add', amount: baisa(want - actual) })
  let over = baisa(actual - want)
  const newest = confirmed
    .filter((p) => num(p.amount) > 0)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.created_at || '').localeCompare(String(a.created_at || '')))
  for (const p of newest) {
    if (over <= 0.0005) break
    const amount = num(p.amount)
    if (amount <= over + 0.0005) {
      steps.push({ kind: 'delete', payment: p })
      over = baisa(over - amount)
    } else {
      steps.push({ kind: 'edit', payment: p, amount: baisa(amount - over) })
      over = 0
    }
  }
  return { actual, target: want, steps, short: over > 0.0005 ? over : 0 }
}

export function collectionAlerts(exhibitions, exhibitors, today) {
  return exhibitions
    .filter((ex) => ex.date_from && !['منتهي', 'ملغى'].includes(ex.status))
    .map((ex) => {
      const deadline = paymentDeadline(ex)
      const daysLeft = daysBetween(today, deadline)
      const owing = exhibitors.filter((e) => e.exhibition_id === ex.id && balanceOf(e) > 0.0005)
      return {
        exhibition: ex,
        deadline,
        daysLeft,
        daysToOpen: daysBetween(today, ex.date_from),
        overdue: daysLeft < 0,
        owing,
        remaining: baisa(owing.reduce((t, e) => t + balanceOf(e), 0)),
      }
    })
    .filter((a) => a.owing.length && a.daysLeft <= DEADLINE_WARNING_DAYS && daysBetween(today, a.exhibition.date_to || a.exhibition.date_from) >= 0)
    .sort((a, b) => a.daysLeft - b.daysLeft)
}

// ── One list for every expense, one log for every movement ──────────────────
export const EXPENSE_KINDS = {
  exhibition: 'مصروف معرض',
  company: 'مصروف شركة',
  claim: 'مطالبة موظف',
  obligation: 'التزام مستحق',
}

/**
 * Every expense of the company in one shape, whatever table it lives in:
 * exhibition expenses, company overheads and staff claims (rejected claims left out).
 * `counted` is false for a claim still awaiting review — it is shown but not yet an expense.
 */
export function allExpenses({ expenses = [], companyExpenses = [], staffExpenses = [], obligations = [] }) {
  return [
    // Obligations (refunds owed, postponed cheques…) are listed with the expenses but are not
    // expenses themselves: counted = false, and they have their own total.
    ...obligations.map((x) => ({
      key: `obligation:${x.id}`,
      kind: 'obligation',
      source: x,
      date: x.due_date || String(x.created_at || '').slice(0, 10),
      description: [x.party, x.description].filter(Boolean).join(' — ') || x.kind,
      category: x.kind || '',
      amount: num(x.amount),
      exhibition_id: x.exhibition_id || null,
      paid: x.status === 'مدفوع',
      counted: false,
      notes: [x.cheque_no && `شيك رقم ${x.cheque_no}`, x.notes].filter(Boolean).join(' • '),
    })),
    ...expenses.map((x) => ({
      key: `exhibition:${x.id}`,
      kind: 'exhibition',
      source: x,
      date: x.due_date || String(x.created_at || '').slice(0, 10),
      description: x.item,
      category: x.category || '',
      amount: num(x.amount),
      exhibition_id: x.exhibition_id,
      paid: Boolean(x.paid),
      counted: true,
      notes: x.notes || '',
    })),
    ...companyExpenses.map((x) => ({
      key: `company:${x.id}`,
      kind: 'company',
      source: x,
      date: x.date,
      description: x.description,
      category: x.category || '',
      amount: companyCostOf(x),
      exhibition_id: null,
      paid: x.paid !== false,
      counted: true,
      // paid in parts: what was paid so far and what is still to pay
      paidSoFar: companyPaidOf(x),
      remaining: baisa(Math.max(0, companyCostOf(x) - companyPaidOf(x))),
      payments: x.payments || [],
      due_date: x.due_date || '',
      pay_from: x.pay_from || '',
      pay_to: x.pay_to || '',
      receipt: x.receipt_path || '',
      notes: x.notes || '',
      recurring: Boolean(x.recurring),
      recurring_every: Number(x.recurring_every) || 1,
      series_id: x.series_id || null,
      period: x.period || '',
    })),
    ...staffExpenses
      .filter((x) => x.status !== 'مرفوض')
      .map((x) => ({
        key: `claim:${x.id}`,
        kind: 'claim',
        source: x,
        date: x.date,
        description: x.description,
        category: x.category || '',
        amount: num(x.amount),
        exhibition_id: x.exhibition_id || null,
        paid: x.status === CLAIM_REIMBURSED,
        counted: APPROVED_CLAIMS.includes(x.status),
        status: x.status,
        receipt: x.receipt_path || '',
        user_id: x.user_id,
        notes: [x.vendor, x.payment_method].filter(Boolean).join(' • '),
      })),
  ]
    // still to pay: a company expense paid in parts has its own; others are all or nothing
    .map((r) => ('remaining' in r ? r : { ...r, remaining: r.paid ? 0 : r.amount }))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
}

/**
 * Every movement of money actually received or paid out, newest first, with the running
 * balance after each one. In: confirmed payments (refunds come out) and paid sponsorships.
 * Out: paid exhibition and company expenses, and staff claims paid back.
 */
export function ledger({ payments = [], sponsors = [], expenses = [], companyExpenses = [], staffExpenses = [], obligations = [] }) {
  const day = (v) => String(v || '').slice(0, 10)
  const rows = [
    ...payments.filter(isConfirmed).map((p) => ({ key: `p:${p.id}`, kind: num(p.amount) < 0 ? 'refund' : 'payment', date: day(p.date || p.created_at), amount: num(p.amount), ref: p.invoice_no || '', exhibitor_id: p.exhibitor_id, method: p.method || '', note: p.note || '' })),
    ...sponsors.filter((s) => s.status === 'مدفوع').map((s) => ({ key: `s:${s.id}`, kind: 'sponsor', date: day(s.created_at), amount: num(s.amount), label: s.name, exhibition_id: s.exhibition_id })),
    ...expenses.filter((x) => x.paid).map((x) => ({ key: `e:${x.id}`, kind: 'exhibition', date: day(x.due_date || x.created_at), amount: -num(x.amount), label: x.item, exhibition_id: x.exhibition_id })),
    ...companyExpenses.flatMap((x) => companyOutflows(x).map((o) => ({ key: `c:${x.id}:${o.id}`, kind: 'company', date: day(o.date), amount: -o.amount, label: x.description, part: o.part }))),
    ...staffExpenses.filter((x) => x.status === CLAIM_REIMBURSED).map((x) => ({ key: `st:${x.id}`, kind: 'claim', date: day(x.reviewed_at || x.date), amount: -num(x.amount), label: x.description, exhibition_id: x.exhibition_id || null, user_id: x.user_id })),
    // A paid obligation — unless it was a participant refund, already in the payments as a refund.
    ...obligations.filter((x) => x.status === 'مدفوع' && !x.refund_invoice).map((x) => ({ key: `ob:${x.id}`, kind: 'obligation', date: day(x.paid_at || x.due_date), amount: -num(x.amount), label: [x.party, x.description].filter(Boolean).join(' — '), exhibition_id: x.exhibition_id || null })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key))
  let balance = 0
  for (const r of rows) {
    balance = baisa(balance + r.amount)
    r.balance = balance
  }
  return rows.reverse()
}

// ── Is the plan sound? ───────────────────────────────────────────────────────
/** Below this profit margin at full sale, a plan is flagged as thin. */
export const THIN_MARGIN_PCT = 15

/**
 * A verdict on an exhibition's (or a period's) numbers, from exhibitionFinancials()-like
 * figures: { fullRevenue, sponsorship, contract, expensesTotal, capacity, booked, breakEven }.
 *  – 'missing': no sites or no expenses yet, nothing to judge;
 *  – 'risk':    even selling every site does not cover the expenses;
 *  – 'good':    the contracts signed already cover the expenses;
 *  – 'watch':   it can be profitable, but more sites must sell (or the margin is thin).
 */
export function planHealth(f) {
  const potential = num(f.fullRevenue) + num(f.sponsorship)
  const current = num(f.contract) + num(f.sponsorship)
  const expenses = num(f.expensesTotal)
  const netFull = baisa(potential - expenses)
  const netNow = baisa(current - expenses)
  const margin = potential > 0 ? Math.round((netFull / potential) * 100) : 0
  const toSell = Math.max(0, num(f.breakEven) - num(f.booked))
  const base = { potential: baisa(potential), current: baisa(current), expenses: baisa(expenses), netFull, netNow, margin, toSell }
  if (!num(f.capacity) || !expenses) return { ...base, level: 'missing' }
  if (netFull < 0) return { ...base, level: 'risk' }
  if (netNow >= 0) return { ...base, level: margin < THIN_MARGIN_PCT ? 'watch' : 'good', coveredNow: true }
  return { ...base, level: 'watch' }
}

/**
 * Several exhibitions' figures as one (for a verdict on all of them, or on a period whose
 * company expenses — rent, salaries… — come on top via `extraExpenses`). Break-even is
 * recomputed on the combined numbers at the average site price.
 */
export function combineFinancials(list, extraExpenses = 0) {
  const sum = (k) => list.reduce((t, f) => t + num(f[k]), 0)
  const capacity = sum('capacity')
  const fullRevenue = list.reduce((t, f) => t + Math.max(num(f.fullRevenue), num(f.contract)), 0)
  const sponsorship = sum('sponsorship')
  const expensesTotal = sum('expensesTotal') + num(extraExpenses)
  const avgPrice = capacity ? fullRevenue / capacity : 0
  const breakEven = avgPrice ? Math.ceil(Math.max(0, expensesTotal - sponsorship) / avgPrice - 1e-9) : 0
  return {
    capacity,
    booked: sum('booked'),
    fullRevenue: baisa(fullRevenue),
    sponsorship: baisa(sponsorship),
    contract: baisa(sum('contract')),
    collected: baisa(sum('collected')),
    expensesTotal: baisa(expensesTotal),
    breakEven,
  }
}

/** An exhibition still being planned: not counted in the company's money until it is «قادم». */
export const PLANNING_STATUS = 'تخطيط'
export const isPlanning = (exhibition) => exhibition?.status === PLANNING_STATUS

/**
 * The data without exhibitions still in planning: their participants and those participants'
 * payments, their expenses, sponsors, sites, staff claims and obligations are left out of the
 * totals. Company-wide records (no exhibition) stay. `planned` lists what was left out.
 */
export function withoutPlanning(data) {
  const plannedList = (data.exhibitions || []).filter(isPlanning)
  if (!plannedList.length) return { ...data, planned: [] }
  const planned = new Set(plannedList.map((e) => e.id))
  const keep = (x) => !planned.has(x.exhibition_id)
  const exhibitors = data.exhibitors || []
  const dropped = new Set(exhibitors.filter((e) => !keep(e)).map((e) => e.id))
  const only = (list) => (Array.isArray(list) ? list.filter(keep) : list)
  return {
    ...data,
    exhibitions: data.exhibitions.filter((e) => !planned.has(e.id)),
    exhibitors: exhibitors.filter(keep),
    payments: Array.isArray(data.payments) ? data.payments.filter((p) => !dropped.has(p.exhibitor_id)) : data.payments,
    awaiting: Array.isArray(data.awaiting) ? data.awaiting.filter((p) => !dropped.has(p.exhibitor_id)) : data.awaiting,
    expenses: only(data.expenses),
    sponsors: only(data.sponsors),
    sites: only(data.sites),
    staffExpenses: Array.isArray(data.staffExpenses) ? data.staffExpenses.filter((x) => !x.exhibition_id || keep(x)) : data.staffExpenses,
    obligations: Array.isArray(data.obligations) ? data.obligations.filter((x) => !x.exhibition_id || keep(x)) : data.obligations,
    planned: plannedList.map((ex) => ({
      exhibition: ex,
      contracts: sumBy(exhibitors.filter((e) => e.exhibition_id === ex.id), 'contract'),
      expenses: sumBy((data.expenses || []).filter((x) => x.exhibition_id === ex.id), 'amount'),
    })),
  }
}

// ── What the company owes, and when ─────────────────────────────────────────
const monthAdd = (ym, n) => {
  const [y, m] = ym.split('-').map(Number)
  const t = y * 12 + (m - 1) + n
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}
const dayIn = (ym, day) => {
  const [y, m] = ym.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${ym}-${String(Math.min(Math.max(1, Number(day) || 1), last)).padStart(2, '0')}`
}
const dayOf = (iso) => Number(String(iso || '').slice(8, 10)) || 0

/**
 * Where an amount still owed stands on `today`:
 *  'late'  — its due date has passed;
 *  'now'   — its payment window is open (or it is owed already: an approved staff claim);
 *  'month' — due later this month;  'later' — due in a coming month;  'none' — no due date.
 */
export function commitmentState({ from, due, kind }, today) {
  if (due && due < today) return 'late'
  if (kind === 'claim' || (from && from <= today)) return 'now'
  if (!due) return 'none'
  return due.slice(0, 7) === today.slice(0, 7) ? 'month' : 'later'
}

/**
 * Every amount the company still has to pay, with its due date and state, and the months
 * of fixed expenses (salaries, rent, subscriptions…) not added yet — projected from each
 * fixed expense until it ends (open-ended ones for the next `horizon` months).
 * Returns the items (soonest first), totals by state, and the amounts due month by month.
 */
export function commitments({ expenses = [], companyExpenses = [], staffExpenses = [], obligations = [] }, today, { horizon = 3 } = {}) {
  const items = []
  const push = (it) => items.push({ ...it, amount: baisa(it.amount), state: commitmentState(it, today) })

  for (const r of allExpenses({ expenses, companyExpenses, staffExpenses, obligations })) {
    if (r.paid || !(r.remaining > 0.0005)) continue
    if (r.kind !== 'obligation' && !r.counted) continue // a claim still awaiting review is not owed yet
    const x = r.source
    const due = r.kind === 'company' ? x.pay_to || x.due_date || x.date : r.kind === 'claim' ? '' : x.due_date || ''
    push({ key: r.key, kind: r.kind, row: r, label: r.description, category: r.category, from: r.kind === 'company' ? x.pay_from || '' : '', due: String(due || '').slice(0, 10), amount: r.remaining, partly: r.kind === 'company' && r.paidSoFar > 0, period: r.period || '' })
  }

  // Fixed expenses: the months not added yet, from each one's own record.
  const thisMonth = today.slice(0, 7)
  for (const o of companyExpenses) {
    if (!o.recurring || o.series_id) continue
    const every = Number(o.recurring_every) || 1
    const end = o.recurring_end ? String(o.recurring_end).slice(0, 7) : monthAdd(thisMonth, horizon)
    if (end < thisMonth) continue
    const made = companyExpenses.filter((x) => x.series_id === o.id).map((x) => x.period).filter(Boolean)
    const last = [String(o.generated_until || ''), String(o.date || '').slice(0, 7), ...made].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort().at(-1)
    if (!last) continue
    for (let m = monthAdd(last, every); m <= end; m = monthAdd(m, every)) {
      const due = dayIn(m, dayOf(o.pay_to) || dayOf(o.due_date) || dayOf(o.date))
      push({ key: `plan:${o.id}:${m}`, kind: 'company', projected: true, source: o, label: o.description, category: o.category || '', from: o.pay_from ? dayIn(m, dayOf(o.pay_from)) : '', due, amount: num(o.amount), period: m })
    }
  }

  const order = { late: 0, now: 1, month: 2, later: 3, none: 4 }
  items.sort((a, b) => order[a.state] - order[b.state] || (a.due || '9').localeCompare(b.due || '9') || b.amount - a.amount)

  const sum = (list) => baisa(list.reduce((t, x) => t + x.amount, 0))
  const of = (state) => items.filter((x) => x.state === state)
  const months = {}
  for (const x of items) {
    if (x.state === 'late' || x.state === 'none') continue
    // payable now counts in this month (as in «thisMonth»), even when its last day is next month
    const m = x.state === 'now' ? thisMonth : x.due.slice(0, 7) || thisMonth
    ;(months[m] ||= { month: m, items: [], total: 0, projected: 0 }).items.push(x)
  }
  for (const m of Object.values(months)) {
    m.total = sum(m.items)
    m.projected = sum(m.items.filter((x) => x.projected))
  }
  return {
    items,
    late: sum(of('late')),
    now: sum(of('now')),
    // the rest of this month: what is due now plus what falls due later this month
    thisMonth: sum([...of('now'), ...of('month')]),
    later: sum(of('later')),
    undated: sum(of('none')),
    total: sum(items),
    projected: sum(items.filter((x) => x.projected)),
    months: Object.values(months).sort((a, b) => a.month.localeCompare(b.month)),
  }
}
