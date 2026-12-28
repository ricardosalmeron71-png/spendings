import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { CategoryGrid } from '@/components/Pickers';
import { Button, Card, Chip, Divider, EmptyState, Screen, SectionHeader, Sheet, T } from '@/components/ui';
import { useCategories, EMPTY } from '@/hooks/queries';
import { saveCategories, suggestCategories, undoCategories, type Choice, type Saved, type Suggested } from '@/lib/categorize';
import { prettyDate } from '@/lib/dates';
import { money } from '@/lib/format';
import { useGroup } from '@/lib/session';
import { spacing, useColors } from '@/lib/theme';
import type { Category } from '@/lib/types';

type Row = Suggested & { choice: string | 'transfer' | null; on: boolean };

const SECTIONS = [
  { title: 'Listos para aprobar', hint: 'Quita la marca de los que no quieras guardar.', match: (r: Row) => r.source === 'known' || r.source === 'high' },
  { title: 'Revisa estos', hint: 'La IA no está segura. Márcalos si la categoría está bien, o cámbiala.', match: (r: Row) => r.source === 'low' },
  { title: 'Decide tú', hint: 'El nombre no dice en qué se gastó. Los que dejes en blanco siguen sin categoría.', match: (r: Row) => r.source === 'none' },
];

export default function Categorize() {
  const c = useColors();
  const qc = useQueryClient();
  const { groupId } = useGroup();
  const categoriesQ = useCategories();
  const categories = categoriesQ.data ?? EMPTY;

  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Saved>([]);
  const started = useRef(false);

  async function load() {
    setRows(null);
    setError(null);
    try {
      const valid = new Set(categories.filter((x) => !x.archived).map((x) => x.id));
      const found = await suggestCategories(groupId, valid);
      setRows(found.map((g) => ({ ...g, choice: g.suggestion, on: g.source === 'known' || g.source === 'high' })));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // Empieza sola al abrir, una vez que ya se conocen las categorías del grupo
  const loaded = categoriesQ.isSuccess;
  useEffect(() => {
    if (!loaded || started.current) return;
    started.current = true;
    load();
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (key: string, p: Partial<Row>) => setRows((all) => all?.map((r) => (r.key === key ? { ...r, ...p } : r)) ?? null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['transactions', groupId] });

  const chosen = (rows ?? []).filter((r) => r.on && r.choice);
  const count = chosen.reduce((n, r) => n + r.txns.length, 0);
  const savedCount = saved.reduce((n, s) => n + s.ids.length, 0);

  async function save() {
    setSaving(true);
    try {
      await saveCategories(
        chosen.map((r): Choice => ({ group: r, categoryId: r.choice! })),
        (key, part) => {
          if (part) setSaved((all) => [...all, part]);
          setRows((all) => all?.filter((r) => r.key !== key) ?? null);
        },
      );
    } catch (e) {
      Alert.alert('No se pudo guardar todo', `${(e as Error).message}\n\nLo que falta sigue en la lista; vuelve a tocar Guardar.`);
    } finally {
      setSaving(false);
      refresh();
    }
  }

  async function undo() {
    setSaving(true);
    try {
      await undoCategories(saved);
      setSaved([]);
      await refresh();
      await load();
    } catch (e) {
      Alert.alert('No se pudo deshacer', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const current = rows?.find((r) => r.key === picking);

  return (
    <Screen edges={[]}>
      {savedCount > 0 && (
        <Card style={{ borderColor: c.income, borderWidth: 1 }}>
          <T variant="h3">✅ {savedCount} movimientos actualizados</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
            <Button title="Ver métricas" icon="stats-chart" small onPress={() => router.push('/metrics?range=12m')} />
            <Button title="Deshacer" small variant="ghost" onPress={undo} disabled={saving} />
          </View>
        </Card>
      )}

      {error ? (
        <Card>
          <T style={{ fontWeight: '700' }}>No se pudo</T>
          <T variant="small" style={{ marginVertical: spacing.sm }}>{error}</T>
          <Button title="Intentar de nuevo" small onPress={load} />
        </Card>
      ) : !rows ? (
        <Card style={{ alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl }}>
          <ActivityIndicator color={c.primary} />
          <T variant="small" center>Buscando la categoría de cada comercio… puede tardar un minuto</T>
        </Card>
      ) : rows.length === 0 ? (
        <EmptyState icon="checkmark-done" title="Todo tiene categoría" body="No queda nada por clasificar." />
      ) : (
        <T variant="small" style={{ marginBottom: spacing.sm }}>
          Agrupamos tus movimientos por comercio. Nada cambia hasta que toques Guardar.
        </T>
      )}

      {rows && !error && SECTIONS.map((s) => {
        const list = rows.filter(s.match);
        if (!list.length) return null;
        return (
          <View key={s.title}>
            <SectionHeader title={`${s.title} (${list.length})`} />
            <T variant="small" style={{ marginBottom: spacing.sm }}>{s.hint}</T>
            <Card style={{ paddingVertical: 4 }}>
              {list.map((r, i) => (
                <View key={r.key}>
                  {i > 0 && <Divider />}
                  <MerchantRow
                    row={r}
                    category={categories.find((x) => x.id === r.choice)}
                    onToggle={() => (r.choice ? patch(r.key, { on: !r.on }) : setPicking(r.key))}
                    onPick={() => setPicking(r.key)}
                  />
                </View>
              ))}
            </Card>
          </View>
        );
      })}

      {count > 0 && !error && (
        <Button title={`Guardar ${count} movimientos`} icon="checkmark" variant="success" onPress={save} loading={saving} style={{ marginTop: spacing.sm }} />
      )}

      <Sheet visible={!!current} onClose={() => setPicking(null)} title={current?.name}>
        {current && (
          <>
            <CategoryGrid
              categories={categories.filter((x) => x.kind === current.kind && !x.archived)}
              value={current.choice}
              suggested={current.suggestion}
              onChange={(id) => {
                patch(current.key, { choice: id, on: true });
                setPicking(null);
              }}
            />
            <Button
              title="Es traspaso entre mis cuentas"
              icon="swap-horizontal"
              variant="secondary"
              style={{ marginTop: spacing.md }}
              onPress={() => {
                patch(current.key, { choice: 'transfer', on: true });
                setPicking(null);
              }}
            />
            <T variant="small" center style={{ marginTop: 6 }}>Un traspaso no cuenta como gasto ni como ingreso.</T>
          </>
        )}
      </Sheet>
    </Screen>
  );
}

function MerchantRow({ row, category, onToggle, onPick }: { row: Row; category?: Category; onToggle: () => void; onPick: () => void }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const on = row.on && !!row.choice;
  const n = row.txns.length;
  return (
    <View style={{ paddingVertical: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <Pressable onPress={onToggle} hitSlop={10} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={row.name}>
          <Ionicons name={on ? 'checkbox' : 'square-outline'} size={24} color={on ? c.primary : c.textMuted} />
        </Pressable>
        <Pressable style={{ flex: 1 }} onPress={() => setOpen(!open)}>
          <T style={{ fontWeight: '600' }} numberOfLines={1}>{row.name}</T>
          <T variant="small" numberOfLines={1}>
            {n} {n === 1 ? 'movimiento' : 'movimientos'} · {row.kind === 'income' ? '+' : '-'}{money(row.total, false)}
          </T>
          <T variant="small" color={c.primary}>{open ? 'Ocultar' : 'Ver detalle'}</T>
        </Pressable>
        <Chip
          label={row.choice === 'transfer' ? 'Traspaso' : (category?.name ?? 'Elegir')}
          icon={row.choice === 'transfer' ? 'swap-horizontal' : category ? undefined : 'add'}
          color={category?.color}
          selected={on}
          onPress={onPick}
        />
      </View>
      {row.source === 'known' && <T variant="small" style={{ marginLeft: 36 }}>Como lo clasificaste antes</T>}
      {open && row.txns.map((t) => (
        <Pressable key={t.id} onPress={() => router.push(`/transaction/${t.id}`)} style={{ flexDirection: 'row', gap: spacing.sm, marginLeft: 36, paddingVertical: 6 }}>
          <View style={{ flex: 1 }}>
            <T variant="small" style={{ color: c.text }}>{prettyDate(t.occurred_on)} · {t.occurred_on.slice(0, 4)}</T>
            {t.notes ? <T variant="small" numberOfLines={2}>{t.notes}</T> : null}
          </View>
          <T variant="small" style={{ color: c.text, fontWeight: '600' }}>{money(t.amount)}</T>
          <Ionicons name="chevron-forward" size={14} color={c.textMuted} />
        </Pressable>
      ))}
    </View>
  );
}
