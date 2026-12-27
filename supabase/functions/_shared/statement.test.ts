// deno test supabase/functions/_shared/statement.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { decodeText, looksEncrypted, maskNumbers, normalizeStatement, sniff, splitCsv, statementSchema } from './statement.ts';

const cats = [
  { id: 'g-comida', name: 'Comida', kind: 'expense' },
  { id: 'g-otro', name: 'Otro', kind: 'expense' },
  { id: 'i-otro', name: 'Otro', kind: 'income' },
];
const mov = (o: Record<string, unknown>) => ({ fecha: '2026-10-05', comercio: 'OXXO', texto: 'OXXO GAS 123', monto: 100, signo: 'cargo', tipo: 'gasto', categoria: 'Comida', ...o });
const doc = (movimientos: unknown[], extra = {}) => ({ institucion: 'HSBC', ultimos4: '1234', tipo_cuenta: 'credito', periodo_inicio: '2026-10-01', periodo_fin: '2026-10-31', total_cargos: null, total_abonos: null, movimientos, ...extra });

Deno.test('cuadra contra los totales impresos y detecta un movimiento faltante', () => {
  const rows = [mov({}), mov({ monto: 50.5 }), mov({ signo: 'abono', tipo: 'traspaso', monto: 900, comercio: 'Pago recibido' })];
  assertEquals(normalizeStatement(doc(rows, { total_cargos: 150.5, total_abonos: 900 }), cats, '2026-12-27').reconciliation, { charges_diff: 0, credits_diff: 0, ok: true });
  const bad = normalizeStatement(doc(rows, { total_cargos: 350.5, total_abonos: 900 }), cats, '2026-12-27');
  assertEquals(bad.reconciliation, { charges_diff: -200, credits_diff: 0, ok: false });
  assertEquals(normalizeStatement(doc(rows), cats, '2026-12-27').reconciliation, null);
});

Deno.test('el pago de la tarjeta es traspaso, sin categoría; "Otro" se resuelve según el tipo', () => {
  const r = normalizeStatement(doc([mov({ tipo: 'traspaso', categoria: 'Comida' }), mov({ tipo: 'ingreso', categoria: 'Otro' }), mov({ categoria: 'Otro' }), mov({ categoria: 'ninguna' })]), cats, '2026-12-27').rows;
  assertEquals(r.map((x) => [x.kind, x.category_id]), [['transfer', null], ['income', 'i-otro'], ['expense', 'g-otro'], ['expense', null]]);
});

Deno.test('descarta fechas imposibles, futuras y montos inválidos', () => {
  const r = normalizeStatement(doc([mov({ fecha: '2026-02-30' }), mov({ fecha: '05/10/2026' }), mov({ fecha: '2027-05-01' }), mov({ monto: 0 }), mov({ monto: 'x' }), mov({ monto: -20 })]), cats, '2026-12-27');
  assertEquals([r.rows.length, r.dropped, r.rows[0].amount], [1, 5, 20]);
});

Deno.test('oculta números largos y tolera respuestas vacías', () => {
  assertEquals(maskNumbers('SPEI 012180001234567890 REF 4152 3134 1234 5678 OXXO 55'), 'SPEI ••7890 REF ••5678 OXXO 55');
  assertEquals(normalizeStatement(null, cats, '2026-12-27').rows, []);
});

Deno.test('el CSV largo se parte sin perder ni repetir renglones', () => {
  const lines = ['Fecha,Concepto,Monto', ...Array.from({ length: 400 }, (_, i) => `r${i}`)];
  const parts = splitCsv(lines.join('\r\n'));
  assertEquals(parts.flatMap((p) => p.body.split('\n')), lines);
  assertEquals([parts[0].header, parts[1].header.startsWith('Fecha,')], ['', true]);
  assertEquals(splitCsv('a\nb').length, 1);
});

Deno.test('identifica archivos por contenido y lee acentos de Excel', () => {
  const enc = new TextEncoder();
  assertEquals(sniff(enc.encode('%PDF-1.7')), 'pdf');
  assertEquals(sniff(new Uint8Array([0x50, 0x4b, 3, 4])), 'xlsx');
  assertEquals(sniff(enc.encode('Fecha,Monto')), 'text');
  assertEquals(sniff(new Uint8Array([1, 0, 2])), 'unknown');
  assertEquals(decodeText(new Uint8Array([0x4e, 0xf3, 0x6d])), 'Nóm');
  assertEquals([looksEncrypted(enc.encode('trailer << /Encrypt 5 0 R >>')), looksEncrypted(enc.encode('trailer <<>>'))], [true, false]);
  assertEquals(statementSchema(cats).properties.movimientos.items.properties.categoria.enum, ['Comida', 'Otro', 'ninguna']);
});
