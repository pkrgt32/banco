import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrir } from '../server/db.js';
import { crearLibro, hoy } from '../server/libro.js';
import { crearConsultas } from '../server/consultas.js';

let n = 0;
const OK = { medio: 'En persona' };
function nuevo() {
  const db = abrir(':memory:');
  const libro = crearLibro(db), q = crearConsultas(db, libro);
  q.guardarContacto({ nombre: 'Hermano', parentesco: 'Hermano' });
  const cuenta = (d, nombre) => q.datos().cuentas.find((c) => c.dueno === d && c.nombre === nombre).id;
  const op = (tipo, monto, x = {}) => libro.ejecutar({ tipo, monto, fecha: hoy(), clave: `k${++n}`, descripcion: 'prueba', ...x });
  const r = () => q.datos().resumen;
  const cuadra = () => {
    for (const f of db.prepare('SELECT SUM(l.monto) s FROM lineas l JOIN cuentas c ON c.id=l.cuenta_id GROUP BY l.asiento_id,c.dueno').all()) assert.equal(f.s, 0);
    for (const d of ['yo', 'mama']) {
      const libroNeto = db.prepare("SELECT COALESCE(SUM(l.monto),0) s FROM lineas l JOIN cuentas c ON c.id=l.cuenta_id WHERE c.dueno=? AND c.clase IN ('activo','pasivo')").get(d).s;
      assert.equal(r()[d].neto, libroNeto, `neto de ${d}`);
    }
  };
  return { db, libro, q, cuenta, op, r, cuadra };
}
const caja = (t, yo = 500000, mama = 1000000) => {
  t.op('deposito', yo, { cuenta_id: t.cuenta('yo', 'Caja central') });
  t.op('deposito', mama, { cuenta_id: t.cuenta('mama', 'Caja central') });
};

test('ejemplo de la caja central: 5,000 + 10,000 y préstamo de 3,000 de mamá', () => {
  const t = nuevo(); caja(t);
  assert.equal(t.r().total.caja, 1500000);
  const prestamo = { acreedor: 'mama', deudor: 'c1', origen_id: t.cuenta('mama', 'Caja central') };
  assert.throws(() => t.op('prestamo', 300000, prestamo), { codigo: 'autorizacion' });
  assert.equal(t.r().mama.caja, 1000000, 'sin autorización no cambia nada');
  assert.equal(t.q.datos().obligaciones.length, 0);
  t.op('prestamo', 300000, { ...prestamo, autorizacion: OK });
  assert.equal(t.r().yo.caja, 500000);
  assert.equal(t.r().mama.caja, 700000);
  assert.equal(t.r().mama.prestado, 300000);
  assert.equal(t.r().yo.prestado, 0);
  t.cuadra();
});

test('pendiente: sin efecto hasta autorizar, y solo se autoriza una vez', () => {
  const t = nuevo(); caja(t);
  const r = t.op('retiro', 100000, { cuenta_id: t.cuenta('mama', 'Caja central'), guardar_pendiente: true });
  assert.equal(r.estado, 'pendiente');
  assert.equal(t.r().mama.caja, 1000000);
  assert.throws(() => t.libro.resolverPendiente(r.pendiente_id, { accion: 'autorizar' }), /cómo autorizó/);
  t.libro.resolverPendiente(r.pendiente_id, { accion: 'autorizar', medio: 'Llamada' });
  assert.equal(t.r().mama.caja, 900000);
  assert.throws(() => t.libro.resolverPendiente(r.pendiente_id, { accion: 'autorizar', medio: 'Llamada' }));
});

