// Reglas contables. Toda operación termina en `asentar`, que garantiza:
//  1) las partidas de CADA dueño suman cero: es imposible pasar dinero de uno a otro sin dejar constancia en ambos;
//  2) ninguna cuenta de dinero, deuda o préstamo queda en negativo;
//  3) lo que saca dinero de mamá o la endeuda lleva registrada su autorización.
import { randomBytes } from 'node:crypto';
import { DUENOS, transaccion } from './db.js';

export class ErrorUsuario extends Error {
  constructor(mensaje, codigo = 'invalido', estado = 400) { super(mensaje); this.codigo = codigo; this.estado = estado; }
}
const falla = (m) => { throw new ErrorUsuario(m); };
class FaltaAutorizacion extends ErrorUsuario {
  constructor() { super('Este movimiento necesita la autorización de mamá.', 'autorizacion', 409); }
}

export const MEDIOS = ['En persona', 'Llamada', 'Mensaje', 'Por escrito'];
export const TIPOS_DINERO = ['efectivo', 'banco', 'ahorro', 'caja'];
const esDueno = (x) => DUENOS.includes(x);
const dinero = (c) => (c / 100).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

export function hoy() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function texto(v, nombre, { max = 300, obligatorio = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') falla(`${nombre}: texto no válido.`);
  v = v.trim();
  if (obligatorio && !v) falla(`Falta ${nombre}.`);
  if (v.length > max) falla(`${nombre}: máximo ${max} caracteres.`);
  return v;
}
export function monto(v, nombre = 'la cantidad', permitirCero = false) {
  if (!Number.isSafeInteger(v) || v < 0 || (!permitirCero && v === 0)) falla(`Escribe ${nombre} como un número mayor que cero.`);
  if (v > 1e13) falla('La cantidad es demasiado grande.');
  return v;
}
export function fechaValida(v, nombre = 'la fecha') {
  const ok = typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
  if (!ok) falla(`Revisa ${nombre}.`);
  return v;
}

const DIA = 86400_000;
const masDias = (f, n) => new Date(Date.parse(f) + n * DIA).toISOString().slice(0, 10);
const finDeMes = (f) => new Date(Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)), 0)).toISOString().slice(0, 10);

