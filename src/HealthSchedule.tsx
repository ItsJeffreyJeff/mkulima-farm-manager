import { useState } from 'react';
import { Plus, CalendarClock, CheckCircle2, Trash2, Edit3 } from 'lucide-react';
import { api } from './lib/backend';
import { addMonths, isDone, openItems, todayISO, type OpenItem, type Rec } from './analytics';

const money = (n: number) => 'KSh ' + Math.round(n || 0).toLocaleString().replace(/[\u00a0\u202f]/g, ' ');
const dt = (s: any) => (s ? new Date(String(s).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
const inp = 'mt-1 w-full border rounded-xl px-3 py-2 bg-white font-normal';
const PRODUCTS: Record<string, string[]> = {
  Vaccination: ['PPR', 'CCPP', 'Enterotoxaemia (pulpy kidney)', 'Foot and mouth', 'Anthrax', 'Black quarter', 'Brucellosis', 'Rabies', 'Lumpy skin disease', 'Newcastle disease (poultry)'],
  Deworming: ['Albendazole', 'Ivermectin', 'Levamisole', 'Fenbendazole', 'Closantel', 'Piperazine (poultry)'],
};
const NEXT: [string, string][] = [['none', 'Do not schedule another'], ['1', 'In 1 month'], ['2', 'In 2 months'], ['3', 'In 3 months'], ['6', 'In 6 months'], ['12', 'In 12 months'], ['date', 'Pick a date']];
const defaultNext = (type: string) => (type === 'Deworming' ? '3' : type === 'Vaccination' ? '6' : 'none');
const kindOf = (t: string) => (t === 'Vaccination' || t === 'Deworming' ? t : 'Other');
const blankSchedule = () => ({ id: '', type: 'Deworming', scope: 'ALL', ids: [] as string[], one: '', date: todayISO(), vaccine: '', notes: '', emailReminders: true, locked: false });

export default function HealthSchedule({ health, animals, onChange, onAddRecord, onEditRecord }: { health: Rec[]; animals: Rec[]; onChange: () => Promise<any> | void; onAddRecord: () => void; onEditRecord: (r: Rec) => void }) {
  const [tab, setTab] = useState<'todo' | 'history'>('todo');
  const [typeF, setTypeF] = useState('All');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sf, setSf] = useState<any>(null);
  const [df, setDf] = useState<any>(null);
  const today = todayISO();
  const active = animals.filter(a => a.status === 'Active');
  const items = openItems(health, animals, today).filter(i => typeF === 'All' || kindOf(i.type) === typeF);
  const history = health.filter(h => h.status !== 'Scheduled').filter(h => typeF === 'All' || kindOf(h.type) === typeF).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const all = openItems(health, animals, today);
  const counts = { over: all.filter(i => i.days < 0).length, week: all.filter(i => i.days >= 0 && i.days <= 7).length, later: all.filter(i => i.days > 7).length, done: health.filter(isDone).length };
  const tagOf = (id: string) => animals.find(a => a.id === id)?.tag || '?';
  const who = (h: Rec) => h.animalId === 'ALL' ? 'All animals' : h.animalId === 'GROUP' ? (h.animalCount || (h.animalIds || []).length) + ' selected: ' + (h.animalIds || []).slice(0, 4).map(tagOf).join(', ') + ((h.animalIds || []).length > 4 ? '…' : '') : tagOf(h.animalId);

  async function run(fn: () => Promise<any>, ok: string) {
    setBusy(true); setErr('');
    try { await fn(); await onChange(); setMsg(ok); setSf(null); setDf(null); } catch (e: any) { setErr(e?.message || 'Something went wrong. Please try again.'); } finally { setBusy(false); }
  }
  const groupBody = (h: Rec) => ({ type: h.type, animalId: h.animalId, animalIds: h.animalIds, animalCount: h.animalCount });

  // ----- schedule a new job, or move an existing one -----
  function openSchedule(item?: OpenItem) {
    setErr('');
    if (!item) { setSf(blankSchedule()); return; }
    const r = item.rec;
    const scope = r.animalId === 'ALL' ? 'ALL' : r.animalId === 'GROUP' ? 'GROUP' : 'ONE';
    setSf({ id: item.source === 'scheduled' ? r.id : '', type: r.type, scope, ids: r.animalIds || [], one: scope === 'ONE' ? r.animalId : '', date: item.due, vaccine: r.vaccine || '', notes: item.source === 'scheduled' ? r.notes || '' : '', emailReminders: r.emailReminders !== false, locked: true, base: r });
  }
  async function saveSchedule(e: any) {
    e.preventDefault();
    await run(async () => {
      if (!sf.date) throw new Error('Choose the date.');
      if (sf.scope === 'GROUP' && !sf.ids.length) throw new Error('Tick at least one animal.');
      if (sf.scope === 'ONE' && !sf.one) throw new Error('Choose the animal.');
      const animalId = sf.scope === 'ALL' ? 'ALL' : sf.scope === 'GROUP' ? 'GROUP' : sf.one;
      const body: Rec = sf.locked && sf.base ? { ...groupBody(sf.base) } : { type: sf.type, animalId, animalIds: sf.scope === 'GROUP' ? sf.ids : undefined, animalCount: sf.scope === 'GROUP' ? sf.ids.length : sf.scope === 'ALL' ? active.length : undefined };
      const full = { ...body, status: 'Scheduled', date: sf.date, vaccine: sf.vaccine, notes: sf.notes, emailReminders: sf.emailReminders };
      if (sf.id) await api.put('/api/health/' + sf.id, full); else await api.post('/api/health', full);
    }, sf.id ? 'Schedule updated.' : 'Scheduled. It stays on your to-do list until you mark it as done.');
  }

  // ----- mark a job as done -----
  function openDone(item: OpenItem) {
    setErr('');
    setDf({ item, date: today, vaccine: item.rec.vaccine || '', provider: item.rec.provider || '', cost: '', notes: '', next: defaultNext(item.type), nextDate: '' });
  }
  async function saveDone(e: any) {
    e.preventDefault();
    await run(async () => {
      const { item } = df, r = item.rec;
      if (!df.date) throw new Error('Choose the date it was done.');
      const doneBody: Rec = { status: 'Done', scheduledFor: item.due, date: df.date, vaccine: df.vaccine, provider: df.provider, notes: df.notes || r.notes || '', cost: df.cost };
      if (item.source === 'scheduled') await api.put('/api/health/' + r.id, { ...doneBody, nextDue: '' });
      else await api.post('/api/health', { ...groupBody(r), ...doneBody, emailReminders: r.emailReminders !== false });
      const nextOn = df.next === 'date' ? df.nextDate : df.next !== 'none' ? addMonths(df.date, Number(df.next)) : '';
      if (df.next === 'date' && !df.nextDate) throw new Error('Pick the date of the next one, or choose another option.');
      if (nextOn) await api.post('/api/health', { ...groupBody(r), status: 'Scheduled', date: nextOn, vaccine: df.vaccine, emailReminders: true });
      const cost = Number(df.cost) || 0;
      if (cost > 0) await api.post('/api/finance', { date: df.date, type: 'expense', category: 'Veterinary', enterprise: 'Livestock', description: item.type + ': ' + item.label + (df.vaccine ? ' (' + df.vaccine + ')' : ''), amount: cost });
    }, 'Marked as done and kept in your history.' + (df.next !== 'none' ? ' The next one is scheduled.' : ''));
  }
  async function skip(item: OpenItem) {
    if (!confirm('Skip this ' + item.type.toLowerCase() + ' for ' + item.label + '? It stays in your history as skipped.')) return;
    await run(() => api.put('/api/health/' + item.id, { status: 'Skipped' }), 'Skipped. It stays in your history.');
  }

  const chip = (i: OpenItem) => i.days < 0 ? ['Overdue by ' + Math.abs(i.days) + (Math.abs(i.days) === 1 ? ' day' : ' days'), 'bg-rose-50 text-rose-700'] : i.days === 0 ? ['Due today', 'bg-amber-50 text-amber-800'] : i.days <= 7 ? ['Due in ' + i.days + (i.days === 1 ? ' day' : ' days'), 'bg-amber-50 text-amber-800'] : ['In ' + i.days + ' days', 'bg-emerald-50 text-emerald-700'];
  const late = (h: Rec) => { if (!h.scheduledFor) return h.nextDue ? 'Next due ' + dt(h.nextDue) : '—'; const n = Math.round((Date.parse(String(h.date).slice(0, 10)) - Date.parse(String(h.scheduledFor).slice(0, 10))) / 86400000); return n === 0 ? 'On time' : n > 0 ? n + (n === 1 ? ' day late' : ' days late') : Math.abs(n) + (n === -1 ? ' day early' : ' days early'); };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div><h2 className="text-2xl font-black">Health schedule</h2><p className="text-slate-500">Plan vaccinations and dewormings, mark them done, and keep the full history</p></div>
        <div className="flex gap-2 flex-wrap">
          <button onClick={onAddRecord} className="flex gap-2 items-center bg-white border rounded-xl px-4 py-2.5 font-semibold"><Plus size={16} />Record treatment</button>
          <button onClick={() => openSchedule()} className="flex gap-2 items-center bg-slate-950 text-white rounded-xl px-4 py-2.5 font-bold"><CalendarClock size={16} />Schedule vaccination or deworming</button>
        </div>
      </div>
      {msg && <div className="mb-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl p-3 flex justify-between gap-3"><span>{msg}</span><button onClick={() => setMsg('')} aria-label="Dismiss">×</button></div>}
      {err && !sf && !df && <div className="mb-3 bg-red-50 border border-red-200 text-red-700 rounded-xl p-3">{err}</div>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {([['Overdue', counts.over, counts.over ? 'text-rose-600' : ''], ['Due in 7 days', counts.week, ''], ['Coming later', counts.later, ''], ['Done so far', counts.done, '']] as [string, number, string][]).map(([l, v, c]) => (
          <div key={l} className="bg-white border rounded-2xl p-4"><div className="text-xs uppercase tracking-wide text-slate-500">{l}</div><div className={'text-2xl font-black mt-1 ' + c}>{v}</div></div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 mb-3">
        {([['todo', 'To do (' + all.length + ')'], ['history', 'History (' + health.filter(h => h.status !== 'Scheduled').length + ')']] as const).map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={'px-4 py-2 rounded-full border font-semibold ' + (tab === k ? 'bg-slate-950 text-white border-slate-950' : 'bg-white')}>{l}</button>)}
        <span className="mx-1" />
        {['All', 'Vaccination', 'Deworming', 'Other'].map(t => <button key={t} onClick={() => setTypeF(t)} className={'px-3 py-1.5 rounded-xl border text-sm font-semibold ' + (typeF === t ? 'bg-emerald-500 border-emerald-500' : 'bg-white')}>{t}</button>)}
      </div>

      {tab === 'todo' && (
        <div className="space-y-3">
          {items.length === 0 && <div className="bg-white border rounded-2xl p-10 text-center text-slate-500">Nothing to do. Schedule your next vaccination or deworming and it will wait here until you mark it as done.</div>}
          {items.map(i => { const [label, cls] = chip(i); return (
            <div key={i.key} className="bg-white border rounded-2xl p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0"><div className="font-black text-lg leading-tight">{i.type}{i.rec.vaccine ? <span className="font-normal text-slate-500"> · {i.rec.vaccine}</span> : ''}</div><div className="text-sm text-slate-600 mt-0.5">For <b>{who(i.rec)}</b> · {i.source === 'scheduled' ? 'planned for ' : 'follow-up due '}{dt(i.due)}</div></div>
                <span className={'text-xs px-2.5 py-1 rounded-full font-semibold ' + cls}>{label}</span>
              </div>
              {i.rec.notes && i.source === 'scheduled' && <p className="text-sm text-slate-500 mt-1">{i.rec.notes}</p>}
              <div className="flex flex-wrap gap-2 mt-3">
                <button onClick={() => openDone(i)} className="flex gap-1 items-center bg-emerald-500 rounded-xl px-4 py-2 text-sm font-bold"><CheckCircle2 size={15} />Mark as {i.type === 'Deworming' ? 'dewormed' : i.type === 'Vaccination' ? 'vaccinated' : 'done'}</button>
                <button onClick={() => openSchedule(i)} className="border rounded-xl px-3 py-2 text-sm font-semibold">Reschedule</button>
                {i.source === 'scheduled' && <button onClick={() => skip(i)} className="border rounded-xl px-3 py-2 text-sm font-semibold text-slate-600">Skip</button>}
              </div>
            </div>); })}
        </div>
      )}

      {tab === 'history' && (
        <div className="bg-white border rounded-2xl overflow-hidden"><div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="bg-stone-50"><tr>{['Date done', 'For', 'Type', 'Product', 'Done by', 'Cost', 'Timing', 'Notes', ''].map(h => <th key={h} className="text-left p-3 text-xs uppercase tracking-wide text-slate-500">{h}</th>)}</tr></thead>
          <tbody>
            {history.length === 0 && <tr><td colSpan={9} className="p-8 text-center text-slate-500">No completed jobs yet. Once you mark a scheduled job as done, it is kept here for good.</td></tr>}
            {history.map(h => (
              <tr key={h.id} className="border-t">
                <td className="p-3 whitespace-nowrap">{dt(h.date)}</td><td className="p-3">{who(h)}</td>
                <td className="p-3 whitespace-nowrap">{h.type}{h.status === 'Skipped' && <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-stone-100 text-slate-600">Skipped</span>}</td>
                <td className="p-3">{h.vaccine || '—'}</td><td className="p-3">{h.provider || '—'}</td><td className="p-3 whitespace-nowrap">{Number(h.cost) ? money(Number(h.cost)) : '—'}</td>
                <td className="p-3 whitespace-nowrap">{h.status === 'Skipped' ? '—' : late(h)}</td><td className="p-3">{h.notes || '—'}</td>
                <td className="p-3 whitespace-nowrap"><button className="p-2 text-slate-600" aria-label="Edit record" onClick={() => onEditRecord(h)}><Edit3 size={15} /></button><button className="p-2 text-red-600" aria-label="Delete record" onClick={() => { if (confirm('Delete this record from your history?')) run(() => api.delete('/api/health/' + h.id), 'Record deleted.'); }}><Trash2 size={15} /></button></td>
              </tr>))}
          </tbody></table></div></div>
      )}

      {df && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 p-2 sm:p-4 flex items-end sm:items-center justify-center">
          <div className="bg-white rounded-3xl w-full max-w-xl max-h-[92vh] overflow-auto p-5">
            <div className="flex justify-between mb-1"><b className="text-xl">Mark as done</b><button onClick={() => setDf(null)} aria-label="Close">×</button></div>
            <p className="text-sm text-slate-600 mb-3">{df.item.type} for <b>{df.item.label}</b>, planned for {dt(df.item.due)}</p>
            {err && <div className="mb-3 bg-red-50 border border-red-200 text-red-700 rounded-xl p-3 text-sm">{err}</div>}
            <form onSubmit={saveDone} className="grid sm:grid-cols-2 gap-3 text-sm font-semibold">
              <label>Date done<input className={inp} type="date" required value={df.date} onChange={e => setDf({ ...df, date: e.target.value })} /></label>
              <label>Product used<input className={inp} list="health-products" value={df.vaccine} onChange={e => setDf({ ...df, vaccine: e.target.value })} placeholder="e.g. Albendazole" /></label>
              <label>Done by<input className={inp} value={df.provider} onChange={e => setDf({ ...df, provider: e.target.value })} placeholder="You, a worker or a vet" /></label>
              <label>Cost (KSh, optional)<input className={inp} type="number" step="any" min="0" value={df.cost} onChange={e => setDf({ ...df, cost: e.target.value })} /></label>
              <label className="sm:col-span-2">Notes<textarea className={inp} rows={2} value={df.notes} onChange={e => setDf({ ...df, notes: e.target.value })} /></label>
              <label>Schedule the next one<select className={inp} value={df.next} onChange={e => setDf({ ...df, next: e.target.value })}>{NEXT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              {df.next === 'date' ? <label>Next date<input className={inp} type="date" value={df.nextDate} onChange={e => setDf({ ...df, nextDate: e.target.value })} /></label> : <p className="self-end text-xs font-normal text-slate-500 pb-2">{df.next !== 'none' && df.date ? 'Next one on ' + dt(addMonths(df.date, Number(df.next))) : ''}</p>}
              <p className="sm:col-span-2 text-xs font-normal text-slate-500">This job moves to your history and stays there. {Number(df.cost) > 0 ? 'The cost is also added to Finances as a veterinary expense.' : ''}</p>
              <button disabled={busy} className="sm:col-span-2 rounded-xl bg-emerald-700 text-white font-bold py-3 disabled:opacity-60">{busy ? 'Saving…' : 'Save as done'}</button>
            </form>
          </div>
        </div>
      )}

      {sf && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 p-2 sm:p-4 flex items-end sm:items-center justify-center">
          <div className="bg-white rounded-3xl w-full max-w-xl max-h-[92vh] overflow-auto p-5">
            <div className="flex justify-between mb-3"><b className="text-xl">{sf.locked ? 'Reschedule' : 'Schedule vaccination or deworming'}</b><button onClick={() => setSf(null)} aria-label="Close">×</button></div>
            {err && <div className="mb-3 bg-red-50 border border-red-200 text-red-700 rounded-xl p-3 text-sm">{err}</div>}
            <form onSubmit={saveSchedule} className="grid sm:grid-cols-2 gap-3 text-sm font-semibold">
              {!sf.locked && <label>Type<select className={inp} value={sf.type} onChange={e => setSf({ ...sf, type: e.target.value })}>{['Deworming', 'Vaccination', 'Other'].map(t => <option key={t}>{t}</option>)}</select></label>}
              <label>Planned date<input className={inp} type="date" required value={sf.date} onChange={e => setSf({ ...sf, date: e.target.value })} /></label>
              {!sf.locked && (
                <div className="sm:col-span-2">
                  For which animals?
                  <div className="flex flex-wrap gap-2 mt-1">{([['ALL', 'All active animals (' + active.length + ')'], ['GROUP', 'Selected animals'], ['ONE', 'One animal']] as const).map(([k, l]) => <button type="button" key={k} onClick={() => setSf({ ...sf, scope: k })} className={'px-3 py-1.5 rounded-xl border ' + (sf.scope === k ? 'bg-emerald-500 border-emerald-500' : 'bg-white')}>{l}</button>)}</div>
                  {sf.scope === 'ONE' && <select className={inp} value={sf.one} onChange={e => setSf({ ...sf, one: e.target.value })}><option value="">Choose the animal</option>{active.map(a => <option key={a.id} value={a.id}>{a.tag}{a.name ? ' · ' + a.name : ''}</option>)}</select>}
                  {sf.scope === 'GROUP' && <div className="mt-2 border rounded-xl p-2 max-h-40 overflow-auto font-normal grid grid-cols-2 gap-1">{active.map(a => <label key={a.id} className="flex items-center gap-2"><input type="checkbox" checked={sf.ids.includes(a.id)} onChange={e => setSf({ ...sf, ids: e.target.checked ? [...sf.ids, a.id] : sf.ids.filter((x: string) => x !== a.id) })} />{a.tag}{a.name ? ' · ' + a.name : ''}</label>)}</div>}
                </div>
              )}
              {sf.locked && <p className="sm:col-span-2 text-xs font-normal text-slate-500">{sf.type} for {sf.scope === 'ALL' ? 'all animals' : sf.scope === 'GROUP' ? sf.ids.length + ' selected animals' : tagOf(sf.one)}</p>}
              <label className="sm:col-span-2">Product<input className={inp} list="health-products" value={sf.vaccine} onChange={e => setSf({ ...sf, vaccine: e.target.value })} placeholder={sf.type === 'Vaccination' ? 'e.g. PPR' : 'e.g. Albendazole'} /></label>
              <label className="sm:col-span-2">Notes<textarea className={inp} rows={2} value={sf.notes} onChange={e => setSf({ ...sf, notes: e.target.value })} /></label>
              <label className="sm:col-span-2 flex items-center gap-2 font-normal"><input type="checkbox" checked={sf.emailReminders} onChange={e => setSf({ ...sf, emailReminders: e.target.checked })} />Email me a reminder 3 days before and on the day</label>
              <button disabled={busy} className="sm:col-span-2 rounded-xl bg-emerald-700 text-white font-bold py-3 disabled:opacity-60">{busy ? 'Saving…' : sf.id || sf.locked ? 'Save new date' : 'Add to schedule'}</button>
            </form>
          </div>
        </div>
      )}
      <datalist id="health-products">{[...PRODUCTS.Vaccination, ...PRODUCTS.Deworming].map(p => <option key={p} value={p} />)}</datalist>
    </div>
  );
}