test('intereses y abonos: primero interés, luego capital, sin exceder', () => {
  const t = nuevo(); caja(t);
  const c = t.cuenta('yo', 'Caja central');
  t.op('prestamo', 100000, { acreedor: 'yo', deudor: 'c1', origen_id: c, tasa_mensual: 5 });
  assert.equal(t.q.datos().obligaciones[0].interes_sugerido, 5000);
  t.op('interes', 5000, { obligacion_id: 1 });
  t.op('abono', 20000, { obligacion_id: 1, destino_id: c });
  const o = t.q.datos().obligaciones[0];
  assert.deepEqual([o.original, o.intereses, o.pagado, o.capital, o.interes, o.saldo], [100000, 5000, 20000, 85000, 0, 85000]);
  assert.throws(() => t.op('abono', 85001, { obligacion_id: 1, destino_id: c }), /supera/);
  assert.throws(() => t.op('abono', 100, { obligacion_id: 1, destino_id: t.cuenta('mama', 'Caja central') }), /no se mezclan/);
  t.op('abono', 85000, { obligacion_id: 1, destino_id: c });
  assert.equal(t.q.datos().obligaciones[0].estado, 'liquidado');
  assert.equal(t.r().yo.caja, 505000);
  t.cuadra();
});

test('mamá usa mi crédito: la deuda bancaria no se duplica', () => {
  const t = nuevo(); caja(t);
  t.q.guardarCredito({ titular: 'yo', nombre: 'Tarjeta', limite: 1000000, compartida: true });
  const uso = { credito_id: 1, usuario: 'mama', responsable: 'mama', comision: 1000, destino_id: t.cuenta('mama', 'Salud') };
  assert.throws(() => t.op('uso_credito', 200000, uso), { codigo: 'autorizacion' });
  t.op('uso_credito', 200000, { ...uso, autorizacion: OK });
  t.op('cargo_credito', 5000, { uso_id: 1 });
  let r = t.r();
  assert.equal(r.yo.credito, 206000); assert.equal(r.mama.credito, 0);
  assert.equal(r.yo.interno_cobrar, 206000); assert.equal(r.mama.interno_pagar, 206000);
  assert.equal(r.total.debe, 206000); assert.equal(r.total.nos_deben, 0);
  assert.equal(r.yo.neto, 500000, 'mi patrimonio no cambia por un gasto de mamá');
  const u = t.q.datos().creditos[0].usos[0];
  assert.deepEqual([u.cantidad, u.cargos, u.pagado, u.saldo_banco, u.saldo_interno], [200000, 6000, 0, 206000, 206000]);

  // Yo pago al banco: ella me sigue debiendo.
  t.op('pago_credito', 100000, { credito_id: 1, cuenta_id: t.cuenta('yo', 'Caja central') });
  assert.equal(t.r().yo.credito, 106000); assert.equal(t.r().mama.interno_pagar, 206000);
  // Ella paga directo al banco: bajan ambas deudas en un solo movimiento.
  t.op('pago_credito', 106000, { credito_id: 1, cuenta_id: t.cuenta('mama', 'Caja central'), autorizacion: OK });
  assert.equal(t.r().yo.credito, 0); assert.equal(t.r().mama.interno_pagar, 100000);
  // Me reembolsa el resto.
  t.op('abono', 100000, { obligacion_id: 1, origen_id: t.cuenta('mama', 'Caja central'), destino_id: t.cuenta('yo', 'Caja central'), autorizacion: OK });
  assert.equal(t.r().mama.interno_pagar, 0);
  assert.equal(t.r().yo.neto, 500000); assert.equal(t.r().mama.neto, 1000000 - 206000);
  t.cuadra();
});

test('crédito: respeta límite, exclusividad y a quien paga', () => {
  const t = nuevo(); caja(t);
  t.q.guardarCredito({ titular: 'mama', nombre: 'De mamá', limite: 100000 });
  const x = { credito_id: 1, responsable: 'mama', destino_id: t.cuenta('mama', 'Efectivo'), autorizacion: OK };
  assert.throws(() => t.op('uso_credito', 100, { ...x, usuario: 'yo' }), /titular/);
  assert.throws(() => t.op('uso_credito', 100001, { ...x, usuario: 'mama' }), /disponible/);
  t.op('uso_credito', 100000, { ...x, usuario: 'mama' });
  assert.throws(() => t.op('pago_credito', 100, { credito_id: 1, cuenta_id: t.cuenta('yo', 'Caja central') }), /no es titular/);
  assert.throws(() => t.op('pago_credito', 100001, { credito_id: 1, cuenta_id: t.cuenta('mama', 'Caja central'), autorizacion: OK }), /supera/);
  t.cuadra();
});

