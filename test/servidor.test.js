import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { abrir } from '../server/db.js';
import { crearServidor } from '../server/app.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fin-'));
const db = abrir(path.join(dir, 'finanzas.db'));
const s = crearServidor(db, { carpetaDatos: dir });
await new Promise((r) => s.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${s.address().port}`;
after(() => { s.closeAllConnections(); s.close(); db.close(); fs.rmSync(dir, { recursive: true }); });
let cookie = '';
const pedir = async (ruta, x, h = {}) => {
  const r = await fetch(base + ruta, x === undefined ? { headers: { cookie, ...h } } : { method: 'POST', body: JSON.stringify(x), headers: { cookie, 'content-type': 'application/json', ...h } });
  const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
  return r;
};
// fetch no permite falsear Host
const conHost = (host) => new Promise((ok) => {
  const r = http.request(`${base}/api/configurar`, { method: 'POST', headers: { host, 'content-type': 'application/json' } }, (x) => { x.resume(); ok(x.statusCode); });
  r.end('{"clave":"intruso-123"}');
});

test('la PC se identifica y entrega la aplicación de Android', async () => {
  assert.match(await (await pedir('/api/estado')).text(), /"app":"finanzas-familiares"/); // lo busca Buscador.java
  const r = await pedir('/finanzas.apk');
  assert.equal(r.headers.get('content-type'), 'application/vnd.android.package-archive');
  assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 2).toString(), 'PK');
});

test('acceso, origen, respaldo y archivos', async () => {
  assert.equal((await pedir('/api/datos')).status, 401);
  assert.equal(await conHost('malicioso.example'), 403);
  assert.equal((await pedir('/api/configurar', { nombre: 'Ana', clave: 'corta' })).status, 400);
  assert.equal((await pedir('/api/configurar', { nombre: 'Ana', clave: 'secreta-123' })).status, 200);
  assert.equal((await pedir('/api/configurar', { clave: 'otra-clave-1' })).status, 403);
  assert.equal((await pedir('/api/datos')).status, 200);
  assert.equal((await pedir('/api/contacto', { nombre: 'X' }, { origin: 'http://malo.example' })).status, 403);
  assert.equal((await pedir('/api/contacto', { nombre: 'Hermana' })).status, 200);
  const copia = Buffer.from(await (await pedir('/api/respaldo')).arrayBuffer());
  assert.equal(copia.subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal((await pedir('/../package.json')).status, 404);
  assert.equal((await pedir('/%2e%2e%2fpackage.json')).status, 404);
  await pedir('/api/salir', {});
  assert.equal((await pedir('/api/datos')).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await pedir('/api/entrar', { clave: 'mala-mala' })).status, 401);
  assert.equal((await pedir('/api/entrar', { clave: 'secreta-123' })).status, 429);
});
