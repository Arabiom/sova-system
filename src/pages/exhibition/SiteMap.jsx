import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { placeSite, setSiteTier } from '../../api/exhibitionFile.js'
import { mapUrl } from '../../api/maps.js'
import Button from '../../components/Button.jsx'
import Panel from '../../components/Panel.jsx'
import ParticipantMoney from '../../components/ParticipantMoney.jsx'
import PaymentForm from '../../components/PaymentForm.jsx'
import { useCan } from '../../context/AuthContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { COMPANY } from '../../lib/constants.js'
import { formatOMR, num } from '../../lib/format.js'
import { tr } from '../../lib/i18n.js'
import { alignPositions, askNewTier, cellSize, findOnMap, NEW_TIER, siteStatus } from '../../lib/sites.js'
import { useData } from '../../lib/useData.js'
import { openWhatsApp } from '../../lib/whatsapp.js'

const STATUSES = ['متاح', 'محجوز', 'مدفوع جزئياً', 'مدفوع']
const FILTERS = [
  ['all', 'الكل'],
  ['free', 'المتاح فقط'],
  ['taken', 'المحجوز فقط'],
]
const ZOOMS = [1, 1.5, 2, 3]
const cls = (status) => `pin-${status.replace(/\s/g, '-')}`

/** What a pinned site shows on hover / tap: the site, and who booked it. */
function PinCard({ site, holder, status, money, canBook, tiers, onTier, onBook, onPay, onMoney, onRegister, onClose }) {
  const remaining = holder ? Math.max(0, num(holder.contract) - num(holder.paid)) : 0
  // On a phone it opens as a bottom sheet. On a wider screen it floats beside the pin, kept whole
  // inside the window. Either way it lives outside the map frame (which would cut it off) and the
  // page (whose animation would trap a fixed box).
  const sheet = window.matchMedia?.('(max-width: 600px)').matches
  const ref = useRef(null)
  const [pos, setPos] = useState(null)
  useLayoutEffect(() => {
    if (sheet) return undefined
    const place = () => {
      const pin = document.querySelector(`[data-site="${site.id}"]`)
      const el = ref.current
      if (!pin || !el) return
      const r = pin.getBoundingClientRect()
      const w = el.offsetWidth
      const h = el.offsetHeight
      const gap = 10
      const vw = window.innerWidth
      const vh = window.innerHeight
      // Beside the pin (the side with room), vertically centred on it, then clamped into view.
      let left = r.right + gap
      if (left + w > vw - 8) left = r.left - gap - w
      left = Math.min(Math.max(8, left), Math.max(8, vw - w - 8))
      const top = Math.min(Math.max(8, r.top + r.height / 2 - h / 2), Math.max(8, vh - h - 8))
      setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }))
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [sheet, site.id, holder, status])
  const card = (
    <div
      ref={ref}
      className={`pin-card ${sheet ? '' : 'pin-card-float'}`}
      style={sheet ? undefined : pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="pin-card-head">
        <strong>{tr('الموقع {0}', [site.number])}</strong>
        <span className={`pin-chip ${cls(status)}`}>{tr(status)}</span>
        <button type="button" className="pin-card-x" onClick={onClose} aria-label={tr('إغلاق')}>
          ✕
        </button>
      </div>
      {onTier ? (
        <label className="pin-tier">
          <span className="muted small">{tr('فئة الموقع وسعره')}</span>
          <select
            className="input input-compact"
            value={`${site.tier}|${Number(site.price)}`}
            onChange={(e) => onTier(e.target.value === NEW_TIER ? askNewTier() : tiers.find((t) => t.key === e.target.value))}
          >
            {!tiers.some((t) => t.key === `${site.tier}|${Number(site.price)}`) && (
              <option value={`${site.tier}|${Number(site.price)}`}>
                {tr(site.tier)} — {formatOMR(site.price)}
              </option>
            )}
            {tiers.map((t) => (
              <option key={t.key} value={t.key}>
                {tr(t.name)} — {formatOMR(t.price)}
              </option>
            ))}
            <option value={NEW_TIER}>{tr('+ فئة جديدة…')}</option>
          </select>
        </label>
      ) : (
        <div className="muted small">
          {tr(site.tier)} • {formatOMR(site.price)}
        </div>
      )}
      {holder ? (
        <div className="pin-card-rows">
          <div><span>{tr('المشارك')}</span><strong>{tr(holder.brand)}</strong></div>
          {holder.manager && <div><span>{tr('المسؤول')}</span><strong>{tr(holder.manager)}</strong></div>}
          {holder.phone && <div><span>{tr('الجوال')}</span><strong dir="ltr">{holder.phone}</strong></div>}
          {holder.category && <div><span>{tr('النشاط')}</span><strong>{tr(holder.category)}</strong></div>}
          <div><span>{tr('حالة العقد')}</span><strong>{tr(holder.status || '—')}</strong></div>
          {holder.booth && holder.booth !== '—' && <div><span>{tr('مواقعه')}</span><strong>{holder.booth}</strong></div>}
          {money && (
            <>
              <div><span>{tr('قيمة العقد')}</span><strong>{formatOMR(holder.contract)}</strong></div>
              <div><span>{tr('المدفوع')}</span><strong>{formatOMR(holder.paid)}</strong></div>
              <div><span>{tr('المتبقي')}</span><strong className={remaining > 0 ? 'text-dng' : ''}>{formatOMR(remaining)}</strong></div>
            </>
          )}
        </div>
      ) : (
        <div className="pin-card-free">{tr('هذا الموقع متاح للحجز')}</div>
      )}
      <div className="pin-card-actions">
        {canBook && !holder && (
          <Button size="sm" icon="✚" onClick={onRegister}>
            {tr('تسجيل مشارك جديد هنا')}
          </Button>
        )}
        {onPay && holder && remaining > 0.0005 && (
          <Button size="sm" onClick={onPay}>
            {tr('💳 تسجيل دفعة')}
          </Button>
        )}
        {onMoney && holder && (
          <Button size="sm" variant="outline" onClick={onMoney}>
            {tr('💰 تعديل العقد والمدفوع')}
          </Button>
        )}
        {canBook && (
          <Button size="sm" variant={holder && !(onPay && remaining > 0.0005) ? 'primary' : 'outline'} onClick={onBook}>
            {holder ? tr('✏️ تعديل الحجز') : tr('+ حجز لمشارك مسجّل')}
          </Button>
        )}
        {holder?.phone && (
          <Button size="sm" variant="whatsapp" onClick={() => openWhatsApp(holder.phone, '')}>
            {tr('📱 واتساب')}
          </Button>
        )}
      </div>
    </div>
  )
  return createPortal(card, document.body)
}

