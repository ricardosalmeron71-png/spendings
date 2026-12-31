import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { HistoryAnalysis } from '@/components/HistoryAnalysis';
import { MemberPicker, MethodPicker } from '@/components/Pickers';
import { UncategorizedCard } from '@/components/UncategorizedCard';
import { Button, Card, Divider, IconCircle, Screen, SectionHeader, T } from '@/components/ui';
import { useCategories, useLoans, useMembers, usePaymentMethods } from '@/hooks/queries';
import { prettyDate } from '@/lib/dates';
import { money } from '@/lib/format';
import { useGroup } from '@/lib/session';
import {
  canPickFiles, existingDuplicates, parseStatement, pickStatementFiles, pickStatementImages, saveStatement,
  type PickedFile, type StatementResult,
} from '@/lib/statements';
import { applyLoans, matchMethod } from '@/lib/statementsCore';
import { spacing, useColors } from '@/lib/theme';
import type { PaymentMethod } from '@/lib/types';

type Item = {
  id: number;
  file: PickedFile;
  status: 'reading' | 'ready' | 'error' | 'saved';
  error?: string;
  result?: StatementResult;
  methodId: string | null;
  duplicates: Set<number>;
  excluded: Set<number>;
  open: boolean;
  precise: boolean;
};

export default function ImportStatements() {
  const c = useColors();
  const qc = useQueryClient();
  const { group, groupId, userId } = useGroup();
  const categories = useCategories().data ?? [];
  const methods = usePaymentMethods().data ?? [];
  const members = useMembers().data ?? [];
  const loans = useLoans().data ?? [];
  const catName = new Map(categories.map((x) => [x.id, x.name]));

  const [items, setItems] = useState<Item[]>([]);
  const [who, setWho] = useState(userId);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState<number | null>(null);
  const nextId = useRef(1);

  const patch = (id: number, p: Partial<Item>) => setItems((all) => all.map((x) => (x.id === id ? { ...x, ...p } : x)));

  async function read(item: Item, precise: boolean) {
    patch(item.id, { status: 'reading', error: undefined, precise });
    try {
      const parsed = await parseStatement(groupId, item.file, precise);
      const result = { ...parsed, rows: applyLoans(parsed.rows, loans, categories) };
      const duplicates = await existingDuplicates(groupId, result.rows);
      patch(item.id, {
        status: 'ready',
        result,
        duplicates,
        excluded: new Set(duplicates),
        methodId: item.methodId ?? matchMethod(methods, result.last4, result.institution),
      });
    } catch (e) {
      patch(item.id, { status: 'error', error: (e as Error).message });
    }
  }

  async function add(pick: () => Promise<PickedFile[]>) {
    let files: PickedFile[];
    try {
      files = await pick();
    } catch (e) {
      return Alert.alert('No se pudo abrir', (e as Error).message);
    }
    if (!files.length) return;
    const added: Item[] = files.map((file) => ({
      id: nextId.current++, file, status: 'reading', methodId: null, duplicates: new Set(), excluded: new Set(), open: false, precise: false,
    }));
    setSavedCount(null);
    setItems((all) => [...all.filter((x) => x.status !== 'saved'), ...added]);
    setReading(true);
    // De uno en uno: así un archivo con problemas no detiene a los demás
    for (const item of added) await read(item, false);
    setReading(false);
  }

  async function retry(item: Item, precise: boolean) {
    setReading(true);
    await read(item, precise);
    setReading(false);
  }

  const ready = items.filter((x) => x.status === 'ready');
  const selected = ready.reduce((n, x) => n + x.result!.rows.length - x.excluded.size, 0);

  async function importAll() {
    setSaving(true);
    let total = 0;
    try {
      for (const x of ready) {
        total += await saveStatement({ groupId, userId: who, methodId: x.methodId, rows: x.result!.rows, excluded: x.excluded });
        patch(x.id, { status: 'saved', open: false });
      }
      setSavedCount(total);
    } catch (e) {
      Alert.alert('No se pudo guardar todo', `${(e as Error).message}\n\nPuedes volver a tocar Importar: lo que ya entró no se repite.`);
    } finally {
      setSaving(false);
      qc.invalidateQueries({ queryKey: ['transactions', groupId] });
      qc.invalidateQueries({ queryKey: ['weekly', groupId] });
    }
  }

  return (
    <Screen edges={[]}>
      <Card>
        <T style={{ fontWeight: '700' }}>Sube tus estados de cuenta</T>
        <T variant="small" style={{ marginTop: 6, marginBottom: spacing.md }}>
          Descárgalos de la app o la página de tu banco. Puedes elegir varios a la vez, de distintos meses y tarjetas. Antes de guardar vas a ver todo lo que se encontró.
        </T>
        {canPickFiles ? (
          <Button title="Elegir PDF o CSV" icon="document-text" onPress={() => add(pickStatementFiles)} disabled={reading || saving} />
        ) : (
          <T variant="small" color={c.warning}>
            Para subir PDF instala la versión nueva de la app o entra desde la página web. Aquí puedes usar capturas de pantalla.
          </T>
        )}
        <Button title="Usar capturas de pantalla" icon="images" variant="secondary" style={{ marginTop: spacing.sm }} onPress={() => add(pickStatementImages)} disabled={reading || saving} />
        <T variant="small" style={{ marginTop: spacing.md }}>
          🔒 El archivo se lee con Claude (Anthropic) y la app no lo guarda: solo guarda los movimientos que confirmes.
        </T>
        {members.length > 1 && (
          <T variant="small" color={c.warning} style={{ marginTop: spacing.sm }}>
            👀 Las {members.length} personas de {group.name} podrán ver estos movimientos.
          </T>
        )}
      </Card>

      <Card onPress={() => router.push('/loans/edit')} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <IconCircle icon="trending-down" color={c.expense} size={38} />
        <View style={{ flex: 1 }}>
          <T style={{ fontWeight: '700' }}>¿Es de tu hipoteca o de tu auto?</T>
          <T variant="small">Súbelo aquí para ver la tabla de amortización y un plan para pagar antes.</T>
        </View>
        <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
      </Card>

      <Card onPress={() => router.push('/sat')} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <IconCircle icon="receipt" color={c.income} size={38} />
        <View style={{ flex: 1 }}>
          <T style={{ fontWeight: '700' }}>¿Son facturas del SAT?</T>
          <T variant="small">Agrégalas aquí para calcular tu ISR y tu devolución.</T>
        </View>
        <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
      </Card>

      {savedCount !== null && (
        <>
          <Card style={{ borderColor: c.income, borderWidth: 1 }}>
            <T variant="h3">✅ {savedCount} movimientos nuevos</T>
            <T variant="small" style={{ marginVertical: spacing.sm }}>
              {savedCount === 0 ? 'Todo lo que subiste ya estaba en la app.' : 'Tus métricas ya los incluyen.'}
            </T>
            <Button title="Ver mis métricas" icon="stats-chart" small onPress={() => router.push('/metrics?range=12m')} />
          </Card>
          <UncategorizedCard />
          <HistoryAnalysis />
        </>
      )}

      {ready.length > 0 && members.length > 1 && (
        <>
          <T variant="label" style={{ marginBottom: 6 }}>¿De quién son estos movimientos?</T>
          <Card>
            <MemberPicker members={members} value={who} onChange={setWho} />
          </Card>
        </>
      )}

      {items.length > 0 && <SectionHeader title="Archivos" />}
      {items.map((x) => (
        <Card key={x.id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            {x.status === 'reading' ? (
              <ActivityIndicator color={c.primary} style={{ width: 38 }} />
            ) : (
              <IconCircle
                icon={x.status === 'error' ? 'alert-circle' : x.status === 'saved' ? 'checkmark-circle' : 'document-text'}
                color={x.status === 'error' ? c.expense : x.status === 'saved' ? c.income : c.primary}
                size={38}
              />
            )}
            <View style={{ flex: 1 }}>
              <T style={{ fontWeight: '700' }} numberOfLines={1}>{x.file.name}</T>
              <T variant="small" color={x.status === 'error' ? c.expense : undefined}>
                {x.status === 'reading'
                  ? 'Leyendo… puede tardar un par de minutos'
                  : x.status === 'error'
                    ? x.error
                    : x.status === 'saved'
                      ? 'Guardado'
                      : [x.result!.institution, x.result!.last4 ? `••${x.result!.last4}` : null, `${x.result!.rows.length} movimientos`].filter(Boolean).join(' · ')}
              </T>
            </View>
            {x.status !== 'reading' && x.status !== 'saved' && (
              <Pressable hitSlop={10} onPress={() => setItems((all) => all.filter((y) => y.id !== x.id))} accessibilityLabel={`Quitar ${x.file.name}`}>
                <Ionicons name="close" size={20} color={c.textMuted} />
              </Pressable>
            )}
          </View>
          {x.status === 'error' && <Button title="Intentar de nuevo" small variant="secondary" style={{ marginTop: spacing.md }} onPress={() => retry(x, x.precise)} disabled={reading} />}
          {x.status === 'ready' && (
            <Review
              item={x}
              methods={methods}
              catName={catName}
              busy={reading || saving}
              onPatch={(p) => patch(x.id, p)}
              onPrecise={() => retry(x, true)}
            />
          )}
        </Card>
      ))}

      {selected > 0 && (
        <Button title={`Importar ${selected} movimientos`} icon="checkmark" variant="success" onPress={importAll} loading={saving} disabled={reading} />
      )}
    </Screen>
  );
}

const KIND_LABEL = { expense: 'Gasto', income: 'Ingreso', transfer: 'Traspaso' } as const;

/** Lo que se encontró en un archivo: cuadre contra el banco, cuenta, y lista para quitar renglones. */
function Review({
  item,
  methods,
  catName,
  busy,
  onPatch,
  onPrecise,
}: {
  item: Item;
  methods: PaymentMethod[];
  catName: Map<string, string>;
  busy: boolean;
  onPatch: (p: Partial<Item>) => void;
  onPrecise: () => void;
}) {
  const c = useColors();
  const r = item.result!;
  const kept = r.rows.filter((_, i) => !item.excluded.has(i));
  const total = (kind: 'expense' | 'income' | 'transfer') => kept.filter((x) => x.kind === kind).reduce((s, x) => s + x.amount, 0);
  const rec = r.reconciliation;
  const off = rec && !rec.ok;

  function toggle(i: number) {
    const excluded = new Set(item.excluded);
    if (excluded.has(i)) excluded.delete(i);
    else excluded.add(i);
    onPatch({ excluded });
  }

  return (
    <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
      {r.period_start && r.period_end && (
        <T variant="small">Periodo: {r.period_start} a {r.period_end}</T>
      )}
      <T variant="small">
        Gastos {money(total('expense'))} · Ingresos {money(total('income'))}
        {total('transfer') > 0 ? ` · Traspasos ${money(total('transfer'))} (no cuentan como gasto)` : ''}
      </T>
      <T variant="small" color={rec ? (rec.ok ? c.income : c.warning) : undefined}>
        {!rec
          ? 'Este archivo no trae totales con qué comparar. Revisa la lista antes de importar.'
          : rec.ok
            ? '✅ Cuadra con los totales del banco'
            : `⚠️ No cuadra con el banco:${rec.charges_diff ? ` cargos ${money(rec.charges_diff)}` : ''}${rec.credits_diff ? ` abonos ${money(rec.credits_diff)}` : ''} de diferencia. Puede faltar o sobrar algo.`}
      </T>
      {r.dropped > 0 && <T variant="small" color={c.warning}>{r.dropped} renglones no se pudieron leer y se dejaron fuera.</T>}
      {item.duplicates.size > 0 && (
        <T variant="small" color={c.info}>{item.duplicates.size} ya estaban en la app y quedaron sin marcar.</T>
      )}
      {(off || r.dropped > 0) && !item.precise && (
        <Button title="Leer con más precisión" small variant="secondary" onPress={onPrecise} disabled={busy} />
      )}

      <T variant="label" style={{ marginTop: spacing.sm }}>¿De qué tarjeta o cuenta es?</T>
      <MethodPicker methods={methods} value={item.methodId} onChange={(methodId) => onPatch({ methodId })} onAdd={() => router.push('/payment-methods')} />

      <Pressable onPress={() => onPatch({ open: !item.open })} style={{ paddingVertical: spacing.sm }}>
        <T color={c.primary} style={{ fontWeight: '700' }}>{item.open ? 'Ocultar movimientos' : 'Revisar movimientos uno por uno'}</T>
      </Pressable>
      {item.open &&
        r.rows.map((x, i) => {
          const on = !item.excluded.has(i);
          return (
            <View key={i}>
              {i > 0 && <Divider />}
              <Pressable
                onPress={() => toggle(i)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 8, opacity: on ? 1 : 0.45 }}
              >
                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? c.primary : c.textMuted} />
                <View style={{ flex: 1 }}>
                  <T style={{ fontWeight: '600' }} numberOfLines={1}>{x.description}</T>
                  <T variant="small" numberOfLines={1}>
                    {[prettyDate(x.date), KIND_LABEL[x.kind], x.category_id ? catName.get(x.category_id) : null, item.duplicates.has(i) ? 'ya estaba' : null].filter(Boolean).join(' · ')}
                  </T>
                </View>
                <T variant="money" color={x.kind === 'income' ? c.income : x.kind === 'transfer' ? c.textMuted : c.text}>
                  {x.kind === 'income' ? '+' : x.kind === 'transfer' ? '' : '-'}
                  {money(x.amount)}
                </T>
              </Pressable>
            </View>
          );
        })}
    </View>
  );
}
