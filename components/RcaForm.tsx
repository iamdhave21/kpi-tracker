'use client'
import { useState, useEffect } from 'react'
import { supabase, Employee } from '@/lib/supabase'

// Root Cause Analysis (RCA) records. Backed by the rca_records table
// (see FIX-rca-records-rls.sql for its policies). whys is an array of
// strings (5 Whys, in order); actions is an array of
// { action, owner, due, done } for the corrective / preventive actions.

export const RCA_SEVERITIES = ['Low', 'Medium', 'High', 'Critical']
export const RCA_CAUSE_TYPES = ['People / Skill', 'Process / Procedure', 'System / Tool', 'Communication', 'Client-side', 'Training / Knowledge', 'Other']

type RcaAction = { action: string, owner: string, due: string, done: boolean }
type RcaRecord = {
  id: string, rca_id: string, rca_date: string, title: string,
  employee_id: string | null, employee_name: string | null, contractor_id: string | null, client: string | null,
  owner: string, severity: string, what_happened: string,
  occurred_on: string | null, detected_on: string | null, resolved_on: string | null, impact: string | null,
  whys: string[], root_cause: string | null, root_cause_type: string | null, actions: RcaAction[],
  reviewer: string | null, review_date: string | null,
  created_by: string, created_at: string, updated_at: string,
}

const SEV_STYLE: Record<string, string> = {
  Low: 'bg-gray-50 text-gray-600 border-gray-200', Medium: 'bg-amber-50 text-amber-700 border-amber-200',
  High: 'bg-orange-50 text-orange-700 border-orange-200', Critical: 'bg-red-50 text-red-700 border-red-200',
}

function today() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function fmt(d: string | null) {
  if (!d) return '—'
  const [y, m, day] = d.split('-').map(Number)
  return new Date(y, m - 1, day).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })
}
function nextRcaId(existing: RcaRecord[]) {
  const year = new Date().getFullYear()
  const prefix = `RCA-${year}-`
  const max = existing.reduce((n, r) => {
    if (!r.rca_id?.startsWith(prefix)) return n
    const v = parseInt(r.rca_id.slice(prefix.length), 10)
    return Number.isFinite(v) && v > n ? v : n
  }, 0)
  return `${prefix}${String(max + 1).padStart(3, '0')}`
}

function emptyForm(owner: string) {
  return {
    rca_date: today(), title: '', employee_id: '', client: '', owner, severity: 'Medium',
    what_happened: '', occurred_on: '', detected_on: '', resolved_on: '', impact: '',
    whys: ['', '', '', '', ''], root_cause: '', root_cause_type: '',
    actions: [{ action: '', owner: '', due: '', done: false }] as RcaAction[],
    reviewer: '', review_date: '',
  }
}
type FormState = ReturnType<typeof emptyForm>

