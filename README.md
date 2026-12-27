# Finanzas familiares

Aplicación **privada** para llevar dos contabilidades separadas, la del administrador y la de su mamá, con una caja central compartida, préstamos familiares, créditos y deudas.

No es un banco ni una financiera: hay un solo usuario (el administrador), no existe registro público y los familiares son únicamente contactos.

## Abrirla en Windows

1. Instala **Node.js**, versión LTS (gratis), desde https://nodejs.org
2. Descarga este proyecto (en GitHub: **Code → Download ZIP**) y extráelo en una carpeta fija, por ejemplo `Documentos\Finanzas`.
3. Haz doble clic en **Iniciar.bat**. Si Windows pregunta por el acceso a la red, permite solo **redes privadas**.
4. Se abre `http://localhost:8420`. Escribe tu nombre y crea tu contraseña.
5. Para tener un icono propio: en Chrome o Edge, menú **⋮ → Instalar aplicación**.

Deja abierta la ventana negra mientras uses la aplicación.

## Aplicación para Android (8 o posterior)

1. La PC debe estar encendida, con la aplicación abierta y en el mismo Wi-Fi que el celular.
2. En Chrome del celular abre la dirección que aparece en **Configuración → Aplicación para Android**, por ejemplo `http://192.168.1.5:8420/finanzas.apk`. Descarga el archivo y ábrelo.
3. Android avisará que no viene de Play Store. Permite a Chrome **instalar aplicaciones desconocidas** y confirma. Después puedes quitar ese permiso.
4. Abre **Finanzas familiares** y toca **Buscar mi PC**. Comprueba que la dirección sea la misma que muestra la PC y escribe tu contraseña.

La aplicación no guarda datos financieros en el celular: los muestra desde la PC. Si la dirección de la PC cambia, vuelve a tocar **Buscar mi PC**. Si una versión nueva no se deja instalar encima, desinstala la anterior; no se pierde nada.

La conexión dentro del Wi-Fi no va cifrada (`http`): úsala solo en tu red de casa, no en redes públicas, y no abras el puerto 8420 en el módem hacia internet.

## Reglas importantes

- Cada peso tiene propietario. Los saldos se calculan desde un libro de partida doble que debe cuadrar por separado para cada uno.
- Lo que saca dinero de mamá, la endeuda o corrige un movimiento suyo pide anotar **cómo autorizó**. Si aún no autoriza, queda pendiente y no cambia saldos. Como hay un solo usuario, es un registro que hace el administrador, no una firma de ella.
- Lo confirmado no se edita ni se borra. Se corrige con un movimiento inverso.
- En los créditos, la deuda con el banco es solo del titular. Si debe reembolsar la otra persona, se crea además una deuda interna; en los totales de ambos no se suma, para no duplicarla.
- Los intereses no se cargan solos: la aplicación sugiere la cantidad y tú la confirmas.
- Los pagos electrónicos son un **simulador**: cambian los saldos de la aplicación, pero no mueven dinero real.

## Tus datos

Todo está en `datos/finanzas.db`. Se guarda una copia diaria en `datos/respaldos` (las últimas 30).

**Restaurar una copia:** cierra la aplicación; mueve `finanzas.db`, y también `finanzas.db-wal` y `finanzas.db-shm` si existen, a otra carpeta; copia el respaldo dentro de `datos` y nómbralo `finanzas.db`.

**Actualizar la aplicación:** reemplaza los archivos del programa y conserva la carpeta `datos`.

**Contraseña olvidada:** en la carpeta del proyecto ejecuta `npm run restablecer-clave`.

## Para desarrollar

Sin dependencias; requiere Node 22.13 o posterior. `npm start` la inicia y `npm test` ejecuta las pruebas.

- `server/libro.js`: reglas contables. Toda operación pasa por `asentar`.
- `server/db.js`: tablas y protecciones de inmutabilidad.
- `server/consultas.js`: saldos, reportes y catálogos.
- `server/app.js`: acceso y rutas. `public/`: interfaz.
- `android/`: aplicación para Android. Con el SDK de Android y Gradle: `cd android && gradle testReleaseUnitTest lintRelease assembleRelease`; copia después `app/build/outputs/apk/release/app-release.apk` a `public/finanzas.apk`.
