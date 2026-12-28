import assert from 'node:assert/strict';
import { categorizeMessage, categorizeSchema, MAX_ITEMS, normalizeSuggestions, parseItems } from './categorize.ts';

const cats = [
  { id: 'e1', name: 'Supermercado', kind: 'expense' },
  { id: 'e2', name: 'Otro', kind: 'expense' },
  { id: 'i1', name: 'Otro', kind: 'income' },
  { id: 'i2', name: 'Salario', kind: 'income' },
];
const raw = (o = {}) => ({ kind: 'expense', description: 'OXXO', sample: 'OXXO 123', count: 2, average: 50.4, ...o });

Deno.test('rechaza entradas con otra forma', () => {
  assert.equal(parseItems('x'), null);
  assert.equal(parseItems([]), null);
  assert.equal(parseItems([raw({ kind: 'transfer' })]), null);
  assert.equal(parseItems([null]), null);
  assert.equal(parseItems(Array.from({ length: MAX_ITEMS + 1 }, () => raw())), null);
  assert.equal(parseItems([raw({ description: 'a'.repeat(500) })])![0].description.length, 120);
});

Deno.test('una sugerencia por comercio, sin mezclar gastos con ingresos', () => {
  const items = parseItems([raw(), raw({ kind: 'income' }), raw(), raw(), raw()])!;
  const s = normalizeSuggestions({
    resultados: [
      { numero: 1, categoria: 'Otro', confianza: 'baja' },
      { numero: 0, categoria: 'Supermercado', confianza: 'alta' },
      { numero: 0, categoria: 'Otro', confianza: 'alta' }, // repetido
      { numero: 2, categoria: 'Salario', confianza: 'alta' }, // de ingreso en un gasto
      { numero: 3, categoria: 'ninguna', confianza: 'baja' },
      { numero: 99, categoria: 'Otro', confianza: 'alta' },
    ],
  }, items, cats);
  assert.deepEqual(s, [
    { category_id: 'e1', confidence: 'high' },
    { category_id: 'i1', confidence: 'low' },
    { category_id: null, confidence: 'none' },
    { category_id: null, confidence: 'none' },
    { category_id: null, confidence: 'none' },
  ]);
  assert.equal(normalizeSuggestions(null, items, cats).length, 5);
});

Deno.test('esquema y mensaje', () => {
  const e = categorizeSchema(cats).properties.resultados.items.properties.categoria.enum;
  assert.deepEqual(e, ['Supermercado', 'Otro', 'Salario', 'ninguna']);
  assert.match(categorizeMessage(parseItems([raw()])!, cats), /ingreso: Otro, Salario[\s\S]*"numero":0/);
});
