import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { Button, Card, IconCircle, T } from '@/components/ui';
import { disableWebPush, enableWebPush, getPushState, sendTestPush, useInstall, type PushState } from '@/lib/webApp';
import { spacing, useColors } from '@/lib/theme';

const HIDE_KEY = 'web-app-card-hidden';
const message = (e: unknown) => (e instanceof Error ? e.message : 'Inténtalo de nuevo.');

function Header({ icon, title, body }: { icon: string; title: string; body: string }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
      <IconCircle icon={icon} color={c.primary} size={42} />
      <View style={{ flex: 1 }}>
        <T style={{ fontWeight: '700' }}>{title}</T>
        <T variant="small">{body}</T>
      </View>
    </View>
  );
}

/** Instalar la app en el celular. No muestra nada si ya está instalada. */
export function InstallCard({ onHide }: { onHide?: () => void }) {
  const { mode, justInstalled, install } = useInstall();
  if (mode === 'installed') return null;
  if (justInstalled) {
    return (
      <Card>
        <Header icon="checkmark-circle" title="¡Instalada!" body="Busca el ícono $$ en tu celular, ábrela desde ahí y activa los avisos." />
      </Card>
    );
  }
  return (
    <Card>
      <Header icon="phone-portrait" title="Instala la app en tu celular" body="Queda con su ícono, a pantalla completa, y se actualiza sola." />
      {mode === 'ios' && (
        <T variant="small" style={{ marginTop: spacing.md }}>
          En Safari: toca <T variant="small" style={{ fontWeight: '700' }}>Compartir</T> (cuadro con flecha) →{' '}
          <T variant="small" style={{ fontWeight: '700' }}>Agregar a inicio</T>. Después ábrela desde su ícono; los avisos solo funcionan ahí.
        </T>
      )}
      {mode === 'menu' && (
        <T variant="small" style={{ marginTop: spacing.md }}>
          En Chrome: menú <T variant="small" style={{ fontWeight: '700' }}>⋮</T> →{' '}
          <T variant="small" style={{ fontWeight: '700' }}>Agregar a la pantalla principal</T> → Instalar.
        </T>
      )}
      {mode === 'prompt' && <Button title="Instalar" icon="download" onPress={() => { install().catch(() => {}); }} style={{ marginTop: spacing.md }} />}
      {onHide && <Button title="Ahora no" variant="ghost" onPress={onHide} />}
    </Card>
  );
}

/** Activar los avisos con la app cerrada. `compact`: solo aparece si falta activarlos. */
export function PushCard({ compact = false }: { compact?: boolean }) {
  const { mode } = useInstall();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getPushState().then(setState).catch(() => setState('unsupported'));
  }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      Alert.alert('No se pudo', message(e));
    } finally {
      setBusy(false);
    }
  }

  if (!state || (compact && state !== 'off')) return null;

  if (state === 'unsupported') {
    return (
      <Card>
        <Header
          icon="notifications-off"
          title="Avisos no disponibles aquí"
          body={mode === 'ios' ? 'En iPhone primero instala la app y ábrela desde su ícono (iOS 16.4 o más nuevo).' : 'Este navegador no permite avisos. Prueba con Chrome.'}
        />
      </Card>
    );
  }
  if (state === 'blocked') {
    return (
      <Card>
        <Header icon="notifications-off" title="Los avisos están bloqueados" body="Actívalos en los ajustes de tu celular: Aplicaciones → spendings$$ (o Chrome) → Notificaciones. Luego vuelve a abrir la app." />
      </Card>
    );
  }
  if (state === 'off') {
    return (
      <Card>
        <Header icon="notifications" title="Activa los avisos" body="Pagos por vencer, ingresos pendientes y movimientos del grupo, aunque la app esté cerrada." />
        <Button title="Activar avisos" loading={busy} onPress={() => run(async () => setState(await enableWebPush()))} style={{ marginTop: spacing.md }} />
      </Card>
    );
  }
  return (
    <Card>
      <Header icon="checkmark-circle" title="Avisos activados en este celular" body="Llegan aunque la app esté cerrada." />
      <Button
        title="Enviar aviso de prueba"
        variant="secondary"
        loading={busy}
        style={{ marginTop: spacing.md }}
        onPress={() =>
          run(async () => {
            const { sent } = await sendTestPush();
            if (!sent) throw new Error('El aviso no salió. Desactívalos y vuelve a activarlos.');
          })
        }
      />
      <Button title="Desactivar" variant="ghost" onPress={() => run(async () => { await disableWebPush(); setState('off'); })} />
    </Card>
  );
}

/** En Inicio: primero instalar, luego activar avisos. En la app nativa no aparece. */
export function WebAppSetup() {
  const { mode } = useInstall();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    AsyncStorage.getItem(HIDE_KEY).then((v) => setHidden(v === '1')).catch(() => setHidden(false));
  }, []);
  if (Platform.OS !== 'web') return null;
  if (mode === 'installed') return <PushCard compact />;
  if (hidden) return null;
  return (
    <InstallCard
      onHide={() => {
        setHidden(true);
        AsyncStorage.setItem(HIDE_KEY, '1').catch(() => {});
      }}
    />
  );
}
