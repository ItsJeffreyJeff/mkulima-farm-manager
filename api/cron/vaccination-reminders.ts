import { createClient } from '@supabase/supabase-js';

type Rec = Record<string, any>;
const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c] || c);
const day = (s: any) => String(s || '').slice(0, 10);
const who = (h: Rec) => (h.animalId === 'GROUP' ? 'GROUP:' + [...(h.animalIds || [])].sort().join(',') : String(h.animalId || ''));
const job = (h: Rec) => who(h) + '|' + String(h.type || '').toLowerCase();

// Open jobs: scheduled records that are not done yet, plus the follow-up date on the latest done record.
// (Same rules as the app, see src/analytics.ts.)
function openJobs(rows: Rec[]) {
  const done = rows.filter(h => h.status !== 'Scheduled' && h.status !== 'Skipped');
  const out: { source: 'scheduled' | 'implied'; rec: Rec; due: string }[] = [];
  const openKeys = new Set<string>();
  rows.filter(h => h.status === 'Scheduled' && h.date).forEach(s => {
    if (!done.some(d => job(d) === job(s) && day(d.date) >= day(s.date))) { out.push({ source: 'scheduled', rec: s, due: day(s.date) }); openKeys.add(job(s)); }
  });
  const latest = new Map<string, Rec>();
  done.forEach(h => { const cur = latest.get(job(h)); if (!cur || day(h.date) >= day(cur.date)) latest.set(job(h), h); });
  latest.forEach((h, k) => {
    if (h.nextDue && !openKeys.has(k) && ['vaccination', 'deworming'].includes(String(h.type || '').toLowerCase())) out.push({ source: 'implied', rec: h, due: day(h.nextDue) });
  });
  return out;
}

// Runs daily at 06:00 UTC (9:00 AM Nairobi), see vercel.json
export default async function handler(req: any, res: any) {
  if (process.env.CRON_SECRET && req.headers.authorization !== 'Bearer ' + process.env.CRON_SECRET) return res.status(401).json({ error: 'Unauthorized' });
  const apiKey = process.env.RESEND_API_KEY, from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) return res.json({ skipped: true, reason: 'Email service not configured.' });
  const sb = createClient(process.env.VITE_SUPABASE_URL as string, process.env.SUPABASE_SERVICE_ROLE_KEY as string);
  const [{ data: health }, { data: animals }, { data: logs }] = await Promise.all([
    sb.from('records').select('id,user_id,data').eq('kind', 'health').limit(5000),
    sb.from('records').select('id,user_id,data').eq('kind', 'animals').limit(5000),
    sb.from('reminder_logs').select('key').limit(10000),
  ]);
  const done = new Set((logs || []).map(l => l.key));
  const today = new Date().toISOString().slice(0, 10);
  const emails: Record<string, string> = {};
  let sent = 0;
  // each farmer's records are checked on their own
  const byUser = new Map<string, Rec[]>();
  (health || []).forEach(r => { const arr = byUser.get(r.user_id) || []; arr.push({ ...r.data, id: r.id }); byUser.set(r.user_id, arr); });
  for (const [userId, rows] of byUser) {
    for (const j of openJobs(rows)) {
      const r = j.rec;
      if (r.emailReminders === false) continue;
      const days = Math.round((Date.parse(j.due + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
      if (days !== 3 && days !== 0) continue;
      const key = (j.source === 'scheduled' ? 's:' : '') + r.id + ':' + j.due + ':' + days;
      if (done.has(key)) continue;
      if (!emails[userId]) emails[userId] = (await sb.auth.admin.getUserById(userId)).data.user?.email || '';
      const to = String(r.reminderEmail || emails[userId] || '').trim();
      if (!to) continue;
      const kind = String(r.type || 'health task').toLowerCase();
      const Kind = kind.charAt(0).toUpperCase() + kind.slice(1);
      const a: any = (animals || []).find(x => x.id === r.animalId && x.user_id === userId)?.data;
      const label = r.animalId === 'ALL' ? 'all animals on the farm' : r.animalId === 'GROUP' ? (r.animalCount || (r.animalIds || []).length) + ' selected animals' : a ? [a.name, a.tag, a.species].filter(Boolean).join(' · ') : 'your animal';
      const subject = days === 0 ? Kind + ' due today - Mkulima Farm Manager' : Kind + ' reminder - due in 3 days';
      const html = '<div style="font-family:Arial,sans-serif;line-height:1.6"><h2>' + esc(Kind) + ' reminder</h2><p>A ' + esc(kind) + ' for <strong>' + esc(label) + '</strong> is due ' + (days === 0 ? 'today' : 'in 3 days') + '.</p><p><strong>' + (kind === 'deworming' ? 'Treatment' : 'Product') + ':</strong> ' + esc(String(r.vaccine || Kind)) + '<br/><strong>Due date:</strong> ' + esc(j.due) + '</p><p>When it is done, open Mkulima Farm Manager, go to Health and tap <strong>Mark as done</strong>. It stays in your history and you can schedule the next one.</p></div>';
      const resp = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject, html }) });
      if (!resp.ok) continue;
      await sb.from('reminder_logs').insert({ key });
      sent += 1;
    }
  }
  return res.json({ sent });
}
