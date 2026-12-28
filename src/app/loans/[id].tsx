import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Button, Card, Divider, Loading, Screen, SectionHeader, Segmented, T } from '@/components/ui';
import { useBills, useCategories, useLoanPlan, useLoans, useSaveBill, useSaveLoan } from '@/hooks/queries';
import { daysBetween, prettyDate, shortMonth, today } from '@/lib/dates';
import { exportCsvFile } from '@/lib/exportFile';
import { money } from '@/lib/format';
import { loanKind, monthYear, rateLabel, toTerms } from '@/lib/loans';
import { byYear, checkTerm, duration, isPayable, rollForward, scheduleCsv, simulate, type YearGroup } from '@/lib/loansCore';
import { spacing, useColors } from '@/lib/theme';
import type { Loan } from '@/lib/types';

export default function LoanDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loansQ = useLoans();
  const planQ = useLoanPlan();
  const loan = loansQ.data?.find((l) => l.id === id);
  if (loansQ.isLoading || planQ.isLoading) return <Loading />;
  if (!loan) return <Screen edges={[]}><T variant="muted" center>Este crédito ya no existe.</T></Screen>;
  return <Detail loan={loan} all={loansQ.data!} />;
}

function Detail({ loan, all }: { loan: Loan; all: Loan[] }) {
  const c = useColors();
  const plan = useLoanPlan().data ?? null;
  const bills = useBills().data ?? [];
  const cats = useCategories().data ?? [];
  const saveBill = useSaveBill();
  const saveLoan = useSaveLoan();
  const [view, setView] = useState<'plan' | 'base'>('plan');

  const t = useMemo(() => rollForward(toTerms(loan), today()), [loan]);
  const { base, withPlan } = useMemo(() => {
    // El plan reparte el dinero entre todos los créditos del grupo, por eso se simulan juntos
    const terms = all.map((l) => rollForward(toTerms(l), today()));
    const p = plan && { strategy: plan.strategy, extra_monthly: Number(plan.extra_monthly), extra_yearly: Number(plan.extra_yearly), yearly_month: plan.yearly_month };
    return { base: simulate(terms, null).loans.get(loan.id), withPlan: p ? simulate(terms, p).loans.get(loan.id) : undefined };
  }, [all, plan, loan.id]);

  const improves = !!withPlan && !!base && withPlan.rows.length < base.rows.length;
  const shown = improves && view === 'plan' ? withPlan : base;
  const term = checkTerm(toTerms(loan), loan.remaining_payments);
  const age = daysBetween(loan.balance_date, today());
  const kind = loanKind(loan.kind);
  const bill = bills.find((b) => b.id === loan.bill_id);

  async function remind() {
    const category = cats.find((x) => x.kind === 'expense' && !x.archived && x.name === kind.category);
    try {
      const created = await saveBill.mutateAsync({ name: loan.name, amount: t.payment, category_id: category?.id ?? null, frequency: 'monthly', next_due_date: t.next_due_date, remind_days_before: 3 });
      await saveLoan.mutateAsync({ id: loan.id, bill_id: created.id });
      Alert.alert('Listo ✅', 'Te avisaremos 3 días antes de cada pago. Puedes cambiarlo en Próximos pagos.');
    } catch (e) {
      Alert.alert('No se pudo', (e as Error).message);
    }
  }

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: loan.name, headerRight: () => <Pressable hitSlop={10} style={{ marginRight: 12 }} onPress={() => router.push(`/loans/edit?id=${loan.id}`)}><T color={c.primary} style={{ fontWeight: '700' }}>Editar</T></Pressable> }} />
      <Card>
        <T variant="small">{t.paidSince ? 'Debes hoy (estimado)' : `Debes al ${prettyDate(loan.balance_date).toLowerCase()}`}</T>
        <T variant="h1">{money(t.balance, false)}</T>
        <T variant="small">
          {[loan.institution, loan.last4 ? `••${loan.last4}` : null, `${rateLabel(Number(loan.annual_rate))} anual${Number(loan.interest_tax) > 0 ? ' + IVA' : ''}`, `${money(t.payment)} al mes`].filter(Boolean).join(' · ')}
        </T>
        {t.paidSince > 0 && (
          <T variant="small" style={{ marginTop: 6 }}>
            Partimos de {money(Number(loan.balance))} al {prettyDate(loan.balance_date).toLowerCase()} y suponemos que hiciste {t.paidSince === 1 ? 'el pago normal' : `los ${t.paidSince} pagos normales`} desde entonces.
          </T>
        )}
        {term && (
          <T variant="small" color={term.ok ? undefined : c.warning} style={{ marginTop: 6 }}>
            {term.ok
              ? `✅ Cuadra con tu banco: ${term.stated} pagos restantes, nosotros calculamos ${term.computed}.`
              : `⚠️ Tu banco dice ${term.stated} pagos restantes y aquí salen ${term.computed}. Revisa la tasa, los seguros y si el interés lleva IVA.`}
          </T>
        )}
        {age > 45 && <T variant="small" color={c.warning} style={{ marginTop: 6 }}>Tus datos tienen más de un mes. Sube el estado de cuenta más reciente, sobre todo si ya abonaste a capital.</T>}
        <Button title="Subir estado más reciente" icon="cloud-upload" small variant="secondary" style={{ marginTop: spacing.md }} onPress={() => router.push(`/loans/edit?id=${loan.id}`)} />
        {!bill && t.balance > 0 && (
          <Button title="Recordarme cada pago" icon="alarm" small variant="secondary" style={{ marginTop: spacing.sm }} onPress={remind} loading={saveBill.isPending || saveLoan.isPending} />
        )}
      </Card>

      {!shown ? (
        <Card>
          <T variant="small" color={isPayable(t) ? undefined : c.expense}>
            {t.balance <= 0 ? '🎉 Este crédito ya está liquidado.' : '⚠️ Con estos datos la mensualidad no cubre los intereses, así que no hay tabla que calcular. Revísalos en Editar.'}
          </T>
        </Card>
      ) : (
        <>
          {improves ? (
            <Segmented value={view} onChange={setView} options={[{ value: 'plan', label: 'Con mi plan' }, { value: 'base', label: 'Como voy' }]} />
          ) : (
            <Button title="Hacer un plan para pagar antes" icon="trending-down" onPress={() => router.navigate('/loans')} style={{ marginBottom: spacing.md }} />
          )}
          <Card>
            <T style={{ fontWeight: '700' }}>Terminas en {monthYear(shown.endDate)}</T>
            <T variant="small" style={{ marginTop: 4 }}>
              Faltan {shown.rows.length} pagos ({duration(shown.rows.length)}) y {money(shown.interest, false)} de intereses.
              {improves && view === 'plan' ? ` Son ${duration(base!.rows.length - shown.rows.length)} y ${money(base!.interest - shown.interest, false)} menos que como vas.` : ''}
            </T>
          </Card>

          <SectionHeader title="Tabla de amortización" action="Descargar" onAction={() => exportCsvFile(`Amortización ${loan.name}`, scheduleCsv(shown.rows)).catch((e) => Alert.alert('No se pudo descargar', (e as Error).message))} />
          <T variant="small" style={{ marginBottom: spacing.sm }}>Toca un año para ver sus meses.</T>
          <Card style={{ paddingVertical: 4 }}>
            <Cells values={['', 'Interés', 'Capital', 'Saldo']} header />
            {byYear(shown.rows).map((g, i) => <Year key={g.year} group={g} first={i === 0} />)}
          </Card>
          <T variant="small">Interés incluye IVA cuando aplica. Capital incluye tus abonos extra.{t.fees > 0 ? ` Además, cada mes pagas ${money(t.fees)} de seguros y comisiones.` : ''}</T>
        </>
      )}
    </Screen>
  );
}

