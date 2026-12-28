import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { addDays } from './dates';
import { findDuplicates, rowIds, type ExistingTxn, type StatementRow } from './statementsCore';
import { invokeFunction, supabase, unwrap } from './supabase';
import { compressImage, pickImages } from './upload';

export type StatementResult = {
  institution: string | null;
  last4: string | null;
  account_kind: 'credit' | 'debit' | 'other';
  period_start: string | null;
  period_end: string | null;
  rows: StatementRow[];
  dropped: number;
  reconciliation: { charges_diff: number | null; credits_diff: number | null; ok: boolean } | null;
};

export type PickedFile = { name: string; base64: string };

/** Los APK viejos no traen el selector de archivos; ahí solo se pueden usar capturas de pantalla. */
export const canPickFiles = Platform.OS === 'web' || requireOptionalNativeModule('ExpoDocumentPicker') !== null;

function toBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const step = 0x8000 - (0x8000 % 3); // múltiplo de 3 para que cada tramo se pueda concatenar
  let out = '';
  for (let i = 0; i < bytes.length; i += step) out += btoa(String.fromCharCode(...bytes.subarray(i, i + step)));
  return out;
}

async function readBase64(uri: string) {
  return toBase64(await (await fetch(uri)).arrayBuffer());
}

export async function pickStatementFiles(multiple = true): Promise<PickedFile[]> {
  const DocumentPicker = await import('expo-document-picker');
  // Algunos bancos y gestores reportan el CSV con tipos distintos, por eso no se filtra: el servidor revisa el contenido.
  const res = await DocumentPicker.getDocumentAsync({ multiple, copyToCacheDirectory: true, base64: false });
  if (res.canceled) return [];
  const out: PickedFile[] = [];
  for (const a of res.assets) {
    if ((a.size ?? 0) > 6 * 1024 * 1024) throw new Error(`${a.name} pesa más de 6 MB`);
    out.push({ name: a.name, base64: a.file ? toBase64(await a.file.arrayBuffer()) : await readBase64(a.uri) });
  }
  return out;
}

export async function pickStatementImages(): Promise<PickedFile[]> {
  const images = await pickImages('library');
  const out: PickedFile[] = [];
  for (const [i, img] of images.entries()) {
    const c = await compressImage(img.uri);
    out.push({ name: `Captura ${i + 1}`, base64: await readBase64(c.uri) });
  }
  return out;
}

export async function parseStatement(groupId: string, file: PickedFile, precise = false) {
  return invokeFunction<StatementResult>('fin-import', { group_id: groupId, file_base64: file.base64, precise });
}

/** Busca en la app los movimientos del mismo periodo para no meterlos dos veces. */
export async function existingDuplicates(groupId: string, rows: StatementRow[]) {
  if (!rows.length) return new Set<number>();
  const dates = rows.map((r) => r.date).sort();
  const existing: ExistingTxn[] = [];
  for (let from = 0; ; from += 1000) {
    const page = unwrap(
      await supabase
        .from('transactions')
        .select('occurred_on, amount, kind, bank_txn_id')
        .eq('group_id', groupId)
        .gte('occurred_on', addDays(dates[0], -3))
        .lte('occurred_on', addDays(dates[dates.length - 1], 3))
        .order('id')
        .range(from, from + 999),
    ) as ExistingTxn[];
    existing.push(...page);
    if (page.length < 1000) break;
  }
  return findDuplicates(rows, existing);
}

/** Guarda los renglones elegidos. Devuelve cuántos eran nuevos (los repetidos se ignoran en la base de datos). */
export async function saveStatement(p: {
  groupId: string;
  userId: string;
  methodId: string | null;
  rows: StatementRow[];
  excluded: Set<number>;
}) {
  const ids = rowIds(p.rows, p.methodId);
  const payload = p.rows
    .map((r, i) => ({
      group_id: p.groupId,
      user_id: p.userId,
      kind: r.kind,
      amount: r.amount,
      category_id: r.category_id,
      payment_method_id: p.methodId,
      description: r.description,
      notes: r.raw || null,
      occurred_on: r.date,
      bank_txn_id: ids[i],
      needs_review: r.kind !== 'transfer' && !r.category_id,
    }))
    .filter((_, i) => !p.excluded.has(i));
  let inserted = 0;
  for (let i = 0; i < payload.length; i += 200) {
    const saved = unwrap(
      await supabase
        .from('transactions')
        .upsert(payload.slice(i, i + 200), { onConflict: 'group_id,bank_txn_id', ignoreDuplicates: true })
        .select('id'),
    ) as { id: string }[];
    inserted += saved.length;
  }
  return inserted;
}
