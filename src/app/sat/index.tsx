import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { Button, Card, Chip, Divider, EmptyState, Loading, Screen, SectionHeader, T } from '@/components/ui';
import { useDeleteSat, useExcludeInvoice, useSat, useSetMedical } from '@/hooks/sat';
import { today } from '@/lib/dates';
import { exportCsvFile } from '@/lib/exportFile';
import { money } from '@/lib/format';
import { EFFECTS, isCash, SUMMARY_ROWS, summarizeAll, summaryCsv, TARIFFS, type IssuerTotal, type YearSummary } from '@/lib/satCore';
import { spacing, useColors } from '@/lib/theme';

export default function Sat() {
  const c = useColors();
  const params = useLocalSearchParams<{ year?: string }>();
  const sat = useSat();
  const remove = useDeleteSat();
  const [picked, setPicked] = useState<{ from?: string; year: number } | null>(null);
  const [allIssuers, setAllIssuers] = useState(false);

  const summaries = useMemo(() => {
    if (!sat.data) return [];
    return summarizeAll(sat.data.invoices, sat.data.medical, sat.data.years, today());
  }, [sat.data]);

  if (sat.isLoading) return <Loading />;
  if (sat.error)
    return (
      <Screen edges={[]}>
        <EmptyState icon="cloud-offline" title="No se pudieron cargar tus facturas" body={(sat.error as Error).message} action="Reintentar" onAction={() => sat.refetch()} />
      </Screen>
    );

  const thisYear = Number(today().slice(0, 4));
  if (!summaries.length)
    return (
      <Screen edges={[]}>
        <EmptyState icon="receipt" title="¿Te toca devolución del SAT?" body="Sube tus facturas y la app arma el resumen de cada año, suma tus gastos médicos y calcula tu ISR." />
        <Button title="Agregar facturas del SAT" icon="cloud-upload" onPress={() => router.push('/sat/import')} />
        <Button title="Solo quiero calcular con mis números" variant="ghost" small style={{ marginTop: spacing.sm }} onPress={() => router.push(`/sat/year?year=${thisYear - 1}`)} />
      </Screen>
    );

  // El año elegido a mano manda hasta que se entra de nuevo desde una importación
  const wanted = picked && picked.from === params.year ? picked.year : Number(params.year);
  // Los primeros meses interesa el año que se declara; de julio en adelante, cómo va el año en curso
  const lately = Number(today().slice(5, 7)) >= 7 ? summaries.find((x) => x.year === thisYear && x.result) : undefined;
  const s = summaries.find((x) => x.year === wanted) ?? lately ?? summaries.find((x) => x.year < thisYear) ?? summaries[0];
  const shown = allIssuers ? s.byIssuer : s.byIssuer.filter((e) => e.amount !== 0).slice(0, 8);

  function onDelete() {
    Alert.alert('Borrar mis datos del SAT', 'Se borran todas tus facturas y los datos de cada año. No se puede deshacer.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Borrar todo', style: 'destructive', onPress: () => remove.mutate(undefined, { onError: (e) => Alert.alert('No se pudo borrar', e.message) }) },
    ]);
  }

  return (
    <Screen edges={[]}>
      <Button title="Agregar facturas del SAT" icon="cloud-upload" onPress={() => router.push('/sat/import')} style={{ marginBottom: spacing.md }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md }}>
        {summaries.map((x) => <Chip key={x.year} label={String(x.year)} selected={x.year === s.year} onPress={() => setPicked({ from: params.year, year: x.year })} />)}
      </View>

      <Result s={s} current={s.year >= thisYear} />
      <Questions s={s} />
      {s.result && <Steps s={s} />}

      {s.byIssuer.length > 0 && (
        <>
          <SectionHeader title={`Facturas de ${s.year}`} />
          <Card style={{ paddingVertical: 4 }}>
            {shown.map((e, i) => (
              <View key={e.rfc}>
                {i > 0 && <Divider />}
                <Issuer issuer={e} medical={sat.data!.medical.get(e.rfc)} />
              </View>
            ))}
            {(allIssuers || shown.length < s.byIssuer.length) && (
              <Pressable onPress={() => setAllIssuers(!allIssuers)} style={{ paddingVertical: spacing.md }}>
                <T color={c.primary} center style={{ fontWeight: '700' }}>{allIssuers ? 'Ver menos' : `Ver los ${s.byIssuer.length} emisores`}</T>
              </Pressable>
            )}
          </Card>
          <Card style={{ paddingVertical: spacing.sm }}>
            {s.byEffect.map((e) => <Line key={e.effect} label={`${EFFECTS[e.effect]} · ${e.count}`} value={money(e.total)} />)}
            {s.cancelled.length > 0 && <Line label={`Canceladas · ${s.cancelled.length} (no se suman)`} value={money(s.cancelled.reduce((n, x) => n + x.total, 0))} />}
          </Card>
        </>
      )}

      <SectionHeader title="Todos los años" action="Descargar" onAction={() => exportCsvFile('Resumen SAT', summaryCsv(summaries)).catch((e) => Alert.alert('No se pudo descargar', (e as Error).message))} />
      <YearsTable list={summaries} />
      <Tariff s={s} />

      <T variant="small" center style={{ marginVertical: spacing.md }}>
        Es una estimación para ingresos solo por sueldos, con la tarifa anual publicada por el SAT. El monto oficial es el de tu declaración. 🔒 Solo tú ves esta pantalla.
      </T>
      <Button title="Borrar mis datos del SAT" small variant="ghost" onPress={onDelete} loading={remove.isPending} />
    </Screen>
  );
}

