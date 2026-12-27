// Dónde están los archivos: junto al código, o dentro de Finanzas.exe cuando se usa el ejecutable de Windows.
import fs from 'node:fs';
import path from 'node:path';
import sea from 'node:sea';

export const ES_EXE = sea.isSea();
const PUBLICO = ES_EXE ? null : path.join(import.meta.dirname, '..', 'public');
const nombres = new Set(ES_EXE ? JSON.parse(sea.getAsset('lista.json', 'utf8')) : fs.readdirSync(PUBLICO));

/** Contenido de un archivo de la interfaz, o null si no existe. */
export function leerPublico(nombre) {
  if (!nombres.has(nombre)) return null;
  return ES_EXE ? Buffer.from(sea.getRawAsset(nombre)) : fs.readFileSync(path.join(PUBLICO, nombre));
}

/** Carpeta de los datos. El ejecutable usa «datos» si ya existe a su lado; si no, la carpeta de aplicaciones del usuario. */
export function carpetaDatos() {
  if (process.env.FINANZAS_DATOS) return process.env.FINANZAS_DATOS;
  if (!ES_EXE) return path.join(import.meta.dirname, '..', 'datos');
  const alLado = path.join(path.dirname(process.execPath), 'datos');
  if (fs.existsSync(path.join(alLado, 'finanzas.db')) || !process.env.LOCALAPPDATA) return alLado;
  return path.join(process.env.LOCALAPPDATA, 'FinanzasFamiliares', 'datos');
}
