/** Lógica pura del SAT: lee listas de facturas y XML, y estima la declaración anual de sueldos. */
import { strFromU8, unzipSync } from 'fflate';

export type Effect = 'I' | 'E' | 'P' | 'N' | 'T';
export const EFFECTS: Record<Effect, string> = { I: 'Ingreso', E: 'Egreso', P: 'Pago', N: 'Nómina', T: 'Traslado' };

/** Los campos opcionales solo se conocen si la fuente los trae: así una lista no borra lo que ya dio un XML, ni al revés. */
export interface ParsedInvoice {
  uuid: string;
  issuer_rfc: string;
  issuer_name: string;
  receiver_rfc: string;
  issued_on: string;
  total: number;
  effect: Effect;
  active?: boolean;
  payment_form?: string | null;
  taxable?: number;
  exempt?: number;
  withheld?: number;
}

export interface SatInvoice extends ParsedInvoice {
  active: boolean;
  excluded: boolean;
}

export interface SatYear {
  year: number;
  income: number | null;
  exempt: number | null;
  withheld: number | null;
  mortgage_paid: number | null;
  mortgage_real: number | null;
  other_capped: number | null;
  uncapped: number | null;
}

// ---------------------------------------------------------------------------
// Lectura
// ---------------------------------------------------------------------------
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function toAmount(s: string) {
  const n = Number(s.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? round2(n) : 0;
}

/** Acepta 2025-01-31 4:53:24, 31/01/2025 y el número de serie de Excel (44562.2). */
export function toDate(s: string): string | null {
  const v = s.trim();
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  let parts = m && [m[1], m[2], m[3]];
  if (!parts && (m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) parts = [m[3], m[2], m[1]];
  if (!parts) {
    const n = Number(v);
    return n > 36526 && n < 73051 ? new Date(Math.floor(n - 25569) * 86400000).toISOString().slice(0, 10) : null;
  }
  const iso = `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
  const d = new Date(iso + 'T12:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : null;
}

function toEffect(s: string): Effect | null {
  const c = plain(s)[0]?.toUpperCase();
  return c && c in EFFECTS ? (c as Effect) : null;
}

/** Divide texto en celdas respetando comillas (los nombres llevan comas: "S.A. DE C.V., CASA DE BOLSA"). */
export function splitTable(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

const COLUMNS: Record<string, string[]> = {
  uuid: ['foliofiscal', 'uuid'],
  issuer_rfc: ['rfcemisor', 'rfcdelemisor'],
  issuer_name: ['nombreorazonsocialdelemisor', 'nombreemisor', 'razonsocialemisor'],
  receiver_rfc: ['rfcreceptor', 'rfcdelreceptor'],
  date: ['fechadeemision', 'fechaemision'],
  total: ['total', 'monto'],
  effect: ['efectodelcomprobante', 'efectocomprobante'],
  status: ['estadodelcomprobante', 'estadocomprobante', 'estatus'],
};

function fromTable(rows: string[][]): { invoices: ParsedInvoice[]; bad: number } | null {
  const h = rows.findIndex((r) => r.some((x) => COLUMNS.uuid.includes(plain(x))) && r.some((x) => COLUMNS.issuer_rfc.includes(plain(x))));
  if (h < 0) return null;
  const head = rows[h].map(plain);
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, names]) => [k, head.findIndex((x) => names.includes(x))]));
  if (['receiver_rfc', 'date', 'total', 'effect'].some((k) => at[k] < 0)) return null;
  const invoices: ParsedInvoice[] = [];
  let bad = 0;
  for (const r of rows.slice(h + 1)) {
    const uuid = r[at.uuid]?.match(UUID)?.[0].toLowerCase();
    if (!uuid) continue;
    const issued_on = toDate(r[at.date] ?? '');
    const effect = toEffect(r[at.effect] ?? '');
    const issuer = (r[at.issuer_rfc] ?? '').toUpperCase();
    const receiver = (r[at.receiver_rfc] ?? '').toUpperCase();
    if (!issued_on || !effect || !RFC.test(issuer) || !RFC.test(receiver)) { bad++; continue; }
    const status = plain(r[at.status] ?? '');
    invoices.push({
      uuid, issuer_rfc: issuer, issuer_name: r[at.issuer_name] ?? '', receiver_rfc: receiver, issued_on, effect,
      total: toAmount(r[at.total] ?? ''), active: !(status.startsWith('cancelad') || status === '0'),
    });
  }
  return { invoices, bad };
}

/** Texto pegado del portal del SAT sin columnas (en el celular cada celda suele quedar en su renglón). */
function fromLoose(text: string): { invoices: ParsedInvoice[]; bad: number } {
  const invoices: ParsedInvoice[] = [];
  let bad = 0;
  const chunks = text.split(new RegExp(`(?=${UUID.source})`, 'i')).filter((x) => UUID.test(x.slice(0, 36)));
  for (const chunk of chunks) {
    const m = chunk.slice(36).match(/\s*([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})\s+([\s\S]*?)\s+([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})\s([\s\S]*?)(\d{4}-\d{2}-\d{2})/);
    const rest = m ? chunk.slice(36 + m[0].length) : '';
    const total = rest.match(/\$\s*([\d,]+(?:\.\d+)?)/);
    const effect = rest.match(/(?:^|\s)(Ingreso|Egreso|Pago|N[óo]mina|Traslado)(?=\s|$)/i);
    const issued_on = m && toDate(m[5]);
    if (!m || !total || !effect || !issued_on) { bad++; continue; }
    invoices.push({
      uuid: chunk.slice(0, 36).toLowerCase(), issuer_rfc: m[1], issuer_name: m[2].replace(/\s+/g, ' '), receiver_rfc: m[3], issued_on,
      total: toAmount(total[1]), effect: toEffect(effect[1])!, active: !/(?:^|\s)Cancelado(?=\s|$)/.test(rest),
    });
  }
  return { invoices, bad };
}

const unescapeXml = (s: string) =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** XML de una factura o recibo de nómina (CFDI 3.3 y 4.0). */
export function parseCfdi(xml: string): ParsedInvoice | null {
  const tags = (name: string) => xml.match(new RegExp(`<(?:[\\w-]+:)?${name}(?=[\\s/>])[^>]*>`, 'g')) ?? [];
  const attr = (tag: string | undefined, name: string) => {
    const m = tag?.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
    return m ? unescapeXml(m[1] ?? m[2]) : '';
  };
  const sum = (tag: string, name: string) => round2(tags(tag).reduce((s, t) => s + toAmount(attr(t, name)), 0));
  const root = tags('Comprobante')[0];
  const uuid = attr(tags('TimbreFiscalDigital')[0], 'UUID').match(UUID)?.[0].toLowerCase();
  const effect = toEffect(attr(root, 'TipoDeComprobante'));
  const nomina = tags('Nomina')[0];
  const issued_on = toDate((nomina && attr(nomina, 'FechaPago')) || attr(root, 'Fecha'));
  if (!root || !uuid || !effect || !issued_on) return null;
  return {
    uuid, effect, issued_on, total: toAmount(attr(root, 'Total')),
    issuer_rfc: attr(tags('Emisor')[0], 'Rfc').toUpperCase(), issuer_name: attr(tags('Emisor')[0], 'Nombre'),
    receiver_rfc: attr(tags('Receptor')[0], 'Rfc').toUpperCase(), payment_form: attr(root, 'FormaPago') || null,
    ...(effect === 'N' && nomina
      ? { taxable: sum('Percepciones', 'TotalGravado'), exempt: sum('Percepciones', 'TotalExento'), withheld: sum('Deducciones', 'TotalImpuestosRetenidos') }
      : {}),
  };
}

export function parseText(text: string): { invoices: ParsedInvoice[]; bad: number } {
  const t = text.replace(/^\ufeff/, '');
  if (/<(?:\w+:)?Comprobante[\s>]/.test(t)) {
    const one = parseCfdi(t);
    return one ? { invoices: [one], bad: 0 } : { invoices: [], bad: 1 };
  }
  for (const sep of ['\t', '~', ',', ';', '|']) {
    if (!t.includes(sep)) continue;
    const r = fromTable(splitTable(t, sep));
    if (r?.invoices.length) return r;
  }
  return fromLoose(t);
}

const text = (b: Uint8Array) => {
  const s = strFromU8(b);
  return s.includes('\ufffd') ? strFromU8(b, true) : s; // Excel en español guarda CSV en latin1
};

/** Excel: se convierte cada hoja a texto con tabuladores. */
function sheetsToText(files: Record<string, Uint8Array>): string[] {
  const cellText = (s: string) => unescapeXml((s.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) ?? []).map((x) => x.replace(/<[^>]+>/g, '')).join(''));
  const shared = files['xl/sharedStrings.xml'] ? (text(files['xl/sharedStrings.xml']).match(/<si>[\s\S]*?<\/si>/g) ?? []).map(cellText) : [];
  return Object.keys(files).filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort().map((n) =>
    (text(files[n]).match(/<row[\s>][\s\S]*?<\/row>/g) ?? []).map((row) => {
      const out: string[] = [];
      for (const m of row.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const letters = m[1].match(/r="([A-Z]+)\d+"/)?.[1];
        const col = letters ? [...letters].reduce((k, ch) => k * 26 + ch.charCodeAt(0) - 64, 0) - 1 : out.length;
        const type = m[1].match(/t="(\w+)"/)?.[1];
        const value = m[2]?.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '';
        const v = type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? cellText(m[2] ?? '') : unescapeXml(value);
        while (out.length < col) out.push('');
        out[col] = v.replace(/[\t\n\r"]/g, ' ');
      }
      return out.join('\t');
    }).join('\n'),
  );
}

const MAX_UNZIPPED = 80 * 1024 * 1024;

/** Lee un archivo: XML, ZIP de XML, Excel, CSV o el TXT de metadatos del SAT. */
export function parseFile(bytes: Uint8Array): { invoices: ParsedInvoice[]; bad: number } {
  const starts = (...v: number[]) => v.every((x, i) => bytes[i] === x);
  if (starts(0x25, 0x50, 0x44, 0x46)) throw new Error('El PDF no trae los datos completos. Sube el XML, el ZIP o la tabla en Excel o CSV.');
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) throw new Error('Es un Excel antiguo (.xls). Guárdalo como .xlsx o CSV, o copia y pega la tabla.');
  if (starts(0xff, 0xd8, 0xff) || starts(0x89, 0x50, 0x4e, 0x47)) throw new Error('Las imágenes no se pueden leer aquí. Copia y pega la tabla, o sube el XML o Excel.');
  let texts: string[];
  if (starts(0x50, 0x4b)) {
    let size = 0;
    const files = unzipSync(bytes, {
      filter: (f) => {
        const wanted = /\.(xml|txt|csv|tsv)$/i.test(f.name) && !f.name.startsWith('__MACOSX');
        if (wanted && (size += f.originalSize) > MAX_UNZIPPED) throw new Error('El archivo es demasiado grande. Súbelo por partes.');
        return wanted;
      },
    });
    texts = files['xl/workbook.xml'] ? sheetsToText(files) : Object.values(files).map(text);
  } else texts = [text(bytes)];
  const all = texts.map(parseText);
  return { invoices: all.flatMap((x) => x.invoices), bad: all.reduce((n, x) => n + x.bad, 0) };
}

/** Quita repetidas y deja solo las facturas de una persona (la que más aparece como receptora, o la ya guardada). */
export function ownInvoices(list: ParsedInvoice[], knownRfc: string | null) {
  const merged = new Map<string, ParsedInvoice>();
  for (const x of list) merged.set(x.uuid, { ...merged.get(x.uuid), ...x });
  const all = [...merged.values()];
  const count = new Map<string, number>();
  for (const x of all) count.set(x.receiver_rfc, (count.get(x.receiver_rfc) ?? 0) + (x.effect === 'N' ? 1000 : 1));
  const rfc = knownRfc ?? [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const invoices = all.filter((x) => x.receiver_rfc === rfc);
  return { rfc, invoices, others: all.length - invoices.length };
}

// ---------------------------------------------------------------------------
// Tarifas. Fuente: Anexo 8 de la RMF (tarifa anual, art. 152 LISR) e INEGI (UMA e INPC a diciembre)
// ---------------------------------------------------------------------------
export type Bracket = [lower: number, fixed: number, pct: number];
const T2021: Bracket[] = [
  [0.01, 0, 1.92], [7735.01, 148.51, 6.4], [65651.08, 3855.14, 10.88], [115375.91, 9265.2, 16], [134119.42, 12264.16, 17.92], [160577.66, 17005.47, 21.36],
  [323862.01, 51883.01, 23.52], [510451.01, 95768.74, 30], [974535.04, 234993.95, 32], [1299380.05, 338944.34, 34], [3898140.13, 1222522.76, 35],
];
const T2023: Bracket[] = [
  [0.01, 0, 1.92], [8952.5, 171.88, 6.4], [75984.56, 4461.94, 10.88], [133536.08, 10723.55, 16], [155229.81, 14194.54, 17.92], [185852.58, 19682.13, 21.36],
  [374837.89, 60049.4, 23.52], [590796, 110842.74, 30], [1127926.85, 271981.99, 32], [1503902.47, 392294.17, 34], [4511707.38, 1414947.85, 35],
];
const T2026: Bracket[] = [
  [0.01, 0, 1.92], [10135.12, 194.59, 6.4], [86022.12, 5051.37, 10.88], [151176.2, 12140.13, 16], [175735.67, 16069.64, 17.92], [210403.7, 22282.14, 21.36],
  [424353.98, 67981.92, 23.52], [668840.15, 125485.07, 30], [1276925.99, 307910.81, 32], [1702567.98, 444116.23, 34], [5107703.93, 1601862.46, 35],
];
export const TARIFFS: Record<number, Bracket[]> = { 2021: T2021, 2022: T2021, 2023: T2023, 2024: T2023, 2025: T2023, 2026: T2026 };
export const UMA_YEAR: Record<number, number> = { 2021: 32693.4, 2022: 35101.08, 2023: 37844.4, 2024: 39606.36, 2025: 41273.52, 2026: 42794.64 };
export const INFLATION: Record<number, number> = { 2021: 7.36, 2022: 7.82, 2023: 4.66, 2024: 4.21, 2025: 3.69 };

export function incomeTax(base: number, tariff: Bracket[]) {
  const row = [...tariff].reverse().find(([lower]) => base >= lower) ?? tariff[0];
  const excess = round2(Math.max(0, base - row[0]));
  const marginal = round2((excess * row[2]) / 100);
  return { lower: row[0], fixed: row[1], pct: row[2], excess, marginal, tax: base <= 0 ? 0 : round2(marginal + row[1]) };
}

/** Interés real aproximado: lo pagado menos lo que la inflación le quitó de valor a la deuda. */
export const realInterest = (paid: number, avgBalance: number, inflation: number) => round2(Math.max(0, paid - (avgBalance * inflation) / 100));

// ---------------------------------------------------------------------------
// Resumen por año
// ---------------------------------------------------------------------------
export interface IssuerTotal {
  rfc: string;
  name: string;
  amount: number;
  invoices: SatInvoice[];
}

const signed = (x: SatInvoice) => (x.effect === 'P' || x.effect === 'T' ? 0 : x.effect === 'E' ? -x.total : x.total);

/** Efectivo no es deducible; la forma de pago solo se sabe con el XML. */
export const isCash = (x: SatInvoice) => x.payment_form === '01';

const MEDICAL = /hospital|clinic|laborator|salud|medic|dent|optic|psicol|nutri|sanator|ortoped|diagnost/;
/** Emisores por los que vale la pena preguntar: suenan a salud, o son personas físicas (un consultorio). Farmacias no: no son deducibles. */
export function maybeMedical(rfc: string, name: string) {
  const n = plain(name);
  return !/farmac|benavides|guadalajara/.test(n) && (rfc.length === 13 || MEDICAL.test(n));
}

// ---------------------------------------------------------------------------
// Cálculo provisional: la lista del SAT solo trae lo depositado, no el sueldo antes de descuentos
// ---------------------------------------------------------------------------
interface Payroll {
  income: number;
  exempt: number;
  withheld: number;
}
/** Un año con datos reales que sirve de referencia para estimar otro. */
export interface Reference extends Payroll {
  year: number;
  net: number;
  paid: number;
  mortgage: number;
}

const dayNumber = (iso: string) => Date.parse(iso + 'T12:00:00Z') / 86400000;
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

/** Parte del año con sueldo: las semanas sin nómina (incapacidad, cambio de trabajo) no cuentan. */
export function paidShare(payroll: SatInvoice[]) {
  const days = [...new Set(payroll.map((x) => dayNumber(x.issued_on)))].sort((a, b) => a - b);
  if (days.length < 3) return null;
  const every = median(days.slice(1).map((d, i) => d - days[i]));
  let periods = 0;
  let last = -Infinity;
  // Dos recibos casi el mismo día (sueldo y aguinaldo) son un solo periodo
  for (const d of days) if (d - last > every / 2) { periods++; last = d; }
  return { every, share: Math.min(1, (periods * every) / 365), last: days[days.length - 1] };
}

/** ISR que retiene el patrón: el de la tarifa anual, en proporción a la parte del año trabajada. */
const withheldFor = (taxable: number, share: number, year: number) => incomeTax(taxable / share, TARIFFS[year]).tax * share;

/** Del neto al ingreso bruto, suponiendo los mismos descuentos y la misma parte exenta que en el año de referencia. */
export function estimateFromReference(year: number, net: number, share: number, ref: Reference): Payroll | null {
  if (!TARIFFS[year] || !TARIFFS[ref.year] || ref.net <= 0 || ref.income <= 0 || ref.paid <= 0) return null;
  const others = (ref.income - ref.withheld - ref.net) / ref.income; // IMSS, ahorro, préstamos…
  const free = ref.exempt / ref.income;
  const usual = withheldFor(ref.income - ref.exempt, ref.paid, ref.year);
  if (others < 0 || others > 0.6 || usual <= 0) return null;
  const factor = ref.withheld / usual;
  const withheld = (g: number) => factor * withheldFor(g * (1 - free), share, year);
  let low = net;
  let high = net * 5;
  for (let i = 0; i < 60; i++) {
    const g = (low + high) / 2;
    if (g * (1 - others) - withheld(g) < net) low = g;
    else high = g;
  }
  return { income: round2(low), exempt: round2(low * free), withheld: round2(withheld(low)) };
}

export function summarizeYear(year: number, all: SatInvoice[], medical: Map<string, boolean>, saved: SatYear | undefined, ref?: Reference, today = '') {
  const list = all.filter((x) => x.issued_on.startsWith(String(year)));
  const active = list.filter((x) => x.active);
  const cancelled = list.filter((x) => !x.active);

  const issuers = new Map<string, IssuerTotal>();
  for (const x of active) {
    const e = issuers.get(x.issuer_rfc) ?? { rfc: x.issuer_rfc, name: x.issuer_name, amount: 0, invoices: [] };
    e.amount = round2(e.amount + signed(x));
    e.invoices.push(x);
    issuers.set(x.issuer_rfc, e);
  }
  const byIssuer = [...issuers.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  const byEffect = (Object.keys(EFFECTS) as Effect[])
    .map((effect) => ({ effect, count: active.filter((x) => x.effect === effect).length, total: round2(active.filter((x) => x.effect === effect).reduce((s, x) => s + x.total, 0)) }))
    .filter((x) => x.count);

  const purchases = active.filter((x) => x.effect === 'I' || x.effect === 'E');
  const counted = purchases.filter((x) => medical.get(x.issuer_rfc) && !x.excluded && !isCash(x));
  const medicalTotal = Math.max(0, round2(counted.reduce((s, x) => s + signed(x), 0)));
  const undecided = byIssuer.filter((e) => e.amount > 0 && !medical.has(e.rfc) && maybeMedical(e.rfc, e.name) && e.invoices.some((x) => x.effect === 'I'));

  // Con los XML de toda la nómina del año, los ingresos salen solos
  const payroll = active.filter((x) => x.effect === 'N');
  const detailed = payroll.filter((x) => x.taxable != null);
  const fromXml = payroll.length > 0 && detailed.length === payroll.length;
  const add = (k: 'taxable' | 'exempt' | 'withheld') => round2(detailed.reduce((s, x) => s + Number(x[k] ?? 0), 0));
  const xml = fromXml ? { income: round2(add('taxable') + add('exempt')), exempt: add('exempt'), withheld: add('withheld') } : null;
  const n = (v: number | null | undefined) => (v == null ? null : Number(v));
  const net = round2(payroll.reduce((s, x) => s + x.total, 0));
  const pace = paidShare(payroll);

  // Sin esos datos se estima, y se dice con qué
  let estimate = null;
  let guess: Payroll | null = null;
  if (saved?.income == null && !xml && TARIFFS[year] && pace) {
    // Si el año no ha terminado, se suman los recibos que faltan
    const pending = today.startsWith(String(year)) ? Math.max(0, Math.floor((dayNumber(`${year}-12-31`) - pace.last) / pace.every)) : 0;
    const full = net + pending * median(payroll.map((x) => x.total));
    const share = Math.min(1, pace.share + (pending * pace.every) / 365);
    const known = detailed.reduce((s, x) => s + x.total, 0);
    if (known > 0) {
      const k = full / known;
      guess = { income: round2((add('taxable') + add('exempt')) * k), exempt: round2(add('exempt') * k), withheld: round2(add('withheld') * k) };
    } else if (ref) guess = estimateFromReference(year, full, share, ref);
    if (guess) estimate = { from: known > 0 ? ('xml' as const) : ('year' as const), refYear: ref?.year ?? null, pending, share, mortgage: saved?.mortgage_real == null && !!ref?.mortgage, margin: null as number | null };
  }
  const income = n(saved?.income) ?? xml?.income ?? guess?.income ?? null;
  const exempt = n(saved?.exempt) ?? xml?.exempt ?? guess?.exempt ?? 0;
  const withheld = n(saved?.withheld) ?? xml?.withheld ?? guess?.withheld ?? null;

  const mortgage = n(saved?.mortgage_real) ?? (estimate ? ref?.mortgage ?? 0 : 0);
  const mortgagePaid = n(saved?.mortgage_paid) ?? 0;
  const other = n(saved?.other_capped) ?? 0;
  const uncapped = n(saved?.uncapped) ?? 0;
  const claimed = round2(medicalTotal + mortgage + other);

  const tariff = TARIFFS[year];
  let result = null;
  if (income !== null && income > 0 && withheld !== null && tariff) {
    const taxableIncome = round2(Math.max(0, income - exempt));
    const cap = round2(Math.min(5 * UMA_YEAR[year], income * 0.15));
    const deductions = round2(Math.min(claimed, cap) + uncapped);
    const base = round2(Math.max(0, taxableIncome - deductions));
    const t = incomeTax(base, tariff);
    result = {
      ...t, taxableIncome, cap, deductions, base, balance: round2(t.tax - withheld),
      room: round2(Math.max(0, cap - claimed)), lost: round2(Math.max(0, claimed - cap)),
      saved: round2(incomeTax(taxableIncome, tariff).tax - t.tax),
    };
  }
  return {
    year, byIssuer, byEffect, cancelled, undecided, medicalTotal, mortgage, mortgagePaid, other, uncapped, claimed, income, exempt, withheld, result,
    source: saved?.income != null ? ('manual' as const) : xml ? ('xml' as const) : estimate ? ('estimate' as const) : null,
    estimate, paid: pace?.share ?? null,
    payrollMissingXml: payroll.length - detailed.length,
    payrollNet: net,
  };
}
export type YearSummary = ReturnType<typeof summarizeYear>;

/** Todos los años, del más nuevo al más viejo. Los que no tienen sueldo capturado se estiman con el anterior que sí. */
export function summarizeAll(invoices: SatInvoice[], medical: Map<string, boolean>, years: SatYear[], today: string): YearSummary[] {
  const list = [...new Set([...invoices.map((x) => Number(x.issued_on.slice(0, 4))), ...years.map((y) => y.year)])].sort((a, b) => a - b);
  const out: YearSummary[] = [];
  const misses: number[] = [];
  let ref: Reference | undefined;
  for (const year of list) {
    const saved = years.find((y) => y.year === year);
    const s = summarizeYear(year, invoices, medical, saved, ref, today);
    if (s.estimate?.from === 'year' && misses.length) s.estimate.margin = Math.max(...misses);
    else if ((s.source === 'manual' || s.source === 'xml') && s.result) {
      // ¿Cuánto habría fallado la estimación en un año que ya se conoce? Ese es el margen que se muestra
      if (ref && s.paid) {
        const g = estimateFromReference(year, s.payrollNet, s.paid, ref);
        if (g) {
          const known = { ...saved, year, mortgage_real: s.mortgage, ...g } as SatYear;
          const test = summarizeYear(year, invoices, medical, known).result;
          if (test) misses.push(Math.abs(test.balance - s.result.balance));
        }
      }
      if (s.payrollNet > 0 && s.paid) ref = { year, net: s.payrollNet, paid: s.paid, income: s.income!, exempt: s.exempt, withheld: s.withheld!, mortgage: s.mortgage };
    }
    out.push(s);
  }
  return out.reverse();
}

/** Renglones del resumen anual, en el mismo orden que la hoja de cálculo. */
export const SUMMARY_ROWS: { label: string; strong?: boolean; get: (s: YearSummary) => number | null }[] = [
  { label: 'Ingreso anual', get: (s) => s.income },
  { label: 'Ingreso exento', get: (s) => (s.income === null ? null : s.exempt) },
  { label: 'Acumulable', get: (s) => s.result?.taxableIncome ?? null },
  { label: 'Deducciones médicas', get: (s) => s.medicalTotal },
  { label: 'Interés real de hipoteca', get: (s) => s.mortgage },
  { label: 'Interés pagado de hipoteca', get: (s) => s.mortgagePaid },
  { label: 'Deducciones que sí cuentan', get: (s) => s.result?.deductions ?? null },
  { label: 'Base gravable', strong: true, get: (s) => s.result?.base ?? null },
  { label: 'Límite inferior', get: (s) => s.result?.lower ?? null },
  { label: 'Excedente', get: (s) => s.result?.excess ?? null },
  { label: 'Impuesto marginal', get: (s) => s.result?.marginal ?? null },
  { label: 'Cuota fija', get: (s) => s.result?.fixed ?? null },
  { label: 'ISR causado', strong: true, get: (s) => s.result?.tax ?? null },
  { label: 'ISR retenido', get: (s) => s.withheld },
  { label: 'ISR a cargo (− a favor)', strong: true, get: (s) => s.result?.balance ?? null },
];

const csvCell = (v: string | number | null) => {
  if (v === null) return '';
  if (typeof v === 'number') return String(v);
  const safe = /^[=+\-@]/.test(v) ? `'${v}` : v; // que Excel no lo tome como fórmula
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function summaryCsv(years: YearSummary[]) {
  const asc = [...years].sort((a, b) => a.year - b.year);
  const lines: (string | number | null)[][] = [['Resumen anual', ...asc.map((s) => (s.estimate ? `${s.year} (estimado)` : s.year))], ...SUMMARY_ROWS.map((r) => [r.label, ...asc.map(r.get)])];
  for (const s of asc) {
    lines.push([], [`Facturas ${s.year}`, 'RFC', 'Monto'], ...s.byIssuer.map((e) => [e.name, e.rfc, e.amount]));
    lines.push(...s.byEffect.map((e) => [`Total ${EFFECTS[e.effect]}`, `${e.count} facturas`, e.total]));
  }
  return lines.map((l) => l.map(csvCell).join(',')).join('\n');
}