function Line({ label, value, strong, color }: { label: string; value: string; strong?: boolean; color?: string }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, paddingVertical: 5 }}>
      <T variant="small" style={{ flex: 1, color: strong ? c.text : c.textMuted, fontWeight: strong ? '700' : '400' }}>{label}</T>
      <T variant="small" style={{ color: color ?? c.text, fontWeight: strong ? '700' : '600', fontVariant: ['tabular-nums'] }}>{value}</T>
    </View>
  );
}

function Result({ s, current }: { s: YearSummary; current: boolean }) {
  const c = useColors();
  const edit = () => router.push(`/sat/year?year=${s.year}`);
  if (!s.result)
    return (
      <Card style={{ borderColor: c.warning, borderWidth: 1 }}>
        <T variant="h3">{TARIFFS[s.year] ? `Falta tu sueldo de ${s.year}` : `Aún no hay tarifa para ${s.year}`}</T>
        <T variant="small" style={{ marginVertical: spacing.sm }}>
          {!TARIFFS[s.year]
            ? 'La app calcula de 2021 a 2026. Aun así puedes ver tus facturas.'
            : s.payrollNet > 0
              ? `Tus recibos suman ${money(s.payrollNet)} ya depositados, pero el cálculo necesita el ingreso antes de descuentos. Escribe tres números, o sube los XML de tu nómina.`
              : 'Escribe tu ingreso anual, lo exento y el ISR que te retuvieron.'}
        </T>
        {TARIFFS[s.year] && <Button title={`Completar ${s.year}`} icon="create" small onPress={edit} />}
        {s.medicalTotal > 0 && <T variant="small" style={{ marginTop: spacing.sm }}>Llevas {money(s.medicalTotal)} en gastos médicos deducibles.</T>}
      </Card>
    );
  const r = s.result;
  const refund = r.balance <= 0;
  if (s.estimate) return <Provisional s={s} current={current} />;
  return (
    <Card style={{ borderColor: refund ? c.income : c.warning, borderWidth: 1 }}>
      <T variant="small">{current ? `Así vas en ${s.year}: ` : ''}{refund ? 'Saldo a favor estimado' : 'ISR a cargo estimado'}</T>
      <T variant="h1" color={refund ? c.income : c.text}>{money(Math.abs(r.balance))}</T>
      <T variant="small">
        {refund ? 'Te retuvieron más ISR del que te tocaba.' : 'Te retuvieron menos ISR del que te tocaba.'}
        {r.saved > 0 ? ` Tus deducciones te bajan ${money(r.saved, false)} de impuesto.` : ''}
      </T>
      <T variant="small" style={{ marginTop: 6 }}>
        {r.lost > 0
          ? `Pasaste el límite de deducciones por ${money(r.lost, false)}; eso ya no cuenta.`
          : `Todavía ${current ? 'puedes' : 'podías'} deducir ${money(r.room, false)} más antes del límite.`}
      </T>
      <Button title={s.source === 'xml' ? 'Datos de tus XML · agregar hipoteca' : 'Cambiar mis datos'} icon="create" small variant="secondary" style={{ marginTop: spacing.md }} onPress={edit} />
    </Card>
  );
}