export function crearLibro(db) {
  const uno = (sql, ...p) => db.prepare(sql).get(...p);
  const todos = (sql, ...p) => db.prepare(sql).all(...p);
  const insertar = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);

  const sis = (dueno, clave) => uno('SELECT id FROM cuentas WHERE dueno=? AND sistema=?', dueno, clave).id;
  const id = (v) => (Number.isSafeInteger(v) ? v : -1);

  function cuentaDinero(cid, dueno, nombre = 'la cuenta') {
    const c = uno('SELECT * FROM cuentas WHERE id=?', id(cid));
    if (!c || !TIPOS_DINERO.includes(c.tipo)) falla(`Elige ${nombre}.`);
    if (c.archivada) falla(`La cuenta «${c.nombre}» está archivada.`);
    if (dueno && c.dueno !== dueno) falla(`${nombre[0].toUpperCase() + nombre.slice(1)} debe pertenecer a quien corresponde: los saldos no se mezclan.`);
    return c;
  }
  function categoria(cid, dueno, clase) {
    const c = uno("SELECT * FROM cuentas WHERE id=? AND tipo='categoria'", id(cid));
    if (!c || c.clase !== clase || c.dueno !== dueno || c.archivada) falla('Elige una categoría del mismo propietario.');
    return c;
  }
  // Destino de dinero prestado: una cuenta propia, un gasto propio o nada (la deuda ya existía).
  function destinoPropio(cid, dueno) {
    if (cid === null || cid === undefined) return sis(dueno, 'patrimonio');
    const c = uno('SELECT tipo,sistema FROM cuentas WHERE id=?', id(cid));
    if (c?.sistema === 'gas_interes') falla('Las comisiones se anotan en su propio campo; elige otra categoría.');
    return c?.tipo === 'categoria' ? categoria(cid, dueno, 'gasto').id : cuentaDinero(cid, dueno, 'la cuenta de destino').id;
  }
  function parte(v, nombre) {
    if (esDueno(v)) return v;
    const m = typeof v === 'string' && /^c(\d+)$/.exec(v);
    if (!m || !uno('SELECT 1 FROM contactos WHERE id=? AND archivado=0', Number(m[1]))) falla(`Elige ${nombre}.`);
    return v;
  }

  const saldoCuenta = (cid) => uno('SELECT COALESCE(SUM(monto),0) s FROM lineas WHERE cuenta_id=?', cid).s;

  /** Saldo pendiente de una obligación, visto desde cualquiera de los dueños que participe. */
  function saldoObligacion(oid) {
    const o = uno('SELECT * FROM obligaciones WHERE id=?', id(oid)) ?? falla('Ese préstamo o deuda no existe.');
    const lado = esDueno(o.acreedor) ? [o.acreedor, 1, 'cobrar'] : [o.deudor, -1, 'pagar'];
    const s = (t) => lado[1] * uno('SELECT COALESCE(SUM(monto),0) s FROM lineas WHERE obligacion_id=? AND cuenta_id=?', o.id, sis(lado[0], `${lado[2]}_${t}`)).s;
    return { ...o, capital: s('capital'), interes: s('interes') };
  }
  const saldoUso = (uid) => -uno("SELECT COALESCE(SUM(l.monto),0) s FROM lineas l JOIN cuentas c ON c.id=l.cuenta_id WHERE l.uso_id=? AND c.tipo='credito'", uid).s;
  const saldoCredito = (cid) => todos('SELECT id FROM usos WHERE credito_id=?', cid).reduce((s, u) => s + saldoUso(u.id), 0);

  // Partidas de una obligación para el lado que lleva contabilidad. signo +1 aumenta el saldo, -1 lo disminuye.
  const lineasObl = (o, cual, signo, m) => [
    ...(esDueno(o.acreedor) ? [{ cuenta: sis(o.acreedor, `cobrar_${cual}`), monto: signo * m, obl: o.id }] : []),
    ...(esDueno(o.deudor) ? [{ cuenta: sis(o.deudor, `pagar_${cual}`), monto: -signo * m, obl: o.id }] : []),
  ];

  function requiereAutorizacion(op, lineas) {
    const deMama = lineas.filter((l) => l.c.dueno === 'mama');
    if (!deMama.length) return false;
    if (op.tipo === 'reverso') return true;
    // El banco cobra intereses sin pedir permiso: solo se registra.
    if (op.tipo === 'cargo_credito') return false;
    return deMama.some((l) => (TIPOS_DINERO.includes(l.c.tipo) || l.c.clase === 'pasivo') && l.monto < 0);
  }

  function asentar(op, { descripcion = op.descripcion, lineas, reverso_de = null }) {
    const ls = lineas.filter((l) => l.monto !== 0).map((l) => ({ ...l, c: uno('SELECT * FROM cuentas WHERE id=?', l.cuenta) }));
    if (!ls.length) falla('El movimiento está vacío.');
    for (const d of DUENOS) {
      if (ls.filter((l) => l.c.dueno === d).reduce((s, l) => s + l.monto, 0) !== 0) throw new Error(`Asiento descuadrado para ${d}`);
    }
    const aid = insertar(
      'INSERT INTO asientos (fecha,tipo,descripcion,metodo,folio,autorizacion,reverso_de,creado) VALUES (?,?,?,?,?,?,?,?)',
      op.fecha, op.tipo, descripcion, op.metodo, op.folio ?? null, op.autorizacion ? JSON.stringify(op.autorizacion) : null, reverso_de, new Date().toISOString());
    for (const l of ls) insertar('INSERT INTO lineas (asiento_id,cuenta_id,monto,obligacion_id,uso_id) VALUES (?,?,?,?,?)', aid, l.cuenta, l.monto, l.obl ?? null, l.uso ?? null);

    for (const l of ls) {
      if (TIPOS_DINERO.includes(l.c.tipo)) {
        const s = saldoCuenta(l.cuenta);
        if (s < 0) falla(`No alcanza el saldo de «${l.c.nombre}» (${l.c.dueno === 'yo' ? 'tu cuenta' : 'cuenta de mamá'}): disponible ${dinero(s - ls.filter((x) => x.cuenta === l.cuenta).reduce((a, x) => a + x.monto, 0))}.`);
        if (l.c.archivada) falla(`La cuenta «${l.c.nombre}» está archivada; reactívala primero.`);
      }
      if (l.obl) {
        const o = saldoObligacion(l.obl);
        if (o.capital < 0 || o.interes < 0) falla('El préstamo quedaría en negativo. Si vas a corregir, revierte primero los abonos posteriores.');
      }
      if (l.uso && saldoUso(l.uso) < 0) falla('El crédito quedaría en negativo. Si vas a corregir, revierte primero los pagos posteriores.');
    }
    if (requiereAutorizacion(op, ls) && !op.autorizacion) throw new FaltaAutorizacion();
    return aid;
  }

  // Reparte un pago: primero intereses, después capital.
  function repartir(o, m) {
    const interes = Math.min(o.interes, m);
    return [...lineasObl(o, 'interes', -1, interes), ...lineasObl(o, 'capital', -1, m - interes)];
  }

  /**
   * Rendimiento generado y todavía no acreditado: interés diario compuesto (tasa / 365) sobre el saldo al cierre de cada día.
   * Un movimiento de rendimiento con fecha F cubre los días anteriores a F; por eso se cuenta desde el último hasta `hasta` - 1.
   */
  function rendimientoPendiente(cid, hasta) {
    const tasas = todos('SELECT * FROM tasas WHERE cuenta_id=? ORDER BY desde', cid);
    if (!tasas.length) return 0;
    // Se cuentan también los revertidos: si alguien quitó un rendimiento, no debe volver a aparecer solo.
    const ultimo = uno("SELECT MAX(a.fecha) f FROM asientos a JOIN lineas l ON l.asiento_id=a.id WHERE a.tipo='rendimiento' AND l.cuenta_id=?", cid).f;
    let dia = ultimo && ultimo > tasas[0].desde ? ultimo : tasas[0].desde;
    let saldo = uno('SELECT COALESCE(SUM(l.monto),0) s FROM lineas l JOIN asientos a ON a.id=l.asiento_id WHERE l.cuenta_id=? AND a.fecha<?', cid, dia).s;
    const cambios = new Map(todos('SELECT a.fecha f, SUM(l.monto) s FROM lineas l JOIN asientos a ON a.id=l.asiento_id WHERE l.cuenta_id=? AND a.fecha>=? GROUP BY a.fecha', cid, dia).map((x) => [x.f, x.s]));
    let generado = 0;
    for (let i = 0; dia < hasta; dia = masDias(dia, 1)) {
      while (i + 1 < tasas.length && tasas[i + 1].desde <= dia) i++;
      saldo += cambios.get(dia) ?? 0;
      const base = Math.min(Math.max(0, saldo + generado), tasas[i].tope ?? Infinity);
      generado += (base * tasas[i].tasa_anual) / 36500;
    }
    return Math.round(generado);
  }

  /** Acredita el rendimiento de cada mes terminado. Se puede llamar cuantas veces se quiera: no repite meses. */
  function acreditarRendimientos(fechaHoy = hoy()) {
    transaccion(db, () => {
      for (const c of todos('SELECT DISTINCT c.id,c.nombre,c.dueno,(SELECT MIN(desde) FROM tasas WHERE cuenta_id=c.id) desde FROM cuentas c JOIN tasas t ON t.cuenta_id=c.id WHERE c.archivada=0')) {
        for (let fin = finDeMes(c.desde); fin < fechaHoy; fin = finDeMes(masDias(fin, 1))) {
          const m = rendimientoPendiente(c.id, fin);
          if (!m) continue;
          asentar({ tipo: 'rendimiento', fecha: fin, metodo: 'automatico', descripcion: `Rendimiento de ${c.nombre} (calculado)` },
            { lineas: [{ cuenta: c.id, monto: m }, { cuenta: sis(c.dueno, 'ing_rendimiento'), monto: -m }] });
        }
      }
    });
  }

  const acciones = {
    deposito(op) {
      const c = cuentaDinero(op.cuenta_id);
      return asentar(op, { lineas: [{ cuenta: c.id, monto: op.monto }, { cuenta: sis(c.dueno, 'patrimonio'), monto: -op.monto }] });
    },
    retiro(op) {
      const c = cuentaDinero(op.cuenta_id);
      return asentar(op, { lineas: [{ cuenta: c.id, monto: -op.monto }, { cuenta: sis(c.dueno, 'patrimonio'), monto: op.monto }] });
    },
    ingreso(op) {
      const c = cuentaDinero(op.cuenta_id);
      return asentar(op, { lineas: [{ cuenta: c.id, monto: op.monto }, { cuenta: categoria(op.categoria_id, c.dueno, 'ingreso').id, monto: -op.monto }] });
    },
    gasto(op) {
      const c = cuentaDinero(op.cuenta_id);
      return asentar(op, { lineas: [{ cuenta: c.id, monto: -op.monto }, { cuenta: categoria(op.categoria_id, c.dueno, 'gasto').id, monto: op.monto }] });
    },
    /** Iguala la cuenta con el saldo que muestra el banco; la diferencia es el rendimiento real. */
    rendimiento(op) {
      const c = cuentaDinero(op.cuenta_id);
      if (!uno('SELECT 1 FROM tasas WHERE cuenta_id=?', c.id)) falla('Esta cuenta no tiene rendimiento configurado.');
      // La diferencia se fija una sola vez: si queda pendiente de autorización, no debe cambiar con movimientos posteriores.
      if (op.diferencia === undefined) {
        const saldo = saldoCuenta(c.id);
        op.diferencia = monto(op.saldo_real, 'el saldo', true) - saldo;
        // Un depósito o retiro sin anotar no debe pasar por ganancia o pérdida.
        if (Math.abs(op.diferencia) > saldo * 0.1 + 3 * rendimientoPendiente(c.id, op.fecha)) {
          falla(`La diferencia (${dinero(op.diferencia)}) es demasiado grande para ser rendimiento. Registra primero el depósito, retiro o transferencia que falta.`);
        }
      }
      if (!op.diferencia) falla('El saldo ya coincide con el del banco.');
      op.monto = Math.abs(op.diferencia);
      return asentar(op, { descripcion: op.descripcion || `Rendimiento de ${c.nombre} según el banco`,
        lineas: [{ cuenta: c.id, monto: op.diferencia }, { cuenta: sis(c.dueno, 'ing_rendimiento'), monto: -op.diferencia }] });
    },
    transferencia(op) {
      const a = cuentaDinero(op.origen_id, null, 'la cuenta de origen');
      const b = cuentaDinero(op.destino_id, null, 'la cuenta de destino');
      if (a.id === b.id) falla('El origen y el destino deben ser distintos.');
      const lineas = [{ cuenta: a.id, monto: -op.monto }, { cuenta: b.id, monto: op.monto }];
      if (a.dueno !== b.dueno) {
        if (op.regalo !== true) falla('Las cuentas son de distinto propietario. Marca que es un apoyo sin devolución, o regístralo como préstamo entre ustedes.');
        lineas.push({ cuenta: sis(a.dueno, 'gas_apoyo'), monto: op.monto }, { cuenta: sis(b.dueno, 'ing_apoyo'), monto: -op.monto });
      }
      return asentar(op, { lineas });
    },
    /** Préstamo a un familiar, deuda con un tercero o préstamo entre los dos dueños. */
    prestamo(op) {
      const acreedor = parte(op.acreedor, 'quién aporta el dinero');
      const deudor = parte(op.deudor, 'quién debe devolverlo');
      if (acreedor === deudor) falla('Quien aporta y quien debe tienen que ser personas distintas.');
      if (!esDueno(acreedor) && !esDueno(deudor)) falla('El préstamo debe involucrar tu dinero o el de mamá.');
      let recibe = deudor;
      if (!esDueno(deudor) && op.recibe) {
        recibe = parte(op.recibe, 'quién recibe el dinero');
        if (esDueno(recibe)) falla('Quien recibe el dinero debe ser un familiar registrado.');
      }
      const tasa = op.tasa_mensual ?? 0;
      if (typeof tasa !== 'number' || !(tasa >= 0 && tasa <= 100)) falla('El interés mensual debe estar entre 0 y 100 %.');
      const vence = op.vence ? fechaValida(op.vence, 'la fecha de vencimiento') : null;
      if (vence && vence < op.fecha) falla('El vencimiento no puede ser anterior al préstamo.');
      const administra = op.administra ?? 'yo';
      if (!esDueno(administra)) falla('Elige quién administra el préstamo.');
      const o = { acreedor, deudor };
      o.id = insertar('INSERT INTO obligaciones (acreedor,recibe,deudor,administra,motivo,fecha,vence,tasa_mensual) VALUES (?,?,?,?,?,?,?,?)',
        acreedor, recibe, deudor, administra, op.descripcion, op.fecha, vence, tasa);
      const lineas = lineasObl(o, 'capital', 1, op.monto);
      if (esDueno(acreedor)) lineas.push({ cuenta: op.origen_id == null ? sis(acreedor, 'patrimonio') : cuentaDinero(op.origen_id, acreedor, 'la cuenta de origen').id, monto: -op.monto });
      if (esDueno(deudor)) lineas.push({ cuenta: destinoPropio(op.destino_id, deudor), monto: op.monto });
      if (esDueno(acreedor) && esDueno(deudor) && (op.origen_id == null) !== (op.destino_id == null)) falla('Indica la cuenta de donde sale y la cuenta a donde llega el dinero.');
      return asentar(op, { lineas });
    },
    abono(op) {
      const o = saldoObligacion(op.obligacion_id);
      if (op.monto > o.capital + o.interes) falla(`El abono supera el saldo pendiente (${dinero(o.capital + o.interes)}).`);
      const lineas = repartir(o, op.monto);
      if (esDueno(o.deudor)) lineas.push({ cuenta: cuentaDinero(op.origen_id, o.deudor, 'la cuenta de donde sale el pago').id, monto: -op.monto });
      if (esDueno(o.acreedor)) lineas.push({ cuenta: cuentaDinero(op.destino_id, o.acreedor, 'la cuenta que recibe el pago').id, monto: op.monto });
      return asentar(op, { lineas });
    },
    interes(op) {
      const o = saldoObligacion(op.obligacion_id);
      if (o.uso_id) falla('Los intereses de este compromiso se cargan desde la sección Créditos.');
      if (o.capital + o.interes === 0) falla('Este préstamo ya está liquidado.');
      const lineas = lineasObl(o, 'interes', 1, op.monto);
      if (esDueno(o.acreedor)) lineas.push({ cuenta: sis(o.acreedor, 'ing_interes'), monto: -op.monto });
      if (esDueno(o.deudor)) lineas.push({ cuenta: sis(o.deudor, 'gas_interes'), monto: op.monto });
      return asentar(op, { lineas });
    },
    /**
     * Usar una línea de crédito. La deuda con el banco pertenece SOLO al titular. Si el responsable es la otra persona,
     * el titular obtiene un derecho de cobro interno y el responsable una deuda interna por lo mismo.
     */
    uso_credito(op) {
      const cr = uno('SELECT * FROM creditos WHERE id=? AND archivado=0', id(op.credito_id)) ?? falla('Elige la línea de crédito.');
      if (!esDueno(op.usuario)) falla('Elige quién utilizó el crédito.');
      if (!esDueno(op.responsable)) falla('Elige quién debe reembolsar.');
      if (op.usuario !== cr.titular && !cr.compartida) falla('Esta línea solo la puede utilizar su titular.');
      if (!op.descripcion) falla('Escribe el motivo del uso.');
      const comision = monto(op.comision ?? 0, 'la comisión', true);
      const total = op.monto + comision;
      const disponible = cr.limite - saldoCredito(cr.id);
      if (total > disponible) falla(`Supera el crédito disponible (${dinero(Math.max(0, disponible))}).`);
      const uso = insertar('INSERT INTO usos (credito_id,usuario,responsable,motivo,fecha) VALUES (?,?,?,?,?)', cr.id, op.usuario, op.responsable, op.descripcion, op.fecha);
      const lineas = [
        { cuenta: sis(cr.titular, 'credito'), monto: -total, uso },
        { cuenta: destinoPropio(op.destino_id, op.responsable), monto: op.monto },
        { cuenta: sis(op.responsable, 'gas_interes'), monto: comision },
      ];
      if (op.responsable !== cr.titular) {
        const o = { acreedor: cr.titular, deudor: op.responsable };
        o.id = insertar('INSERT INTO obligaciones (acreedor,recibe,deudor,administra,motivo,fecha,uso_id) VALUES (?,?,?,?,?,?,?)',
          o.acreedor, op.usuario, o.deudor, 'yo', op.descripcion, op.fecha, uso);
        lineas.push(...lineasObl(o, 'capital', 1, op.monto), ...lineasObl(o, 'interes', 1, comision));
      }
      return asentar(op, { lineas });
    },
    /** Interés o comisión que cobra el banco sobre un uso. Lo absorbe el responsable. */
    cargo_credito(op) {
      const u = uno('SELECT u.*, c.titular FROM usos u JOIN creditos c ON c.id=u.credito_id WHERE u.id=?', id(op.uso_id)) ?? falla('Elige el uso del crédito.');
      const lineas = [
        { cuenta: sis(u.titular, 'credito'), monto: -op.monto, uso: u.id },
        { cuenta: sis(u.responsable, 'gas_interes'), monto: op.monto },
      ];
      if (u.responsable !== u.titular) lineas.push(...lineasObl(uno('SELECT * FROM obligaciones WHERE uso_id=?', u.id), 'interes', 1, op.monto));
      return asentar(op, { lineas });
    },
    /**
     * Pago al banco. Si paga el titular, solo baja su deuda bancaria. Si paga directamente la otra persona,
     * baja a la vez la deuda bancaria del titular y la deuda interna de quien pagó.
     */
    pago_credito(op) {
      const cr = uno('SELECT * FROM creditos WHERE id=?', id(op.credito_id)) ?? falla('Elige la línea de crédito.');
      const c = cuentaDinero(op.cuenta_id, null, 'la cuenta de donde sale el pago');
      const lineas = [{ cuenta: c.id, monto: -op.monto }];
      let resta = op.monto;
      const usos = todos('SELECT * FROM usos WHERE credito_id=? ORDER BY fecha,id', cr.id).filter((u) => op.uso_id == null || u.id === op.uso_id);
      for (const u of usos) {
        if (!resta) break;
        let m = Math.min(resta, saldoUso(u.id));
        if (c.dueno !== cr.titular) {
          if (u.responsable !== c.dueno) continue;
          const o = saldoObligacion(uno('SELECT id FROM obligaciones WHERE uso_id=?', u.id).id);
          m = Math.min(m, o.capital + o.interes);
          lineas.push(...repartir(o, m));
        }
        lineas.push({ cuenta: sis(cr.titular, 'credito'), monto: m, uso: u.id });
        resta -= m;
      }
      if (resta) {
        falla(c.dueno === cr.titular
          ? `El pago supera lo que se debe (${dinero(op.monto - resta)}).`
          : `Quien paga no es titular y solo tiene ${dinero(op.monto - resta)} por reembolsar aquí. Si presta su dinero al titular, regístralo primero como préstamo entre ustedes.`);
      }
      return asentar(op, { lineas });
    },
    reverso(op) {
      const a = uno('SELECT * FROM asientos WHERE id=?', id(op.asiento_id)) ?? falla('Ese movimiento no existe.');
      if (a.reverso_de) falla('Una corrección no se puede revertir; registra el movimiento de nuevo.');
      if (uno('SELECT 1 FROM asientos WHERE reverso_de=?', a.id)) falla('Este movimiento ya fue revertido.');
      if (op.fecha < a.fecha) falla('La corrección no puede tener fecha anterior al movimiento original.');
      if (!op.descripcion) falla('Escribe el motivo de la corrección.');
      const lineas = todos('SELECT * FROM lineas WHERE asiento_id=?', a.id).map((l) => ({ cuenta: l.cuenta_id, monto: -l.monto, obl: l.obligacion_id, uso: l.uso_id }));
      return asentar(op, { descripcion: `Corrección del movimiento ${a.id}: ${op.descripcion}`, lineas, reverso_de: a.id });
    },
  };
  // Operaciones en las que se mueve dinero y por tanto admiten el simulador de pagos.
  const CON_PAGO = ['deposito', 'retiro', 'ingreso', 'gasto', 'transferencia', 'prestamo', 'abono', 'uso_credito', 'pago_credito'];

  function normalizar(op) {
    if (!op || typeof op !== 'object' || !Object.hasOwn(acciones, op.tipo)) falla('Operación no reconocida.');
    const n = { ...op };
    n.fecha = fechaValida(op.fecha);
    if (n.fecha > hoy()) falla('La fecha no puede ser futura.');
    if (!['reverso', 'rendimiento'].includes(op.tipo)) monto(op.monto);
    n.descripcion = texto(op.descripcion, 'la descripción');
    n.metodo = op.metodo ?? 'manual';
    if (!['manual', 'simulador'].includes(n.metodo)) falla('Método de pago no reconocido.');
    if (n.metodo === 'simulador' && !CON_PAGO.includes(op.tipo)) falla('Esta operación no usa pagos electrónicos.');
    if (op.autorizacion) {
      if (!MEDIOS.includes(op.autorizacion.medio)) falla('Indica cómo autorizó mamá.');
      n.autorizacion = { medio: op.autorizacion.medio, nota: texto(op.autorizacion.nota, 'la nota'), fecha: new Date().toISOString() };
    } else delete n.autorizacion;
    delete n.folio;
    delete n.clave;
    return n;
  }

  // Debe llamarse dentro de una transacción.
  function aplicar(op) {
    if (op.metodo !== 'simulador') return { estado: 'confirmado', asiento_id: acciones[op.tipo](op) };
    op.folio = `SIM-${randomBytes(4).toString('hex').toUpperCase()}`;
    const rechazado = op.simular_rechazo === true;
    const guardar = (estado, aid) => insertar('INSERT INTO simulaciones VALUES (?,?,?,?,?,?)', op.folio, op.fecha, op.tipo, op.monto, estado, aid);
    if (rechazado) { guardar('rechazado', null); return { estado: 'rechazado', folio: op.folio }; }
    const aid = acciones[op.tipo](op);
    guardar('aprobado', aid);
    return { estado: 'confirmado', asiento_id: aid, folio: op.folio };
  }

  /** Punto de entrada único: valida, asienta todo o nada y responde igual si la petición se repite. */
  function ejecutar(entrada) {
    const op = normalizar(entrada);
    if (op.tipo === 'rendimiento') { delete op.diferencia; op.fecha = hoy(); } // siempre se compara con el saldo de hoy
    const clave = texto(entrada.clave, 'la clave de operación', { max: 80, obligatorio: true });
    const conClave = (fn) => transaccion(db, () => {
      const previa = uno('SELECT resultado FROM operaciones WHERE clave=?', clave);
      if (previa) return JSON.parse(previa.resultado);
      const r = fn();
      insertar('INSERT INTO operaciones VALUES (?,?)', clave, JSON.stringify(r));
      return r;
    });
    try {
      return conClave(() => aplicar(op));
    } catch (e) {
      if (!(e instanceof FaltaAutorizacion) || entrada.guardar_pendiente !== true) throw e;
      return conClave(() => ({ estado: 'pendiente', pendiente_id: insertar('INSERT INTO pendientes (op,creado) VALUES (?,?)', JSON.stringify(op), new Date().toISOString()) }));
    }
  }

  function resolverPendiente(pid, { accion, medio, nota }) {
    return transaccion(db, () => {
      const p = uno("SELECT * FROM pendientes WHERE id=? AND estado='pendiente'", id(pid)) ?? falla('Esa solicitud ya no está pendiente.');
      const cerrar = (estado, aid) => db.prepare('UPDATE pendientes SET estado=?,resuelto=?,asiento_id=? WHERE id=?').run(estado, new Date().toISOString(), aid, p.id);
      if (accion === 'rechazar') { cerrar('rechazado', null); return { estado: 'rechazado' }; }
      if (accion !== 'autorizar') falla('Acción no reconocida.');
      const r = aplicar(normalizar({ ...JSON.parse(p.op), autorizacion: { medio, nota } }));
      cerrar('autorizado', r.asiento_id ?? null);
      return r;
    });
  }

  return { ejecutar, resolverPendiente, saldoCuenta, saldoObligacion, saldoUso, saldoCredito, rendimientoPendiente, acreditarRendimientos };
}
