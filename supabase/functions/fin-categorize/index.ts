// Edge Function: fin-categorize — sugiere categorías para comercios sin clasificar.
//   POST { group_id, items: [{ kind, description, sample, count, average }] } → { suggestions: [{ category_id, confidence }] }
// NO modifica movimientos: la app muestra las sugerencias y la persona las aprueba.
// Secret requerido: FIN_ANTHROPIC_API_KEY
import Anthropic from 'npm:@anthropic-ai/sdk@1';
import { adminClient, corsHeaders, handleError, HttpError, json, requireMember, requireUser } from '../_shared/admin.ts';
import { CATEGORIZE_PROMPT, categorizeMessage, categorizeSchema, normalizeSuggestions, parseItems } from '../_shared/categorize.ts';
import type { CategoryRef } from '../_shared/statement.ts';

const anthropic = new Anthropic({ apiKey: Deno.env.get('FIN_ANTHROPIC_API_KEY'), maxRetries: 1 });
// El mismo modelo económico que lee los estados de cuenta
const MODEL = Deno.env.get('FIN_IMPORT_MODEL') ?? 'claude-haiku-5-5';
const RETRY = 'No se pudieron sugerir categorías. Inténtalo de nuevo.';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const signal = AbortSignal.timeout(120_000);
  try {
    const { user, client } = await requireUser(req);
    const body = await req.json();
    const items = parseItems(body.items);
    if (!body.group_id || !items) throw new HttpError(400, 'Faltan los comercios por clasificar');
    await requireMember(client, body.group_id);

    // Tope diario por persona, compartido con el asistente y la importación
    const db = adminClient();
    const limit = Number(Deno.env.get('FIN_IMPORT_DAILY_LIMIT') ?? 40);
    const { data: allowed, error: quotaError } = await db.rpc('use_assistant_quota', { p_user: user.id, p_limit: limit });
    if (quotaError) throw quotaError;
    if (!allowed) throw new HttpError(429, 'Llegaste al límite de consultas a la IA por hoy. Mañana puedes seguir.');

    const { data, error } = await db.from('categories').select('id, name, kind').eq('group_id', body.group_id).eq('archived', false).order('name');
    if (error) throw error;
    const categories = (data ?? []) as CategoryRef[];
    if (!categories.length) throw new HttpError(400, 'Tu grupo no tiene categorías');

    // deno-lint-ignore no-explicit-any
    const params: any = {
      model: MODEL,
      max_tokens: 16000,
      system: CATEGORIZE_PROMPT,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: categorizeSchema(categories) } },
      messages: [{ role: 'user', content: categorizeMessage(items, categories) }],
    };
    const res = await anthropic.beta.messages.stream(params, { signal }).finalMessage();
    if (res.stop_reason !== 'end_turn') {
      console.error('categorize stop_reason', res.stop_reason);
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
    return json({ suggestions: normalizeSuggestions(out, items, categories) });
  } catch (e) {
    if (e instanceof HttpError) return handleError(e);
    if (signal.aborted) return json({ error: RETRY }, 504);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'La llave FIN_ANTHROPIC_API_KEY no es válida.' }, 500);
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'La IA está ocupada, intenta en un minuto.' }, 429);
    if (e instanceof Anthropic.APIError) {
      console.error('Anthropic', e.status, e.message);
      return json({ error: 'La IA no está disponible por ahora.' }, 502);
    }
    return handleError(e);
  }
});