/** Cifra redondeada a propósito: es una estimación y se dice en qué se basa. */
function Provisional({ s, current }: { s: YearSummary; current: boolean }) {
  const c = useColors();
  const r = s.result!;
  const e = s.estimate!;
  const refund = r.balance <= 0;
  const near = (n: number) => money(Math.round(Math.abs(n) / 100) * 100, false);
  return (
    <Card style={{ borderColor: c.warning, borderWidth: 1 }}>
      <T variant="small">{current ? `Así vas en ${s.year}: ` : `${s.year}: `}{refund ? 'devolución aproximada' : 'a pagar, aproximado'}</T>
      <T variant="h1" color={refund ? c.income : c.text}>≈ {near(r.balance)}</T>
      <T variant="small">
        Cálculo provisional. {e.from === 'year' ? `Parte de lo que te depositaron y supone descuentos como los de ${e.refYear}.` : 'Parte de los XML de nómina que subiste y completa los demás recibos.'}
        {e.margin ? ` Probado con tus años anteriores, falló hasta por ${near(e.margin)}.` : ''}
      </T>
      {e.mortgage && <T variant="small" style={{ marginTop: 6 }}>Cuenta {money(s.mortgage, false)} de interés real de hipoteca, igual que en {e.refYear}, hasta que pongas el de tu constancia.</T>}
      {e.share < 0.95 && <T variant="small" style={{ marginTop: 6 }}>Solo cuenta las semanas con nómina: cerca de {Math.round(e.share * 52)} de 52.</T>}
      {e.pending > 0 && <T variant="small" style={{ marginTop: 6 }}>Incluye {e.pending === 1 ? 'un recibo' : `${e.pending} recibos`} de aquí a diciembre que aún no agregas.</T>}
      <T variant="small" style={{ marginTop: 6, color: c.text }}>
        {e.from === 'year' ? 'Para afinarlo, sube el XML de uno o varios recibos de este año. Con todos, el cálculo sale completo.' : `Faltan ${s.payrollMissingXml} XML para que salga completo.`}
      </T>
      <Button title="Subir XML de nómina" icon="cloud-upload" small style={{ marginTop: spacing.md }} onPress={() => router.push('/sat/import')} />
      <Button title="Escribir mis datos exactos" icon="create" small variant="secondary" style={{ marginTop: spacing.sm }} onPress={() => router.push(`/sat/year?year=${s.year}`)} />
    </Card>
  );
}

function Questions({ s }: { s: YearSummary }) {
  const c = useColors();
  const set = useSetMedical();
  if (!s.undecided.length) return null;
  const answer = (rfc: string, medical: boolean) => set.mutate({ rfc, medical }, { onError: (e) => Alert.alert('No se pudo guardar', e.message) });
  return (
    <>
      <SectionHeader title="¿Fueron gastos médicos?" />
      <Card>
        <T variant="small">Consultas, dentista, psicología, nutrición, análisis y hospital. Contesta que sí solo si pagaste con tarjeta o transferencia: en efectivo no se deduce.</T>
        {s.undecided.map((e) => (
          <View key={e.rfc} style={{ marginTop: spacing.md }}>
            <T style={{ fontWeight: '600' }} numberOfLines={2}>{e.name}</T>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
              <T variant="small" style={{ flex: 1, color: c.text }}>{money(e.amount)} · {e.invoices.length === 1 ? '1 factura' : `${e.invoices.length} facturas`}</T>
              <Button title="Sí" small variant="success" disabled={set.isPending} onPress={() => answer(e.rfc, true)} />
              <Button title="No" small variant="secondary" disabled={set.isPending} onPress={() => answer(e.rfc, false)} />
            </View>
          </View>
        ))}
      </Card>
    </>
  );
}

