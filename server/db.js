// Base de datos: un único libro contable de partida doble.
// Los montos son centavos enteros. En `lineas`, positivo = cargo (debe) y negativo = abono (haber).
import { DatabaseSync } from 'node:sqlite';

export const DUENOS = ['yo', 'mama'];

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS config (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sesiones (token TEXT PRIMARY KEY, vence INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS contactos (
  id INTEGER PRIMARY KEY, nombre TEXT NOT NULL, parentesco TEXT NOT NULL DEFAULT '',
  telefono TEXT NOT NULL DEFAULT '', notas TEXT NOT NULL DEFAULT '', archivado INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS cuentas (
  id INTEGER PRIMARY KEY,
  dueno TEXT NOT NULL CHECK (dueno IN ('yo','mama')),
  clase TEXT NOT NULL CHECK (clase IN ('activo','pasivo','ingreso','gasto','patrimonio')),
  tipo TEXT NOT NULL CHECK (tipo IN ('efectivo','banco','ahorro','caja','capital','interes','credito','categoria','patrimonio')),
  nombre TEXT NOT NULL,
  sistema TEXT,               -- clave fija de las cuentas que usa el programa
  archivada INTEGER NOT NULL DEFAULT 0,
  UNIQUE (dueno, sistema));

-- Una obligación es un préstamo, una deuda o un compromiso interno entre los dos dueños.
-- acreedor / recibe / deudor valen 'yo', 'mama' o 'c<id de contacto>'.
CREATE TABLE IF NOT EXISTS obligaciones (
  id INTEGER PRIMARY KEY, acreedor TEXT NOT NULL, recibe TEXT NOT NULL, deudor TEXT NOT NULL,
  administra TEXT NOT NULL CHECK (administra IN ('yo','mama')),
  motivo TEXT NOT NULL DEFAULT '', fecha TEXT NOT NULL, vence TEXT,
  tasa_mensual REAL NOT NULL DEFAULT 0,
  uso_id INTEGER REFERENCES usos(id),
  CHECK (acreedor <> deudor));

CREATE TABLE IF NOT EXISTS creditos (
  id INTEGER PRIMARY KEY, titular TEXT NOT NULL CHECK (titular IN ('yo','mama')),
  nombre TEXT NOT NULL, banco TEXT NOT NULL DEFAULT '', limite INTEGER NOT NULL,
  compartida INTEGER NOT NULL DEFAULT 0, archivado INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS usos (
  id INTEGER PRIMARY KEY, credito_id INTEGER NOT NULL REFERENCES creditos(id),
  usuario TEXT NOT NULL CHECK (usuario IN ('yo','mama')),
  responsable TEXT NOT NULL CHECK (responsable IN ('yo','mama')),
  motivo TEXT NOT NULL, fecha TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS asientos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT NOT NULL, tipo TEXT NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '', metodo TEXT NOT NULL DEFAULT 'manual', folio TEXT,
  autorizacion TEXT,          -- cómo autorizó mamá (JSON), cuando hace falta
  reverso_de INTEGER UNIQUE REFERENCES asientos(id),
  creado TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS lineas (
  id INTEGER PRIMARY KEY, asiento_id INTEGER NOT NULL REFERENCES asientos(id),
  cuenta_id INTEGER NOT NULL REFERENCES cuentas(id), monto INTEGER NOT NULL CHECK (monto <> 0),
  obligacion_id INTEGER REFERENCES obligaciones(id), uso_id INTEGER REFERENCES usos(id));
CREATE INDEX IF NOT EXISTS i_lineas_asiento ON lineas(asiento_id);
CREATE INDEX IF NOT EXISTS i_lineas_cuenta ON lineas(cuenta_id);
CREATE INDEX IF NOT EXISTS i_lineas_obligacion ON lineas(obligacion_id);
CREATE INDEX IF NOT EXISTS i_lineas_uso ON lineas(uso_id);

-- Tasa de rendimiento de una cuenta. Cada cambio agrega una fila, así lo ya generado conserva su tasa.
CREATE TABLE IF NOT EXISTS tasas (
  cuenta_id INTEGER NOT NULL REFERENCES cuentas(id), desde TEXT NOT NULL,
  tasa_anual REAL NOT NULL, tope INTEGER,   -- tope: saldo máximo que genera rendimiento (NULL = sin límite)
  PRIMARY KEY (cuenta_id, desde));

CREATE TABLE IF NOT EXISTS pendientes (
  id INTEGER PRIMARY KEY, op TEXT NOT NULL, creado TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','autorizado','rechazado')),
  resuelto TEXT, asiento_id INTEGER REFERENCES asientos(id));

CREATE TABLE IF NOT EXISTS simulaciones (
  folio TEXT PRIMARY KEY, fecha TEXT NOT NULL, tipo TEXT NOT NULL, monto INTEGER NOT NULL,
  estado TEXT NOT NULL CHECK (estado IN ('aprobado','rechazado')), asiento_id INTEGER REFERENCES asientos(id));

-- Evita registrar dos veces la misma operación (doble clic, reintento de red).
CREATE TABLE IF NOT EXISTS operaciones (clave TEXT PRIMARY KEY, resultado TEXT NOT NULL);

-- Lo confirmado no se modifica ni se borra: se corrige con un movimiento inverso.
CREATE TRIGGER IF NOT EXISTS asientos_fijos_u BEFORE UPDATE ON asientos BEGIN SELECT RAISE(ABORT,'Un movimiento confirmado no se puede modificar'); END;
CREATE TRIGGER IF NOT EXISTS asientos_fijos_d BEFORE DELETE ON asientos BEGIN SELECT RAISE(ABORT,'Un movimiento confirmado no se puede borrar'); END;
CREATE TRIGGER IF NOT EXISTS lineas_fijas_u BEFORE UPDATE ON lineas BEGIN SELECT RAISE(ABORT,'Un movimiento confirmado no se puede modificar'); END;
CREATE TRIGGER IF NOT EXISTS lineas_fijas_d BEFORE DELETE ON lineas BEGIN SELECT RAISE(ABORT,'Un movimiento confirmado no se puede borrar'); END;
CREATE TRIGGER IF NOT EXISTS lineas_fijas_i BEFORE INSERT ON lineas
  WHEN NEW.asiento_id < (SELECT MAX(id) FROM asientos)
  BEGIN SELECT RAISE(ABORT,'No se pueden agregar partidas a un movimiento confirmado'); END;
`;

const CUENTAS_INICIALES = [
  ['activo', 'efectivo', 'Efectivo', null],
  ['activo', 'caja', 'Caja central', 'caja'],
  ['activo', 'capital', 'Dinero por cobrar', 'cobrar_capital'],
  ['activo', 'interes', 'Intereses por cobrar', 'cobrar_interes'],
  ['pasivo', 'capital', 'Deudas por pagar', 'pagar_capital'],
  ['pasivo', 'interes', 'Intereses por pagar', 'pagar_interes'],
  ['pasivo', 'credito', 'Créditos bancarios', 'credito'],
  ['patrimonio', 'patrimonio', 'Aportaciones y retiros', 'patrimonio'],
  ['ingreso', 'categoria', 'Intereses ganados', 'ing_interes'],
  ['ingreso', 'categoria', 'Apoyo familiar recibido', 'ing_apoyo'],
  ['gasto', 'categoria', 'Intereses y comisiones', 'gas_interes'],
  ['gasto', 'categoria', 'Apoyo familiar entregado', 'gas_apoyo'],
  ...['Sueldo', 'Negocio', 'Pensión', 'Otros ingresos'].map((n) => ['ingreso', 'categoria', n, null]),
  ...['Comida', 'Casa y servicios', 'Transporte', 'Salud', 'Compras', 'Otros gastos'].map((n) => ['gasto', 'categoria', n, null]),
];

export function abrir(ruta) {
  const db = new DatabaseSync(ruta);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;');
  db.exec(ESQUEMA);
  transaccion(db, () => {
    if (db.prepare('SELECT COUNT(*) n FROM cuentas').get().n) return;
    const ins = db.prepare('INSERT INTO cuentas (dueno,clase,tipo,nombre,sistema) VALUES (?,?,?,?,?)');
    for (const d of DUENOS) for (const c of CUENTAS_INICIALES) ins.run(d, ...c);
    const cfg = db.prepare('INSERT INTO config VALUES (?,?)');
    cfg.run('nombre_yo', 'Administrador');
    cfg.run('nombre_mama', 'Mamá');
    cfg.run('moneda', 'MXN');
  });
  // Agregada en la versión 1.1: también para las bases que ya existían.
  for (const d of DUENOS) db.prepare("INSERT OR IGNORE INTO cuentas (dueno,clase,tipo,nombre,sistema) VALUES (?,'ingreso','categoria','Rendimientos','ing_rendimiento')").run(d);
  return db;
}

export function transaccion(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
