import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, useWindowDimensions, View } from 'react-native';
import { DebtLines } from '@/components/charts';
import { Button, Card, Chip, Divider, EmptyState, IconCircle, Input, Loading, ProgressBar, Screen, SectionHeader, Segmented, T } from '@/components/ui';
import { EMPTY, useHistory, useLoanPlan, useLoans, useSaveLoanPlan } from '@/hooks/queries';
import { addMonths, monthStart, prettyDate, today } from '@/lib/dates';
import { money, parseAmount } from '@/lib/format';
import { totals } from '@/lib/insights';
import { loanKind, monthYear, rateLabel, toTerms } from '@/lib/loans';
import { balanceSeries, costRate, duration, isPayable, priority, rollForward, simulate, type PayoffPlan } from '@/lib/loansCore';
import { spacing, useColors } from '@/lib/theme';
import type { Loan, LoanPlan } from '@/lib/types';

const EXTRAS = [500, 1000, 2000, 5000];

export default function Loans() {
  const loansQ = useLoans();
  const planQ = useLoanPlan();
  if (loansQ.isLoading || planQ.isLoading) return <Loading />;
  const failed = loansQ.error ?? planQ.error;
  if (failed) {
    return (
      <Screen edges={[]}>
        <EmptyState icon="alert-circle" title="No se pudieron cargar" body={failed.message} action="Intentar de nuevo" onAction={() => { loansQ.refetch(); planQ.refetch(); }} />
      </Screen>
    );
  }
  return <LoansView key={planQ.dataUpdatedAt} loans={loansQ.data ?? EMPTY} saved={planQ.data ?? null} />;
}

