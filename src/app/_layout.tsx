import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { DarkTheme, DefaultTheme, router, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform, useColorScheme, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SetupRequired } from '@/components/SetupRequired';
import { Button, Loading, T } from '@/components/ui';
import { ensureChannels, registerPushToken } from '@/lib/notifications';
import { SessionProvider, useSession } from '@/lib/session';
import { isSupabaseConfigured } from '@/lib/supabase';
import { darkColors, lightColors } from '@/lib/theme';
import '@/lib/webAlert';
import { onNotificationOpen, refreshWebPush } from '@/lib/webApp';

SplashScreen.preventAutoHideAsync().catch(() => {});

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
});

function useNotificationNavigation() {
  useEffect(() => {
    if (Platform.OS === 'web') return onNotificationOpen((screen) => router.push(screen as never));
    const open = (data: Record<string, unknown> | undefined) => {
      const screen = data?.screen;
      if (typeof screen === 'string') setTimeout(() => router.push(screen as never), 300);
    };
    const last = Notifications.getLastNotificationResponse();
    if (last) open(last.notification.request.content.data);
    const sub = Notifications.addNotificationResponseReceivedListener((r) => open(r.notification.request.content.data));
    return () => sub.remove();
  }, []);
}

/** Si el servidor no contesta, explica qué pasa en vez de girar para siempre. */
function Starting() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(t);
  }, []);
  return (
    <View style={{ flex: 1 }}>
      <Loading />
      {slow && (
        <View style={{ position: 'absolute', left: 32, right: 32, bottom: 80, gap: 16 }}>
          <T center>Está tardando en conectarse. Revisa tu internet.</T>
          {Platform.OS === 'web' && <Button title="Reintentar" icon="refresh" onPress={() => window.location.reload()} />}
        </View>
      )}
    </View>
  );
}

function RootNavigator() {
  const { session, loading, groups } = useSession();
  const scheme = useColorScheme();
  const c = scheme === 'dark' ? darkColors : lightColors;
  useNotificationNavigation();

  useEffect(() => {
    ensureChannels().catch(() => {});
  }, []);
  useEffect(() => {
    if (!session?.user.id) return;
    if (Platform.OS === 'web') refreshWebPush().catch(() => {});
    else registerPushToken(session.user.id).catch(() => {});
  }, [session?.user.id]);
  useEffect(() => {
    if (!loading) SplashScreen.hideAsync().catch(() => {});
  }, [loading]);

  if (loading) return <Starting />;
  const authed = !!session;
  const hasGroup = groups.length > 0;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerStyle: { backgroundColor: c.bg },
          headerTintColor: c.text,
          headerTitleStyle: { fontWeight: '700' },
          headerBackTitle: 'Atrás',
          contentStyle: { backgroundColor: c.bg },
        }}
      >
        <Stack.Protected guard={!authed}>
          <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={authed && !hasGroup}>
          <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={authed && hasGroup}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="more" options={{ title: 'Menú' }} />
          <Stack.Screen name="transaction/new" options={{ presentation: 'modal', title: 'Nuevo movimiento' }} />
          <Stack.Screen name="transaction/[id]" options={{ title: 'Detalle' }} />
          <Stack.Screen name="bills/index" options={{ title: 'Pagos recurrentes' }} />
          <Stack.Screen name="bills/[id]" options={{ presentation: 'modal', title: 'Pago recurrente' }} />
          <Stack.Screen name="loans/index" options={{ title: 'Créditos' }} />
          <Stack.Screen name="loans/[id]" options={{ title: 'Tabla de amortización' }} />
          <Stack.Screen name="loans/edit" options={{ title: 'Datos del crédito' }} />
          <Stack.Screen name="sat/index" options={{ title: 'SAT y devolución' }} />
          <Stack.Screen name="sat/import" options={{ title: 'Agregar facturas' }} />
          <Stack.Screen name="sat/year" options={{ title: 'Datos del año' }} />
          <Stack.Screen name="budgets" options={{ title: 'Presupuestos' }} />
          <Stack.Screen name="plan" options={{ title: 'Plan de gastos' }} />
          <Stack.Screen name="goals" options={{ title: 'Metas de ahorro' }} />
          <Stack.Screen name="metrics" options={{ title: 'Métricas' }} />
          <Stack.Screen name="categories" options={{ title: 'Categorías' }} />
          <Stack.Screen name="payment-methods" options={{ title: 'Formas de pago' }} />
          <Stack.Screen name="group" options={{ title: 'Mi grupo' }} />
          <Stack.Screen name="profile" options={{ title: 'Perfil y avatar' }} />
          <Stack.Screen name="notifications" options={{ title: 'Notificaciones' }} />
          <Stack.Screen name="reminders" options={{ title: 'Recordatorios' }} />
          <Stack.Screen name="import" options={{ title: 'Importar estados de cuenta' }} />
          <Stack.Screen name="categorize" options={{ title: 'Categorizar' }} />
          <Stack.Screen name="bank" options={{ title: 'Conexión bancaria' }} />
          <Stack.Screen name="join" options={{ presentation: 'modal', title: 'Unirse / crear grupo' }} />
        </Stack.Protected>
      </Stack>
    </View>
  );
}

export default function RootLayout() {
  const scheme = useColorScheme();
  if (!isSupabaseConfigured) return <SetupRequired />;
  return (
    <SafeAreaProvider>
      <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <RootNavigator />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
