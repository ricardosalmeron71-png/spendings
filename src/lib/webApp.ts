import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { invokeFunction, supabase, unwrap } from './supabase';

/**
 * App web instalada en el celular: instalación y avisos con la app cerrada (Web Push).
 * En la app nativa (APK) nada de esto aplica: ahí se usan expo-notifications.
 */

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
declare global {
  interface Window {
    __installPrompt?: InstallPrompt | null;
    __openScreen?: string | null;
  }
}

export type InstallMode =
  | 'installed' // ya se abrió desde su ícono, o es la app nativa
  | 'prompt' // el navegador permite instalar con un botón
  | 'ios' // iPhone/iPad: solo desde el menú Compartir
  | 'menu'; // otro navegador: desde su menú

export type PushState = 'unsupported' | 'blocked' | 'off' | 'on';

const isWeb = Platform.OS === 'web' && typeof window !== 'undefined';
const OFF_KEY = 'web-push-off'; // la persona los apagó a propósito: no reactivar solos

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function installMode(): InstallMode {
  if (!isWeb) return 'installed';
  if (window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) return 'installed';
  if (window.__installPrompt) return 'prompt';
  return isIOS() ? 'ios' : 'menu';
}

export function useInstall() {
  const [mode, setMode] = useState<InstallMode>(installMode);
  const [justInstalled, setJustInstalled] = useState(false);
  useEffect(() => {
    if (!isWeb) return;
    const update = () => setMode(installMode());
    const done = () => {
      window.__installPrompt = null;
      setJustInstalled(true);
    };
    window.addEventListener('installable', update);
    window.addEventListener('appinstalled', done);
    return () => {
      window.removeEventListener('installable', update);
      window.removeEventListener('appinstalled', done);
    };
  }, []);

  async function install() {
    const p = window.__installPrompt;
    if (!p) return;
    await p.prompt();
    await p.userChoice;
    window.__installPrompt = null; // cada aviso del navegador sirve una sola vez
    setMode(installMode());
  }
  return { mode, justInstalled, install };
}

const pushSupported = () => isWeb && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function registration() {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error('Recarga la página e inténtalo de nuevo.');
  return reg.active ? reg : navigator.serviceWorker.ready;
}

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

function keyBytes(base64url: string) {
  const raw = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) =>
  !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

async function subscribe() {
  const { publicKey } = await invokeFunction<{ publicKey: string }>('fin-push', { action: 'key' });
  const key = keyBytes(publicKey);
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = sub.toJSON();
  unwrap(await supabase.rpc('save_web_push', { p_endpoint: endpoint, p_p256dh: keys?.p256dh, p_auth: keys?.auth }));
}

/** Se llama desde un botón: el permiso va primero porque iPhone solo lo muestra como respuesta a un toque. */
export async function enableWebPush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  await subscribe();
  await AsyncStorage.removeItem(OFF_KEY);
  return 'on';
}

/** Al iniciar sesión: si ya había dado permiso, este celular queda a nombre de quien entró. */
export async function refreshWebPush() {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  if (await AsyncStorage.getItem(OFF_KEY)) return;
  await subscribe();
}

/** Deja de recibir avisos en este celular. */
export async function removeWebPush() {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await supabase.from('web_push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

export async function disableWebPush() {
  await AsyncStorage.setItem(OFF_KEY, '1');
  await removeWebPush();
}

export const sendTestPush = () => invokeFunction<{ sent: number }>('fin-push', { action: 'test' });

/** Pantalla pedida por un aviso o acceso directo al abrir la app (la guarda public/index.html). Solo se entrega una vez. */
export function takePendingScreen() {
  if (!isWeb) return null;
  const screen = window.__openScreen;
  window.__openScreen = null;
  return screen && /^\/[\w-]/.test(screen) ? screen : null;
}

/** El usuario tocó un aviso con la app ya abierta. */
export function onNotificationOpen(cb: (screen: string) => void) {
  if (!isWeb || !('serviceWorker' in navigator)) return () => {};
  const listener = (e: MessageEvent) => {
    if (typeof e.data?.screen === 'string') cb(e.data.screen);
  };
  navigator.serviceWorker.addEventListener('message', listener);
  return () => navigator.serviceWorker.removeEventListener('message', listener);
}
