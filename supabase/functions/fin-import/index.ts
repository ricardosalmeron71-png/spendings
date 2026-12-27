// Edge Function: fin-import — lee un estado de cuenta (PDF, CSV/TXT o imagen) y devuelve sus movimientos.
//   POST { group_id, file_base64, precise? } → StatementResult
// NO guarda el archivo ni escribe movimientos: la app los muestra y la persona confirma antes de importar.
// Secret requerido: FIN_ANTHROPIC_API_KEY
import Anthropic from 'npm:@anthropic-ai/sdk@1';
import { decodeBase64 } from 'jsr:@std/encoding@1/base64';
import { adminClient, corsHeaders, handleError, HttpError, json, requireMember, requireUser } from '../_shared/admin.ts';
import { localParts } from '../_shared/dates.ts';
import {
  type CategoryRef, decodeText, looksEncrypted, normalizeStatement, sniff, splitCsv, STATEMENT_PROMPT, statementSchema,
} from '../_shared/statement.ts';

const anthropic = new Anthropic({ apiKey: Deno.env.get('FIN_ANTHROPIC_API_KEY'), maxRetries: 1 });

// Lectura normal: modelo rápido y barato, porque el resultado se cuadra contra los totales del banco.
// Si no cuadra, la app ofrece "leer con más precisión", que usa el modelo más capaz.
const FAST_MODEL = Deno.env.get('FIN_IMPORT_MODEL') ?? 'claude-haiku-5-5';
const PRECISE_MODEL = Deno.env.get('FIN_IMPORT_PRECISE_MODEL') ?? 'claude-opus-5-6';

const MAX_BYTES = 6 * 1024 * 1024;
// Supabase corta la petición a los 150 s en el plan gratis; se responde antes con un mensaje claro.
const DEADLINE_MS = 135_000;

const TOO_LONG = 'El archivo es muy largo para leerlo de una vez. Sube un solo mes o divídelo en partes.';

type Content = Anthropic.Beta.BetaContentBlockParam[];

async function extract(content: Content, categories: CategoryRef[], precise: boolean, signal: AbortSignal) {
  const model = precise ? PRECISE_MODEL : FAST_MODEL;
  // El respaldo del servidor (si el modelo declina) no existe para Haiku.
  const fallback = model.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };
  // deno-lint-ignore no-explicit-any
  const params: any = {
    model,
    max_tokens: 40000,
    system: [{ type: 'text', text: STATEMENT_PROMPT, cache_control: { type: 'ephemeral' } }],
    output_config: {
      effort: precise ? 'medium' : 'low',
      format: { type: 'json_schema', schema: statementSchema(categories) },
    },
    messages: [{ role: 'user', content }],
    ...fallback,
  };
  const res = await anthropic.beta.messages.stream(params, { signal }).finalMessage();
  if (res.stop_reason === 'max_tokens') throw new HttpError(422, TOO_LONG);
  if (res.stop_reason !== 'end_turn') {
    console.error('import stop_reason', res.stop_reason);
    throw new HttpError(422, 'No se pudo leer el archivo. Inténtalo de nuevo.');
  }
  // deno-lint-ignore no-explicit-any
  const text = (res.content as any[]).filter((b) => b.type === 'text').at(-1)?.text ?? '';
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(422, 'No se pudo leer el archivo. Inténtalo de nuevo.');
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const signal = AbortSignal.timeout(DEADLINE_MS);
  let encrypted = false;
  try {
    const { user, client } = await requireUser(req);
    const { group_id, file_base64, precise } = await req.json();
    if (!group_id || typeof file_base64 !== 'string' || !file_base64) throw new HttpError(400, 'Falta el archivo');
    if (file_base64.length > (MAX_BYTES * 4) / 3 + 4) throw new HttpError(413, 'El archivo pesa más de 6 MB');
    await requireMember(client, group_id);

    let bytes: Uint8Array;
    try {
      bytes = decodeBase64(file_base64);
    } catch {
      throw new HttpError(400, 'El archivo llegó dañado');
    }
    const type = sniff(bytes);
    if (type === 'xlsx' || type === 'xls') throw new HttpError(415, 'Excel no se puede leer directo. Descárgalo del banco en PDF o guárdalo como CSV.');
    if (type === 'unknown') throw new HttpError(415, 'Formato no reconocido. Sube un PDF, un CSV o una imagen.');
    encrypted = type === 'pdf' && looksEncrypted(bytes);

    // Tope diario por persona, compartido con el asistente, para controlar el costo de la IA
    const db = adminClient();
    const limit = Number(Deno.env.get('FIN_IMPORT_DAILY_LIMIT') ?? 40);
    const { data: allowed, error: quotaError } = await db.rpc('use_assistant_quota', { p_user: user.id, p_limit: limit });
    if (quotaError) throw quotaError;
    if (!allowed) throw new HttpError(429, 'Llegaste al límite de archivos por hoy. Mañana puedes seguir.');

    const [{ data: cats, error: catsError }, { data: group }] = await Promise.all([
      db.from('categories').select('id, name, kind').eq('group_id', group_id).eq('archived', false).order('name'),
      db.from('groups').select('timezone').eq('id', group_id).single(),
    ]);
    if (catsError) throw catsError;
    const categories = (cats ?? []) as CategoryRef[];
    const today = localParts(group?.timezone ?? 'America/Mexico_City').date;

    const ask = (part: Content[number], extra = '') =>
      extract([part, { type: 'text', text: `Hoy es ${today}. Extrae los movimientos de este archivo.${extra}` }], categories, precise === true, signal);

    // deno-lint-ignore no-explicit-any
    let parts: any[];
    if (type === 'text') {
      const chunks = splitCsv(decodeText(bytes));
      if (chunks.length > 12) throw new HttpError(422, TOO_LONG);
      parts = await Promise.all(chunks.map((c) =>
        ask(
          { type: 'text', text: `${c.header ? `<encabezado>\n${c.header}\n</encabezado>\n` : ''}<archivo>\n${c.body}\n</archivo>` },
          c.header ? ' El encabezado solo sirve para entender las columnas: no extraigas movimientos de ahí.' : '',
        )
      ));
    } else if (type === 'pdf') {
      parts = [await ask({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file_base64 } })];
    } else {
      parts = [await ask({ type: 'image', source: { type: 'base64', media_type: `image/${type}`, data: file_base64 } })];
    }

    const movements = parts.flatMap((p) => p.movimientos ?? []);
    if (!movements.length) throw new HttpError(422, 'No encontré movimientos en este archivo. Revisa que sea un estado de cuenta.');
    const result = normalizeStatement({ ...parts[0], movimientos: movements }, categories, today);
    return json(result);
  } catch (e) {
    if (e instanceof HttpError) return handleError(e);
    if (signal.aborted) return json({ error: TOO_LONG }, 504);
    if (e instanceof Anthropic.BadRequestError) {
      console.error('Anthropic 400', e.message);
      return json({
        error: encrypted
          ? 'El PDF tiene contraseña. Ábrelo, imprímelo como PDF para guardarlo sin contraseña y súbelo otra vez.'
          : 'No se pudo abrir el archivo. Prueba con otro PDF o con capturas de pantalla.',
      }, 422);
    }
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'La llave FIN_ANTHROPIC_API_KEY no es válida.' }, 500);
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'El lector está ocupado, intenta en un minuto.' }, 429);
    if (e instanceof Anthropic.APIError) {
      console.error('Anthropic', e.status, e.message);
      return json({ error: 'El lector no está disponible por ahora.' }, 502);
    }
    return handleError(e);
  }
});
