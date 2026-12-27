import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrir } from './db.js';
import { crearServidor } from './app.js';
import { respaldar } from './respaldo.js';

const carpetaDatos = process.env.FINANZAS_DATOS ?? path.join(import.meta.dirname, '..', 'datos');
const puerto = Number(process.env.PORT ?? 8420);
fs.mkdirSync(carpetaDatos, { recursive: true });
const db = abrir(path.join(carpetaDatos, 'finanzas.db'));

const copiar = () => { try { respaldar(db, carpetaDatos); } catch (e) { console.error('No se pudo crear el respaldo:', e.message); } };
copiar();
setInterval(copiar, 3600_000).unref();

const servidor = crearServidor(db, { carpetaDatos });
servidor.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `\n  La aplicación ya está abierta: http://localhost:${puerto}\n` : e);
  process.exit(1);
});
servidor.listen(puerto, () => {
  console.log(`\n  FINANZAS FAMILIARES\n\n  En esta PC:    http://localhost:${puerto}`);
  for (const i of Object.values(os.networkInterfaces()).flat()) if (i.family === 'IPv4' && !i.internal) console.log(`  En el celular: http://${i.address}:${puerto}`);
  console.log('\n  Deja esta ventana abierta mientras uses la aplicación.\n');
});
