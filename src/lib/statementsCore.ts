/** Reglas puras de la importación de estados de cuenta (sin red ni React Native). */

export type StatementRow = {
  date: string;
  description: string;
  raw: string;
  amount: number;
  direction: 'charge' | 'credit';
  kind: 'expense' | 'income' | 'transfer';
  category_id: string | null;
};

export type ExistingTxn = { occurred_on: string; amount: number; kind: string; bank_txn_id: string | null };

const days = (a: string, b: string) => Math.abs(Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000;

/**
 * Posiciones de los movimientos que ya están en la app.
 * - Contra lo capturado a mano: mismo monto y tipo, con hasta 3 días de diferencia.
 * - Contra lo ya importado: además, la misma fecha exacta.
 * Cada movimiento existente solo puede "gastar" un renglón, para no ocultar compras repetidas legítimas.
 */
export function findDuplicates(rows: StatementRow[], existing: ExistingTxn[]) {
  const used = new Set<number>();
  const dupes = new Set<number>();
  for (const maxDays of [0, 3]) {
    rows.forEach((r, i) => {
      if (dupes.has(i)) return;
      const j = existing.findIndex(
        (e, k) =>
          !used.has(k) &&
          e.kind === r.kind &&
          Math.abs(Number(e.amount) - r.amount) < 0.005 &&
          days(e.occurred_on, r.date) <= (e.bank_txn_id ? 0 : maxDays),
      );
      if (j >= 0) {
        used.add(j);
        dupes.add(i);
      }
    });
  }
  return dupes;
}

/**
 * Identificador estable: subir dos veces el mismo estado de cuenta (o dos que se enciman) no duplica nada.
 * No usa la descripción porque puede variar un poco entre lecturas.
 */
export function rowIds(rows: StatementRow[], accountKey: string | null) {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = `stmt:${accountKey ?? 'sin-cuenta'}:${r.date}:${r.direction}:${r.amount.toFixed(2)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `${base}:${n}`;
  });
}

/** Forma de pago que corresponde al archivo: por últimos 4 dígitos o, si solo hay una, por banco. */
export function matchMethod<M extends { id: string; name: string; institution: string | null; last4: string | null; archived: boolean }>(
  methods: M[],
  last4: string | null,
  institution: string | null,
): string | null {
  const active = methods.filter((m) => !m.archived);
  const exact = last4 ? active.filter((m) => m.last4 === last4) : [];
  if (exact.length === 1) return exact[0].id;
  if (!institution) return null;
  const inst = institution.toLowerCase();
  const words = inst.includes('american express') || inst.includes('amex') ? ['american express', 'amex'] : [inst.split(/\s+/)[0]];
  const byBank = active.filter((m) => {
    if (last4 && m.last4 && m.last4 !== last4) return false;
    const hay = `${m.name} ${m.institution ?? ''}`.toLowerCase();
    return words.some((w) => w.length > 2 && hay.includes(w));
  });
  return byBank.length === 1 ? byBank[0].id : null;
}

type LoanRef = { kind: string; last4: string | null };
type CategoryName = { id: string; name: string; kind: string; archived?: boolean };

/**
 * Categoría de un pago cuando el banco escribe el número del crédito ("CARGO KRONER 12344716").
 * Solo si los 4 dígitos cierran un número largo o tapado, para no confundirlos con un monto o un folio corto.
 */
export function loanCategory(text: string | null, loans: LoanRef[], categories: CategoryName[]): string | null {
  const found = loans.filter((l) => l.last4 && new RegExp(`(?:\\d{4}|[•*]{2}|[xX]{2})${l.last4}(?!\\d)`).test(text ?? ''));
  if (found.length !== 1) return null;
  const words = found[0].kind === 'mortgage' ? /hipoteca|casa.*mensual/i : found[0].kind === 'auto' ? /(carro|auto|coche).*mensual|cr[eé]dito.*(carro|auto|coche)/i : null;
  const fits = words ? categories.filter((c) => c.kind === 'expense' && !c.archived && words.test(c.name)) : [];
  return fits.length === 1 ? fits[0].id : null;
}

/** Los pagos de créditos dados de alta mandan sobre la categoría que sugirió la lectura. */
export function applyLoans(rows: StatementRow[], loans: LoanRef[], categories: CategoryName[]): StatementRow[] {
  return rows.map((r) => {
    const id = r.kind === 'expense' ? loanCategory(r.raw, loans, categories) : null;
    return id ? { ...r, category_id: id } : r;
  });
}