function Steps({ s }: { s: YearSummary }) {
  const r = s.result!;
  const about = s.estimate ? ' (estimado)' : '';
  return (
    <>
      <SectionHeader title={s.estimate ? 'Cómo sale, aproximado' : 'Cómo sale'} />
      <Card>
        <Line label={`Ingreso anual${about}`} value={money(s.income)} />
        <Line label={`− Ingreso exento${about}`} value={money(s.exempt)} />
        <Line label="Acumulable" value={money(r.taxableIncome)} strong />
        <Divider />
        <Line label="Gastos médicos (de tus facturas)" value={money(s.medicalTotal)} />
        <Line label={s.estimate?.mortgage ? `Interés real de hipoteca (como en ${s.estimate.refYear})` : 'Interés real de tu hipoteca'} value={money(s.mortgage)} />
        {s.other > 0 && <Line label="Seguro médico y funerarios" value={money(s.other)} />}
        {r.lost > 0 && <Line label={`Límite del año: ${money(r.cap)}`} value={`−${money(r.lost)}`} />}
        {s.uncapped > 0 && <Line label="Colegiaturas, donativos y retiro" value={money(s.uncapped)} />}
        <Line label="− Deducciones" value={money(r.deductions)} strong />
        <Divider />
        <Line label="Base gravable" value={money(r.base)} strong />
        <Line label="− Límite inferior" value={money(r.lower)} />
        <Line label={`Excedente × ${r.pct}%`} value={money(r.marginal)} />
        <Line label="+ Cuota fija" value={money(r.fixed)} />
        <Line label="ISR causado" value={money(r.tax)} strong />
        <Line label={`− ISR que te retuvieron${about}`} value={money(s.withheld)} />
        <Divider />
        <Line label={r.balance <= 0 ? 'Saldo a favor' : 'ISR a cargo'} value={money(Math.abs(r.balance))} strong />
      </Card>
    </>
  );
}

function Issuer({ issuer, medical }: { issuer: IssuerTotal; medical: boolean | undefined }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const setMedical = useSetMedical();
  const exclude = useExcludeInvoice();
  const onError = (e: Error) => Alert.alert('No se pudo guardar', e.message);
  const purchases = issuer.invoices.some((x) => x.effect === 'I');
  return (
    <View>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 }}>
        <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={14} color={c.textMuted} />
        <View style={{ flex: 1 }}>
          <T variant="small" style={{ color: c.text, fontWeight: '600' }} numberOfLines={open ? 3 : 1}>{issuer.name || issuer.rfc}</T>
          {medical && <T variant="small" color={c.income}>✓ Gasto médico</T>}
        </View>
        <T variant="small" style={{ color: c.text, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{money(issuer.amount)}</T>
      </Pressable>
      {open && (
        <View style={{ paddingLeft: 22, paddingBottom: spacing.sm }}>
          <T variant="small">{issuer.rfc}</T>
          {purchases && (
            <Button
              title={medical ? 'No es gasto médico' : 'Es gasto médico deducible'}
              small variant="secondary" style={{ marginVertical: spacing.sm }} loading={setMedical.isPending}
              onPress={() => setMedical.mutate({ rfc: issuer.rfc, medical: !medical }, { onError })}
            />
          )}
          {issuer.invoices.map((x) => {
            const can = medical && x.effect === 'I' && !isCash(x);
            const on = can && !x.excluded;
            return (
              <Pressable
                key={x.uuid}
                disabled={!can || exclude.isPending}
                onPress={() => exclude.mutate({ uuid: x.uuid, excluded: !x.excluded }, { onError })}
                accessibilityRole={can ? 'checkbox' : undefined}
                accessibilityState={can ? { checked: on } : undefined}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: can ? 8 : 4 }}
              >
                {can && <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? c.primary : c.textMuted} />}
                <T variant="small" style={{ flex: 1 }}>
                  {x.issued_on.split('-').reverse().join('/')} · {EFFECTS[x.effect]}{isCash(x) ? ' · en efectivo, no deducible' : ''}
                </T>
                <T variant="small" style={{ color: c.text, fontVariant: ['tabular-nums'] }}>{money(x.total)}</T>
              </Pressable>
            );
          })}
          {medical && <T variant="small">Desmarca las que pagaste en efectivo.</T>}
        </View>
      )}
    </View>
  );
}

