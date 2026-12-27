// Servidor web privado. Un solo usuario; no existe registro público.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { crearLibro, ErrorUsuario, texto } from './libro.js';
import { crearConsultas } from './consultas.js';
import { respaldar } from './respaldo.js';
import { leerPublico } from './archivos.js';

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.apk': 'application/vnd.android.package-archive', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DURACION = 30 * 24 * 3600 * 1000;
const huella = (t) => createHash('sha256').update(t).digest('hex');

export function guardarClave(db, clave) {
  if (typeof clave !== 'string' || clave.length < 8 || clave.length > 200) throw new ErrorUsuario('La contraseña debe tener al menos 8 caracteres.');
  const sal = randomBytes(16);
  db.prepare("INSERT INTO config VALUES ('clave',?) ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor").run(`${sal.toString('hex')}:${scryptSync(clave, sal, 32).toString('hex')}`);
  db.exec('DELETE FROM sesiones');
}
function claveCorrecta(db, clave) {
  const g = db.prepare("SELECT valor FROM config WHERE clave='clave'").get();
  if (!g || typeof clave !== 'string' || clave.length > 200) return false;
  const [sal, h] = g.valor.split(':').map((x) => Buffer.from(x, 'hex'));
  return timingSafeEqual(scryptSync(clave, sal, 32), h);
}

