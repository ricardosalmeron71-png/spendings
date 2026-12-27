import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3';

export type WebSub = { endpoint: string; p256dh: string; auth: string };
export type WebPayload = { title: string; body: string; screen?: string; tag?: string };
type Keys = { public_key: string; private_key: string };

const CONTACT = 'https://ricardosalmeron71-png.github.io/spendings/';

/** Solo se envía a servicios de notificaciones conocidos: la dirección la manda el navegador. */
export function allowedEndpoint(endpoint: string) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' &&
      /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(u.hostname);
  } catch {
    return false;
  }
}

/** Lee las llaves; si no existen, las crea una sola vez. */
export async function webPushKeys(db: SupabaseClient<any, any, any>): Promise<Keys> {
  const read = async () => {
    const { data, error } = await db.from('web_push_keys').select('public_key, private_key').maybeSingle();
    if (error) throw error;
    return data as Keys | null;
  };
  const current = await read();
  if (current) return current;
  const k = webpush.generateVAPIDKeys();
  const { error } = await db.from('web_push_keys')
    .upsert({ id: true, public_key: k.publicKey, private_key: k.privateKey }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw error;
  return (await read())!; // si dos peticiones coinciden, ambas usan las que quedaron guardadas
}

/** Envía un aviso. 'gone' = el celular ya no lo recibe y hay que borrarlo. */
export async function sendWebPush(sub: WebSub, payload: WebPayload, keys: Keys): Promise<'ok' | 'gone' | 'error'> {
  if (!allowedEndpoint(sub.endpoint)) return 'gone';
  const req = webpush.generateRequestDetails(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    JSON.stringify(payload),
    { vapidDetails: { subject: CONTACT, publicKey: keys.public_key, privateKey: keys.private_key }, TTL: 86400, urgency: 'high' },
  );
  const { 'Content-Length': _omit, ...headers } = req.headers as Record<string, string>;
  const res = await fetch(req.endpoint, { method: 'POST', headers, body: req.body as unknown as BodyInit, signal: AbortSignal.timeout(10_000) });
  await res.body?.cancel();
  if (res.ok) return 'ok';
  if (res.status === 404 || res.status === 410) return 'gone';
  console.error('web push', res.status, new URL(sub.endpoint).hostname);
  return 'error';
}

export async function sendToUsers(
  db: SupabaseClient<any, any, any>,
  items: { user_id: string; payload: WebPayload }[],
) {
  const userIds = [...new Set(items.map((i) => i.user_id))];
  if (!userIds.length) return 0;
  const { data, error } = await db.from('web_push_subscriptions').select('endpoint, p256dh, auth, user_id').in('user_id', userIds);
  if (error) throw error;
  if (!data?.length) return 0;
  const keys = await webPushKeys(db);
  const jobs = items.flatMap((i) => data.filter((s) => s.user_id === i.user_id).map((s) => ({ s, p: i.payload })));
  const gone = new Set<string>();
  let sent = 0;
  for (let i = 0; i < jobs.length; i += 20) {
    // Un celular con problemas no detiene a los demás
    const results = await Promise.allSettled(jobs.slice(i, i + 20).map((j) => sendWebPush(j.s, j.p, keys)));
    results.forEach((r, k) => {
      if (r.status === 'rejected') console.error('web push', r.reason);
      else if (r.value === 'ok') sent++;
      else if (r.value === 'gone') gone.add(jobs[i + k].s.endpoint);
    });
  }
  if (gone.size) await db.from('web_push_subscriptions').delete().in('endpoint', [...gone]);
  return sent;
}
