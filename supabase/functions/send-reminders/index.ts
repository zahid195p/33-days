// 33 Days — reminder sender. Runs on a schedule (every 30 min).
// For each user: check their reminder times in their own timezone and
// send Web Push. The "day ending" nudge only fires if today is under 70%.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
);

webpush.setVapidDetails(
  'mailto:zahidali195p@gmail.com',
  Deno.env.get('WEB_PUSH_PUBLIC')!,
  Deno.env.get('WEB_PUSH_PRIVATE')!
);

const WINDOW_MIN = 30; // matches the cron interval

function localHM(tz: string): number {
  const s = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}
function localDate(tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function inWindow(target: string | undefined, nowMin: number): boolean {
  if (!target || !/^\d\d:\d\d$/.test(target)) return false;
  const [h, m] = target.split(':').map(Number);
  const t = h * 60 + m;
  return nowMin >= t && nowMin < t + WINDOW_MIN;
}
function taskPoints(t: any): number { return t.type === 'slots' ? (t.slots ? t.slots.length : 1) : (Number(t.pts) || 1); }
function pctOf(tasks: any[], rec: any): number {
  if (!tasks?.length) return 0;
  let e = 0, tp = 0;
  for (const t of tasks) {
    tp += taskPoints(t);
    const v = rec?.v?.[t.id];
    if (t.type === 'slots') { if (Array.isArray(v)) e += v.filter(Boolean).length; }
    else if (t.type === 'counter') { if (Number(v) >= Number(t.target || 1)) e += taskPoints(t); }
    else if (t.type === 'text') { if (v && String(v).trim()) e += taskPoints(t); }
    else if (v) e += taskPoints(t);
  }
  return tp ? Math.round(e / tp * 100) : 0;
}

Deno.serve(async () => {
  const { data: subs, error } = await supabase.from('push_subs').select('user_id, endpoint, sub, tz');
  if (error) return new Response(error.message, { status: 500 });

  const { data: states } = await supabase.from('state').select('user_id, data');
  const stateBy: Record<string, any> = {};
  for (const s of states ?? []) stateBy[s.user_id] = s.data;

  let sent = 0, removed = 0;
  const byUser: Record<string, any[]> = {};
  for (const s of subs ?? []) (byUser[s.user_id] ??= []).push(s);

  for (const [userId, userSubs] of Object.entries(byUser)) {
    const st = stateBy[userId] || {};
    const rem = st.rem || {};
    const tz = st.tz || userSubs[0].tz || 'UTC';
    const nowMin = localHM(tz);

    const msgs: { tag: string, title: string, body: string }[] = [];
    if (inWindow(rem.morning, nowMin)) msgs.push({ tag: 'morning', title: 'Morning adhkar', body: 'Start the day with your morning adhkar.' });
    if (inWindow(rem.evening, nowMin)) msgs.push({ tag: 'evening', title: 'Evening adhkar', body: 'Time for your evening adhkar.' });
    if (inWindow(rem.ending, nowMin)) {
      const { data: rows } = await supabase.from('days').select('data').eq('user_id', userId).eq('date', localDate(tz)).limit(1);
      const pct = pctOf(st.tasks, rows?.[0]?.data);
      if (pct < 70) msgs.push({ tag: 'ending', title: 'The day is ending', body: `You are at ${pct}% — a few marks still earn today.` });
    }
    if (!msgs.length) continue;

    for (const s of userSubs) {
      for (const m of msgs) {
        try { await webpush.sendNotification(s.sub, JSON.stringify(m)); sent++; }
        catch (e: any) {
          if (e?.statusCode === 404 || e?.statusCode === 410) {
            await supabase.from('push_subs').delete().eq('user_id', userId).eq('endpoint', s.endpoint);
            removed++;
          }
        }
      }
    }
  }
  return new Response(JSON.stringify({ sent, removed }), { headers: { 'Content-Type': 'application/json' } });
});