export default function RcaForm({ employees, scopedEmployees, currentUser, userRole, showToast }: {
  employees: Employee[], scopedEmployees: Employee[], currentUser: string | null, userRole: string,
  showToast: (m: string, t?: 'success' | 'error') => void,
}) {
  const me = (currentUser || '').toLowerCase()
  const myEmp = employees.find(e => (e.email || '').toLowerCase() === me)
  const myName = myEmp?.name || currentUser || ''
  const isAdmin = userRole === 'admin' || userRole === 'super_admin'

  const [records, setRecords] = useState<RcaRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm(myName))
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [sevFilter, setSevFilter] = useState('all')
  const [search, setSearch] = useState('')

  const scopedIds = scopedEmployees.map(e => e.id)

  async function load() {
    setLoading(true)
    let q = supabase.from('rca_records').select('*').order('created_at', { ascending: false }).limit(200)
    // Team Leads only receive RCAs they wrote or that concern employees in
    // their own client scope -- a real query filter, like Observations.
    if (!isAdmin) {
      const parts = [`created_by.ilike.${me}`]
      if (scopedIds.length > 0) parts.push(`employee_id.in.(${scopedIds.join(',')})`)
      q = q.or(parts.join(','))
    }
    const { data, error } = await q
    if (error) setLoadError(error.message)
    else { setLoadError(''); setRecords((data || []) as RcaRecord[]) }
    setLoading(false)
  }
  useEffect(() => { load() }, [userRole, scopedIds.length])

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm(p => ({ ...p, [k]: v }))

  function openAdd() { setEditingId(null); setForm(emptyForm(myName)); setShowForm(true) }
  function openEdit(r: RcaRecord) {
    setEditingId(r.id)
    const whys = [...(r.whys || [])]
    while (whys.length < 5) whys.push('')
    setForm({
      rca_date: r.rca_date, title: r.title, employee_id: r.employee_id || '', client: r.client || '', owner: r.owner, severity: r.severity,
      what_happened: r.what_happened, occurred_on: r.occurred_on || '', detected_on: r.detected_on || '', resolved_on: r.resolved_on || '', impact: r.impact || '',
      whys, root_cause: r.root_cause || '', root_cause_type: r.root_cause_type || '',
      actions: (r.actions && r.actions.length ? r.actions : [{ action: '', owner: '', due: '', done: false }]),
      reviewer: r.reviewer || '', review_date: r.review_date || '',
    })
    setShowForm(true); window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function pickEmployee(id: string) {
    const emp = employees.find(e => e.id === id)
    setForm(p => ({ ...p, employee_id: id, client: id && emp ? (emp.client || p.client) : p.client }))
  }

  async function save(ev: React.FormEvent) {
    ev.preventDefault()
    if (!form.title.trim() || !form.owner.trim() || !form.what_happened.trim()) return
    setSaving(true)
    const s = (x: string) => x.trim() || null
    const emp = employees.find(e => e.id === form.employee_id)
    const payload = {
      rca_date: form.rca_date, title: form.title.trim(),
      employee_id: form.employee_id || null, employee_name: emp?.name || null, contractor_id: emp?.employee_id || null, client: s(form.client),
      owner: form.owner.trim(), severity: form.severity, what_happened: form.what_happened.trim(),
      occurred_on: s(form.occurred_on), detected_on: s(form.detected_on), resolved_on: s(form.resolved_on), impact: s(form.impact),
      whys: form.whys.map(w => w.trim()).filter(Boolean),
      root_cause: s(form.root_cause), root_cause_type: s(form.root_cause_type),
      actions: form.actions.filter(a => a.action.trim()).map(a => ({ action: a.action.trim(), owner: a.owner.trim(), due: a.due, done: a.done })),
      reviewer: s(form.reviewer), review_date: s(form.review_date),
      updated_at: new Date().toISOString(),
    }
    const { error } = editingId
      ? await supabase.from('rca_records').update(payload).eq('id', editingId)
      : await supabase.from('rca_records').insert({ ...payload, rca_id: nextRcaId(records), created_by: me || 'unknown' })
    if (error) showToast(error.message, 'error')
    else { showToast(editingId ? 'RCA updated!' : 'RCA saved!'); setShowForm(false); setEditingId(null); load() }
    setSaving(false)
  }

  async function toggleAction(r: RcaRecord, idx: number) {
    const actions = r.actions.map((a, i) => i === idx ? { ...a, done: !a.done } : a)
    const { error } = await supabase.from('rca_records').update({ actions, updated_at: new Date().toISOString() }).eq('id', r.id)
    if (error) showToast(error.message, 'error'); else load()
  }

  async function remove(r: RcaRecord) {
    if (!confirm(`Delete ${r.rca_id}? This cannot be undone.`)) return
    const { error } = await supabase.from('rca_records').delete().eq('id', r.id)
    if (error) showToast(error.message, 'error'); else { showToast('Deleted'); load() }
  }

  const canEdit = (r: RcaRecord) => isAdmin || r.created_by.toLowerCase() === me

  const visible = records.filter(r => {
    const q = search.trim().toLowerCase()
    if (q && ![r.rca_id, r.title, r.employee_name, r.client, r.root_cause, r.owner].some(x => (x || '').toLowerCase().includes(q))) return false
    if (sevFilter !== 'all' && r.severity !== sevFilter) return false
    return true
  })

  const input = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-900'
  const label = 'block text-xs font-medium text-gray-600 mb-1'

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <p className="text-sm text-gray-500">Root Cause Analysis — what happened, the 5 Whys, the root cause, and the corrective actions.</p>
        <button onClick={() => (showForm ? setShowForm(false) : openAdd())} className="bg-blue-900 hover:bg-blue-950 text-white text-sm font-medium px-4 py-2 rounded-lg transition">{showForm ? 'Cancel' : '+ New RCA'}</button>
      </div>

      {loadError && <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">Couldn&apos;t load RCA records: {loadError}. If this is new, run <code>FIX-rca-records-rls.sql</code> in the Supabase SQL Editor.</div>}

      {showForm && (
        <form onSubmit={save} className="bg-white border border-gray-200 rounded-xl p-5 space-y-5">
          <h3 className="text-sm font-semibold text-blue-900">{editingId ? 'Edit RCA' : 'New RCA'}</h3>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div><label className={label}>RCA date *</label><input required type="date" value={form.rca_date} onChange={e => set('rca_date', e.target.value)} className={input} /></div>
            <div className="sm:col-span-2"><label className={label}>Title *</label><input required value={form.title} onChange={e => set('title', e.target.value)} className={input} placeholder="One line, e.g. Refund issued twice on one order" /></div>
            <div><label className={label}>Severity *</label><select value={form.severity} onChange={e => set('severity', e.target.value)} className={input}>{RCA_SEVERITIES.map(s => <option key={s}>{s}</option>)}</select></div>
            <div className="sm:col-span-2"><label className={label}>Employee / contractor involved</label>
              <select value={form.employee_id} onChange={e => pickEmployee(e.target.value)} className={input}>
                <option value="">None / team-level</option>
                {scopedEmployees.filter(e => e.active).map(e => <option key={e.id} value={e.id}>{e.name} — {e.employment_type || 'Agent'} ({e.client || 'AB BSS'})</option>)}
              </select>
            </div>
            <div><label className={label}>Client</label><input value={form.client} onChange={e => set('client', e.target.value)} className={input} placeholder="e.g. Emma Sleep GmbH" /></div>
            <div><label className={label}>RCA owner *</label><input required value={form.owner} onChange={e => set('owner', e.target.value)} className={input} /></div>
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide">1. What happened</h4>
            <textarea required rows={3} value={form.what_happened} onChange={e => set('what_happened', e.target.value)} className={input} placeholder="Facts first: what went wrong, where, and who noticed." />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><label className={label}>Occurred on</label><input type="date" value={form.occurred_on} onChange={e => set('occurred_on', e.target.value)} className={input} /></div>
              <div><label className={label}>Detected on</label><input type="date" value={form.detected_on} onChange={e => set('detected_on', e.target.value)} className={input} /></div>
              <div><label className={label}>Resolved on</label><input type="date" value={form.resolved_on} onChange={e => set('resolved_on', e.target.value)} className={input} /></div>
            </div>
            <div><label className={label}>Impact</label><textarea rows={2} value={form.impact} onChange={e => set('impact', e.target.value)} className={input} placeholder="Customer, financial, SLA or client-relationship impact." /></div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide">2. The 5 Whys</h4>
            {form.whys.map((w, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-xs font-semibold text-blue-900 w-14 flex-shrink-0">Why {i + 1}</span>
                <input value={w} onChange={e => set('whys', form.whys.map((x, j) => j === i ? e.target.value : x))} className={input} placeholder={i === 0 ? 'Why did it happen?' : 'Why did that happen?'} />
              </div>
            ))}
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide">3. Root cause</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2"><label className={label}>Root cause</label><textarea rows={2} value={form.root_cause} onChange={e => set('root_cause', e.target.value)} className={input} /></div>
              <div><label className={label}>Root cause type</label><select value={form.root_cause_type} onChange={e => set('root_cause_type', e.target.value)} className={input}><option value="">—</option>{RCA_CAUSE_TYPES.map(t => <option key={t}>{t}</option>)}</select></div>
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide">4. Corrective and preventive actions</h4>
            {form.actions.map((a, i) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                <input value={a.action} onChange={e => set('actions', form.actions.map((x, j) => j === i ? { ...x, action: e.target.value } : x))} className={`${input} sm:col-span-6`} placeholder="Action" />
                <input value={a.owner} onChange={e => set('actions', form.actions.map((x, j) => j === i ? { ...x, owner: e.target.value } : x))} className={`${input} sm:col-span-3`} placeholder="Owner" />
                <input type="date" value={a.due} onChange={e => set('actions', form.actions.map((x, j) => j === i ? { ...x, due: e.target.value } : x))} className={`${input} sm:col-span-2`} />
                <button type="button" onClick={() => set('actions', form.actions.length > 1 ? form.actions.filter((_, j) => j !== i) : [{ action: '', owner: '', due: '', done: false }])} className="text-gray-400 hover:text-red-500 text-sm sm:col-span-1">×</button>
              </div>
            ))}
            <button type="button" onClick={() => set('actions', [...form.actions, { action: '', owner: '', due: '', done: false }])} className="text-xs text-blue-600 hover:underline">+ Add action</button>
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide">5. Review</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><label className={label}>Reviewer</label><input value={form.reviewer} onChange={e => set('reviewer', e.target.value)} className={input} /></div>
              <div><label className={label}>Review date</label><input type="date" value={form.review_date} onChange={e => set('review_date', e.target.value)} className={input} /></div>
            </div>
          </div>

          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="bg-blue-900 hover:bg-blue-950 text-white text-sm font-medium px-4 py-2 rounded-lg transition disabled:opacity-50">{saving ? 'Saving…' : editingId ? 'Save changes' : 'Save RCA'}</button>
            <button type="button" onClick={() => { setShowForm(false); setEditingId(null) }} className="text-sm text-gray-500 px-3">Cancel</button>
          </div>
        </form>
      )}

      <div className="flex items-center gap-2 flex-wrap">
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search RCAs…" className="border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 bg-white w-60 focus:outline-none focus:ring-2 focus:ring-blue-900" />
        <select value={sevFilter} onChange={e => setSevFilter(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 bg-white"><option value="all">Any severity</option>{RCA_SEVERITIES.map(s => <option key={s}>{s}</option>)}</select>
        <button onClick={load} className="text-xs text-blue-600 hover:text-blue-700 font-medium">Refresh</button>
        <span className="text-xs text-gray-400 ml-auto">{visible.length} of {records.length}</span>
      </div>

      <div className="space-y-3">
        {loading ? <p className="text-center py-8 text-gray-400">Loading…</p>
          : visible.length === 0 ? <p className="text-center py-8 text-gray-400 bg-white border border-gray-200 rounded-xl">{records.length === 0 ? 'No RCAs yet — start the first one.' : 'No RCAs match these filters.'}</p>
          : visible.map(r => {
            const open = expanded === r.id
            const openActions = (r.actions || []).filter(a => !a.done).length
            return (
              <div key={r.id} className="bg-white border border-gray-200 rounded-xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <span className="text-xs font-semibold text-blue-900 bg-blue-50 border border-blue-100 rounded-full px-2 py-0.5">{r.rca_id}</span>
                      <span className={`text-xs border rounded-full px-2 py-0.5 ${SEV_STYLE[r.severity] || SEV_STYLE.Medium}`}>{r.severity}</span>
                      {r.client && <span className="text-xs text-gray-500 border border-gray-200 rounded-full px-2 py-0.5">{r.client}</span>}
                      {r.root_cause_type && <span className="text-xs text-gray-500 border border-gray-200 rounded-full px-2 py-0.5">{r.root_cause_type}</span>}
                      <span className="text-xs text-gray-400">{fmt(r.rca_date)}</span>
                    </div>
                    <p className="font-medium text-gray-900">{r.title}</p>
                    <p className="text-xs text-gray-400 mt-0.5">{r.employee_name ? `${r.employee_name} · ` : ''}Owner: {r.owner}{(r.actions || []).length ? ` · ${openActions} open action${openActions === 1 ? '' : 's'}` : ''}</p>
                  </div>
                  <button onClick={() => setExpanded(open ? null : r.id)} className="text-xs text-blue-600 hover:underline flex-shrink-0">{open ? 'Hide' : 'Read'}</button>
                </div>
                {open && (
                  <div className="mt-3 space-y-3 text-sm text-gray-700">
                    <div><p className="text-xs font-semibold text-gray-500 uppercase">What happened</p><p className="whitespace-pre-wrap">{r.what_happened}</p><p className="text-xs text-gray-400 mt-1">Occurred {fmt(r.occurred_on)} · Detected {fmt(r.detected_on)} · Resolved {fmt(r.resolved_on)}</p></div>
                    {r.impact && <div><p className="text-xs font-semibold text-gray-500 uppercase">Impact</p><p className="whitespace-pre-wrap">{r.impact}</p></div>}
                    {(r.whys || []).length > 0 && <div><p className="text-xs font-semibold text-gray-500 uppercase">5 Whys</p><ol className="list-decimal ml-5">{r.whys.map((w, i) => <li key={i}>{w}</li>)}</ol></div>}
                    {r.root_cause && <div><p className="text-xs font-semibold text-gray-500 uppercase">Root cause</p><p className="whitespace-pre-wrap">{r.root_cause}</p></div>}
                    {(r.actions || []).length > 0 && (
                      <div><p className="text-xs font-semibold text-gray-500 uppercase mb-1">Actions</p>
                        <ul className="space-y-1">{r.actions.map((a, i) => (
                          <li key={i} className="flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={a.done} disabled={!canEdit(r)} onChange={() => toggleAction(r, i)} />
                            <span className={a.done ? 'line-through text-gray-400' : ''}>{a.action}{a.owner ? ` — ${a.owner}` : ''}{a.due ? ` (by ${fmt(a.due)})` : ''}</span>
                          </li>
                        ))}</ul>
                      </div>
                    )}
                    {(r.reviewer || r.review_date) && <p className="text-xs text-gray-400">Reviewed by {r.reviewer || '—'} on {fmt(r.review_date)}</p>}
                    <p className="text-xs text-gray-400">Logged by {r.created_by.split('@')[0]} on {new Date(r.created_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })}</p>
                  </div>
                )}
                {canEdit(r) && <div className="flex gap-4 mt-3 text-xs"><button onClick={() => openEdit(r)} className="text-blue-600 hover:underline">Edit</button><button onClick={() => remove(r)} className="text-red-500 hover:underline">Delete</button></div>}
              </div>
            )
          })}
      </div>
    </div>
  )
}
