import { groupUncategorized, learnCategories, type MerchantGroup, type PlainTxn } from './categorizeCore';
import { loanCategory } from './statementsCore';
import { invokeFunction, supabase, unwrap } from './supabase';

/** 'known' = así lo clasificaste antes; 'high'/'low' = lo sugiere la IA; 'none' = lo decides tú */
export type Source = 'known' | 'high' | 'low' | 'none';
export type Suggested = MerchantGroup & { suggestion: string | null; source: Source };

const AI_BATCH = 100;
const SAVE_BATCH = 100; // los ids viajan en la dirección de la petición, que tiene un largo máximo

async function fetchAll(groupId: string): Promise<PlainTxn[]> {
  const all: PlainTxn[] = [];
  for (let from = 0; ; from += 1000) {
    const page = unwrap(
      await supabase
        .from('transactions')
        .select('id, kind, amount, description, notes, occurred_on, category_id')
        .eq('group_id', groupId)
        .neq('kind', 'transfer')
        .order('occurred_on', { ascending: false })
        .order('id')
        .range(from, from + 999),
    ) as PlainTxn[];
    all.push(...page);
    if (page.length < 1000) return all;
  }
}

/** Sugiere categorías sin guardar nada. */
export async function suggestCategories(groupId: string, validCategories: Set<string>): Promise<Suggested[]> {
  const [txns, loans, categories] = await Promise.all([
    fetchAll(groupId),
    supabase.from('loans').select('kind, last4').eq('group_id', groupId).then(unwrap) as Promise<{ kind: string; last4: string | null }[]>,
    supabase.from('categories').select('id, name, kind, archived').eq('group_id', groupId).then(unwrap) as Promise<{ id: string; name: string; kind: string; archived: boolean }[]>,
  ]);
  const sure = new Map<string, string>();
  for (const t of txns) {
    const id = t.kind === 'expense' && !t.category_id ? loanCategory(t.notes, loans, categories) : null;
    if (id && validCategories.has(id)) sure.set(t.id, id);
  }
  const known = learnCategories(txns, validCategories);
  const groups = groupUncategorized(txns, sure);
  const mineFor = (g: MerchantGroup) => sure.get(g.txns[0].id) ?? known.get(g.key);
  const pending = groups.filter((g) => !mineFor(g));

  const fromAi = new Map<string, { category_id: string | null; confidence: 'high' | 'low' | 'none' }>();
  for (let i = 0; i < pending.length; i += AI_BATCH) {
    const batch = pending.slice(i, i + AI_BATCH);
    const { suggestions } = await invokeFunction<{ suggestions: { category_id: string | null; confidence: 'high' | 'low' | 'none' }[] }>(
      'fin-categorize',
      {
        group_id: groupId,
        items: batch.map((g) => ({
          kind: g.kind,
          description: g.name,
          sample: g.txns[0].notes ?? '',
          count: g.txns.length,
          average: g.total / g.txns.length,
        })),
      },
    );
    batch.forEach((g, k) => fromAi.set(g.key, suggestions[k]));
  }

  return groups.map((g) => {
    const mine = mineFor(g);
    if (mine) return { ...g, suggestion: mine, source: 'known' };
    const ai = fromAi.get(g.key);
    return { ...g, suggestion: ai?.category_id ?? null, source: ai?.category_id ? ai.confidence : 'none' };
  });
}

/** Lo que la persona eligió para un comercio: una categoría, o que es un traspaso entre cuentas propias. */
export type Choice = { group: MerchantGroup; categoryId: string | 'transfer' };
export type SavedPart = { kind: 'expense' | 'income'; ids: string[] };
export type Saved = SavedPart[];

/** Guarda solo donde sigue sin haber categoría, para no pisar lo que alguien haya corregido mientras tanto. */
export async function saveCategories(choices: Choice[], onDone: (key: string, part: SavedPart | null) => void) {
  for (const { group, categoryId } of choices) {
    const change = categoryId === 'transfer' ? { kind: 'transfer', needs_review: false } : { category_id: categoryId, needs_review: false };
    const ids: string[] = [];
    // Se avisa comercio por comercio: si algo falla a la mitad, se sabe qué quedó guardado
    for (let i = 0; i < group.txns.length; i += SAVE_BATCH) {
      const rows = unwrap(
        await supabase
          .from('transactions')
          .update(change)
          .in('id', group.txns.slice(i, i + SAVE_BATCH).map((t) => t.id))
          .eq('kind', group.kind)
          .is('category_id', null)
          .select('id'),
      ) as { id: string }[];
      ids.push(...rows.map((r) => r.id));
    }
    onDone(group.key, ids.length ? { kind: group.kind, ids } : null);
  }
}

export async function undoCategories(saved: Saved) {
  for (const { kind, ids } of saved) {
    for (let i = 0; i < ids.length; i += SAVE_BATCH) {
      unwrap(
        await supabase
          .from('transactions')
          .update({ kind, category_id: null, needs_review: true })
          .in('id', ids.slice(i, i + SAVE_BATCH))
          .select('id'),
      );
    }
  }
}
