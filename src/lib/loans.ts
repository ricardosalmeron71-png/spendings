import { shortMonth } from './dates';
import type { LoanTerms } from './loansCore';
import type { PickedFile } from './statements';
import { invokeFunction } from './supabase';
import type { Loan, LoanKind } from './types';

export type LoanReading = {
  kind: LoanKind;
  institution: string | null;
  last4: string | null;
  balance: number | null;
  balance_date: string | null;
  annual_rate: number | null;
  interest_tax: number;
  payment: number | null;
  fees: number;
  next_due_date: string | null;
  original_amount: number | null;
  remaining_payments: number | null;
  period_interest: number | null;
  warnings: ('currency' | 'variable_rate' | 'not_monthly' | 'overdue')[];
};

export const LOAN_KINDS: { value: LoanKind; label: string; icon: string; color: string; category: string | null }[] = [
  { value: 'mortgage', label: 'Hipotecario', icon: 'home', color: '#5856D6', category: 'Casa mensualidad' },
  { value: 'auto', label: 'Auto', icon: 'car-sport', color: '#C0392B', category: 'Carro mensualidad' },
  { value: 'personal', label: 'Personal', icon: 'cash', color: '#2E90FA', category: null },
  { value: 'other', label: 'Otro', icon: 'document-text', color: '#8E8E93', category: null },
];
export const loanKind = (k: LoanKind) => LOAN_KINDS.find((x) => x.value === k) ?? LOAN_KINDS[3];

export const READING_WARNINGS: Record<LoanReading['warnings'][number], string> = {
  currency: 'Tu crédito parece estar en UDIS, VSM o UMA. El saldo en pesos sube con el tiempo, así que esta tabla se quedará corta. Captura todo en pesos y tómala como aproximación.',
  variable_rate: 'La tasa es variable: si cambia, actualiza el crédito y la tabla se recalcula.',
  not_monthly: 'Tus pagos no son mensuales. Pon cuánto pagas en total al mes.',
  overdue: 'El estado de cuenta muestra pagos atrasados. Ponte al corriente antes de abonar a capital.',
};

export const readLoan = (groupId: string, files: PickedFile[], precise = false) =>
  invokeFunction<LoanReading>('fin-loan', { group_id: groupId, files: files.map((f) => f.base64), precise });

const norm = (s: string | null) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** ¿El estado de cuenta es de un crédito que ya está en la app? */
export function matchLoan(loans: Loan[], r: LoanReading) {
  const byNumber = r.last4 ? loans.filter((l) => l.last4 === r.last4 && l.kind === r.kind) : [];
  if (byNumber.length === 1) return byNumber[0];
  // Con números distintos son créditos distintos, aunque sean del mismo banco
  const same = loans.filter((l) => l.kind === r.kind && !(l.last4 && r.last4) && !!r.institution && norm(l.institution) === norm(r.institution));
  return same.length === 1 ? same[0] : null;
}

export const toTerms = (l: Loan): LoanTerms => ({
  id: l.id,
  balance: Number(l.balance),
  annual_rate: Number(l.annual_rate),
  interest_tax: Number(l.interest_tax),
  payment: Number(l.payment),
  fees: Number(l.fees),
  next_due_date: l.next_due_date,
});

export const monthYear = (iso: string) => `${shortMonth(iso)} ${iso.slice(0, 4)}`;
export const rateLabel = (n: number) => `${Number(n.toFixed(2))}%`;
