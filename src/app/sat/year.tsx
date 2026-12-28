import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { Button, Card, Input, Loading, Screen, SectionHeader, T } from '@/components/ui';
import { useSat, useSaveSatYear } from '@/hooks/sat';
import { money, parseAmount } from '@/lib/format';
import { INFLATION, realInterest, summarizeYear, type SatYear } from '@/lib/satCore';
import { spacing, useColors } from '@/lib/theme';

const FIELDS = ['income', 'exempt', 'withheld', 'mortgage_paid', 'mortgage_real', 'other_capped', 'uncapped'] as const;
type Field = (typeof FIELDS)[number];

export default function SatYearScreen() {
  const year = Number(useLocalSearchParams<{ year: string }>().year);
  const sat = useSat();
  if (sat.isLoading) return <Loading />;
  if (!sat.data || !Number.isInteger(year)) return <Screen edges={[]}><T variant="muted" center>No se pudo abrir ese año.</T></Screen>;
  const saved = sat.data.years.find((y) => y.year === year);
  const summary = summarizeYear(year, sat.data.invoices, sat.data.medical, undefined);
  return <Form key={year} year={year} saved={saved} xml={summary.source === 'xml' ? { income: summary.income!, exempt: summary.exempt, withheld: summary.withheld! } : null} />;
}

function Form({ year, saved, xml }: { year: number; saved?: SatYear; xml: { income: number; exempt: number; withheld: number } | null }) {
  const c = useColors();
  const save = useSaveSatYear();
  const [f, setF] = useState(() => Object.fromEntries(FIELDS.map((k) => [k, saved?.[k] == null ? '' : String(Number(saved[k]))])) as Record<Field, string>);
  const [balance, setBalance] = useState('');
  const num = (k: Field) => (f[k].trim() ? parseAmount(f[k]) : null);
  const inflation = INFLATION[year];
  const estimate = inflation && num('mortgage_paid') && parseAmount(balance) ? realInterest(num('mortgage_paid')!, parseAmount(balance), inflation) : null;

  const field = (k: Field, label: string, placeholder = '0') => (
    <Input label={label} value={f[k]} onChangeText={(v) => setF((x) => ({ ...x, [k]: v }))} keyboardType="decimal-pad" placeholder={placeholder} />
  );

  async function onSave() {
    const v = Object.fromEntries(FIELDS.map((k) => [k, num(k)])) as Record<Field, number | null>;
    const some = v.income !== null || v.exempt !== null || v.withheld !== null;
    if (some && (v.income === null || v.withheld === null)) return Alert.alert('Faltan datos', 'Escribe el ingreso anual y el ISR retenido, o deja los tres vacíos.');
    if (v.income !== null && (v.exempt ?? 0) > v.income) return Alert.alert('Revisa lo exento', 'No puede ser mayor que el ingreso anual.');
    if (v.income !== null && v.withheld! > v.income) return Alert.alert('Revisa el ISR retenido', 'No puede ser mayor que el ingreso anual.');
    if (v.mortgage_real !== null && v.mortgage_paid !== null && v.mortgage_real > v.mortgage_paid) return Alert.alert('Revisa la hipoteca', 'El interés real no puede ser mayor que el interés pagado.');
    // Lo exento en blanco cuenta como cero cuando el ingreso se captura a mano
    if (v.income !== null) v.exempt ??= 0;
    try {
      await save.mutateAsync({ year, ...v });
      router.back();
    } catch (e) {
      Alert.alert('No se pudo guardar', (e as Error).message);
    }
  }

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: `Datos de ${year}` }} />
      <SectionHeader title="Tu sueldo" />
      <Card>
        <T variant="small" style={{ marginBottom: spacing.md }}>
          {xml
            ? `Ya salió de tus XML de nómina: ingreso ${money(xml.income)}, exento ${money(xml.exempt)}, ISR ${money(xml.withheld)}. Déjalo vacío, o escribe aquí si quieres corregirlo.`
            : 'Están en tu constancia de sueldos o en el «Visor de comprobantes de nómina» del SAT. Lo que depositan no sirve: ya trae descuentos.'}
        </T>
        {field('income', 'Ingreso anual total', xml ? String(xml.income) : '0')}
        {field('exempt', 'De eso, ¿cuánto es exento?', xml ? String(xml.exempt) : '0')}
        {field('withheld', 'ISR que te retuvieron', xml ? String(xml.withheld) : '0')}
      </Card>

      <SectionHeader title="Tu hipoteca" />
      <Card>
        <T variant="small" style={{ marginBottom: spacing.md }}>Tu banco te da cada año una constancia de intereses. Se deduce el interés real, no todo lo que pagaste.</T>
        {field('mortgage_real', 'Interés real (deducible)')}
        {field('mortgage_paid', 'Interés pagado en el año')}
        {inflation && num('mortgage_paid') && num('mortgage_real') === null ? (
          <>
            <Input label="¿No tienes el real? Saldo promedio del crédito" value={balance} onChangeText={setBalance} keyboardType="decimal-pad" placeholder="Lo que debías a mitad de año" />
            {estimate !== null && (
              <>
                <T variant="small" style={{ marginBottom: spacing.sm }}>Con la inflación de {year} ({inflation}%) sería cerca de {money(estimate)}. Es una aproximación: para declarar usa la constancia.</T>
                <Button title={`Usar ${money(estimate)}`} small variant="secondary" onPress={() => setF((x) => ({ ...x, mortgage_real: String(estimate) }))} />
              </>
            )}
          </>
        ) : null}
      </Card>

      <SectionHeader title="Otras deducciones (opcional)" />
      <Card>
        {field('other_capped', 'Seguro de gastos médicos y funerarios')}
        {field('uncapped', 'Colegiaturas, donativos y retiro')}
        <T variant="small">Los gastos médicos no van aquí: salen de tus facturas. Colegiaturas, donativos y retiro tienen sus propios límites; escribe solo lo que sí puedes deducir.</T>
      </Card>
      <Button title="Guardar y calcular" icon="checkmark" variant="success" onPress={onSave} loading={save.isPending} />
      <T variant="small" center color={c.textMuted} style={{ marginTop: spacing.md }}>Solo tú ves estos datos.</T>
    </Screen>
  );
}
