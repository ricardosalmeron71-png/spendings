# Guía de instalación — spendings$$

Esta guía asume que usas tu proyecto de Supabase **`ingles`** (el mismo de tu app de inglés) y que todo se hace **desde el celular**, con el navegador y GitHub. Sin computadora.

## Cómo convive con la app de inglés

Todo lo de esta app queda aislado y con prefijo propio:

| Qué | Dónde queda |
|-----|-------------|
| Tablas, funciones y tipos | Esquema nuevo `finanzas` (no se toca `public`) |
| Fotos | Buckets `fin_evidence` y `fin_avatars` |
| Funciones del servidor | `fin-assistant`, `fin-scheduler`, `fin-belvo` |
| Secretos | `FIN_ANTHROPIC_API_KEY`, `FIN_CRON_SECRET` |
| Tareas programadas | Nombres que empiezan con `fin-` |

Lo único compartido son los **usuarios** (Authentication): quien ya tenga cuenta en la app de inglés puede entrar con el mismo correo y contraseña, y al entrar se le crea su perfil de finanzas.

⚠️ **No cambies** en Authentication ajustes como "Confirm email" ni proveedores: afectan también a la app de inglés.

---

## 0. Lo que necesitas (checklist)

| # | Qué | Para qué | Costo |
|---|-----|----------|-------|
| 1 | Tu proyecto Supabase `ingles` | Base de datos, login, fotos, cron | Ya lo tienes (gratis) |
| 2 | Cuenta en [expo.dev](https://expo.dev) | Compilar el APK | Gratis (pocas compilaciones al mes) |
| 3 | API key de Anthropic ([console.anthropic.com](https://console.anthropic.com)) | Asistente "Fin" | Pago por uso |
| 4 | Proyecto en [Firebase](https://console.firebase.google.com) | Push remotas en Android (opcional) | Gratis |
| 5 | *(Opcional)* Cuenta en [Belvo](https://belvo.com) | Conexión bancaria | Sandbox gratis |

Solo Android es gratis. En iPhone se necesita Apple Developer (99 USD al año).

---

## 1. Supabase: crear las tablas

1. Abre tu proyecto `ingles` → **SQL Editor → New query**.
2. Copia el contenido de `supabase/migrations/20261101000000_init.sql` desde GitHub (botón *Raw* → seleccionar todo → copiar) y pégalo.
3. Presiona **Run**. Debe terminar en "Success".

Es seguro para el proyecto de inglés: solo **crea** cosas nuevas dentro del esquema `finanzas`, los buckets `fin_*` y un disparador llamado `finanzas_on_auth_user_created` (a prueba de fallos: si algo falla, nunca bloquea un registro).

**Exponer el esquema en la API** (obligatorio):
- **Project Settings → API → Data API Settings → Exposed schemas** → agrega `finanzas` y guarda.

Copia también, de esa misma pantalla de API:
- `Project URL`: `https://bwdkfahrgvqfqxryjfll.supabase.co`
- `anon public key`
- el **Project ref**: `bwdkfahrgvqfqxryjfll` (la parte antes de `.supabase.co`)

En **Authentication → URL Configuration → Redirect URLs** agrega `finanzas://` (solo añade, no cambia nada existente).

## 1b. Segunda migración: avisos de movimientos de otros

Ejecuta también `supabase/migrations/20261101010000_notify_activity.sql` (mismo procedimiento: *Raw* → copiar → SQL Editor → Run). Con ella, cada gasto o ingreso que registre otra persona del grupo te llega como notificación; cada quien puede apagarlo en **Más → Mi grupo → "Avisarme de movimientos de otros"**.

## 1c. Tercera migración: importar meses viejos sin alertas

Ejecuta `supabase/migrations/20261227000000_import_no_old_alerts.sql`. Evita que importar estados de cuenta antiguos mande alertas de presupuesto de meses que ya pasaron. La importación funciona sin ella; solo importa si ya tienes presupuestos.

## 1d. Cuarta migración: avisos de la app instalada desde el navegador

Ejecuta `supabase/migrations/20261227010000_web_push.sql` y vuelve a desplegar las funciones. Crea dos tablas en `finanzas`: los celulares que activaron avisos y las llaves con que el servidor los firma (se generan solas).

## 2. Llaves y tokens

Consigue estos valores:

| Valor | Dónde se obtiene |
|-------|------------------|
| `SUPABASE_ACCESS_TOKEN` | supabase.com → foto de perfil → **Account → Access Tokens → Generate new token** |
| `FIN_ANTHROPIC_API_KEY` | console.anthropic.com → API Keys |
| `FIN_CRON_SECRET` | Invéntalo: una cadena larga y aleatoria (40+ caracteres, letras y números). Anótala, la usarás también en el paso 4 |
| `EXPO_TOKEN` | expo.dev → Account Settings → Access Tokens → Create |

## 3. Guardarlos en GitHub

En tu repositorio: **Settings → Secrets and variables → Actions → New repository secret**. Crea estos 7:

| Nombre | Valor |
|--------|-------|
| `SUPABASE_URL` | *(opcional: ya viene por defecto)* `https://bwdkfahrgvqfqxryjfll.supabase.co` |
| `SUPABASE_ANON_KEY` | la llave `anon public` |
| `SUPABASE_PROJECT_REF` | *(opcional: ya viene por defecto)* `bwdkfahrgvqfqxryjfll` |
| `SUPABASE_ACCESS_TOKEN` | el token de Supabase (también se acepta el nombre `FINANZAS_GITHUB`) |
| `FIN_ANTHROPIC_API_KEY` | tu llave de Anthropic |
| `FIN_CRON_SECRET` | tu cadena aleatoria |
| `EXPO_TOKEN` | el token de Expo |

## 4. Desplegar las funciones del servidor

1. En GitHub abre **Actions → Desplegar funciones de Supabase → Run workflow** (elige la rama `claude/eloquent-ramanujan-dsz763`).
2. Espera 2–4 minutos hasta que salga en verde. Esto sube `fin-assistant`, `fin-belvo` y `fin-scheduler` y guarda sus secretos.

## 5. Tareas programadas (avisos con la app cerrada)

1. `pg_cron`, `pg_net` y `supabase_vault` ya están activas en tu proyecto (las usa la app de inglés): no hay que activar nada.
2. Abre `supabase/cron.sql` en GitHub (*Raw*), cópialo y, antes de pegarlo en el **SQL Editor**, reemplaza:
   - `<<<TU-PROJECT-REF>>>` → `bwdkfahrgvqfqxryjfll`
   - `<<<EL MISMO VALOR QUE FIN_CRON_SECRET>>>` → tu cadena aleatoria
3. Ejecútalo **una sola vez**.

| Tarea | Cuándo | Qué hace |
|-------|--------|----------|
| `fin-push-queue` | cada minuto | Envía como push las notificaciones nuevas (gasto grande, ingreso, presupuesto, nuevo miembro…) |
| `fin-weekly-income` | cada hora | El **día configurado (jueves por defecto)**: 10:00 recuerda a quien no ha registrado; 20:00 avisa al grupo quién falta |
| `fin-bill-reminders` | diario 9:00 CDMX | Pagos por vencer y vencidos |
| `fin-monthly-summary` | día 1, 10:00 | Resumen del mes anterior |
| `fin-bank-sync` | cada 6 h | Importa movimientos bancarios (solo si configuras Belvo) |

La tarea `englishup-reminders` de la app de inglés no se toca; las mías conviven a su lado.

Además, la app programa **notificaciones locales** en el teléfono (pagos, recordatorio del jueves y diario) que funcionan con la app cerrada y sin internet.

> Plan gratis: Supabase pausa los proyectos tras ~1 semana sin actividad. La app de inglés y estas tareas lo mantienen activo, pero si lo pausan, reactívalo desde el dashboard.

## 6. Compilar e instalar el APK (Android)

1. En `app.json` (editar desde GitHub con el lápiz) cambia `com.tuempresa.finanzasgrupo` (2 veces) por un nombre tuyo, por ejemplo `com.salmeron.finanzas`. No se puede cambiar después de publicar.
2. **Actions → Compilar APK Android → Run workflow**.
3. En 15–25 minutos aparece un enlace de descarga en el resumen de la ejecución. Ábrelo en el celular, descarga el APK e instálalo (Android pedirá permitir instalar de fuentes desconocidas).

### Actualizaciones automáticas (sin volver a instalar el APK)

El APK incluye `expo-updates`. Después de instalarlo **una vez**:
- Cada cambio en `src/` o `assets/` que se suba a la rama dispara **Publicar actualización Android (por aire)**, y la web se republica sola.
- Los teléfonos descargan la actualización al **abrir la app** (si tarda más de 3 segundos, se aplica la siguiente vez que la abras).
- También puedes lanzarla a mano: **Actions → Publicar actualización Android → Run workflow**.

**Cuándo SÍ hay que compilar y reinstalar un APK nuevo:** si se agrega o actualiza una librería nativa, se cambian permisos o plugins, o se sube el número `version` de `app.json`. Una actualización por aire solo llega a los APK con la misma `version`; por eso, si cambian librerías nativas, hay que subir la `version` para que los APK viejos no reciban código que no soportan.

## 6b. App instalable desde el navegador (Android y iPhone, gratis)

Se instala desde la página, sin APK ni tiendas, y se actualiza sola: `https://ricardosalmeron71-png.github.io/spendings/`

1. **Android (Chrome):** abre la página y toca **Instalar** en la tarjeta de Inicio (o menú ⋮ → Agregar a la pantalla principal → Instalar).
2. **iPhone (Safari, iOS 16.4 o más nuevo):** Compartir → **Agregar a inicio**.
3. Abre la app **desde su ícono**, entra con tu cuenta y toca **Activar avisos**. Para probarlos: Inicio → Todo el menú → Instalar app y avisos → Enviar aviso de prueba.

Los avisos los manda el servidor aunque la app esté cerrada (pagos, ingresos de la semana, movimientos del grupo, presupuestos). Necesitan la migración 1d y la función `fin-push`. El recordatorio diario de "¿registraste tus gastos?" solo existe en el APK. Si usas esta versión y el APK en el mismo celular, pueden llegar avisos repetidos: deja solo una.

Para publicar la primera vez: **Actions → Publicar versión web (GitHub Pages) → Run workflow**, y en **Settings → Pages** elige la rama `gh-pages`. Después se publica sola con cada cambio.

## 7. Push del servidor en Android (opcional, gratis)

Sin esto, siguen funcionando los recordatorios locales; esto añade los avisos del grupo ("fulano no registró ingresos").

1. En Firebase crea un proyecto y agrega una app Android con tu nombre de paquete.
2. Descarga `google-services.json`, súbelo a la raíz del repositorio (**Add file → Upload files**) y en `app.json`, dentro de `android`, agrega `"googleServicesFile": "./google-services.json"`.
3. Firebase → Configuración → **Cuentas de servicio → Generar nueva clave privada**.
4. En expo.dev abre tu proyecto → **Credentials → Android → FCM V1** y sube ese archivo.
5. Vuelve a ejecutar el workflow del APK.

## 8. Conexión bancaria (opcional, Belvo)

⚠️ **Cobertura no confirmada:** la documentación pública de Belvo no lista bancos de México (solo Brasil, y empleo/fiscal en México), así que **HSBC y American Express México no están confirmados**. Antes de invertir tiempo aquí, pregunta a Belvo (soporte) si cubren tus bancos.

**Sandbox (gratis, solo para probar):** usa bancos de mentira que da Belvo. Para conectar **tus bancos reales** Belvo exige pasar a producción, que requiere contrato con ellos; pregunta precio y requisitos en belvo.com antes de contar con esto.

1. Crea cuenta en Belvo y, en su panel, genera llaves **sandbox** (Developers → API keys): un `id` y un `password` (Secret ID y Secret Password).
2. En GitHub, **Settings → Secrets and variables → Actions**, agrega:
   - `BELVO_SECRET_ID`
   - `BELVO_SECRET_PASSWORD`
   - `BELVO_ENV` con el valor `sandbox` (cámbialo a `production` cuando Belvo te habilite producción)
3. **Actions → Desplegar funciones de Supabase → Run workflow** (guarda las llaves en Supabase).
4. En la app Android: **Más → Conexión bancaria → Conectar banco**. Elige un banco de prueba y usa las credenciales de prueba que muestra Belvo.
5. Los movimientos llegan marcados "por revisar" y se sincronizan cada 6 horas. Revísalos en **Movimientos → Por revisar**.

La conexión solo funciona en la app Android instalada, no en la web ni en Expo Go.

## 8b. Importar estados de cuenta

En **Inicio → Subir estado de cuenta**. Necesita la función `fin-import` (la sube el flujo "Desplegar funciones de Supabase").
- **Archivos:** PDF, CSV o imágenes, hasta 6 MB. Excel no: guárdalo como CSV. Los PDF con contraseña hay que guardarlos sin ella.
- **App Android:** elegir PDF requiere un APK compilado después del 27 de diciembre de 2026. En la web funciona siempre.
- **Modelos:** lectura normal con `claude-haiku-5-5` (`FIN_IMPORT_MODEL`) y "Leer con más precisión" con `claude-opus-5-6` (`FIN_IMPORT_PRECISE_MODEL`).
- **Tope diario por persona:** `FIN_IMPORT_DAILY_LIMIT` (40), en la misma cuenta que el asistente (`FIN_ASSISTANT_DAILY_LIMIT`, 60).

## 9. Primer uso

1. Abre la app → crea cuenta (o entra con la de inglés) → **Crear grupo** (se cargan las categorías de tu hoja).
2. **Más → Mi grupo → Invitar**: comparte el código de 6 letras con Grecia.
3. **Más → Formas de pago**: "Nómina Ricardo", "HSBC 2Now", "AMEX", etc.
4. **Más → Pagos recurrentes**: luz, cable/internet, Spotify, Nissan Kicks, casa, etc.
5. **Más → Presupuestos → ✨ Sugerir con mi historial** (tras unas semanas de datos) y **Más → Plan de gastos**.

### Importar tu historial de Google Sheets (opcional)

Exporta la hoja como CSV y usa **Table Editor → esquema `finanzas` → `transactions` → Import data from CSV**. Columnas: `group_id`, `user_id`, `kind` (`income`/`expense`), `amount`, `description`, `occurred_on` (AAAA-MM-DD) y, opcional, `category_id`.

---

## Solución de problemas

| Síntoma | Causa probable |
|--------|----------------|
| "relation … does not exist" o la app no carga datos | Falta agregar `finanzas` en **Exposed schemas** (paso 1) |
| Pantalla "Falta conectar Supabase" | Faltan `SUPABASE_URL` / `SUPABASE_ANON_KEY` en los secretos al compilar |
| No llegan push del servidor | Falta el paso 7, o el cron (paso 5) |
| No llegan avisos del jueves | No corriste `cron.sql`, `FIN_CRON_SECRET` no coincide, o el miembro está "exento" |
| El asistente dice "Falta configurar FIN_ANTHROPIC_API_KEY" | Re-ejecuta "Desplegar funciones" con el secreto cargado |
| "Llegaste al límite de preguntas por hoy" | Tope diario del asistente (60 por persona, compartido con la importación). Se cambia con el secreto `FIN_ASSISTANT_DAILY_LIMIT` |
| Error al subir fotos | No corriste la migración completa (crea los buckets) |
| El workflow de funciones falla | Revisa `SUPABASE_ACCESS_TOKEN` y `SUPABASE_PROJECT_REF` |

**"Invalid access token" al desplegar funciones:** el secreto `SUPABASE_ACCESS_TOKEN` de GitHub venció o se borró. Crea otro en supabase.com → Account → Access Tokens y reemplázalo en Settings → Secrets → Actions.

## Deshacer todo (si algún día quieres quitar esta app del proyecto)

Ejecuta en el SQL Editor (solo borra lo de finanzas; la app de inglés no se toca):

```sql
select cron.unschedule(jobname) from cron.job where jobname like 'fin-%';
drop trigger if exists finanzas_on_auth_user_created on auth.users;
drop schema finanzas cascade;
drop policy if exists "fin evidence member read" on storage.objects;
drop policy if exists "fin evidence member insert" on storage.objects;
drop policy if exists "fin evidence member delete" on storage.objects;
drop policy if exists "fin avatars public read" on storage.objects;
drop policy if exists "fin avatars own write" on storage.objects;
drop policy if exists "fin avatars own update" on storage.objects;
drop policy if exists "fin avatars own delete" on storage.objects;
```
Y borra los buckets `fin_evidence` y `fin_avatars` desde **Storage**.
