// Edge Function: fin-loan — lee el estado de cuenta de un crédito (hipotecario, auto, personal).
//   POST { group_id, files: [base64], precise? } → LoanReading
// NO guarda el archivo ni el crédito: la app muestra los datos y la persona los confirma.
// Secret requerido: FIN_ANTHROPIC_API_KEY
import Anthropic from 'npm:@anthropic-ai/sdk@1';
import { decodeBase64 } from 'jsr:@std/encoding@1/base64';
import { adminClient, corsHeaders, handleError, HttpError, json, requireMember, requireUser } from '../_shared/admin.ts';
import { decodeText, looksEncrypted, sniff } from '../_shared/files.ts';
import { LOAN_PROMPT, LOAN_SCHEMA, normalizeLoan } from '../_shared/loan.ts';

const anthropic = new Anthropic({ apiKey: Deno.env.get('FIN_ANTHROPIC_API_KEY'), maxRetries: 1 });
// Mismos modelos que fin-import: el económico primero y el más capaz solo si la persona pide releer
const FAST_MODEL = Deno.env.get('FIN_IMPORT_MODEL') ?? 'claude-haiku-5-5';
const PRECISE_MODEL = Deno.env.get('FIN_IMPORT_PRECISE_MODEL') ?? 'claude-opus-5-6';
const MAX_BYTES = 6 * 1024 * 1024;
const MAX_FILES = 6;
const RETRY = 'No se pudo leer el archivo. Inténtalo de nuevo.';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const signal = AbortSignal.timeout(135_000);
  let encrypted = false;
  try {
    const { user, client } = await requireUser(req);
    const { group_id, files, precise } = await req.json();
    if (!group_id || !Array.isArray(files) || !files.length || files.some((f) => typeof f !== 'string' || !f)) throw new HttpError(400, 'Falta el archivo');
    if (files.length > MAX_FILES) throw new HttpError(400, `Sube máximo ${MAX_FILES} capturas a la vez`);
    if (files.reduce((n: number, f: string) => n + f.length, 0) > (MAX_BYTES * 4) / 3 + 4) throw new HttpError(413, 'Los archivos pesan más de 6 MB');
    await requireMember(client, group_id);

    // deno-lint-ignore no-explicit-any
    const content: any[] = files.map((data: string) => {
      let bytes: Uint8Array;
      try {
        bytes = decodeBase64(data);
      } catch {
        throw new HttpError(400, 'El archivo llegó dañado');
      }
      const type = sniff(bytes);
      if (type === 'xlsx' || type === 'xls') throw new HttpError(415, 'Excel no se puede leer directo. Sube el PDF del banco o capturas de pantalla.');
      if (type === 'unknown') throw new HttpError(415, 'Formato no reconocido. Sube un PDF o imágenes.');
      if (type === 'text') return { type: 'text', text: `<archivo>\n${decodeText(bytes).slice(0, 60000)}\n</archivo>` };
      if (type === 'pdf') {
        encrypted ||= looksEncrypted(bytes);
        return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
      }
      return { type: 'image', source: { type: 'base64', media_type: `image/${type}`, data } };
    });

    // Tope diario por persona, compartido con el asistente y la importación
    const limit = Number(Deno.env.get('FIN_IMPORT_DAILY_LIMIT') ?? 40);
    const { data: allowed, error: quotaError } = await adminClient().rpc('use_assistant_quota', { p_user: user.id, p_limit: limit });
    if (quotaError) throw quotaError;
    if (!allowed) throw new HttpError(429, 'Llegaste al límite de archivos por hoy. Mañana puedes seguir.');

    const model = precise === true ? PRECISE_MODEL : FAST_MODEL;
    // El respaldo del servidor (si el modelo declina) no existe para Haiku
    const fallback = model.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };
    // deno-lint-ignore no-explicit-any
    const params: any = {
      model,
      max_tokens: 16000,
      system: LOAN_PROMPT,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: LOAN_SCHEMA } },
      messages: [{ role: 'user', content: [...content, { type: 'text', text: 'Extrae los datos de este crédito.' }] }],
      ...fallback,
    };
    const res = await anthropic.beta.messages.stream(params, { signal }).finalMessage();
    if (res.stop_reason !== 'end_turn') {
      console.error('loan stop_reason', res.stop_reason);
      throw new HttpError(422, RETRY);
    }
    // deno-lint-ignore no-explicit-any
    const text = (res.content as any[]).filter((b) => b.type === 'text').at(-1)?.text ?? '';
    let out: unknown;
    try {
      out = JSON.parse(text);
    } catch {
      throw new HttpError(422, RETRY);
    }
    const loan = normalizeLoan(out);
    if (!loan) throw new HttpError(422, 'No encontré los datos de un crédito en este archivo. Si es de una tarjeta o cuenta, súbelo en Importar estados de cuenta.');
    return json(loan);
  } catch (e) {
    if (e instanceof HttpError) return handleError(e);
    if (signal.aborted) return json({ error: 'El archivo tardó demasiado. Sube solo la página con el resumen del crédito.' }, 504);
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
