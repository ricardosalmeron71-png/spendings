import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { CumulativeLine, Donut, HBars, IncomeExpenseBars } from '@/components/charts';
import { HistoryAnalysis } from '@/components/HistoryAnalysis';
import { UncategorizedCard } from '@/components/UncategorizedCard';
import { Card, IconCircle, Screen, SectionHeader, Segmented, T } from '@/components/ui';
import { useBudgets, useCategories, useMembers, usePaymentMethods, useTransactions, EMPTY } from '@/hooks/queries';
import { addMonths, daysBetween, fromISODate, monthEnd, monthStart, shortMonth, today, WEEKDAYS } from '@/lib/dates';
import { money, pct } from '@/lib/format';
import { bankFees, byCategory, byMerchant, dailyCumulative, groupBy, monthlySeries, totals } from '@/lib/insights';
import { spacing, useColors } from '@/lib/theme';

type Range = 'month' | 'prev' | '6m' | '12m' | 'all';

export default function Metrics() {
  const c = useColors();
  const { width } = useWindowDimensions();
  const chartW = width - spacing.lg * 4;
  const params = useLocalSearchParams<{ range?: Range }>();
  const [range, setRange] = useState<Range>(params.range ?? 'month');
  const cur = monthStart(today());
  const txQ = useTransactions({ from: range === 'all' ? '2000-01-01' : addMonths(cur, -11), to: monthEnd(cur) });
  const history = txQ.data ?? EMPTY;
  const cats = useCategories().data ?? [];
  const members = useMembers().data ?? [];
  const methods = usePaymentMethods().data ?? [];
  const budgets = useBudgets().data ?? [];

  const single = range === 'month' || range === 'prev';
  const scoped = useMemo(() => {
    if (range === 'all' || range === '12m') return history;
    if (range === '6m') return history.filter((t) => t.occurred_on >= addMonths(cur, -5));
    const m = range === 'month' ? cur : addMonths(cur, -1);
    return history.filter((t) => t.occurred_on.slice(0, 7) === m.slice(0, 7));
  }, [history, range, cur]);

  const tot = totals(scoped);
  const prevTot = totals(history.filter((t) => t.occurred_on.slice(0, 7) === addMonths(cur, range === 'prev' ? -2 : -1).slice(0, 7)));
  const slices = byCategory(scoped, cats);
  // Primer y último día con datos del periodo: así los meses vacíos no diluyen los promedios
  const firstDate = scoped.length ? scoped[scoped.length - 1].occurred_on : today();
  const lastDate = scoped.length ? scoped[0].occurred_on : today();
  const monthsBetween = (a: string, b: string) => Math.round(daysBetween(monthStart(a), monthStart(b)) / 30.44) + 1;
  const spanMonths = monthsBetween(firstDate, lastDate);
  const seriesLength = range === 'all' ? Math.min(24, Math.max(6, monthsBetween(firstDate, cur))) : range === '12m' ? 12 : 6;
  const labelEvery = Math.ceil(seriesLength / 8);
  const series = monthlySeries(history, seriesLength).map((m, i) => ({ ...m, label: i % labelEvery === 0 ? shortMonth(m.month) : '' }));
  const cumulative = dailyCumulative(history, range === 'prev' ? addMonths(cur, -1) : cur);
  const totalBudget = budgets.find((b) => b.category_id === null)?.amount;
  const expenses = scoped.filter((t) => t.kind === 'expense');

  const byMember = groupBy(expenses, (t) => t.user_id, (k) => {
    const m = members.find((x) => x.user_id === k);
    return { label: m?.profiles.full_name ?? 'Miembro', color: m?.profiles.avatar_color ?? c.primary };
  });
  const incomeByMember = groupBy(scoped.filter((t) => t.kind === 'income'), (t) => t.user_id, (k) => {
    const m = members.find((x) => x.user_id === k);
    return { label: m?.profiles.full_name ?? 'Miembro', color: c.income };
  });
  const byMethod = groupBy(expenses, (t) => t.payment_method_id, (k) => {
    const m = methods.find((x) => x.id === k);
    return { label: m?.name ?? 'Sin forma de pago', color: m?.color ?? c.textMuted };
  });
  const byType = groupBy(expenses, (t) => cats.find((x) => x.id === t.category_id)?.type ?? 'Otro', (k) => ({
    label: k,
    color: cats.find((x) => x.type === k)?.color ?? c.textMuted,
  }));
  const weekday = new Array(7).fill(0);
  for (const t of expenses) weekday[fromISODate(t.occurred_on).getDay()] += Number(t.amount);
  const days = range === 'month' ? Number(today().slice(8, 10)) : range === 'prev' ? 30 : daysBetween(firstDate, lastDate) + 1;
  const avgDaily = tot.expense / Math.max(1, days);
  const biggest = [...expenses].sort((a, b) => b.amount - a.amount).slice(0, 5);
  const merchants = byMerchant(scoped);
  const repeated = merchants.filter((m) => m.months >= 3);
  const fees = bankFees(scoped);
  const delta = prevTot.expense ? (tot.expense / prevTot.expense - 1) * 100 : 0;

  return (
    <Screen edges={[]}>
      <Segmented
        value={range}
        onChange={setRange}
        options={[
          { value: 'month', label: 'Mes' },
          { value: 'prev', label: 'Anterior' },
          { value: '6m', label: '6 m' },
          { value: '12m', label: '12 m' },
          { value: 'all', label: 'Todo' },
        ]}
      />
      {txQ.isLoading && <T variant="small" center style={{ marginBottom: spacing.sm }}>Cargando tu historial…</T>}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.sm }}>
        {[
          { label: 'Ingresos', value: money(tot.income, false), color: c.income, icon: 'arrow-down' },
          { label: 'Gastos', value: money(tot.expense, false), color: c.expense, icon: 'arrow-up' },
          { label: 'Tasa de ahorro', value: pct(Math.max(0, tot.savingsRate)), color: c.primary, icon: 'wallet' },
          { label: 'Promedio diario', value: money(avgDaily, false), color: c.warning, icon: 'today' },
          ...(single ? [] : [{ label: 'Gasto por mes', value: money(tot.expense / spanMonths, false), color: c.info, icon: 'calendar' }]),
          ...(fees > 0 ? [{ label: 'Comisiones e intereses', value: money(fees, false), color: c.expense, icon: 'alert-circle' }] : []),
        ].map((k) => (
          <Card key={k.label} style={{ width: (width - spacing.lg * 2 - spacing.sm) / 2, marginBottom: 0 }}>
            <IconCircle icon={k.icon} color={k.color} size={32} />
            <T variant="small" style={{ marginTop: 8 }}>{k.label}</T>
            <T variant="h3">{k.value}</T>
          </Card>
        ))}
      </View>
      {single && prevTot.expense > 0 && (
        <T variant="small" color={delta > 0 ? c.expense : c.income} style={{ marginBottom: spacing.sm }}>
          {delta > 0 ? '▲' : '▼'} {pct(Math.abs(delta))} de gasto vs. el mes anterior
        </T>
      )}

      {!single && scoped.length > 0 && <HistoryAnalysis />}

      <SectionHeader title="Ingresos vs gastos" />
      <Card>
        <IncomeExpenseBars data={series} width={chartW} />
        <View style={{ flexDirection: 'row', gap: spacing.lg, justifyContent: 'center', marginTop: 8 }}>
          <T variant="small" color={c.income}>● Ingresos</T>
          <T variant="small" color={c.expense}>● Gastos</T>
        </View>
      </Card>

      {single && (
        <>
          <SectionHeader title="Gasto acumulado del mes" />
          <Card>
            <CumulativeLine values={cumulative} budget={totalBudget} width={chartW} todayIndex={range === 'month' ? Number(today().slice(8, 10)) - 1 : undefined} />
            {totalBudget ? <T variant="small" style={{ marginTop: 6 }}>Línea punteada: ritmo ideal para no rebasar {money(totalBudget, false)}</T> : null}
          </Card>
        </>
      )}

      <UncategorizedCard />

      <SectionHeader title="Por categoría" />
      <Card>
        <View style={{ alignItems: 'center', marginBottom: spacing.md }}>
          <Donut data={slices} size={200} centerValue={money(tot.expense, false)} centerLabel="total gastos" />
        </View>
        {slices.map((s) => (
          <View key={s.key} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 6 }}>
            <IconCircle icon={s.icon ?? 'pricetag'} color={s.color} size={32} />
            <T style={{ flex: 1 }} numberOfLines={1}>{s.label}</T>
            <T variant="small">{pct((s.value / Math.max(1, tot.expense)) * 100)}</T>
            <T variant="money" style={{ minWidth: 90, textAlign: 'right' }}>{money(s.value, false)}</T>
          </View>
        ))}
      </Card>

      {merchants.length > 0 && (
        <>
          <SectionHeader title="Dónde gastas más" />
          <Card><HBars data={merchants.slice(0, 10).map((m) => ({ label: `${m.name} (${m.count})`, value: m.total, color: c.primary }))} /></Card>
        </>
      )}

      {!single && repeated.length > 0 && (
        <>
          <SectionHeader title="Se repite cada mes" />
          <Card>
            {repeated.slice(0, 12).map((m) => (
              <View key={m.name} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, paddingVertical: 6 }}>
                <View style={{ flex: 1 }}>
                  <T numberOfLines={1}>{m.name}</T>
                  <T variant="small">en {m.months} meses distintos</T>
                </View>
                <T variant="money">{money(m.total / m.months, false)}/mes</T>
              </View>
            ))}
          </Card>
        </>
      )}

      <SectionHeader title="Por tipo" />
      <Card><HBars data={byType} /></Card>

      {members.length > 1 && (
        <>
          <SectionHeader title="Gasto por persona" />
          <Card><HBars data={byMember} /></Card>
          {incomeByMember.length > 0 && (
            <>
              <SectionHeader title="Ingreso por persona" />
              <Card><HBars data={incomeByMember} /></Card>
            </>
          )}
        </>
      )}

      <SectionHeader title="Por forma de pago" />
      <Card><HBars data={byMethod} /></Card>

      <SectionHeader title="Por día de la semana" />
      <Card>
        <HBars data={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ label: WEEKDAYS[d], value: weekday[d], color: d === 0 || d === 6 ? c.warning : c.primary }))} />
      </Card>

      <SectionHeader title="Gastos más grandes" />
      <Card>
        {biggest.map((t) => (
          <View key={t.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }}>
            <T style={{ flex: 1 }} numberOfLines={1}>{t.description || cats.find((x) => x.id === t.category_id)?.name}</T>
            <T variant="money">{money(t.amount, false)}</T>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
