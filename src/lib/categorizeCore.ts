/** Lógica pura para clasificar por comercio en vez de movimiento por movimiento. */
export type PlainTxn = {
  id: string;
  kind: 'expense' | 'income' | 'transfer';
  amount: number;
  description: string | null;
  notes: string | null;
  occurred_on: string;
  category_id: string | null;
};

export type MerchantGroup = {
  key: string;
  kind: 'expense' | 'income';
  name: string;
  total: number;
  txns: PlainTxn[];
};

export const merchantKey = (t: Pick<PlainTxn, 'kind' | 'description'>) =>
  `${t.kind}:${(t.description ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()}`;

/**
 * Junta los movimientos sin categoría por comercio, primero los que más dinero suman.
 * `sure`: categoría que ya se sabe por el número del crédito; separa cobros de créditos distintos con el mismo nombre.
 */
export function groupUncategorized(txns: PlainTxn[], sure: Map<string, string> = new Map()): MerchantGroup[] {
  const map = new Map<string, MerchantGroup>();
  for (const t of txns) {
    if (t.kind === 'transfer' || t.category_id) continue;
    const known = sure.get(t.id);
    const key = merchantKey(t) + (known ? `#${known}` : '');
    const g = map.get(key) ?? { key, kind: t.kind, name: t.description?.trim() || 'Sin descripción', total: 0, txns: [] };
    g.total += Number(t.amount);
    g.txns.push(t);
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

/** Categoría que el grupo ya usa para cada comercio. Si usa varias y ninguna domina, no se decide por la persona. */
export function learnCategories(txns: PlainTxn[], valid: Set<string>) {
  const counts = new Map<string, Map<string, number>>();
  for (const t of txns) {
    if (t.kind === 'transfer' || !t.category_id || !valid.has(t.category_id) || !t.description?.trim()) continue;
    const m = counts.get(merchantKey(t)) ?? new Map<string, number>();
    m.set(t.category_id, (m.get(t.category_id) ?? 0) + 1);
    counts.set(merchantKey(t), m);
  }
  const out = new Map<string, string>();
  for (const [key, m] of counts) {
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    const [id, n] = [...m].sort((a, b) => b[1] - a[1])[0];
    if (n / total >= 0.8) out.set(key, id);
  }
  return out;
}