/**
 * The exhibition's own map image with every site pinned on it, like seats in a cinema: the
 * colour says whether it is free or booked, and pointing at a site shows who booked it.
 * Managers pin the sites once ("تحديد المواقع على الخارطة"): pick a site, click its place.
 */
export default function SiteMap({ path, sites, exhibitors, tiers = [], canManage, canWrite, money, onBook, onChanged }) {
  const toast = useToast()
  const navigate = useNavigate()
  const { data: url, loading } = useData(() => mapUrl(path).catch(() => ''), '')
  const imgRef = useRef(null)
  const [moved, setMoved] = useState({}) // siteId → { x, y } | null, saved but not reloaded yet
  const [active, setActive] = useState(null) // { id, pinned }
  const [filter, setFilter] = useState('all')
  const [zoom, setZoom] = useState(1)
  const [placing, setPlacing] = useState(false)
  const [picked, setPicked] = useState(null)
  const [aligning, setAligning] = useState(false)
  const canPay = useCan('payments.write') && money
  const [paying, setPaying] = useState(null) // exhibitor id
  const [editingMoney, setEditingMoney] = useState(null) // exhibitor id
  const canMoney = useCan('data.write') && money
  const [query, setQuery] = useState('')

  const byId = new Map(exhibitors.map((e) => [e.id, e]))
  const all = sites.map((s) => {
    const pos = s.id in moved ? moved[s.id] : s.map_x != null && s.map_y != null ? { x: num(s.map_x), y: num(s.map_y) } : null
    const holder = byId.get(s.exhibitor_id) || null
    return { ...s, map_x: pos?.x ?? null, map_y: pos?.y ?? null, holder, status: siteStatus(s, holder) }
  })
  const placed = all.filter((s) => s.map_x != null)
  const unplaced = all.filter((s) => s.map_x == null)
  const counts = Object.fromEntries(STATUSES.map((st) => [st, all.filter((s) => s.status === st).length]))
  const free = counts['متاح']
  // Search: who is where (brand, manager, phone or site number); the matching sites stand out.
  const found = query.trim() ? findOnMap(exhibitors, all, query) : null
  const foundIds = found && new Set(found.flatMap((r) => r.sites.map((s) => s.id)))
  const shown = (s) => (foundIds ? foundIds.has(s.id) : filter === 'all' || (filter === 'free' ? s.status === 'متاح' : s.status !== 'متاح'))
  const goTo = (site) => {
    if (site.map_x == null) return
    setActive({ id: site.id, pinned: true })
    requestAnimationFrame(() => document.querySelector(`[data-site="${site.id}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }))
  }
  const current = active && all.find((s) => s.id === active.id && s.map_x != null)
  // Each site covers its cell on the map: sized from the spacing of the placed rows and columns.
  const cell = cellSize(placed.map((s) => ({ x: s.map_x, y: s.map_y })))

  const startPlacing = () => {
    setPlacing(true)
    setActive(null)
    setPicked(unplaced[0]?.id || all[0]?.id || null)
  }
  const stopPlacing = () => {
    setPlacing(false)
    setPicked(null)
    if (Object.keys(moved).length) onChanged()
  }

  const save = async (site, pos) => {
    setMoved((m) => ({ ...m, [site.id]: pos }))
    try {
      await placeSite(site.id, pos)
    } catch (err) {
      setMoved((m) => {
        const next = { ...m }
        delete next[site.id]
        return next
      })
      toast(err.message, 'error')
    }
  }

  /** Give one site another tier (its name and price), straight from its card on the map. */
  const changeTier = async (site, tier) => {
    if (!tier) return
    if (site.exhibitor_id && !confirm(tr('الموقع {0} محجوز. تغيير سعره لا يغيّر قيمة عقد صاحبه. متابعة؟', [site.number]))) return
    try {
      await setSiteTier(site.id, tier)
      toast(tr('✅ الموقع {0} أصبح «{1}» بسعر {2}', [site.number, tier.name, formatOMR(tier.price)]))
      onChanged()
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  /** Snap every placed site to its row and column, so they sit in a neat grid. */
  const align = async () => {
    const moves = alignPositions(placed.map((s) => ({ id: s.id, x: s.map_x, y: s.map_y })))
    if (!moves.length) return toast(tr('المواقع مرتبة بالفعل ✔'))
    setAligning(true)
    setMoved((m) => ({ ...m, ...Object.fromEntries(moves.map((p) => [p.id, { x: p.x, y: p.y }])) }))
    try {
      await Promise.all(moves.map((p) => placeSite(p.id, { x: p.x, y: p.y })))
      toast(tr('✅ تمت محاذاة {0} موقع في صفوف وأعمدة', [moves.length]))
      if (!placing) onChanged()
    } catch (err) {
      toast(err.message, 'error')
      onChanged()
    } finally {
      setAligning(false)
    }
  }

  const clickMap = (e) => {
    if (!placing) return setActive(null)
    const site = all.find((s) => s.id === picked)
    if (!site) return toast(tr('اختر رقم الموقع أولاً من القائمة'), 'error')
    const box = imgRef.current.getBoundingClientRect()
    const x = Math.min(100, Math.max(0, ((e.clientX - box.left) / box.width) * 100))
    const y = Math.min(100, Math.max(0, ((e.clientY - box.top) / box.height) * 100))
    save(site, { x, y })
    // Next site without a place, in number order after this one.
    const after = all.filter((s) => s.map_x == null && s.id !== site.id)
    const next = after.find((s) => s.number > site.number) || after[0]
    setPicked(next?.id || null)
  }

  const clickPin = (e, site) => {
    e.stopPropagation()
    if (placing) return setPicked(site.id)
    setActive((a) => (a?.id === site.id && a.pinned ? null : { id: site.id, pinned: true }))
  }

  if (loading) return <Panel bodyClass="panel-pad"><div className="muted small">{tr('جاري تحميل الخارطة...')}</div></Panel>
  if (!url) return <Panel bodyClass="panel-pad"><div className="muted small">{tr('تعذّر عرض الخارطة')}</div></Panel>

  const pickedSite = all.find((s) => s.id === picked)

  return (
    <Panel
      icon="🗺️"
      title={tr('خارطة المعرض التفاعلية')}
      subtitle={
        placed.length
          ? tr('{0} متاح من {1} • مرّر المؤشر أو اضغط على أي موقع لعرض بيانات الحجز', [free, sites.length])
          : tr('لم تُحدَّد المواقع على الخارطة بعد')
      }
      className="mb-16"
      action={
        canManage &&
        (
          <div className="row-actions">
            {placed.length > 1 && (
              <Button size="sm" variant="outline" onClick={align} disabled={aligning}>
                {aligning ? tr('جاري...') : tr('⊞ محاذاة المواقع')}
              </Button>
            )}
            {placing ? (
              <Button size="sm" onClick={stopPlacing}>
                {tr('✅ تم')}
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={startPlacing}>
                {placed.length ? tr('📍 تعديل أماكن المواقع') : tr('📍 تحديد المواقع على الخارطة')}
              </Button>
            )}
          </div>
        )
      }
      bodyClass="panel-pad"
    >
      {placing ? (
        <div className="place-bar">
          <div className="small mb-8">
            {pickedSite
              ? tr('اضغط على مكان الموقع {0} في الخارطة. بعدها ينتقل تلقائياً للموقع التالي.', [pickedSite.number])
              : tr('كل المواقع محددة على الخارطة ✔ — اختر أي رقم لتعديل مكانه.')}{' '}
            <span className="muted">{tr('({0} محدد من {1})', [placed.length, sites.length])}</span>
          </div>
          <div className="place-chips">
            {all.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`place-chip ${s.map_x != null ? 'done' : ''} ${picked === s.id ? 'active' : ''}`}
                onClick={() => setPicked(s.id)}
              >
                {s.number}
              </button>
            ))}
          </div>
          {pickedSite?.map_x != null && (
            <Button size="sm" variant="outline" onClick={() => save(pickedSite, null)}>
              {tr('إزالة الموقع {0} من الخارطة', [pickedSite.number])}
            </Button>
          )}
        </div>
      ) : (
        <>
        <div className="sitemap-search">
          <input
            className="input"
            type="search"
            enterKeyHint="search"
            placeholder={tr('🔍 ابحث عن مشارك: الاسم، المسؤول، الجوال أو رقم الموقع')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              const first = found?.find((r) => r.sites.some((s) => s.map_x != null))
              if (e.key === 'Enter' && first) goTo(first.sites.find((s) => s.map_x != null))
            }}
          />
          {found && (
            <div className="sitemap-results">
              {found.length === 0 && <div className="muted small">{tr('لا يوجد مشارك بهذا الاسم أو الرقم')}</div>}
              {found.slice(0, 8).map((r, i) => {
                const e = r.exhibitor
                const first = r.sites.find((s) => s.map_x != null) || r.sites[0]
                const remaining = e ? Math.max(0, num(e.contract) - num(e.paid)) : 0
                return (
                  <button key={e?.id || first?.id || i} type="button" className="sitemap-result" disabled={!first || first.map_x == null} onClick={() => first && goTo(first)}>
                    <span className="sitemap-result-site">
                      {r.sites.length ? tr('الموقع {0}', [r.sites.map((s) => s.number).join(tr('، '))]) : tr('بدون موقع')}
                    </span>
                    <span className="sitemap-result-body">
                      <strong>{e ? tr(e.brand) : tr('متاح')}</strong>
                      {e && (
                        <span className="muted small">
                          {[e.manager, e.category && tr(e.category)].filter(Boolean).join(' • ')}
                          {e.phone && (
                            <>
                              {e.manager || e.category ? ' • ' : ''}
                              <bdi dir="ltr" className="nowrap">{e.phone}</bdi>
                            </>
                          )}
                        </span>
                      )}
                      {e && money && (
                        <span className="small">
                          {tr('العقد {0} • المدفوع {1} • المتبقي {2}', [formatOMR(e.contract), formatOMR(e.paid), formatOMR(remaining)])}
                        </span>
                      )}
                      {first && first.map_x == null && <span className="muted small">{tr('لم يُوضع موقعه على الخارطة بعد')}</span>}
                    </span>
                    {first && <span className={`pin-chip ${cls(first.status)}`}>{tr(first.status)}</span>}
                  </button>
                )
              })}
              {found.length > 8 && <div className="muted small">{tr('و{0} نتائج أخرى — اكتب أكثر لتضييق البحث', [found.length - 8])}</div>}
            </div>
          )}
        </div>
        <div className="sitemap-toolbar">
          <div className="sitemap-legend">
            {STATUSES.map((st) => (
              <span key={st} className="sitemap-legend-item">
                <i className={`pin-swatch ${cls(st)} ${st === 'متاح' ? '' : 'pin-swatch-logo'}`}>{st === 'متاح' ? null : <img src={COMPANY.mark} alt="" />}</i>
                {tr(st)} <strong>{counts[st]}</strong>
              </span>
            ))}
          </div>
          <div className="tabs tabs-sm">
            {FILTERS.map(([id, label]) => (
              <button key={id} type="button" className={`tab ${filter === id ? 'active' : ''}`} onClick={() => setFilter(id)}>
                {tr(label)}
              </button>
            ))}
          </div>
        </div>
        </>
      )}

      <div className="sitemap-zoom">
        {ZOOMS.map((z) => (
          <button key={z} type="button" className={`tab ${zoom === z ? 'active' : ''}`} onClick={() => setZoom(z)}>
            {z === 1 ? tr('حجم الشاشة') : `×${z}`}
          </button>
        ))}
      </div>

      <div className="sitemap-scroll">
        <div className={`sitemap ${placing ? 'placing' : ''}`} onClick={clickMap}>
          {/* Fit the screen at ×1 (whole map visible); larger zooms scroll inside the frame. */}
          <img ref={imgRef} src={url} alt={tr('خارطة المعرض')} draggable={false} style={zoom === 1 ? undefined : { height: `${zoom * 72}vh`, maxWidth: 'none', maxHeight: 'none' }} />
          {placed.map((s) => (
            <button
              key={s.id}
              type="button"
              data-site={s.id}
              className={`pin ${cls(s.status)} ${placing ? 'pin-num' : s.status === 'متاح' ? 'pin-free' : 'pin-logo'} ${shown(s) ? '' : 'dim'} ${picked === s.id ? 'picked' : ''} ${current?.id === s.id ? 'active' : ''}`}
              style={{ left: `${s.map_x}%`, top: `${s.map_y}%`, ...(cell && !placing ? { width: `${cell.w}%`, height: `${cell.h}%`, aspectRatio: 'auto' } : {}) }}
              onClick={(e) => clickPin(e, s)}
              onMouseEnter={() => !placing && setActive((a) => (a?.pinned ? a : { id: s.id, pinned: false }))}
              onMouseLeave={() => setActive((a) => (a && !a.pinned ? null : a))}
              aria-label={tr('الموقع {0} — {1}', [s.number, tr(s.status)])}
            >
              {/* Booked sites show the company logo over their cell; free ones leave the map's number visible. */}
              {placing ? s.number : s.status === 'متاح' ? null : <img src={COMPANY.mark} alt="" draggable={false} />}
            </button>
          ))}
          {!placing && current && (
            <PinCard
              site={current}
              holder={current.holder}
              status={current.status}
              money={money}
              canBook={canWrite}
              tiers={tiers}
              onTier={canManage ? (t) => changeTier(current, t) : null}
              onBook={() => {
                setActive(null)
                onBook(current)
              }}
              onPay={
                canPay
                  ? () => {
                      setActive(null)
                      setPaying(current.holder.id)
                    }
                  : null
              }
              onMoney={
                canMoney
                  ? () => {
                      setActive(null)
                      setEditingMoney(current.holder.id)
                    }
                  : null
              }
              onRegister={() => navigate(`/register?exhibition=${current.exhibition_id}&site=${current.id}`)}
              onClose={() => setActive(null)}
            />
          )}
        </div>
      </div>

      {editingMoney && exhibitors.some((e) => e.id === editingMoney) && (
        <ParticipantMoney
          exhibitor={exhibitors.find((e) => e.id === editingMoney)}
          onClose={() => setEditingMoney(null)}
          onSaved={() => {
            setEditingMoney(null)
            onChanged()
          }}
        />
      )}
      {paying && (
        <PaymentForm
          exhibitors={exhibitors}
          exhibitorId={paying}
          onClose={() => setPaying(null)}
          onSaved={() => {
            setPaying(null)
            onChanged()
          }}
        />
      )}

      {!placing && !placed.length && canManage && (
        <div className="alert alert-info mt-12 place-start">
          <span>{tr('ابدأ من هنا: يبدأ بالموقع رقم 1 — اضغط على مكانه في الصورة، فينتقل تلقائياً للرقم التالي. كرّر حتى آخر رقم ثم اضغط «✅ تم».')}</span>
          <Button size="sm" onClick={startPlacing}>
            {tr('📍 تحديد المواقع على الخارطة')}
          </Button>
        </div>
      )}
    </Panel>
  )
}
