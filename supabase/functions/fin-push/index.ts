// Edge Function: fin-push — avisos de la app web instalada.
//   POST { action: 'key' }   → { publicKey }  (la necesita el navegador para activar los avisos)
//   POST { action: 'test' }  → { sent }       (manda un aviso de prueba a los dispositivos de quien llama)
import { adminClient, corsHeaders, handleError, HttpError, json, requireUser } from '../_shared/admin.ts';
import { sendToUsers, webPushKeys } from '../_shared/webpush.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { user } = await requireUser(req);
    const { action } = await req.json();
    const db = adminClient();
    if (action === 'key') return json({ publicKey: (await webPushKeys(db)).public_key });
    if (action === 'test') {
      const sent = await sendToUsers(db, [{
        user_id: user.id,
        payload: { title: '🔔 ¡Listo!', body: 'Así te llegarán los avisos, aunque la app esté cerrada.', screen: '/', tag: 'test' },
      }]);
      return json({ sent });
    }
    throw new HttpError(400, 'Acción inválida');
  } catch (e) {
    return handleError(e);
  }
});
