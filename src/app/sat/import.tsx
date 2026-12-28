import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, View } from 'react-native';
import { Button, Card, Divider, Input, Loading, Screen, SectionHeader, T } from '@/components/ui';
import { useImportInvoices, useSat } from '@/hooks/sat';
import { money } from '@/lib/format';
import { EFFECTS, ownInvoices, parseFile, parseText, type Effect, type ParsedInvoice } from '@/lib/satCore';
import { canPickFiles, pickStatementFiles } from '@/lib/statements';
import { spacing, useColors } from '@/lib/theme';

const toBytes = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));

export default function SatImport() {
  const c = useColors();
  const sat = useSat();
  const save = useImportInvoices();
  const [found, setFound] = useState<{ invoices: ParsedInvoice[]; bad: number; errors: string[] } | null>(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  if (sat.isLoading) return <Loading />;

  const saved = sat.data?.invoices ?? [];
  const known = new Map(saved.map((x) => [x.uuid, x]));
  const own = found && ownInvoices(found.invoices, saved[0]?.receiver_rfc ?? null);
  const fresh = own?.invoices.filter((x) => !known.has(x.uuid)).length ?? 0;
  const years = own ? [...new Set(own.invoices.map((x) => x.issued_on.slice(0, 4)))].sort() : [];

  function show(r: { invoices: ParsedInvoice[]; bad: number }, errors: string[] = []) {
    setFound({ ...r, errors });
  }

  async function files() {
    setBusy(true);
    try {
      const picked = await pickStatementFiles();
      if (!picked.length) return;
      const out = { invoices: [] as ParsedInvoice[], bad: 0 };
      const errors: string[] = [];
      for (const f of picked) {
        // Un archivo con problemas no detiene a los demás
        try {
          const r = parseFile(toBytes(f.base64));
          if (!r.invoices.length && !r.bad) errors.push(`${f.name}: no encontré facturas.`);
          out.invoices.push(...r.invoices);
          out.bad += r.bad;
        } catch (e) {
          errors.push(`${f.name}: ${(e as Error).message}`);
        }
      }
      show(out, errors);
    } catch (e) {
      Alert.alert('No se pudo abrir', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function readPasted(text: string) {
    const r = parseText(text);
    show(r, r.invoices.length ? [] : ['No encontré facturas en ese texto. Copia la tabla completa, con el folio fiscal de cada una.']);
  }

  async function paste() {
    try {
      const text = await Clipboard.getStringAsync();
      if (!text.trim()) return Alert.alert('No hay nada copiado', 'Copia la tabla primero y vuelve aquí.');
      readPasted(text);
    } catch {
      Alert.alert('No se pudo leer lo copiado', 'Mantén presionado el recuadro de abajo y elige Pegar.');
    }
  }

  async function onSave() {
    try {
      await save.mutateAsync(own!.invoices);
      router.dismissTo(`/sat?year=${years.at(-1)}`);
    } catch (e) {
      Alert.alert('No se pudo guardar todo', `${(e as Error).message}\n\nPuedes intentarlo de nuevo: nada se repite.`);
    }
  }

  return (
    <Screen edges={[]}>
      <Card>
        <T style={{ fontWeight: '700' }}>Pega tu tabla de facturas</T>
        <T variant="small" style={{ marginTop: 6, marginBottom: spacing.md }}>
          Sirve la de tu hoja de cálculo o la del portal del SAT. Selecciónala completa, cópiala y toca el botón.
        </T>
        <Button title="Pegar tabla" icon="clipboard" onPress={paste} disabled={busy} />
        <View style={{ height: spacing.md }} />
        <Input
          value={pasted}
          onChangeText={(t) => {
            setPasted(t);
            if (t.length > 60) readPasted(t);
          }}
          placeholder="O pégala aquí"
          multiline
          style={{ height: 64 }}
          accessibilityLabel="Tabla de facturas"
        />
        {canPickFiles && <Button title="Elegir archivos" icon="document-text" variant="secondary" onPress={files} loading={busy} />}
        <T variant="small" style={{ marginTop: spacing.sm }}>XML, ZIP del SAT, Excel (.xlsx) o CSV. Puedes elegir varios.</T>
      </Card>

      {found && (
        <>
          <SectionHeader title="Lo que encontré" />
          <Card style={{ borderColor: own!.invoices.length ? c.income : c.warning, borderWidth: 1 }}>
            {own!.invoices.length > 0 && (
              <>
                <T variant="h3">{own!.invoices.length} facturas de {years.length > 1 ? `${years[0]} a ${years.at(-1)}` : years[0]}</T>
                <T variant="small" style={{ marginVertical: 4 }}>
                  RFC {own!.rfc}. {fresh === own!.invoices.length ? 'Todas son nuevas.' : fresh ? `${fresh} son nuevas; las demás se actualizan.` : 'Ya las tenías; se actualizan.'}
                </T>
                {(Object.keys(EFFECTS) as Effect[]).map((e) => {
                  const list = own!.invoices.filter((x) => x.effect === e && x.active !== false);
                  return list.length ? (
                    <View key={e}>
                      <Divider />
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 }}>
                        <T variant="small">{EFFECTS[e]} · {list.length}</T>
                        <T variant="small" style={{ color: c.text, fontWeight: '700' }}>{money(list.reduce((s, x) => s + x.total, 0))}</T>
                      </View>
                    </View>
                  ) : null;
                })}
                {own!.invoices.some((x) => x.active === false) && (
                  <T variant="small">{own!.invoices.filter((x) => x.active === false).length} canceladas: se guardan, pero no se suman.</T>
                )}
              </>
            )}
            {own!.others > 0 && <T variant="small" color={c.warning} style={{ marginTop: 6 }}>⚠️ {own!.others} son de otro RFC y no se van a guardar. Cada persona sube las suyas desde su cuenta.</T>}
            {found.bad > 0 && <T variant="small" color={c.warning} style={{ marginTop: 6 }}>⚠️ {found.bad} no se pudieron leer completas y quedaron fuera.</T>}
            {found.errors.map((e) => <T key={e} variant="small" color={c.expense} style={{ marginTop: 6 }}>{e}</T>)}
          </Card>
          {own!.invoices.length > 0 && <Button title={`Guardar ${own!.invoices.length} facturas`} icon="checkmark" variant="success" onPress={onSave} loading={save.isPending} disabled={busy} />}
        </>
      )}

      <SectionHeader title="¿De dónde las saco?" />
      <Card>
        <T variant="small">
          1. Entra al portal de facturas del SAT con tu RFC y contraseña.{'\n'}
          2. Toca «Consultar facturas recibidas» y elige año y mes.{'\n'}
          3. Descarga los XML, o copia la tabla de resultados.{'\n\n'}
          Con los XML de tu nómina la app calcula sola tu ingreso, lo exento y el ISR que te retuvieron. Con la tabla, esos tres números los escribes tú.
        </T>
        <Button title="Abrir portal del SAT" icon="open" small variant="secondary" style={{ marginTop: spacing.md }} onPress={() => Linking.openURL('https://portalcfdi.facturaelectronica.sat.gob.mx/')} />
        <T variant="small" style={{ marginTop: spacing.md }}>🔒 Se leen en tu teléfono, sin inteligencia artificial. Solo tú ves tus facturas: no se comparten con tu grupo. La app nunca te pide la contraseña del SAT.</T>
      </Card>
    </Screen>
  );
}
