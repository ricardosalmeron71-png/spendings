/** Lógica pura de créditos: tabla de amortización y simulación del plan para pagar antes. */
export type LoanTerms = {
  id: string;
  balance: number;
  annual_rate: number; // % anual sin IVA
  interest_tax: number; // 0.16 si el interés lleva IVA
  payment: number; // mensualidad completa
  fees: number; // seguros y comisiones dentro de la mensualidad
  next_due_date: string;
};
export type Strategy = 'avalanche' | 'snowball';
export type PayoffPlan = { strategy: Strategy; extra_monthly: number; extra_yearly: number; yearly_month: number };

export type AmortRow = {
  n: number;
  date: string;
  payment: number; // mensualidad
  interest: number; // con IVA
  fees: number;
  principal: number; // capital dentro de la mensualidad
  extra: number; // abono adicional a capital
  balance: number;
};
export type LoanResult = { rows: AmortRow[]; interest: number; endDate: string };
export type Simulation = { loans: Map<string, LoanResult>; interest: number; endDate: string | null; months: number };

const MAX_MONTHS = 600;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Suma meses conservando el día (el 31 se recorre al último día del mes corto). */
export function plusMonths(iso: string, n: number) {
  const [y, m, d] = iso.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}
const monthIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;

const interestOf = (l: LoanTerms, balance: number) => {
  const base = r2((balance * l.annual_rate) / 1200);
  return r2(base + r2(base * l.interest_tax));
};

/** ¿La mensualidad alcanza para bajar la deuda? Si no, los datos están mal o el crédito nunca se termina. */
export const isPayable = (l: LoanTerms) => l.balance <= 0 || l.payment - l.fees - interestOf(l, l.balance) > 0.01;

/** Lo que de verdad cuesta cada peso que se debe: la tasa con su IVA. */
export const costRate = (l: LoanTerms) => l.annual_rate * (1 + l.interest_tax);

/** Orden en que conviene meter los abonos extra. */
export function priority<L extends LoanTerms>(loans: L[], strategy: Strategy) {
  return [...loans].sort((a, b) =>
    strategy === 'avalanche' ? costRate(b) - costRate(a) || a.balance - b.balance : a.balance - b.balance || costRate(b) - costRate(a),
  );
}

/**
 * Simula mes por mes. Con plan, el dinero extra y la mensualidad de los créditos ya liquidados
 * se abonan a capital siguiendo la estrategia. Sin plan, solo se paga lo de siempre.
 */
export function simulate(loans: LoanTerms[], plan: PayoffPlan | null): Simulation {
  const active = loans.filter((l) => l.balance > 0 && isPayable(l));
  const state = new Map(active.map((l) => [l.id, { loan: l, balance: l.balance, rows: [] as AmortRow[], interest: 0 }]));
  const out: Simulation = { loans: new Map(), interest: 0, endDate: null, months: 0 };
  if (!active.length) return out;

  const start = Math.min(...active.map((l) => monthIndex(l.next_due_date)));
  let left = active.length;
  for (let m = 0; m < MAX_MONTHS && left > 0; m++) {
    const month = start + m;
    let freed = 0;
    const dueNow: LoanTerms[] = [];
    for (const s of state.values()) {
      const l = s.loan;
      const k = month - monthIndex(l.next_due_date);
      if (k < 0) continue;
      const room = l.payment - l.fees; // el seguro no se libera: puede que lo sigas pagando aparte
      if (s.balance <= 0) {
        freed += room;
        continue;
      }
      const interest = interestOf(l, s.balance);
      const principal = Math.min(r2(room - interest), s.balance);
      s.balance = r2(s.balance - principal);
      s.interest = r2(s.interest + interest);
      s.rows.push({
        n: s.rows.length + 1, date: plusMonths(l.next_due_date, k), payment: r2(principal + interest + l.fees), interest, fees: l.fees, principal, extra: 0, balance: s.balance,
      });
      freed += Math.max(0, r2(room - interest - principal));
      dueNow.push({ ...l, balance: s.balance });
    }
    if (plan) {
      let pool = r2(freed + plan.extra_monthly + (month % 12 === plan.yearly_month - 1 ? plan.extra_yearly : 0));
      for (const l of priority(dueNow.filter((x) => x.balance > 0), plan.strategy)) {
        if (pool <= 0) break;
        const s = state.get(l.id)!;
        const extra = Math.min(pool, s.balance);
        s.balance = r2(s.balance - extra);
        pool = r2(pool - extra);
        const row = s.rows[s.rows.length - 1];
        row.extra = r2(extra);
        row.balance = s.balance;
      }
    }
    left = [...state.values()].filter((s) => s.balance > 0).length;
  }

  for (const [id, s] of state) {
    const endDate = s.rows[s.rows.length - 1].date;
    out.loans.set(id, { rows: s.rows, interest: s.interest, endDate });
    out.interest = r2(out.interest + s.interest);
    if (!out.endDate || endDate > out.endDate) out.endDate = endDate;
  }
  out.months = out.endDate ? monthIndex(out.endDate) - start + 1 : 0;
  return out;
}