function Year({ group, first }: { group: YearGroup; first: boolean }) {
  const c = useColors();
  const [open, setOpen] = useState(first);
  return (
    <View>
      <Divider />
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`Año ${group.year}`}>
        <Cells values={[group.year, money(group.interest, false), money(group.principal + group.extra, false), money(group.balance, false)]} strong icon={open ? 'chevron-down' : 'chevron-forward'} />
      </Pressable>
      {open && group.rows.map((r) => (
        <View key={r.n} style={{ backgroundColor: c.cardAlt, marginHorizontal: -spacing.lg, paddingHorizontal: spacing.lg }}>
          <Cells values={[`${Number(r.date.slice(8))} ${shortMonth(r.date)}`, money(r.interest, false), money(r.principal + r.extra, false), money(r.balance, false)]} />
          {r.extra > 0 && <T variant="small" color={c.primary} style={{ marginTop: -4, paddingBottom: 6 }}>Incluye {money(r.extra, false)} de abono extra</T>}
        </View>
      ))}
    </View>
  );
}

function Cells({ values, header, strong, icon }: { values: string[]; header?: boolean; strong?: boolean; icon?: 'chevron-down' | 'chevron-forward' }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8 }}>
      {values.map((v, i) => (
        <View key={i} style={{ flex: i === 0 ? 0.9 : 1, flexDirection: 'row', alignItems: 'center', justifyContent: i ? 'flex-end' : 'flex-start' }}>
          {i === 0 && icon && <Ionicons name={icon} size={14} color={c.textMuted} style={{ marginRight: 4 }} />}
          <T variant="small" numberOfLines={1} style={{ color: header ? c.textMuted : c.text, fontWeight: header || strong ? '700' : '400', fontVariant: ['tabular-nums'] }}>{v}</T>
        </View>
      ))}
    </View>
  );
}