const CELL = { height: 34, justifyContent: 'center' } as const;

/** Un renglón por concepto y una columna por año, como en una hoja de cálculo. */
function YearsTable({ list }: { list: YearSummary[] }) {
  const c = useColors();
  const cell = (v: number | null) => (v === null ? '—' : money(v, false));
  return (
    <Card style={{ flexDirection: 'row', paddingRight: 0, paddingVertical: spacing.sm }}>
      <View style={{ width: 128 }}>
        <View style={CELL}><T variant="small">Año</T></View>
        {SUMMARY_ROWS.map((r) => (
          <View key={r.label} style={[CELL, { borderTopWidth: 1, borderColor: c.border }]}>
            <T variant="small" numberOfLines={2} style={{ fontSize: 11, color: r.strong ? c.text : c.textMuted, fontWeight: r.strong ? '700' : '400' }}>{r.label}</T>
          </View>
        ))}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ paddingRight: spacing.lg }}>
        {list.map((s) => (
          <View key={s.year} style={{ width: 88 }}>
            <View style={[CELL, { alignItems: 'flex-end' }]}><T variant="small" style={{ color: c.text, fontWeight: '700' }}>{s.estimate ? '≈ ' : ''}{s.year}</T></View>
            {SUMMARY_ROWS.map((r, i) => {
              const v = r.get(s);
              const last = i === SUMMARY_ROWS.length - 1;
              return (
                <View key={r.label} style={[CELL, { alignItems: 'flex-end', borderTopWidth: 1, borderColor: c.border }]}>
                  <T variant="small" style={{ color: last && v !== null && v <= 0 ? c.income : c.text, fontWeight: r.strong ? '700' : '400', fontVariant: ['tabular-nums'] }}>{cell(v)}</T>
                </View>
              );
            })}
          </View>
        ))}
      </ScrollView>
    </Card>
  );
}

function Tariff({ s }: { s: YearSummary }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const rows = TARIFFS[s.year];
  if (!rows) return null;
  return (
    <Card>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={{ flexDirection: 'row', alignItems: 'center' }}>
        <T style={{ flex: 1, fontWeight: '700' }}>Tabla ISR anual {s.year}</T>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={c.textMuted} />
      </Pressable>
      {open && (
        <View style={{ marginTop: spacing.sm }}>
          <Cells values={['Límite inferior', 'Cuota fija', '%']} muted />
          {rows.map(([lower, fixed, pct]) => (
            <View key={lower} style={{ backgroundColor: s.result?.lower === lower ? c.primary + '22' : undefined }}>
              <Cells values={[money(lower), money(fixed), String(pct)]} />
            </View>
          ))}
          {s.result && <T variant="small" style={{ marginTop: spacing.sm }}>Marcado: el renglón que te toca.</T>}
        </View>
      )}
    </Card>
  );
}

function Cells({ values, muted }: { values: string[]; muted?: boolean }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', paddingVertical: 5, paddingHorizontal: 4 }}>
      {values.map((v, i) => (
        <T key={i} variant="small" style={{ flex: i === 2 ? 0.5 : 1, textAlign: i ? 'right' : 'left', color: muted ? c.textMuted : c.text, fontVariant: ['tabular-nums'] }}>{v}</T>
      ))}
    </View>
  );
}