test('deudas y préstamo entre nosotros', () => {
  const t = nuevo(); caja(t);
  t.op('prestamo', 50000, { acreedor: 'c1', deudor: 'yo', destino_id: t.cuenta('yo', 'Efectivo') });
  assert.equal(t.r().yo.deudas, 50000); assert.equal(t.r().yo.neto, 500000);
  t.op('prestamo', 20000, { acreedor: 'mama', deudor: 'yo', origen_id: t.cuenta('mama', 'Caja central'), destino_id: t.cuenta('yo', 'Efectivo'), autorizacion: OK });
  assert.equal(t.r().yo.interno_pagar, 20000); assert.equal(t.r().total.debe, 50000);
  assert.equal(t.r().total.neto, 1500000);
  t.op('prestamo', 7000, { acreedor: 'yo', deudor: 'c1' }); // ya existía antes de usar la app
  assert.equal(t.r().yo.dinero, 570000); assert.equal(t.r().yo.prestado, 7000);
  t.cuadra();
});

test('transferir entre propietarios exige decir que es un apoyo', () => {
  const t = nuevo(); caja(t);
  const x = { origen_id: t.cuenta('yo', 'Caja central'), destino_id: t.cuenta('mama', 'Efectivo') };
  assert.throws(() => t.op('transferencia', 100, x), /distinto propietario/);
  t.op('transferencia', 100, { ...x, regalo: true });
  assert.equal(t.r().yo.neto, 499900); assert.equal(t.r().mama.neto, 1000100);
  t.cuadra();
});

test('lo confirmado es inmutable y se corrige una sola vez con un movimiento inverso', () => {
  const t = nuevo(); caja(t);
  assert.throws(() => t.db.exec('UPDATE lineas SET monto=1'), /confirmado/);
  assert.throws(() => t.db.exec('DELETE FROM asientos'), /confirmado/);
  assert.throws(() => t.db.exec('INSERT INTO lineas (asiento_id,cuenta_id,monto) VALUES (1,1,5)'), /confirmado/);
  const c = t.cuenta('yo', 'Caja central');
  const p = t.op('prestamo', 1000, { acreedor: 'yo', deudor: 'c1', origen_id: c });
  const a = t.op('abono', 400, { obligacion_id: 1, destino_id: c });
  assert.throws(() => t.op('reverso', undefined, { asiento_id: p.asiento_id }), /negativo/);
  t.op('reverso', undefined, { asiento_id: a.asiento_id });
  const rev = t.op('reverso', undefined, { asiento_id: p.asiento_id });
  assert.throws(() => t.op('reverso', undefined, { asiento_id: p.asiento_id }), /ya fue/);
  assert.throws(() => t.op('reverso', undefined, { asiento_id: rev.asiento_id }), /no se puede revertir/);
  assert.equal(t.q.datos().obligaciones[0].estado, 'anulado');
  assert.equal(t.r().yo.caja, 500000);
  assert.throws(() => t.op('reverso', undefined, { asiento_id: 2 }), { codigo: 'autorizacion' });
  t.cuadra();
});

