// Construye dist/Finanzas.exe: Node.js + el programa + la interfaz en un solo archivo. Funciona desde Windows o Linux.
// Uso: node construir.js <node.exe de Windows>   (la misma versión de Node que ejecuta este archivo)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import esbuild from 'esbuild';
import * as ResEdit from 'resedit';

const raiz = path.join(import.meta.dirname, '..');
const nodeWin = process.argv[2];
if (!nodeWin) { console.error('Indica la ruta del node.exe de Windows.'); process.exit(1); }
if (!fs.readFileSync(nodeWin).includes(`node-${process.version}`)) { console.error(`El node.exe debe ser ${process.version}, igual que el Node que construye.`); process.exit(1); }
const { version } = JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8'));
const tmp = path.join(import.meta.dirname, 'build'), dist = path.join(import.meta.dirname, 'dist');
for (const d of [tmp, dist]) fs.mkdirSync(d, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(raiz, 'server', 'index.js')], outfile: path.join(tmp, 'programa.cjs'),
  bundle: true, platform: 'node', format: 'cjs', target: 'node24', logOverride: { 'empty-import-meta': 'silent' },
  banner: { js: "process.removeAllListeners('warning');process.on('warning',(w)=>{if(w.name!=='ExperimentalWarning')console.warn(w)});" },
});

const publico = path.join(raiz, 'public'), nombres = fs.readdirSync(publico);
fs.writeFileSync(path.join(tmp, 'lista.json'), JSON.stringify(nombres));
fs.writeFileSync(path.join(tmp, 'sea.json'), JSON.stringify({
  main: path.join(tmp, 'programa.cjs'), output: path.join(tmp, 'programa.blob'),
  disableExperimentalSEAWarning: true, useCodeCache: false, useSnapshot: false,
  assets: { 'lista.json': path.join(tmp, 'lista.json'), ...Object.fromEntries(nombres.map((n) => [n, path.join(publico, n)])) },
}));
execFileSync(process.execPath, ['--experimental-sea-config', path.join(tmp, 'sea.json')], { stdio: 'inherit' });

// Icono y nombre: es lo que muestran Windows y su aviso de red. Al cambiarlo, la firma de Node deja de valer y se quita.
const exe = ResEdit.NtExecutable.from(fs.readFileSync(nodeWin), { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);
const png = fs.readFileSync(path.join(publico, 'icono-192.png'));
const imagen = ResEdit.Data.RawIconItem.from(png.buffer.slice(png.byteOffset, png.byteOffset + png.length), 192, 192, 32);
for (const g of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, [imagen]);
const [v] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
const [a, b, c] = version.split('.').map(Number);
v.setFileVersion(a, b, c, 0);
v.setProductVersion(a, b, c, 0);
for (const idioma of v.getAllLanguagesForStringValues()) {
  v.setStringValues(idioma, { FileDescription: 'Finanzas familiares', ProductName: 'Finanzas familiares', InternalName: 'Finanzas', OriginalFilename: 'Finanzas.exe', CompanyName: 'Uso familiar', LegalCopyright: 'Incluye Node.js, copyright de sus autores (licencia MIT)' });
}
v.outputToResourceEntries(res.entries);
// El programa viaja como recurso y la marca «fuse» le indica a Node que lo ejecute (documentación: Single executable applications).
const blob = fs.readFileSync(path.join(tmp, 'programa.blob'));
res.entries.push({ type: 10, id: 'NODE_SEA_BLOB', lang: 1033, codepage: 1252, bin: blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.length) });
res.outputResource(exe);
const salida = path.join(dist, 'Finanzas.exe');
const final = Buffer.from(exe.generate());
const marca = Buffer.from('NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2:0');
const pos = final.indexOf(marca);
if (pos < 0 || final.indexOf(marca, pos + 1) >= 0) throw new Error('No se encontró la marca esperada en node.exe.');
final[pos + marca.length - 1] = '1'.charCodeAt(0);
fs.writeFileSync(salida, final);
console.log(`Listo: ${salida} (${Math.round(fs.statSync(salida).size / 1e6)} MB)`);