export const schedule = (loan: LoanTerms) => simulate([loan], null).loans.get(loan.id) ?? null;

/** Avanza el saldo hasta hoy suponiendo que se hicieron los pagos normales desde el último estado de cuenta. */
export function rollForward<L extends LoanTerms>(loan: L, today: string): L & { paidSince: number } {
  const passed = (schedule(loan)?.rows ?? []).filter((r) => r.date < today);
  if (!passed.length) return { ...loan, paidSince: 0 };
  return { ...loan, balance: passed[passed.length - 1].balance, next_due_date: plusMonths(loan.next_due_date, passed.length), paidSince: passed.length };
}

/** Compara el cálculo con las mensualidades que faltan según el banco. null = no hay con qué comparar. */
export function checkTerm(loan: LoanTerms, stated: number | null) {
  const computed = schedule(loan)?.rows.length;
  if (!stated || !computed) return null;
  return { computed, stated, ok: Math.abs(computed - stated) <= Math.max(2, stated * 0.03) };
}

/** Compara el interés que cobró el banco con el que sale de la tasa. Los meses de 28 a 31 días mueven un poco la cifra. */
export function checkInterest(loan: LoanTerms, charged: number | null) {
  if (!charged || !loan.balance || !loan.annual_rate) return null;
  const expected = r2((loan.balance * loan.annual_rate) / 1200);
  return { expected, charged, ok: Math.abs(expected - charged) <= charged * 0.08 };
}

export type YearGroup = { year: string; paid: number; interest: number; principal: number; extra: number; balance: number; rows: AmortRow[] };
export function byYear(rows: AmortRow[]): YearGroup[] {
  const map = new Map<string, YearGroup>();
  for (const r of rows) {
    const year = r.date.slice(0, 4);
    const g = map.get(year) ?? { year, paid: 0, interest: 0, principal: 0, extra: 0, balance: 0, rows: [] };
    g.paid = r2(g.paid + r.payment + r.extra);
    g.interest = r2(g.interest + r.interest);
    g.principal = r2(g.principal + r.principal);
    g.extra = r2(g.extra + r.extra);
    g.balance = r.balance;
    g.rows.push(r);
    map.set(year, g);
  }
  return [...map.values()];
}

/** Deuda total al cierre de cada mes, empezando por lo que se debe hoy. */
export function balanceSeries(loans: LoanTerms[], sim: Simulation): number[] {
  const list = loans.filter((l) => sim.loans.has(l.id));
  const start = Math.min(...list.map((l) => monthIndex(l.next_due_date)));
  const series = [r2(list.reduce((s, l) => s + l.balance, 0))];
  for (let m = 0; m < sim.months; m++) {
    series.push(r2(list.reduce((sum, l) => {
      const rows = sim.loans.get(l.id)!.rows;
      const k = start + m - monthIndex(l.next_due_date);
      return sum + (k < 0 ? l.balance : (rows[k]?.balance ?? 0));
    }, 0)));
  }
  return series;
}

/** "3 años y 2 meses" */
export function duration(months: number) {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y} ${y === 1 ? 'año' : 'años'}` : '', m || !y ? `${m} ${m === 1 ? 'mes' : 'meses'}` : ''].filter(Boolean).join(' y ');
}

export function scheduleCsv(rows: AmortRow[]) {
  return ['Pago,Fecha,Mensualidad,Interés (con IVA),Seguros y comisiones,Capital,Abono extra,Saldo']
    .concat(rows.map((r) => [r.n, r.date, r.payment, r.interest, r.fees, r.principal, r.extra, r.balance].join(',')))
    .join('\n');
}