export function crearServidor(db, { carpetaDatos }) {
  const libro = crearLibro(db);
  const q = crearConsultas(db, libro);
  const intentos = new Map(); // ip -> { n, hasta }

  const configurado = () => !!db.prepare("SELECT 1 FROM config WHERE clave='clave'").get();
  const nombreHost = (req) => (req.headers.host ?? '').replace(/:\d+$/, '');
  // Pedimos IP y nombre: así una página web maliciosa no puede hacerse pasar por esta PC.
  const esLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && ['localhost', '127.0.0.1', '[::1]'].includes(nombreHost(req));
  const token = (req) => /(?:^|;\s*)sesion=([a-f0-9]{64})/.exec(req.headers.cookie ?? '')?.[1];
  const conSesion = (req) => { const t = token(req); return !!t && !!db.prepare('SELECT 1 FROM sesiones WHERE token=? AND vence>?').get(huella(t), Date.now()); };
  const abrirSesion = (res) => {
    const t = randomBytes(32).toString('hex');
    db.prepare('DELETE FROM sesiones WHERE vence<?').run(Date.now());
    db.prepare('INSERT INTO sesiones VALUES (?,?)').run(huella(t), Date.now() + DURACION);
    res.setHeader('Set-Cookie', `sesion=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DURACION / 1000}`);
  };
  function comprobarClave(req, clave) {
    const ip = req.socket.remoteAddress, i = intentos.get(ip);
    if (i && i.n >= 5 && i.hasta > Date.now()) throw new ErrorUsuario('Demasiados intentos. Espera 5 minutos.', 'espera', 429);
    if (claveCorrecta(db, clave)) { intentos.delete(ip); return; }
    intentos.set(ip, { n: i && i.hasta > Date.now() ? i.n + 1 : 1, hasta: Date.now() + 5 * 60000 });
    throw new ErrorUsuario('Contraseña incorrecta.', 'clave', 401);
  }

  async function cuerpo(req) {
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new ErrorUsuario('Formato no admitido.', 'formato', 415);
    const partes = []; let n = 0;
    for await (const p of req) { n += p.length; if (n > 100_000) throw new ErrorUsuario('Datos demasiado grandes.', 'tamano', 413); partes.push(p); }
    let x;
    try { x = JSON.parse(Buffer.concat(partes).toString('utf8')); } catch { throw new ErrorUsuario('Datos no válidos.'); }
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw new ErrorUsuario('Datos no válidos.');
    return x;
  }
  const json = (res, x, estado = 200) => { res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(x ?? { ok: true })); };
  const descarga = (res, nombre, tipo, datos) => { res.writeHead(200, { 'Content-Type': tipo, 'Content-Disposition': `attachment; filename="${nombre}"`, 'Cache-Control': 'no-store' }); res.end(datos); };

  function direcciones(req) {
    const puerto = req.socket.localPort;
    return Object.values(os.networkInterfaces()).flat().filter((i) => i.family === 'IPv4' && !i.internal).map((i) => `http://${i.address}:${puerto}`);
  }

  async function api(req, res, url) {
    const ruta = `${req.method} ${url.pathname.slice(4)}`;
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) throw new ErrorUsuario('Origen no permitido.', 'origen', 403);
    if (ruta === 'GET /estado') return json(res, { app: 'finanzas-familiares', configurado: configurado(), sesion: conSesion(req), local: esLocal(req) });
    if (ruta === 'POST /configurar') {
      const x = await cuerpo(req);
      if (configurado()) throw new ErrorUsuario('La aplicación ya tiene dueño.', 'configurado', 403);
      if (!esLocal(req)) throw new ErrorUsuario('Crea la contraseña desde la PC donde está instalada.', 'local', 403);
      const nombre = texto(x.nombre, 'tu nombre', { max: 30, obligatorio: true });
      guardarClave(db, x.clave);
      db.prepare("UPDATE config SET valor=? WHERE clave='nombre_yo'").run(nombre);
      abrirSesion(res); return json(res);
    }
    if (ruta === 'POST /entrar') { comprobarClave(req, (await cuerpo(req)).clave); abrirSesion(res); return json(res); }
    if (!conSesion(req)) throw new ErrorUsuario('Inicia sesión.', 'sesion', 401);

    const filtros = Object.fromEntries(url.searchParams);
    if (req.method === 'GET') {
      switch (url.pathname.slice(4)) {
        case '/datos': return json(res, { ...q.datos(), direcciones: direcciones(req), carpeta: carpetaDatos });
        case '/movimientos': return json(res, q.movimientos(filtros));
        case '/reporte': return json(res, q.reporte(filtros));
        case '/movimientos.csv': return descarga(res, 'movimientos.csv', 'text/csv; charset=utf-8', q.csv(filtros));
        case '/respaldo': return descarga(res, 'finanzas-respaldo.db', 'application/octet-stream', fs.readFileSync(respaldar(db, carpetaDatos, true)));
      }
    } else if (req.method === 'POST') {
      const x = await cuerpo(req);
      switch (url.pathname.slice(4)) {
        case '/operacion': return json(res, libro.ejecutar(x));
        case '/pendiente': return json(res, libro.resolverPendiente(x.id, x));
        case '/contacto': q.guardarContacto(x); return json(res);
        case '/cuenta': q.guardarCuenta(x); return json(res);
        case '/credito': q.guardarCredito(x); return json(res);
        case '/config': q.guardarConfig(x); return json(res);
        case '/clave': comprobarClave(req, x.actual); guardarClave(db, texto(x.nueva, 'la contraseña', { obligatorio: true })); abrirSesion(res); return json(res);
        case '/salir': db.prepare('DELETE FROM sesiones WHERE token=?').run(huella(token(req))); res.setHeader('Set-Cookie', 'sesion=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); return json(res);
      }
    }
    throw new ErrorUsuario('No encontrado.', 'ruta', 404);
  }

  const servidor = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url = new URL(req.url, 'http://interno');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      const archivo = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const contenido = req.method === 'GET' ? leerPublico(archivo) : null;
      if (!contenido) { res.writeHead(404); return res.end('No encontrado'); }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(archivo)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(contenido);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof ErrorUsuario) return json(res, { error: e.message, codigo: e.codigo }, e.estado);
      console.error(e);
      json(res, { error: 'Ocurrió un error inesperado. No se guardó nada.', codigo: 'interno' }, 500);
    }
  });
  servidor.acreditarRendimientos = libro.acreditarRendimientos;
  return servidor;
}