function LoansView({ loans, saved }: { loans: Loan[]; saved: LoanPlan | null }) {
  const c = useColors();
  const chartW = Math.min(useWindowDimensions().width, 900) - spacing.lg * 4;
  const savePlan = useSaveLoanPlan();
  const history = useHistory(6).data ?? EMPTY;
  const [monthly, setMonthly] = useState(saved?.extra_monthly ? String(saved.extra_monthly) : '');
  const [yearly, setYearly] = useState(saved?.extra_yearly ? String(saved.extra_yearly) : '');
  const [strategy, setStrategy] = useState<PayoffPlan['strategy']>(saved?.strategy ?? 'avalanche');
  const extraMonthly = parseAmount(monthly);
  const extraYearly = parseAmount(yearly);
  const yearlyMonth = saved?.yearly_month ?? 12;

  const now = useMemo(() => loans.map((l) => ({ loan: l, terms: rollForward(toTerms(l), today()) })), [loans]);
  const terms = useMemo(() => now.map((x) => x.terms).filter((t) => t.balance > 0 && isPayable(t)), [now]);
  const base = useMemo(() => simulate(terms, null), [terms]);
  const plan = useMemo<PayoffPlan>(
    () => ({ strategy, extra_monthly: extraMonthly, extra_yearly: extraYearly, yearly_month: yearlyMonth }),
    [strategy, extraMonthly, extraYearly, yearlyMonth],
  );
  const sim = useMemo(() => simulate(terms, plan), [terms, plan]);
  const other = useMemo(() => simulate(terms, { ...plan, strategy: strategy === 'avalanche' ? 'snowball' : 'avalanche' }), [terms, plan, strategy]);
  const scenarios = useMemo(() => EXTRAS.map((extra) => ({ extra, sim: simulate(terms, { ...plan, extra_monthly: extra, extra_yearly: 0 }) })), [terms, plan]);

  // Lo que sobró en promedio en los últimos 3 meses completos, según los movimientos registrados
  const spare = useMemo(() => {
    const months = [1, 2, 3].map((i) => addMonths(monthStart(today()), -i).slice(0, 7));
    const nets = months.map((m) => totals(history.filter((t) => t.occurred_on.startsWith(m)))).filter((t) => t.income > 0 && t.expense > 0).map((t) => t.net);
    return nets.length === 3 ? nets.reduce((a, b) => a + b, 0) / 3 : null;
  }, [history]);

  if (!loans.length) {
    return (
      <Screen edges={[]}>
        <EmptyState
          icon="trending-down"
          title="Paga tus créditos antes"
          body="Sube el estado de cuenta de tu hipoteca o de tu auto. Verás la tabla de amortización, cuánto pagas de intereses y cuánto ahorras si abonas un poco más."
          action="Subir estado de cuenta"
          onAction={() => router.push('/loans/edit')}
        />
      </Screen>
    );
  }

  const nameOf = (id: string) => loans.find((l) => l.id === id)?.name ?? '';
  const savedMonths = base.months - sim.months;
  const savedInterest = base.interest - sim.interest;
  const order = priority(terms, strategy).filter((t) => sim.loans.has(t.id));
  const firstRows = order.map((t) => ({ id: t.id, row: sim.loans.get(t.id)!.rows[0] }));
  const byEnd = [...order].sort((a, b) => sim.loans.get(a.id)!.endDate.localeCompare(sim.loans.get(b.id)!.endDate));
  const start = terms.length ? terms.map((t) => t.next_due_date).sort()[0] : today();
  const labelOf = (m: number) => (m === 0 ? 'Hoy' : monthYear(addMonths(monthStart(start), m - 1)));
  const hasExtra = extraMonthly > 0 || extraYearly > 0;
  const changed = extraMonthly !== Number(saved?.extra_monthly ?? 0) || extraYearly !== Number(saved?.extra_yearly ?? 0) || strategy !== (saved?.strategy ?? 'avalanche');

  async function onSave() {
    try {
      await savePlan.mutateAsync(plan);
      Alert.alert('Plan guardado ✅', 'La tabla de cada crédito ya incluye tus abonos.');
    } catch (e) {
      Alert.alert('No se pudo guardar', (e as Error).message);
    }
  }

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ headerRight: () => <Pressable hitSlop={10} style={{ marginRight: 12 }} onPress={() => router.push('/loans/edit')}><T color={c.primary} style={{ fontWeight: '700' }}>+ Agregar</T></Pressable> }} />

      <Card>
        <T variant="small">Debes hoy en créditos</T>
        <T variant="h1">{money(now.reduce((s, x) => s + x.terms.balance, 0), false)}</T>
        {base.endDate && (
          <T variant="small">
            Pagas {money(terms.reduce((s, t) => s + t.payment, 0), false)} al mes. Como vas, terminas en {monthYear(base.endDate)} y te faltan {money(base.interest, false)} de intereses.
          </T>
        )}
      </Card>

      {now.map(({ loan, terms: t }) => {
        const k = loanKind(loan.kind);
        const paid = loan.original_amount ? 1 - t.balance / Number(loan.original_amount) : null;
        const res = sim.loans.get(loan.id);
        return (
          <Card key={loan.id} onPress={() => router.push(`/loans/${loan.id}`)}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <IconCircle icon={k.icon} color={k.color} size={42} />
              <View style={{ flex: 1 }}>
                <T style={{ fontWeight: '700' }} numberOfLines={1}>{loan.name}</T>
                <T variant="small">{rateLabel(Number(loan.annual_rate))} anual{Number(loan.interest_tax) > 0 ? ' + IVA' : ''} · {money(t.payment, false)}/mes</T>
              </View>
              <T variant="money">{money(t.balance, false)}</T>
            </View>
            {paid !== null && paid > 0 && (
              <View style={{ marginTop: spacing.md }}>
                <ProgressBar value={paid} color={c.income} height={6} />
              </View>
            )}
            <T variant="small" color={isPayable(t) ? undefined : c.expense} style={{ marginTop: 6 }}>
              {t.balance <= 0
                ? '🎉 Liquidado'
                : !isPayable(t)
                  ? '⚠️ Con estos datos la mensualidad no cubre los intereses. Revísalos.'
                  : `${res ? `Terminas en ${monthYear(res.endDate)}` : ''} · Ver tabla de amortización ›`}
            </T>
          </Card>
        );
      })}

      {terms.length > 0 && (
        <>
          <SectionHeader title="Plan para pagar antes" />
          <Card>
            <Input label="¿Cuánto extra puedes abonar cada mes?" value={monthly} onChangeText={setMonthly} keyboardType="decimal-pad" placeholder="0" />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.sm }}>
              {EXTRAS.map((x) => <Chip key={x} label={money(x, false)} selected={extraMonthly === x} onPress={() => setMonthly(String(x))} />)}
            </View>
            {spare !== null && (
              <T variant="small" style={{ marginBottom: spacing.md }}>
                {spare > 0
                  ? `Según tus movimientos, en los últimos 3 meses te sobraron ${money(spare, false)} al mes en promedio.`
                  : `Según tus movimientos, en los últimos 3 meses gastaste ${money(-spare, false)} al mes más de lo que entró. Antes de abonar extra, revisa Métricas.`}
              </T>
            )}
            <Input label="¿Y una vez al año, en diciembre? (aguinaldo)" value={yearly} onChangeText={setYearly} keyboardType="decimal-pad" placeholder="0" />
            {terms.length > 1 && (
              <>
                <T variant="label" style={{ marginBottom: 6 }}>¿A cuál crédito va primero?</T>
                <Segmented
                  value={strategy}
                  onChange={setStrategy}
                  options={[{ value: 'avalanche', label: 'El de mayor tasa' }, { value: 'snowball', label: 'El de menor saldo' }]}
                />
                <T variant="small" style={{ marginTop: 6 }}>
                  {strategy === 'avalanche' ? 'Es el que menos intereses paga.' : 'Terminas uno antes y te motiva, aunque puede costar más intereses.'}
                  {Math.abs(other.interest - sim.interest) >= 1
                    ? ` Con la otra opción pagarías ${money(Math.abs(other.interest - sim.interest), false)} ${other.interest > sim.interest ? 'más' : 'menos'}.`
                    : ' En tu caso las dos cuestan lo mismo.'}
                </T>
              </>
            )}
          </Card>

          <Card style={{ borderColor: savedInterest > 1 ? c.income : c.border, borderWidth: 1 }}>
            {savedInterest > 1 ? (
              <>
                <T variant="small">{hasExtra ? 'Con este plan te ahorras' : 'Sin poner un peso extra te ahorras'}</T>
                <T variant="h1">{money(savedInterest, false)}</T>
                <T variant="small" style={{ marginBottom: spacing.md }}>
                  de intereses{savedMonths > 0 ? ` y terminas ${duration(savedMonths)} antes: en ${monthYear(sim.endDate!)} en vez de ${monthYear(base.endDate!)}` : ''}.
                  {!hasExtra && ' Solo pasando la mensualidad del crédito que termine primero al que siga.'}
                </T>
              </>
            ) : (
              <T variant="small" style={{ marginBottom: spacing.md }}>Escribe cuánto puedes abonar para ver cuánto te ahorras.</T>
            )}
            <DebtLines base={balanceSeries(terms, base)} plan={savedInterest > 1 ? balanceSeries(terms, sim) : null} labelOf={labelOf} width={chartW} />
          </Card>

          <SectionHeader title="Si abonas cada mes…" />
          <Card style={{ paddingVertical: 4 }}>
            {scenarios.map((s, i) => (
              <View key={s.extra}>
                {i > 0 && <Divider />}
                <Pressable onPress={() => { setMonthly(String(s.extra)); setYearly(''); }} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: spacing.md }}>
                  <T style={{ fontWeight: '700', width: 74 }}>{money(s.extra, false)}</T>
                  <T variant="small" style={{ flex: 1 }}>terminas {duration(Math.max(0, base.months - s.sim.months))} antes</T>
                  <View style={{ alignItems: 'flex-end' }}>
                    <T variant="money">{money(base.interest - s.sim.interest, false)}</T>
                    <T variant="small">menos intereses</T>
                  </View>
                </Pressable>
              </View>
            ))}
          </Card>

          <SectionHeader title="Qué hacer" />
          <Card style={{ gap: spacing.md }}>
            {firstRows.map(({ id, row }) => (
              <View key={id}>
                <T style={{ fontWeight: '600' }}>{nameOf(id)}</T>
                <T variant="small">
                  {prettyDate(row.date)}: paga tu mensualidad de {money(row.payment)}
                  {row.extra > 0 ? ` y abona ${money(row.extra)} a capital.` : '.'}
                </T>
              </View>
            ))}
            {byEnd.slice(0, -1).map((t, i) => (
              <T key={t.id} variant="small">
                Cuando termines {nameOf(t.id)} ({monthYear(sim.loans.get(t.id)!.endDate)}), pasa sus {money(t.payment - t.fees, false)} al mes a {nameOf((order.find((o) => !byEnd.slice(0, i + 1).includes(o)) ?? byEnd[i + 1]).id)}.
              </T>
            ))}
            <T variant="small" color={c.warning}>
              ⚠️ Al abonar, pide que se aplique a capital y para reducir plazo. Si no lo dices, el banco puede tomarlo como mensualidad adelantada y ahorras menos. Pregunta también si cobra comisión por pago anticipado.
            </T>
            <T variant="small">Antes de abonar a estos créditos, liquida tarjetas que te cobren intereses (suelen ser mucho más caras) y deja un fondo para emergencias.</T>
          </Card>
          {changed && <Button title="Guardar plan" icon="save" onPress={onSave} loading={savePlan.isPending} />}
          <T variant="small" center style={{ marginTop: spacing.md }}>
            Son estimaciones con tasa y mensualidad fijas. El banco calcula por días, así que puede variar un poco.
            {terms.length > 1 ? ` Mayor tasa hoy: ${nameOf(priority(terms, 'avalanche')[0].id)} (${rateLabel(costRate(priority(terms, 'avalanche')[0]))} con IVA).` : ''}
          </T>
        </>
      )}
    </Screen>
  );
}
