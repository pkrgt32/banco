// Cambia la contraseña olvidada. Solo se puede hacer con acceso a esta PC.
import path from 'node:path';
import fs from 'node:fs';
import readline from 'node:readline/promises';
import { abrir } from './db.js';
import { guardarClave } from './app.js';

const ruta = path.join(process.env.FINANZAS_DATOS ?? path.join(import.meta.dirname, '..', 'datos'), 'finanzas.db');
if (!fs.existsSync(ruta)) { console.error('Todavía no hay datos guardados.'); process.exit(1); }
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const clave = await rl.question('Nueva contraseña (mínimo 8 caracteres): ');
rl.close();
try { guardarClave(abrir(ruta), clave.trim()); console.log('Listo. Ya puedes entrar con la nueva contraseña.'); } catch (e) { console.error(e.message); process.exit(1); }