test('entradas inválidas se rechazan sin dejar rastro', () => {
  const t = nuevo();
  const cuenta_id = t.cuenta('yo', 'Efectivo');
  for (const m of [0, -5, 1.5, NaN, '100', null, 1e14]) assert.throws(() => t.op('deposito', m, { cuenta_id }));
  assert.throws(() => t.op('deposito', 1, { cuenta_id, fecha: '2026-02-30' }), /fecha/);
  assert.throws(() => t.op('deposito', 1, { cuenta_id, fecha: '2999-01-01' }), /futura/);
  assert.throws(() => t.op('deposito', 1, { cuenta_id: 9999 }));
  assert.throws(() => t.op('deposito', 1, { cuenta_id, descripcion: 'x'.repeat(301) }));
  assert.throws(() => t.op('constructor', 1));
  assert.throws(() => t.op('retiro', 1, { cuenta_id }), /No alcanza/);
  assert.equal(t.q.movimientos().length, 0);
});

test('repetir la misma petición no duplica el movimiento', () => {
  const t = nuevo();
  const x = { cuenta_id: t.cuenta('yo', 'Efectivo'), clave: 'igual' };
  assert.deepEqual(t.op('deposito', 100, x), t.op('deposito', 100, x));
  assert.equal(t.r().yo.efectivo, 100);
});

test('simulador: aprobado se asienta con folio, rechazado no cambia saldos', () => {
  const t = nuevo();
  const x = { cuenta_id: t.cuenta('yo', 'Efectivo'), metodo: 'simulador' };
  assert.match(t.op('deposito', 100, x).folio, /^SIM-/);
  assert.equal(t.op('deposito', 100, { ...x, simular_rechazo: true }).estado, 'rechazado');
  assert.equal(t.r().yo.efectivo, 100);
  assert.deepEqual(t.q.datos().simulaciones.map((s) => s.estado).sort(), ['aprobado', 'rechazado']);
});

test('reportes, filtros y CSV', () => {
  const t = nuevo();
  const e = t.cuenta('yo', 'Efectivo');
  t.op('ingreso', 9000, { cuenta_id: e, categoria_id: t.cuenta('yo', 'Sueldo'), descripcion: '=1+1' });
  t.op('gasto', 2500, { cuenta_id: e, categoria_id: t.cuenta('yo', 'Comida'), descripcion: '100% real' });
  assert.throws(() => t.op('gasto', 1, { cuenta_id: e, categoria_id: t.cuenta('mama', 'Comida') }));
  const r = t.q.reporte({ desde: hoy(), hasta: hoy() });
  assert.equal(r.yo.resultado, 6500); assert.equal(r.mama.total_gastos, 0);
  assert.equal(t.q.movimientos({ q: '100%' }).length, 1);
  assert.equal(t.q.movimientos({ dueno: 'mama' }).length, 0);
  assert.match(t.q.csv({}), /"'=1\+1"/);
});

test('rendimiento: 13 % anual compuesto por día, acreditado por mes y sin repetirse', () => {
  const t = nuevo();
  t.q.guardarCuenta({ dueno: 'yo', tipo: 'ahorro', nombre: 'Cajita Nu', tasa_anual: 13 });
  const c = t.cuenta('yo', 'Cajita Nu');
  t.db.prepare("UPDATE tasas SET desde='2025-01-01'").run();
  t.op('deposito', 1000000, { cuenta_id: c, fecha: '2025-01-01' });
  // Referencia independiente: capital * (1 + tasa/365)^días. Un año nominal al 13 % rinde 13.88 %.
  assert.equal(t.libro.rendimientoPendiente(c, '2026-01-01'), Math.round(1000000 * ((1 + 0.13 / 365) ** 365 - 1)));
  assert.equal(t.libro.rendimientoPendiente(c, '2025-01-01'), 0);
  t.libro.acreditarRendimientos('2025-03-01');
  t.libro.acreditarRendimientos('2025-03-01');
  const ms = t.q.movimientos({ tipo: 'rendimiento' });
  assert.deepEqual(ms.map((m) => m.fecha), ['2025-02-28', '2025-01-31']);
  assert.equal(ms[1].monto, Math.round(1000000 * ((1 + 0.13 / 365) ** 30 - 1)));
  const total = 1000000 * ((1 + 0.13 / 365) ** 58 - 1);
  assert.ok(Math.abs(t.libro.saldoCuenta(c) - 1000000 - total) <= 2);
  assert.equal(t.q.reporte({ desde: '2025-01-01', hasta: '2025-02-28' }).yo.ingresos[0].nombre, 'Rendimientos');
  t.op('reverso', undefined, { asiento_id: ms[0].id });
  t.libro.acreditarRendimientos('2025-03-01');
  assert.equal(t.q.movimientos({ tipo: 'rendimiento' }).length, 2, 'uno revertido no reaparece');
  t.cuadra();
});

