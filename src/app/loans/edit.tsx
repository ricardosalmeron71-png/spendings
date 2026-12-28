import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { DateField } from '@/components/Pickers';
import { Button, Card, Chip, Input, Loading, Screen, SectionHeader, SwitchRow, T } from '@/components/ui';
import { EMPTY, useDeleteLoan, useLoans, useMembers, useSaveBill, useSaveLoan } from '@/hooks/queries';
import { addMonths, today } from '@/lib/dates';
import { money, parseAmount } from '@/lib/format';
import { LOAN_KINDS, loanKind, matchLoan, monthYear, READING_WARNINGS, readLoan, type LoanReading } from '@/lib/loans';
import { checkInterest, checkTerm, isPayable, schedule } from '@/lib/loansCore';
import { useGroup } from '@/lib/session';
import { canPickFiles, pickStatementFiles, pickStatementImages, type PickedFile } from '@/lib/statements';
import { spacing, useColors } from '@/lib/theme';
import type { Loan, LoanKind } from '@/lib/types';

export default function LoanEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const loansQ = useLoans();
  if (loansQ.isLoading) return <Loading />;
  const loan = loansQ.data?.find((l) => l.id === id);
  if (id && !loan) return <Screen edges={[]}><T variant="muted" center>Este crédito ya no existe.</T></Screen>;
  return <LoanForm loan={loan} loans={loansQ.data ?? EMPTY} />;
}

const text = (n: number | null | undefined) => (n ? String(Number(n)) : '');
const fromLoan = (l?: Loan) => ({
  name: l?.name ?? '',
  kind: l?.kind ?? ('mortgage' as LoanKind),
  institution: l?.institution ?? '',
  last4: l?.last4 ?? '',
  balance: text(l?.balance),
  balance_date: l?.balance_date ?? today(),
  rate: text(l?.annual_rate),
  taxed: Number(l?.interest_tax ?? 0) > 0,
  payment: text(l?.payment),
  fees: text(l?.fees),
  next_due_date: l?.next_due_date ?? addMonths(today(), 1),
  original: text(l?.original_amount),
  remaining: text(l?.remaining_payments),
});
type Form = ReturnType<typeof fromLoan>;

