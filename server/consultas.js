// Lecturas y catálogos. Todos los saldos se calculan desde el libro; ninguno se guarda por separado.
import { DUENOS, transaccion } from './db.js';
import { ErrorUsuario, TIPOS_DINERO, MEDIOS, fechaValida, hoy, monto, texto } from './libro.js';

const falla = (m) => { throw new ErrorUsuario(m); };
const esDueno = (x) => DUENOS.includes(x);
const suma = (xs, f) => xs.reduce((s, x) => s + f(x), 0);

export function crearConsultas(db, libro) {
  const uno = (sql, ...p) => db.prepare(sql).get(...p);
  const todos = (sql, ...p) => db.prepare(sql).all(...p);

  const config = () => Object.fromEntries(todos("SELECT * FROM config WHERE clave IN ('nombre_yo','nombre_mama','moneda')").map((c) => [c.clave, c.valor]));

  // Monto acumulado por tipo de movimiento; una corrección cuenta dentro del tipo que corrige.
  const porTipo = (columna, valor, cuentaTipo, tipos) => uno(
    `SELECT COALESCE(SUM(l.monto),0) s FROM lineas l JOIN cuentas c ON c.id=l.cuenta_id JOIN asientos a ON a.id=l.asiento_id
     LEFT JOIN asientos o ON o.id=a.reverso_de
     WHERE l.${columna}=? AND c.dueno=? AND c.tipo IN (${cuentaTipo.map(() => '?')}) AND COALESCE(o.tipo,a.tipo) IN (${tipos.map(() => '?')})`,
    valor.id, valor.dueno, ...cuentaTipo, ...tipos).s;

  function obligaciones() {
    return todos('SELECT id FROM obligaciones ORDER BY fecha DESC,id DESC').map(({ id }) => {
      const o = libro.saldoObligacion(id);
      const dueno = esDueno(o.acreedor) ? o.acreedor : o.deudor;
      const signo = dueno === o.acreedor ? 1 : -1;
      const v = { id, dueno };
      const original = signo * porTipo('obligacion_id', v, ['capital'], ['prestamo', 'uso_credito']);
      const intereses = signo * porTipo('obligacion_id', v, ['interes'], ['interes', 'uso_credito', 'cargo_credito']);
      const pagado = -signo * porTipo('obligacion_id', v, ['capital', 'interes'], ['abono', 'pago_credito']);
      const saldo = o.capital + o.interes;
      return {
        ...o, original, intereses, pagado, saldo,
        interna: esDueno(o.acreedor) && esDueno(o.deudor),
        estado: saldo > 0 ? 'vigente' : original === 0 ? 'anulado' : 'liquidado',
        interes_sugerido: Math.round(o.capital * o.tasa_mensual / 100),
      };
    });
  }

  function creditos(obls) {
    return todos('SELECT * FROM creditos ORDER BY archivado,titular DESC,id').map((c) => {
      const usos = todos('SELECT * FROM usos WHERE credito_id=? ORDER BY fecha DESC,id DESC', c.id).map((u) => {
        const v = { id: u.id, dueno: c.titular };
        const total = -porTipo('uso_id', v, ['credito'], ['uso_credito']);
        const comision = uno(`SELECT COALESCE(SUM(l.monto),0) s FROM lineas l JOIN cuentas k ON k.id=l.cuenta_id
          WHERE k.sistema='gas_interes' AND l.asiento_id IN (
            SELECT l2.asiento_id FROM lineas l2 JOIN asientos a ON a.id=l2.asiento_id LEFT JOIN asientos o ON o.id=a.reverso_de
            WHERE l2.uso_id=? AND COALESCE(o.tipo,a.tipo)='uso_credito')`, u.id).s;
        const interna = obls.find((o) => o.uso_id === u.id);
        return {
          ...u, cantidad: total - comision, cargos: comision - porTipo('uso_id', v, ['credito'], ['cargo_credito']),
          pagado: porTipo('uso_id', v, ['credito'], ['pago_credito']), saldo_banco: libro.saldoUso(u.id),
          saldo_interno: interna ? interna.saldo : 0, obligacion_id: interna?.id ?? null, anulado: total === 0,
        };
      });
      const utilizado = suma(usos, (u) => u.saldo_banco);
      return { ...c, usos, utilizado, disponible: Math.max(0, c.limite - utilizado) };
    });
  }

  function resumen(cuentas, obls, creds) {
    const r = {};
    for (const d of DUENOS) {
      const din = cuentas.filter((c) => c.dueno === d && TIPOS_DINERO.includes(c.tipo));
      const de = (t) => suma(din.filter((c) => c.tipo === t), (c) => c.saldo);
      const cobrar = obls.filter((o) => o.acreedor === d), pagar = obls.filter((o) => o.deudor === d);
      const f = (xs, interna, k) => suma(xs.filter((o) => o.interna === interna), (o) => o[k]);
      const x = {
        efectivo: de('efectivo'), banco: de('banco'), ahorro: de('ahorro'), caja: de('caja'), dinero: suma(din, (c) => c.saldo),
        prestado: f(cobrar, false, 'capital'), intereses_cobrar: f(cobrar, false, 'interes'),
        interno_cobrar: f(cobrar, true, 'saldo'), interno_pagar: f(pagar, true, 'saldo'),
        deudas: f(pagar, false, 'saldo'), credito: suma(creds.filter((c) => c.titular === d), (c) => c.utilizado),
      };
      x.nos_deben = x.prestado + x.intereses_cobrar;
      x.debe = x.deudas + x.credito;
      x.neto = x.dinero + x.nos_deben + x.interno_cobrar - x.debe - x.interno_pagar;
      r[d] = x;
    }
    // Lo que se deben entre sí no entra al total familiar: se cancela y duplicaría las cifras.
    r.total = Object.fromEntries(['dinero', 'caja', 'prestado', 'nos_deben', 'debe', 'credito', 'deudas', 'neto'].map((k) => [k, r.yo[k] + r.mama[k]]));
    return r;
  }

  const tasaActual = (cid) => uno('SELECT tasa_anual,tope FROM tasas WHERE cuenta_id=? ORDER BY desde DESC LIMIT 1', cid);

  function conRendimiento(c) {
    const t = tasaActual(c.id);
    if (!t) return c;
    return {
      ...c, tasa_anual: t.tasa_anual, tope: t.tope,
      por_acreditar: libro.rendimientoPendiente(c.id, hoy()),
      rendimiento_diario: Math.round((Math.min(c.saldo, t.tope ?? Infinity) * t.tasa_anual) / 36500),
      rendimiento_total: porTipo('cuenta_id', c, [c.tipo], ['rendimiento']),
    };
  }

  function datos() {
    const cuentas = todos('SELECT c.*, COALESCE((SELECT SUM(monto) FROM lineas l WHERE l.cuenta_id=c.id),0) saldo FROM cuentas c ORDER BY c.id');
    const obls = obligaciones();
    const creds = creditos(obls);
    return {
      config: config(), medios: MEDIOS,
      cuentas: cuentas.filter((c) => TIPOS_DINERO.includes(c.tipo) || c.tipo === 'categoria').map(conRendimiento),
      contactos: todos('SELECT * FROM contactos ORDER BY archivado,nombre COLLATE NOCASE'),
      obligaciones: obls, creditos: creds, resumen: resumen(cuentas, obls, creds),
      pendientes: todos("SELECT * FROM pendientes WHERE estado='pendiente' ORDER BY id DESC").map((p) => ({ ...p, op: JSON.parse(p.op) })),
      simulaciones: todos('SELECT * FROM simulaciones ORDER BY rowid DESC LIMIT 50'),
    };
  }

  function movimientos(f = {}) {
    const cond = [], par = [];
    if (f.desde) { cond.push('a.fecha>=?'); par.push(fechaValida(f.desde)); }
    if (f.hasta) { cond.push('a.fecha<=?'); par.push(fechaValida(f.hasta)); }
    if (f.tipo) { cond.push('a.tipo=?'); par.push(f.tipo); }
    if (f.dueno) { cond.push('EXISTS (SELECT 1 FROM lineas l JOIN cuentas c ON c.id=l.cuenta_id WHERE l.asiento_id=a.id AND c.dueno=?)'); par.push(f.dueno); }
    for (const [k, col] of [['cuenta', 'cuenta_id'], ['obligacion', 'obligacion_id'], ['uso', 'uso_id']]) {
      if (f[k]) { cond.push(`EXISTS (SELECT 1 FROM lineas l WHERE l.asiento_id=a.id AND l.${col}=?)`); par.push(Number(f[k])); }
    }
    if (f.caja) cond.push("EXISTS (SELECT 1 FROM lineas l JOIN cuentas c ON c.id=l.cuenta_id WHERE l.asiento_id=a.id AND c.tipo='caja')");
    if (f.q) { cond.push("(a.descripcion LIKE ? ESCAPE '\\' OR a.folio LIKE ? ESCAPE '\\')"); const q = `%${f.q.replace(/[\\%_]/g, '\\$&')}%`; par.push(q, q); }
    const limite = f.limite === Infinity ? -1 : Math.min(Math.max(Number(f.limite) || 200, 1), 1000);
    const filas = todos(`SELECT a.*, (SELECT id FROM asientos r WHERE r.reverso_de=a.id) revertido_por FROM asientos a
      ${cond.length ? `WHERE ${cond.join(' AND ')}` : ''} ORDER BY a.fecha DESC,a.id DESC LIMIT ?`, ...par, limite);
    const ls = db.prepare('SELECT l.monto,l.cuenta_id,l.obligacion_id,l.uso_id,c.nombre,c.dueno,c.clase,c.tipo FROM lineas l JOIN cuentas c ON c.id=l.cuenta_id WHERE l.asiento_id=? ORDER BY l.id');
    return filas.map((a) => {
      const lineas = ls.all(a.id);
      return {
        ...a, autorizacion: a.autorizacion ? JSON.parse(a.autorizacion) : null, lineas,
        duenos: DUENOS.filter((d) => lineas.some((l) => l.dueno === d)),
        monto: Math.max(...DUENOS.map((d) => suma(lineas.filter((l) => l.dueno === d && l.monto > 0), (l) => l.monto))),
      };
    });
  }

  function reporte({ desde, hasta }) {
    fechaValida(desde); fechaValida(hasta);
    if (desde > hasta) falla('La fecha inicial es posterior a la final.');
    const filas = todos(`SELECT c.dueno,c.clase,c.nombre,SUM(l.monto) s FROM lineas l JOIN cuentas c ON c.id=l.cuenta_id JOIN asientos a ON a.id=l.asiento_id
      WHERE c.clase IN ('ingreso','gasto') AND a.fecha BETWEEN ? AND ? GROUP BY c.id HAVING s<>0 ORDER BY ABS(s) DESC`, desde, hasta);
    const de = (d, clase, signo) => filas.filter((f) => f.dueno === d && f.clase === clase).map((f) => ({ nombre: f.nombre, monto: signo * f.s }));
    return Object.fromEntries(DUENOS.map((d) => {
      const ingresos = de(d, 'ingreso', -1), gastos = de(d, 'gasto', 1);
      const ti = suma(ingresos, (x) => x.monto), tg = suma(gastos, (x) => x.monto);
      return [d, { ingresos, gastos, total_ingresos: ti, total_gastos: tg, resultado: ti - tg }];
    }));
  }

  function csv(f) {
    const n = config();
    const celda = (v) => {
      v = v === null || v === undefined ? '' : v;
      if (typeof v === 'number') return String(v);
      return `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`; // evita que Excel ejecute texto como fórmula
    };
    const filas = [['Movimiento', 'Fecha', 'Tipo', 'Descripción', 'Propietario', 'Cuenta', 'Cargo', 'Abono', 'Método', 'Folio', 'Autorización', 'Corrige a']];
    for (const m of movimientos({ ...f, limite: Infinity }).reverse()) {
      for (const l of m.lineas) filas.push([m.id, m.fecha, m.tipo, m.descripcion, n[`nombre_${l.dueno}`], l.nombre, l.monto > 0 ? l.monto / 100 : '', l.monto < 0 ? -l.monto / 100 : '', m.metodo, m.folio, m.autorizacion?.medio, m.reverso_de]);
    }
    return `\ufeff${filas.map((r) => r.map(celda).join(',')).join('\r\n')}\r\n`;
  }

  // ---- Catálogos ----
  const existe = (tabla, id) => uno(`SELECT * FROM ${tabla} WHERE id=?`, Number(id) || -1) ?? falla('El registro no existe.');

  function guardarContacto(x) {
    const v = [texto(x.nombre, 'el nombre', { max: 80, obligatorio: true }), texto(x.parentesco, 'el parentesco', { max: 40 }), texto(x.telefono, 'el teléfono', { max: 30 }), texto(x.notas, 'las notas')];
    if (!x.id) return db.prepare('INSERT INTO contactos (nombre,parentesco,telefono,notas) VALUES (?,?,?,?)').run(...v);
    existe('contactos', x.id);
    if (x.archivado && obligaciones().some((o) => o.saldo > 0 && [o.acreedor, o.deudor].includes(`c${x.id}`))) falla('Tiene un préstamo o deuda vigente; no se puede archivar.');
    db.prepare('UPDATE contactos SET nombre=?,parentesco=?,telefono=?,notas=?,archivado=? WHERE id=?').run(...v, x.archivado ? 1 : 0, x.id);
  }
  function guardarTasa(cid, tipo, x) {
    if (x.tasa_anual === undefined) return;
    if (!['banco', 'ahorro'].includes(tipo)) falla('Solo las cuentas de banco y de ahorro generan rendimiento.');
    if (typeof x.tasa_anual !== 'number' || !(x.tasa_anual >= 0 && x.tasa_anual <= 100)) falla('El rendimiento anual debe estar entre 0 y 100 %.');
    const tope = monto(x.tope ?? 0, 'el saldo máximo', true) || null;
    const t = tasaActual(cid);
    if (t ? t.tasa_anual === x.tasa_anual && t.tope === tope : !x.tasa_anual) return;
    db.prepare('INSERT INTO tasas VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET tasa_anual=excluded.tasa_anual,tope=excluded.tope').run(cid, hoy(), x.tasa_anual, tope);
  }
  const guardarCuenta = (x) => transaccion(db, () => {
    const nombre = texto(x.nombre, 'el nombre', { max: 60, obligatorio: true });
    if (!x.id) {
      if (!esDueno(x.dueno)) falla('Elige el propietario.');
      const clase = { efectivo: 'activo', banco: 'activo', ahorro: 'activo', ingreso: 'ingreso', gasto: 'gasto' }[x.tipo] ?? falla('Elige el tipo.');
      const cid = Number(db.prepare('INSERT INTO cuentas (dueno,clase,tipo,nombre) VALUES (?,?,?,?)').run(x.dueno, clase, clase === 'activo' ? x.tipo : 'categoria', nombre).lastInsertRowid);
      return guardarTasa(cid, x.tipo, x);
    }
    const c = existe('cuentas', x.id);
    if (c.sistema) falla('Esta cuenta la usa el programa y no se puede cambiar.');
    if (x.archivada && c.clase === 'activo' && libro.saldoCuenta(c.id) !== 0) falla('Primero deja la cuenta en cero para archivarla.');
    db.prepare('UPDATE cuentas SET nombre=?,archivada=? WHERE id=?').run(nombre, x.archivada ? 1 : 0, c.id);
    guardarTasa(c.id, c.tipo, x);
  });
  function guardarCredito(x) {
    const nombre = texto(x.nombre, 'el nombre', { max: 60, obligatorio: true }), banco = texto(x.banco, 'el banco', { max: 60 });
    const limite = monto(x.limite, 'el límite'), compartida = x.compartida ? 1 : 0;
    if (!x.id) {
      if (!esDueno(x.titular)) falla('Elige el titular.');
      return db.prepare('INSERT INTO creditos (titular,nombre,banco,limite,compartida) VALUES (?,?,?,?,?)').run(x.titular, nombre, banco, limite, compartida);
    }
    existe('creditos', x.id);
    if (x.archivado && libro.saldoCredito(x.id) > 0) falla('Este crédito todavía tiene saldo pendiente.');
    db.prepare('UPDATE creditos SET nombre=?,banco=?,limite=?,compartida=?,archivado=? WHERE id=?').run(nombre, banco, limite, compartida, x.archivado ? 1 : 0, x.id);
  }
  function guardarConfig(x) {
    const moneda = texto(x.moneda, 'la moneda', { obligatorio: true }).toUpperCase();
    if (!/^[A-Z]{3}$/.test(moneda)) falla('La moneda se escribe con tres letras, por ejemplo MXN.');
    const p = db.prepare('UPDATE config SET valor=? WHERE clave=?');
    const yo = texto(x.nombre_yo, 'tu nombre', { max: 30, obligatorio: true }), mama = texto(x.nombre_mama, 'el nombre de mamá', { max: 30, obligatorio: true });
    p.run(yo, 'nombre_yo'); p.run(mama, 'nombre_mama'); p.run(moneda, 'moneda');
  }

  return { datos, movimientos, reporte, csv, guardarContacto, guardarCuenta, guardarCredito, guardarConfig };
}
