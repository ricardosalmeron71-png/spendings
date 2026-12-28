/** Utilidades para leer archivos subidos por la persona y validar lo que devuelve el modelo. */

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function validDate(s: unknown): string | null {
  if (typeof s !== 'string' || !ISO.test(s)) return null;
  const d = new Date(s + 'T12:00:00Z');
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Oculta cualquier número largo (tarjeta, cuenta, CLABE) por si el modelo lo copió. */
export function maskNumbers(s: string) {
  return s.replace(/\d(?:[ -]?\d){9,}/g, (m) => '••' + m.replace(/\D/g, '').slice(-4));
}

/** Lee texto en UTF-8 o, si no es válido, en la codificación típica de Excel en español. */
export function decodeText(bytes: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export type FileKind = 'pdf' | 'jpeg' | 'png' | 'webp' | 'text' | 'xlsx' | 'xls' | 'unknown';

/** Identifica el archivo por su contenido, no por su nombre. */
export function sniff(b: Uint8Array): FileKind {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return 'pdf';
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp';
  if (at(0, 0x50, 0x4b, 0x03, 0x04)) return 'xlsx';
  if (at(0, 0xd0, 0xcf, 0x11, 0xe0)) return 'xls';
  return b.length > 0 && !b.subarray(0, 2000).includes(0) ? 'text' : 'unknown';
}

/** Un PDF cifrado declara /Encrypt en su índice (al final del archivo, casi siempre). */
export function looksEncrypted(b: Uint8Array) {
  const s = new TextDecoder('latin1').decode(b.subarray(Math.max(0, b.length - 4096)));
  return s.includes('/Encrypt');
}
