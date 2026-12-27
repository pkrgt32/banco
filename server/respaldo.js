import fs from 'node:fs';
import path from 'node:path';
import { hoy } from './libro.js';

const CONSERVAR = 30;

/** Crea una copia completa de la base. Una por día; con `forzar` se rehace la de hoy. Devuelve su ruta. */
export function respaldar(db, carpetaDatos, forzar = false) {
  const carpeta = path.join(carpetaDatos, 'respaldos');
  fs.mkdirSync(carpeta, { recursive: true });
  const destino = path.join(carpeta, `finanzas-${hoy()}.db`);
  if (fs.existsSync(destino) && !forzar) return destino;
  const temporal = `${destino}.tmp`;
  fs.rmSync(temporal, { force: true });
  db.prepare('VACUUM INTO ?').run(temporal);
  fs.renameSync(temporal, destino); // la copia anterior solo se reemplaza cuando la nueva está completa
  const viejos = fs.readdirSync(carpeta).filter((f) => /^finanzas-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -CONSERVAR);
  for (const f of viejos) fs.rmSync(path.join(carpeta, f));
  return destino;
}