function LoanForm({ loan, loans }: { loan?: Loan; loans: Loan[] }) {
  const c = useColors();
  const { group, groupId } = useGroup();
  const members = useMembers().data ?? [];
  const save = useSaveLoan();
  const saveBill = useSaveBill();
  const remove = useDeleteLoan();
  const [f, setF] = useState<Form>(() => fromLoan(loan));
  const [target, setTarget] = useState<Loan | undefined>(loan); // crédito que se actualiza al guardar
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [read, setRead] = useState<LoanReading | null>(null);
  const [manual, setManual] = useState(!!loan);
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));

  async function load(picked: PickedFile[], precise = false) {
    setFiles(picked);
    setReading(true);
    setError(null);
    try {
      const r = await readLoan(groupId, picked, precise);
      const match = loan ?? matchLoan(loans, r) ?? undefined;
      const old = fromLoan(match);
      setTarget(match);
      setRead(r);
      setF({
        name: old.name || [loanKind(r.kind).value === 'mortgage' ? 'Hipoteca' : r.kind === 'auto' ? 'Auto' : 'Crédito', r.institution].filter(Boolean).join(' '),
        kind: match?.kind ?? r.kind,
        institution: r.institution ?? old.institution,
        last4: r.last4 ?? old.last4,
        // Lo que cambia cada mes no se rellena con datos viejos: si no se leyó, queda vacío para capturarlo
        balance: text(r.balance),
        balance_date: r.balance_date ?? today(),
        rate: text(r.annual_rate) || old.rate,
        taxed: r.interest_tax > 0,
        payment: text(r.payment) || old.payment,
        fees: text(r.fees),
        next_due_date: r.next_due_date ?? addMonths(r.balance_date ?? today(), 1),
        original: text(r.original_amount) || old.original,
        remaining: text(r.remaining_payments),
      });
      setManual(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  }

  async function choose(pick: () => Promise<PickedFile[]>) {
    try {
      const picked = await pick();
      if (picked.length) await load(picked);
    } catch (e) {
      Alert.alert('No se pudo abrir', (e as Error).message);
    }
  }

  const terms = {
    id: 'form', balance: parseAmount(f.balance), annual_rate: parseAmount(f.rate), interest_tax: f.taxed ? 0.16 : 0,
    payment: parseAmount(f.payment), fees: parseAmount(f.fees), next_due_date: f.next_due_date,
  };
  const remaining = Math.round(parseAmount(f.remaining)) || null;
  const complete = terms.balance > 0 && terms.payment > 0 && terms.annual_rate > 0;
  const result = complete ? schedule(terms) : null;
  const term = result ? checkTerm(terms, remaining) : null;
  const interest = complete ? checkInterest(terms, read?.period_interest ?? null) : null;

  async function onSave() {
    if (!f.name.trim()) return Alert.alert('Falta el nombre', 'Por ejemplo: Hipoteca, Auto.');
    if (!complete) return Alert.alert('Faltan datos', 'Se necesitan el saldo, la tasa anual y la mensualidad.');
    if (terms.annual_rate > 200) return Alert.alert('Revisa la tasa', 'Escríbela en porcentaje anual, por ejemplo 10.5.');
    if (terms.fees >= terms.payment) return Alert.alert('Revisa los seguros', 'No pueden ser mayores que la mensualidad.');
    if (f.last4 && f.last4.length !== 4) return Alert.alert('Revisa los últimos 4 dígitos', 'Escribe los 4 o déjalo vacío.');
    if (!isPayable(terms)) return Alert.alert('Revisa los datos', 'Con ese saldo y esa tasa, la mensualidad no alcanza a cubrir los intereses.');
    if (remaining && remaining > 600) return Alert.alert('Revisa los pagos que faltan', 'Son demasiados.');
    try {
      const done = await save.mutateAsync({
        id: target?.id, name: f.name.trim(), kind: f.kind, institution: f.institution.trim() || null, last4: f.last4 || null,
        balance: terms.balance, balance_date: f.balance_date, annual_rate: terms.annual_rate, interest_tax: terms.interest_tax,
        payment: terms.payment, fees: terms.fees, next_due_date: f.next_due_date, original_amount: parseAmount(f.original) || null, remaining_payments: remaining,
      });
      // Si tiene recordatorio, que avise con la mensualidad vigente
      if (target?.bill_id && Number(target.payment) !== terms.payment) await saveBill.mutateAsync({ id: target.bill_id, amount: terms.payment });
      if (loan) router.back();
      else router.replace(`/loans/${done.id}`);
    } catch (e) {
      Alert.alert('No se pudo guardar', (e as Error).message);
    }
  }

  function onDelete() {
    Alert.alert(`Eliminar ${loan!.name}`, 'Se borra el crédito y su tabla. Tus movimientos no cambian.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Eliminar', style: 'destructive',
        onPress: () => remove.mutate(loan!.id, { onSuccess: () => router.dismissTo('/loans'), onError: (e) => Alert.alert('No se pudo eliminar', e.message) }),
      },
    ]);
  }

  return (
    <Screen edges={[]}>
      <Card>
        <T style={{ fontWeight: '700' }}>{loan ? 'Sube el estado más reciente' : 'Sube el estado de cuenta del crédito'}</T>
        <T variant="small" style={{ marginTop: 6, marginBottom: spacing.md }}>
          Un crédito a la vez. Leemos el saldo, la tasa y la mensualidad, y tú los confirmas antes de guardar.
        </T>
        {canPickFiles && <Button title="Elegir PDF" icon="document-text" onPress={() => choose(() => pickStatementFiles(false))} loading={reading} />}
        <Button title="Usar capturas de pantalla" icon="images" variant={canPickFiles ? 'secondary' : 'primary'} style={{ marginTop: spacing.sm }} onPress={() => choose(pickStatementImages)} disabled={reading} />
        {reading && <T variant="small" center style={{ marginTop: spacing.sm }}>Leyendo… puede tardar un minuto</T>}
        {error && (
          <View style={{ marginTop: spacing.md }}>
            <T variant="small" color={c.expense}>{error}</T>
            <Button title="Intentar de nuevo" small variant="secondary" style={{ marginTop: spacing.sm }} onPress={() => load(files)} disabled={reading} />
          </View>
        )}
        <T variant="small" style={{ marginTop: spacing.md }}>🔒 El archivo se lee con Claude (Anthropic) y la app no lo guarda.</T>
        {members.length > 1 && <T variant="small" color={c.warning} style={{ marginTop: spacing.sm }}>👀 Las {members.length} personas de {group.name} podrán ver este crédito.</T>}
        {!manual && <Button title="Prefiero capturarlo a mano" small variant="ghost" style={{ marginTop: spacing.sm }} onPress={() => setManual(true)} />}
      </Card>

      {manual && (
        <>
          {read && !loan && target && (
            <Card style={{ borderColor: c.info, borderWidth: 1 }}>
              <T variant="small">Ya tienes «{target.name}». Al guardar se actualiza con estos datos.</T>
              <Button title="Es otro crédito" small variant="secondary" style={{ marginTop: spacing.sm }} onPress={() => setTarget(undefined)} />
            </Card>
          )}
          {read?.warnings.map((w) => <Card key={w} style={{ borderColor: c.warning, borderWidth: 1 }}><T variant="small">⚠️ {READING_WARNINGS[w]}</T></Card>)}

          <SectionHeader title={read ? 'Confirma los datos' : 'Datos del crédito'} />
          <Card>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md }}>
              {LOAN_KINDS.map((k) => (
                <Chip key={k.value} label={k.label} selected={f.kind === k.value} onPress={() => set({ kind: k.value, ...(read || loan ? {} : { taxed: k.value !== 'mortgage' }) })} />
              ))}
            </View>
            <Input label="Nombre" value={f.name} onChangeText={(name) => set({ name })} placeholder="Hipoteca" />
            <Input label="Saldo que debes (solo capital)" value={f.balance} onChangeText={(balance) => set({ balance })} keyboardType="decimal-pad" placeholder="0" />
            <DateField label="Fecha de ese saldo" value={f.balance_date} onChange={(balance_date) => set({ balance_date })} />
            <Input label="Tasa de interés anual % (no el CAT)" value={f.rate} onChangeText={(rate) => set({ rate })} keyboardType="decimal-pad" placeholder="10.5" />
            <SwitchRow title="El interés lleva IVA" subtitle="En auto y personales casi siempre; en hipoteca de casa, no" value={f.taxed} onChange={(taxed) => set({ taxed })} />
            <View style={{ height: spacing.md }} />
            <Input label="Mensualidad completa" value={f.payment} onChangeText={(payment) => set({ payment })} keyboardType="decimal-pad" placeholder="0" />
            <Input label="De eso, ¿cuánto son seguros y comisiones?" value={f.fees} onChangeText={(fees) => set({ fees })} keyboardType="decimal-pad" placeholder="0" />
            <DateField label="Próximo pago" value={f.next_due_date} onChange={(next_due_date) => set({ next_due_date })} />
            <Input label="Pagos que faltan según el banco (opcional)" value={f.remaining} onChangeText={(v) => set({ remaining: v })} keyboardType="number-pad" placeholder="Sirve para comprobar el cálculo" />
            <Input label="Monto original (opcional)" value={f.original} onChangeText={(original) => set({ original })} keyboardType="decimal-pad" placeholder="0" />
            <Input label="Banco (opcional)" value={f.institution} onChangeText={(institution) => set({ institution })} placeholder="HSBC" />
            <Input label="Últimos 4 dígitos (opcional)" value={f.last4} onChangeText={(v) => set({ last4: v.replace(/\D/g, '').slice(0, 4) })} keyboardType="number-pad" placeholder="1234" />
          </Card>

          {complete && (
            <Card style={{ borderColor: !result || term?.ok === false || interest?.ok === false ? c.warning : c.border, borderWidth: 1 }}>
              {result ? (
                <>
                  <T style={{ fontWeight: '700' }}>Terminas en {monthYear(result.endDate)}, en {result.rows.length} pagos</T>
                  {term && (
                    <T variant="small" style={{ marginTop: 6 }}>
                      {term.ok ? `✅ Cuadra con tu banco, que dice ${term.stated}.` : `⚠️ Tu banco dice ${term.stated}. Revisa la tasa, los seguros y si el interés lleva IVA.`}
                    </T>
                  )}
                  {interest && (
                    <T variant="small" style={{ marginTop: 6 }}>
                      {interest.ok
                        ? '✅ La tasa coincide con el interés que te cobraron.'
                        : `⚠️ Con esa tasa el interés del mes sería de ${money(interest.expected)}, pero el estado dice ${money(interest.charged)}. Revisa el saldo y la tasa.`}
                    </T>
                  )}
                </>
              ) : (
                <T variant="small">⚠️ Con estos datos la mensualidad no alcanza a cubrir los intereses. Revisa el saldo, la tasa y los seguros.</T>
              )}
              {read && files.length > 0 && (!result || term?.ok === false || interest?.ok === false) && (
                <Button title="Leer con más precisión" small variant="secondary" style={{ marginTop: spacing.md }} onPress={() => load(files, true)} loading={reading} />
              )}
            </Card>
          )}
          <Button title={target ? 'Guardar cambios' : 'Guardar y ver tabla'} icon="checkmark" variant="success" onPress={onSave} loading={save.isPending} disabled={reading} />
          {loan && <Button title="Eliminar crédito" variant="ghost" style={{ marginTop: spacing.sm }} onPress={onDelete} loading={remove.isPending} />}
        </>
      )}
    </Screen>
  );
}
