import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { abrir } from './db.js';
import { crearServidor } from './app.js';
import { respaldar } from './respaldo.js';
import { restablecer } from './restablecer.js';
import { ES_EXE, carpetaDatos } from './archivos.js';

const puerto = Number(process.env.PORT ?? 8420);
const local = `http://localhost:${puerto}`;

function abrirPantalla() {
  if (!ES_EXE || process.env.FINANZAS_SIN_PANTALLA) return;
  // Edge viene con Windows y muestra la aplicación en su propia ventana; si falta, se usa el navegador habitual.
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean)
    .map((d) => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((f) => fs.existsSync(f));
  const hijo = edge ? spawn(edge, [`--app=${local}`], { detached: true, stdio: 'ignore' })
    : spawn('rundll32', ['url.dll,FileProtocolHandler', local], { detached: true, stdio: 'ignore' });
  hijo.on('error', () => console.log(`  Abre ${local} en tu navegador.`));
  hijo.unref();
}

/** En el ejecutable la ventana se cerraría antes de poder leer el problema. */
function terminar(codigo) {
  if (!ES_EXE || !process.stdin.isTTY) process.exit(codigo);
  console.log('\n  Presiona Entrar para cerrar.');
  process.stdin.once('data', () => process.exit(codigo));
}

const yaAbierta = () => new Promise((ok) => {
  http.get(`${local}/api/estado`, { timeout: 3000 }, (r) => {
    let t = ''; r.on('data', (d) => { t += d; }); r.on('end', () => ok(t.includes('"app":"finanzas-familiares"')));
  }).on('error', () => ok(false)).on('timeout', function () { this.destroy(); });
});

function iniciar() {
  const carpeta = carpetaDatos();
  fs.mkdirSync(carpeta, { recursive: true });
  const db = abrir(path.join(carpeta, 'finanzas.db'));
  const servidor = crearServidor(db, { carpetaDatos: carpeta });
  servidor.on('error', async (e) => {
    if (e.code !== 'EADDRINUSE') { console.error(e); return terminar(1); }
    if (await yaAbierta()) {
      console.log(`\n  La aplicación ya está abierta: ${local}\n`);
      abrirPantalla();
      setTimeout(() => process.exit(0), 1500);
    } else {
      console.error(`\n  Otro programa está usando el puerto ${puerto}. Reinicia la PC e inténtalo de nuevo.`);
      terminar(1);
    }
  });
  servidor.listen(puerto, () => {
    const copiar = () => { try { respaldar(db, carpeta); } catch (e) { console.error('No se pudo crear el respaldo:', e.message); } };
    const acreditar = () => { try { servidor.acreditarRendimientos(); } catch (e) { console.error('No se pudieron acreditar los rendimientos:', e.message); } };
    copiar();
    acreditar();
    setInterval(() => { copiar(); acreditar(); }, 3600_000).unref();
    console.log(`\n  FINANZAS FAMILIARES\n\n  En esta PC:    ${local}`);
    for (const i of Object.values(os.networkInterfaces()).flat()) if (i.family === 'IPv4' && !i.internal) console.log(`  En el celular: http://${i.address}:${puerto}`);
    console.log(`  Tus datos:     ${carpeta}\n\n  Deja esta ventana abierta mientras uses la aplicación.\n`);
    abrirPantalla();
  });
}

if (process.argv.includes('--restablecer-clave')) restablecer().then(terminar);
else try { iniciar(); } catch (e) { console.error('\n  No se pudo iniciar la aplicación:', e.message); terminar(1); }
