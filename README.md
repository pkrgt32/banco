# Finanzas familiares

Aplicación **privada** para llevar dos contabilidades separadas, la del administrador y la de su mamá, con una caja central compartida, préstamos familiares, créditos y deudas.

No es un banco ni una financiera: hay un solo usuario (el administrador), no existe registro público y los familiares son únicamente contactos.

## Abrirla en Windows

1. Guarda **Finanzas.exe** en una carpeta fija, por ejemplo `Documentos\Finanzas`. No hay que instalar nada más (Windows 10 u 11 de 64 bits).
2. Ábrelo con doble clic. Como no tiene una firma comercial, Windows puede mostrar «Windows protegió su PC»: elige **Más información → Ejecutar de todas formas**, solo si el archivo es el que construiste o recibiste directamente.
3. Si Windows pregunta por el acceso a la red, permite solo **redes privadas**. Hace falta para el celular.
4. Se abre la aplicación en su propia ventana. Escribe tu nombre y crea tu contraseña.

Deja abierta la ventana negra mientras uses la aplicación, también desde el celular.

**Sin el ejecutable:** instala Node.js LTS (https://nodejs.org), descarga el proyecto y abre `Iniciar.bat`.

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
- Las cuentas de banco y de ahorro pueden tener **rendimiento anual** (por ejemplo, una cajita al 13 %) y, si aplica, un saldo máximo que lo genera. Se calcula cada día (tasa / 365, compuesto) y se acredita solo al terminar el mes. Es una estimación: **Actualizar saldo** iguala la cuenta con lo que muestra el banco, que puede descontar impuestos.
- Los pagos electrónicos son un **simulador**: cambian los saldos de la aplicación, pero no mueven dinero real.

## Tus datos

Todo está en `finanzas.db`, dentro de la carpeta que la ventana negra muestra como **Tus datos**, con una copia diaria en `respaldos` (las últimas 30):

- **Finanzas.exe** usa la carpeta `datos` que tenga a su lado, si ya contiene información. Si no, `%LOCALAPPDATA%\FinanzasFamiliares\datos`.
- **Iniciar.bat** usa la carpeta `datos` del proyecto. Para pasar al ejecutable sin perder nada, cierra la aplicación y pon `Finanzas.exe` en esa misma carpeta del proyecto, junto a `datos`.

**Restaurar una copia:** cierra la aplicación; mueve `finanzas.db`, y también `finanzas.db-wal` y `finanzas.db-shm` si existen, a otra carpeta; copia el respaldo en su lugar y nómbralo `finanzas.db`.

**Actualizar la aplicación:** ciérrala y reemplaza `Finanzas.exe` (o los archivos del proyecto). Conserva la carpeta de datos.

**Contraseña olvidada:** cierra la aplicación, abre el símbolo del sistema en la carpeta y ejecuta `Finanzas.exe --restablecer-clave` (o `npm run restablecer-clave` en el proyecto).

## Para desarrollar

Sin dependencias; requiere Node 22.13 o posterior. `npm start` la inicia y `npm test` ejecuta las pruebas.

- `server/libro.js`: reglas contables. Toda operación pasa por `asentar`.
- `server/db.js`: tablas y protecciones de inmutabilidad.
- `server/consultas.js`: saldos, reportes y catálogos.
- `server/app.js`: acceso y rutas. `public/`: interfaz.
- `android/`: aplicación para Android. Con el SDK de Android y Gradle: `cd android && gradle testReleaseUnitTest lintRelease assembleRelease`; copia después `app/build/outputs/apk/release/app-release.apk` a `public/finanzas.apk`.
- `windows/`: construye el ejecutable. Con Node 24 y el `node.exe` de Windows de esa misma versión: `cd windows && npm install && node construir.js ruta/al/node.exe`. Queda en `windows/dist/`.