test('rendimiento: tope, cambio de tasa y movimientos intermedios', () => {
  const t = nuevo();
  t.q.guardarCuenta({ dueno: 'yo', tipo: 'banco', nombre: 'Nu', tasa_anual: 10, tope: 2500000 });
  const c = t.cuenta('yo', 'Nu');
  t.db.prepare("UPDATE tasas SET desde='2025-01-01'").run();
  t.op('deposito', 3650000, { cuenta_id: c, fecha: '2025-01-01' });
  assert.equal(t.libro.rendimientoPendiente(c, '2025-01-11'), Math.round((2500000 * 0.1 / 365) * 10));
  t.db.prepare("INSERT INTO tasas VALUES (?,'2025-01-06',0,NULL)").run(c);
  assert.equal(t.libro.rendimientoPendiente(c, '2025-01-11'), Math.round((2500000 * 0.1 / 365) * 5));
  t.op('retiro', 3650000, { cuenta_id: c, fecha: '2025-01-03' });
  assert.ok(Math.abs(t.libro.rendimientoPendiente(c, '2025-01-11') - (2500000 * 0.1 / 365) * 2) <= 2);
  assert.throws(() => t.q.guardarCuenta({ dueno: 'yo', tipo: 'efectivo', nombre: 'X', tasa_anual: 5 }), /Solo las cuentas/);
  assert.equal(t.q.datos().cuentas.some((x) => x.nombre === 'X'), false, 'no queda una cuenta a medias');
  assert.throws(() => t.q.guardarCuenta({ dueno: 'yo', tipo: 'banco', nombre: 'Y', tasa_anual: 101 }));
});

test('rendimiento: igualar con el saldo del banco', () => {
  const t = nuevo();
  t.q.guardarCuenta({ dueno: 'mama', tipo: 'ahorro', nombre: 'Cajita', tasa_anual: 13 });
  const c = t.cuenta('mama', 'Cajita');
  assert.throws(() => t.op('rendimiento', undefined, { cuenta_id: c, saldo_real: 100000 }), /demasiado grande/, 'un depósito no es ganancia');
  t.op('deposito', 100000, { cuenta_id: c });
  t.op('rendimiento', undefined, { cuenta_id: c, saldo_real: 100350, diferencia: 99 });
  assert.equal(t.libro.saldoCuenta(c), 100350);
  assert.throws(() => t.op('rendimiento', undefined, { cuenta_id: c, saldo_real: 100350 }), /ya coincide/);
  assert.throws(() => t.op('rendimiento', undefined, { cuenta_id: c, saldo_real: 100000 }), { codigo: 'autorizacion' });
  const p = t.op('rendimiento', undefined, { cuenta_id: c, saldo_real: 100000, guardar_pendiente: true });
  t.op('deposito', 5000, { cuenta_id: c });
  t.libro.resolverPendiente(p.pendiente_id, { accion: 'autorizar', medio: 'Llamada' });
  assert.equal(t.libro.saldoCuenta(c), 105000, 'conserva la diferencia original');
  assert.equal(t.q.datos().cuentas.find((x) => x.id === c).rendimiento_total, 0);
  assert.throws(() => t.op('rendimiento', undefined, { cuenta_id: t.cuenta('yo', 'Efectivo'), saldo_real: 5 }), /no tiene rendimiento/);
  t.cuadra();
});
