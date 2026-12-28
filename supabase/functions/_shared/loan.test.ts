import assert from 'node:assert/strict';
import { LOAN_SCHEMA, normalizeLoan } from './loan.ts';

const auto = {
  es_credito: true, tipo: 'auto', institucion: 'HSBC', ultimos4: 'Contrato 00012349876', moneda: 'pesos', fecha_corte: '2026-12-05', saldo_capital: 210000.129,
  monto_original: 350000, tasa_anual: 13.99, tasa_variable: false, mensualidad: 8200, seguros_y_comisiones: 0, interes_periodo: 2448.25, iva_interes_periodo: 391.72,
  pagos_restantes: 31, proxima_fecha_pago: '2026-12-17', frecuencia: 'mensual', monto_vencido: 0,
};

Deno.test('lee un crédito de auto', () => {
  const r = normalizeLoan(auto)!;
  assert.equal(r.kind, 'auto');
  assert.equal(r.last4, '9876');
  assert.equal(r.balance, 210000.13);
  assert.equal(r.interest_tax, 0.16);
  assert.deepEqual(r.warnings, []);
});

Deno.test('IVA: manda el desglose; si no viene, depende del tipo', () => {
  assert.equal(normalizeLoan({ ...auto, iva_interes_periodo: 0 })!.interest_tax, 0);
  assert.equal(normalizeLoan({ ...auto, iva_interes_periodo: null })!.interest_tax, 0.16);
  assert.equal(normalizeLoan({ ...auto, tipo: 'hipotecario', iva_interes_periodo: null })!.interest_tax, 0);
});

Deno.test('no inventa: lo ilegible queda vacío y lo que no es crédito se rechaza', () => {
  assert.equal(normalizeLoan(null), null);
  assert.equal(normalizeLoan({ ...auto, es_credito: false }), null);
  assert.equal(normalizeLoan({ es_credito: true }), null);
  const r = normalizeLoan({ ...auto, tasa_anual: 900, fecha_corte: '2026-02-31', pagos_restantes: null, ultimos4: '12', seguros_y_comisiones: 9000 })!;
  assert.deepEqual([r.annual_rate, r.balance_date, r.remaining_payments, r.last4, r.fees], [null, null, null, null, 0]);
});

Deno.test('avisa lo que cambia el cálculo', () => {
  assert.deepEqual(normalizeLoan({ ...auto, moneda: 'otra', tasa_variable: true, frecuencia: 'otra', monto_vencido: 10 })!.warnings,
    ['currency', 'variable_rate', 'not_monthly', 'overdue']);
  assert.deepEqual(Object.keys(LOAN_SCHEMA.properties).sort(), [...LOAN_SCHEMA.required].sort());
});
