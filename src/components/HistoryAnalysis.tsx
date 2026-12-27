import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { useGroup } from '@/lib/session';
import { invokeFunction } from '@/lib/supabase';
import { spacing, useColors } from '@/lib/theme';
import { RichText } from './RichText';
import { Button, Card, IconCircle, T } from './ui';

const QUESTION =
  'Analiza mi historial completo de los últimos 12 meses. Dime: 1) en qué se me va más el dinero y cómo ha cambiado mes a mes, ' +
  '2) qué cargos se repiten y cuáles podría cancelar, 3) comisiones o intereses que estoy pagando, ' +
  '4) meses raros y qué los causó, y 5) tres acciones concretas con cuánto ahorraría en cada una. ' +
  'Usa solo mis datos reales y avísame si faltan meses o cuentas. Puedes extenderte hasta 350 palabras.';

/** Análisis con IA de todo el historial. También queda guardado en la conversación del Asistente. */
export function HistoryAnalysis() {
  const c = useColors();
  const qc = useQueryClient();
  const { groupId, userId } = useGroup();
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      const res = await invokeFunction<{ reply: string }>('fin-assistant', { group_id: groupId, message: QUESTION });
      setReply(res.reply);
      qc.invalidateQueries({ queryKey: ['assistant', groupId, userId] });
    } catch (e) {
      Alert.alert('No se pudo analizar', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center', marginBottom: spacing.md }}>
        <IconCircle icon="sparkles" color={c.primary} />
        <View style={{ flex: 1 }}>
          <T style={{ fontWeight: '700' }}>Análisis de tu historial</T>
          <T variant="small">Fin revisa tus últimos 12 meses y te dice dónde ajustar.</T>
        </View>
      </View>
      {reply && (
        <View style={{ marginBottom: spacing.md }}>
          <RichText text={reply} color={c.text} />
        </View>
      )}
      <Button title={reply ? 'Volver a analizar' : 'Analizar mi historial'} variant={reply ? 'secondary' : 'primary'} small onPress={run} loading={busy} />
    </Card>
  );
}
