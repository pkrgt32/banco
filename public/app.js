import { api, avisar, dialogo, fecha, fijarMoneda, formulario, h, isoLocal, num, pesos } from './base.js';

const raiz = document.getElementById('app');
const DUENOS = ['yo', 'mama'];
const TIPO_CUENTA = { caja: 'Caja central', efectivo: 'Efectivo', banco: 'Cuenta bancaria', ahorro: 'Ahorro' };
const TIPO_MOV = {
  deposito: 'Depósito', retiro: 'Retiro', ingreso: 'Ingreso', gasto: 'Gasto', transferencia: 'Transferencia', prestamo: 'Préstamo o deuda', abono: 'Abono',
  interes: 'Interés', uso_credito: 'Uso de crédito', cargo_credito: 'Cargo del banco', pago_credito: 'Pago de crédito', reverso: 'Corrección', rendimiento: 'Rendimiento',
};
let D; // datos actuales
const EN_ANDROID = navigator.userAgent.includes('FinanzasAndroid');
let filtros = {}, periodo = null;

// ---------- Ayudas ----------
const nombre = (p) => (p === 'yo' ? D.config.nombre_yo : p === 'mama' ? D.config.nombre_mama : D.contactos.find((c) => `c${c.id}` === p)?.nombre ?? '—');
const esDueno = (p) => p === 'yo' || p === 'mama';
const otro = (d) => (d === 'yo' ? 'mama' : 'yo');
const etiqueta = (d) => h('span', { class: `et ${d}` }, nombre(d));
const opDuenos = () => DUENOS.map((d) => [d, nombre(d)]);
const deDinero = (d) => D.cuentas.filter((c) => c.tipo !== 'categoria' && !c.archivada && (!d || c.dueno === d));
const opCuentas = (d) => deDinero(d).map((c) => [c.id, `${d ? '' : `${nombre(c.dueno)} · `}${c.nombre} (${pesos(c.saldo)})`]);
const opCategorias = (d, clase, todas = true) => D.cuentas.filter((c) => c.tipo === 'categoria' && c.clase === clase && c.dueno === d && !c.archivada && (todas || !c.sistema)).sort((a, b) => !!a.sistema - !!b.sistema).map((c) => [c.id, c.nombre]);
const opContactos = () => D.contactos.filter((c) => !c.archivado).map((c) => [`c${c.id}`, c.parentesco ? `${c.nombre} (${c.parentesco})` : c.nombre]);
const cuenta = (id) => D.cuentas.find((c) => c.id === Number(id));
const boton = (t, f, clase = '') => h('button', { class: `b ${clase}`, type: 'button', onclick: f }, t);
const vacio = (t) => h('p', { class: 'vacio' }, t);
const cab = (t, ...acc) => h('div', { class: 'cab' }, h('h2', {}, t), acc.length ? h('div', { class: 'acciones' }, acc) : null);
const titulo = (t, sub, ...acc) => h('div', { class: 'cab' }, h('div', {}, h('h1', {}, t), sub ? h('p', { class: 'suave' }, sub) : null), h('div', { class: 'acciones' }, acc));
const plana = (t, contenido, ...acc) => h('section', { class: 'hoja plana' }, cab(t, ...acc), contenido);
const dato = (k, v) => [h('div', {}, h('dt', {}, k), h('dd', {}, v))];

function propiedad(yo, mama) {
  const t = yo + mama;
  return [
    h('div', { class: 'propiedad', role: 'img', 'aria-label': `${nombre('yo')}: ${pesos(yo)}. ${nombre('mama')}: ${pesos(mama)}` },
      t > 0 ? [h('i', { class: 'yo', ancho: `${(yo / t) * 100}%` }), h('i', { class: 'mama', ancho: `${(mama / t) * 100}%` })] : null),
    h('div', { class: 'partes' }, h('div', { class: 'yo' }, `Propiedad de ${nombre('yo')}`, h('b', { class: 'num' }, pesos(yo))), h('div', { class: 'mama' }, `Propiedad de ${nombre('mama')}`, h('b', { class: 'num' }, pesos(mama)))),
  ];
}

// ---------- Registrar operaciones ----------
const NUMERICOS = ['cuenta_id', 'categoria_id', 'origen_id', 'destino_id', 'obligacion_id', 'credito_id', 'uso_id', 'asiento_id'];
async function operar(x, clave) {
  const op = { ...prepararInteres(x), clave };
  for (const k of NUMERICOS) if (k in op) op[k] = op[k] === '' || op[k] === null || op[k] === 'inicial' ? null : Number(op[k]);
  try {
    await terminar(await api('/operacion', op));
  } catch (e) {
    if (e.codigo !== 'autorizacion') throw e;
    return pedirAutorizacion(op);
  }
}
async function terminar(r) {
  avisar({
    pendiente: `Guardado como pendiente. El dinero de ${nombre('mama')} no cambia hasta que ella autorice.`,
    rechazado: `El simulador rechazó el pago (${r.folio}). Ningún saldo cambió.`,
    confirmado: r.folio ? `Pago simulado aprobado: ${r.folio}` : 'Movimiento registrado',
  }[r.estado]);
  await actualizar();
}
const camposAutorizacion = () => [
  { k: 'medio', label: '¿Cómo autorizó?', opciones: D.medios.map((m) => [m, m]) },
  { k: 'nota', label: 'Nota', opcional: true, ayuda: 'Por ejemplo: «me lo dijo hoy en la comida».' },
];
function pedirAutorizacion(op) {
  return new Promise((ok) => {
    const d = formulario({
      titulo: `¿${nombre('mama')} ya autorizó este movimiento?`,
      intro: 'Afecta su dinero o sus deudas. La respuesta queda guardada en el historial y no se puede cambiar.',
      campos: [{ k: 'ya', label: 'Autorización', opciones: [['no', 'Todavía no: guardar como pendiente'], ['si', 'Sí, ya autorizó']] }, ...camposAutorizacion().map((c) => ({ ...c, si: (v) => v.ya === 'si' }))],
      boton: 'Continuar',
      enviar: async (x) => {
        await terminar(await api('/operacion', x.ya === 'si' ? { ...op, autorizacion: { medio: x.medio, nota: x.nota } } : { ...op, guardar_pendiente: true }));
        ok(true);
      },
    });
    d.addEventListener('close', () => ok(false)); // si cancela, el formulario anterior sigue abierto con sus datos
  });
}

const cMonto = (label = 'Cantidad', x = {}) => ({ k: 'monto', label, tipo: 'monto', ...x });
const cFecha = () => ({ k: 'fecha', label: 'Fecha', tipo: 'fecha', max: isoLocal() });
const cDesc = (label = 'Descripción', opcional = true) => ({ k: 'descripcion', label, opcional });
const cMetodo = () => [
  { k: 'metodo', label: 'Forma de pago', opciones: [['manual', 'Manual'], ['simulador', 'Electrónico (simulador)']], ayuda: (v) => (v.metodo === 'simulador' ? 'Es una simulación: genera un folio y cambia los saldos de la aplicación, pero ningún banco mueve dinero real.' : '') },
  { k: 'simular_rechazo', label: 'Simular que el pago es rechazado', tipo: 'casilla', si: (v) => v.metodo === 'simulador' },
];
const cDueno = (valor, label = '¿De quién es el dinero?') => ({ k: 'dueno', label, opciones: opDuenos(), valor });
const abrirOp = (tipo, t, campos, extra = {}, mas = {}) => formulario({ titulo: t, campos, ...mas, enviar: ({ dueno, ...x }, clave) => operar({ tipo, ...extra, ...x }, clave) });

const F = {
  deposito: (d, cid) => abrirOp('deposito', 'Depósito', [cDueno(d), cMonto(), { k: 'cuenta_id', label: '¿Dónde se guarda?', opciones: (v) => opCuentas(v.dueno), valor: cid }, cFecha(), cDesc(), ...cMetodo()], {},
    { intro: 'Para dinero que ya tenían y empieza a llevarse aquí. El sueldo y otras ganancias se registran como ingreso.' }),
  rendimiento: (c) => formulario({
    titulo: `Actualizar ${c.nombre}`, intro: 'Escribe el saldo que muestra hoy el banco. La diferencia se registra como rendimiento, así que primero anota aquí los depósitos y retiros que falten.',
    campos: [cMonto('Saldo real en el banco', { k: 'saldo_real', ayuda: `En la aplicación: ${pesos(c.saldo)}. Rendimiento calculado sin acreditar: ${pesos(c.por_acreditar)}.`, valor: ((c.saldo + c.por_acreditar) / 100).toFixed(2) })],
    enviar: (x, clave) => operar({ tipo: 'rendimiento', cuenta_id: c.id, fecha: isoLocal(), ...x }, clave),
  }),
  retiro: (d, cid) => abrirOp('retiro', 'Retiro', [cDueno(d), cMonto(), { k: 'cuenta_id', label: '¿De dónde sale?', opciones: (v) => opCuentas(v.dueno), valor: cid }, cFecha(), cDesc(), ...cMetodo()], {},
    { intro: 'El dinero deja de controlarse en la aplicación. Si solo cambia de lugar usa Transferencia; si se gastó, Gasto.' }),
  ingreso: (d) => abrirOp('ingreso', 'Ingreso', [cDueno(d, '¿De quién es el ingreso?'), cMonto(), { k: 'categoria_id', label: 'Categoría', opciones: (v) => opCategorias(v.dueno, 'ingreso') }, { k: 'cuenta_id', label: '¿Dónde se recibe?', opciones: (v) => opCuentas(v.dueno) }, cFecha(), cDesc(), ...cMetodo()]),
  gasto: (d) => abrirOp('gasto', 'Gasto', [cDueno(d, '¿Quién paga el gasto?'), cMonto(), { k: 'categoria_id', label: 'Categoría', opciones: (v) => opCategorias(v.dueno, 'gasto') }, { k: 'cuenta_id', label: '¿De dónde sale?', opciones: (v) => opCuentas(v.dueno) }, cFecha(), cDesc(), ...cMetodo()]),
  transferencia: (d, cid) => {
    const distinto = (v) => cuenta(v.origen_id)?.dueno !== cuenta(v.destino_id)?.dueno;
    return abrirOp('transferencia', 'Transferencia', [cMonto(),
      { k: 'origen_id', label: 'Sale de', opciones: () => opCuentas(), valor: cid ?? deDinero(d)[0]?.id },
      { k: 'destino_id', label: 'Llega a', opciones: (v) => opCuentas().filter((o) => String(o[0]) !== String(v.origen_id)) , valor: deDinero(d)[1]?.id },
      { k: 'regalo', tipo: 'casilla', si: distinto, label: 'Las cuentas son de distinto propietario: es un apoyo que NO se devolverá. (Si se va a devolver, usa «Préstamo entre nosotros».)' },
      cFecha(), cDesc(), ...cMetodo()]);
  },
  prestamo: (d) => {
    if (!opContactos().length) return F.contacto(null, () => F.prestamo(d));
    return abrirOp('prestamo', 'Préstamo a un familiar', [
      { k: 'acreedor', label: '¿Quién aporta el dinero?', opciones: opDuenos(), valor: d }, cMonto('Capital'),
      { k: 'recibe', label: '¿Quién recibe el dinero?', opciones: opContactos() },
      { k: 'deudor', label: '¿Quién debe devolverlo?', opciones: opContactos() },
      { k: 'administra', label: '¿Quién administra el préstamo?', opciones: opDuenos() },
      { k: 'origen_id', label: 'Sale de', opciones: (v) => [...opCuentas(v.acreedor), ['inicial', 'Ya lo había prestado antes (no mueve dinero hoy)']] },
      ...cInteres(), cFecha(), cDesc('Motivo'), ...cMetodo()]);
  },
  deuda: (d) => {
    if (!opContactos().length) return F.contacto(null, () => F.deuda(d));
    return abrirOp('prestamo', 'Deuda con alguien más', [
      { k: 'deudor', label: '¿Quién debe?', opciones: opDuenos(), valor: d }, cMonto('Cantidad que se debe'),
      { k: 'acreedor', label: '¿A quién se le debe?', opciones: opContactos() },
      { k: 'destino_id', label: '¿Qué pasó con el dinero?', opciones: (v) => [...opCuentas(v.deudor).map((o) => [o[0], `Entró a ${o[1]}`]), ...opCategorias(v.deudor, 'gasto', false).map((o) => [o[0], `Se gastó en ${o[1]}`]), ['inicial', 'Es una deuda anterior (no mueve dinero hoy)']] },
      ...cInteres(), cFecha(), cDesc('Motivo'), ...cMetodo()]);
  },
  interno: () => formulario({
    titulo: 'Préstamo entre nosotros', intro: 'Uno presta y el otro queda debiendo. Se registra en ambas contabilidades.',
    campos: [{ k: 'acreedor', label: '¿Quién presta?', opciones: opDuenos() }, cMonto('Capital'),
      { k: 'origen_id', label: 'Sale de', opciones: (v) => opCuentas(v.acreedor) }, { k: 'destino_id', label: (v) => `Llega a la cuenta de ${nombre(otro(v.acreedor))}`, opciones: (v) => opCuentas(otro(v.acreedor)) },
      ...cInteres(), cFecha(), cDesc('Motivo'), ...cMetodo()],
    enviar: (x, clave) => operar({ tipo: 'prestamo', ...x, deudor: otro(x.acreedor) }, clave),
  }),
  abono: (o) => abrirOp('abono', `Abono de ${nombre(o.deudor)} a ${nombre(o.acreedor)}`, [
    cMonto('Cantidad', { ayuda: `Pendiente: ${pesos(o.saldo)}. Primero cubre intereses y después capital.` }),
    ...(esDueno(o.deudor) ? [{ k: 'origen_id', label: 'Sale de', opciones: opCuentas(o.deudor) }] : []),
    ...(esDueno(o.acreedor) ? [{ k: 'destino_id', label: 'Llega a', opciones: opCuentas(o.acreedor) }] : []),
    cFecha(), cDesc(), ...cMetodo()], { obligacion_id: o.id }),
  interes: (o) => abrirOp('interes', 'Cargar interés', [cMonto('Interés', { valor: o.interes_sugerido ? (o.interes_sugerido / 100).toFixed(2) : '', ayuda: o.tasa_mensual ? `Sugerido para un mes: ${o.tasa_mensual} % de ${pesos(o.capital)}.` : 'Este préstamo no tiene una tasa pactada.' }), cFecha(), cDesc()], { obligacion_id: o.id },
    { intro: `Aumenta lo que ${nombre(o.deudor)} debe a ${nombre(o.acreedor)}. Los intereses no se cargan solos.` }),
  uso: (c) => {
    const usuarios = c.compartida ? opDuenos() : [[c.titular, nombre(c.titular)]];
    return abrirOp('uso_credito', `Usar ${c.nombre}`, [cMonto('Cantidad utilizada', { ayuda: `Disponible: ${pesos(c.disponible)}` }),
      { k: 'usuario', label: '¿Quién lo utilizó?', opciones: usuarios },
      { k: 'responsable', label: '¿Quién debe reembolsar?', opciones: opDuenos(), valor: c.titular, ayuda: (v) => (v.responsable !== c.titular ? `La deuda con el banco es de ${nombre(c.titular)}; ${nombre(v.responsable)} le deberá la misma cantidad.` : '') },
      { k: 'destino_id', label: '¿En qué se usó?', opciones: (v) => [...opCategorias(v.responsable, 'gasto', false).map((o) => [o[0], `Gasto: ${o[1]}`]), ...opCuentas(v.responsable).map((o) => [o[0], `Entró a ${o[1]}`]), ['inicial', 'Saldo anterior (ya se debía)']] },
      cMonto('Comisión', { k: 'comision', opcional: true }), cFecha(), cDesc('Motivo', false), ...cMetodo()], { credito_id: c.id });
  },
  cargo: (u) => abrirOp('cargo_credito', 'Interés o comisión del banco', [cMonto(), cFecha(), cDesc('Concepto')], { uso_id: u.id }, { intro: `Aumenta la deuda con el banco. Lo cubre ${nombre(u.responsable)}, responsable de «${u.motivo}».` }),
  pagoCredito: (c) => abrirOp('pago_credito', `Pagar ${c.nombre} al banco`, [cMonto('Cantidad', { ayuda: `Se debe al banco: ${pesos(c.utilizado)}` }),
    { k: 'cuenta_id', label: 'Sale de', opciones: opCuentas(), valor: deDinero(c.titular)[0]?.id, ayuda: (v) => (cuenta(v.cuenta_id)?.dueno !== c.titular ? `Baja la deuda con el banco y también lo que ${nombre(otro(c.titular))} le debe a ${nombre(c.titular)}.` : '') },
    { k: 'uso_id', label: '¿Qué uso se paga?', opciones: (v) => [['', 'Del más antiguo al más nuevo'], ...c.usos.filter((u) => u.saldo_banco > 0 && (cuenta(v.cuenta_id)?.dueno === c.titular || u.responsable !== c.titular)).map((u) => [u.id, `${u.motivo} (${pesos(u.saldo_banco)})`])], opcional: true },
    cFecha(), cDesc(), ...cMetodo()], { credito_id: c.id }),
  reverso: (m) => abrirOp('reverso', `Corregir el movimiento ${m.id}`, [cDesc('Motivo de la corrección', false)], { asiento_id: m.id, fecha: isoLocal() }, { boton: 'Revertir', intro: 'Se crea un movimiento inverso que lo cancela. El original permanece en el historial.' }),

  contacto: (c, despues) => formulario({
    titulo: c ? 'Editar familiar' : 'Agregar familiar', intro: c ? null : 'Es solo un contacto para préstamos y deudas; no tendrá acceso a la aplicación.',
    campos: [{ k: 'nombre', label: 'Nombre', valor: c?.nombre, max: 80 }, { k: 'parentesco', label: 'Parentesco', valor: c?.parentesco, opcional: true, max: 40 }, { k: 'telefono', label: 'Teléfono', valor: c?.telefono, opcional: true, max: 30 }, { k: 'notas', label: 'Notas', valor: c?.notas, opcional: true },
      ...(c ? [{ k: 'archivado', label: 'Archivar (dejar de mostrarlo al registrar)', tipo: 'casilla', valor: !!c.archivado }] : [])],
    enviar: async (x) => { await api('/contacto', { ...x, id: c?.id }); await actualizar(); if (despues) setTimeout(despues); },
  }),
  cuenta: (c, d, categoria) => formulario({
    titulo: c ? 'Editar' : categoria ? 'Nueva categoría' : 'Nueva cuenta',
    campos: [...(c ? [] : [cDueno(d, 'Propietario'), { k: 'tipo', label: 'Tipo', opciones: categoria ? [['gasto', 'Gasto'], ['ingreso', 'Ingreso']] : [['ahorro', 'Ahorro o cajita'], ['banco', 'Cuenta bancaria'], ['efectivo', 'Efectivo']] }]), { k: 'nombre', label: 'Nombre', valor: c?.nombre, max: 60, ayuda: categoria || c ? '' : 'Por ejemplo: Cajita Nu.' },
      ...(categoria || c?.tipo === 'categoria' ? [] : [
        { k: 'tasa_anual', label: 'Rendimiento anual (%)', tipo: 'decimal', opcional: true, valor: c?.tasa_anual ? String(c.tasa_anual) : '', si: (v) => (c?.tipo ?? v.tipo) !== 'efectivo', ayuda: 'Por ejemplo: 13. Cuenta desde hoy; déjalo vacío si no genera.' },
        { k: 'tope', label: 'Saldo máximo que genera rendimiento', tipo: 'monto', opcional: true, valor: c?.tope ? (c.tope / 100).toFixed(2) : '', si: (v) => (c?.tipo ?? v.tipo) !== 'efectivo', ayuda: 'Algunos bancos solo pagan la tasa hasta cierta cantidad.' }]),
      ...(c ? [{ k: 'archivada', label: 'Archivar', tipo: 'casilla', valor: !!c.archivada }] : [])],
    enviar: async (x) => { await api('/cuenta', { ...x, ...('tasa_anual' in x ? { tasa_anual: porcentaje(x.tasa_anual, 'Rendimiento anual') } : {}), id: c?.id }); await actualizar(); },
  }),
  credito: (c) => formulario({
    titulo: c ? 'Editar crédito' : 'Nueva línea de crédito',
    campos: [...(c ? [] : [{ k: 'titular', label: 'Titular', opciones: opDuenos() }]), { k: 'nombre', label: 'Nombre', valor: c?.nombre, max: 60, ayuda: 'Por ejemplo: Tarjeta azul. No escribas el número de la tarjeta.' }, { k: 'banco', label: 'Banco', valor: c?.banco, opcional: true, max: 60 },
      { k: 'limite', label: 'Límite', tipo: 'monto', valor: c ? (c.limite / 100).toFixed(2) : '' }, { k: 'compartida', label: 'La otra persona también puede utilizarla', tipo: 'casilla', valor: c ? !!c.compartida : false },
      ...(c ? [{ k: 'archivado', label: 'Archivar', tipo: 'casilla', valor: !!c.archivado }] : [])],
    enviar: async (x) => { await api('/credito', { ...x, id: c?.id }); await actualizar(); },
  }),
};
function cInteres() {
  return [{ k: 'tasa_mensual', label: 'Interés mensual (%)', tipo: 'decimal', opcional: true, ayuda: 'Déjalo vacío si es sin intereses.' }, { k: 'vence', label: 'Fecha límite', tipo: 'fecha', opcional: true }];
}
function prepararInteres(x) {
  if (!('tasa_mensual' in x)) return x;
  return { ...x, tasa_mensual: porcentaje(x.tasa_mensual, 'Interés mensual'), vence: x.vence || null };
}
function porcentaje(v, campo) {
  const t = String(v).trim().replace(/\s*%$/, '');
  if (t && !/^\d+(\.\d+)?$/.test(t)) throw new Error(`${campo}: escribe un número como 5 o 2.5`);
  return Number(t || 0);
}

function registrar() {
  const d = dialogo(h('div', { class: 'cuerpo' }, h('h2', {}, '¿Qué quieres registrar?'), h('div', { class: 'dos' },
    [['Depósito', F.deposito], ['Retiro', F.retiro], ['Ingreso', F.ingreso], ['Gasto', F.gasto], ['Transferencia', F.transferencia], ['Préstamo a un familiar', F.prestamo], ['Préstamo entre nosotros', F.interno], ['Deuda con alguien más', F.deuda]]
      .map(([t, f]) => boton(t, () => { d.close(); f(); }))),
  h('p', { class: 'suave' }, 'Los abonos se registran en Préstamos o Deudas; los usos y pagos de tarjetas, en Créditos.'), boton('Cancelar', () => d.close())));
}

// ---------- Piezas ----------
function listaMovimientos(ms, sin = 'Todavía no hay movimientos.') {
  if (!ms.length) return vacio(sin);
  return h('ul', { class: 'lista' }, ms.map((m) => h('li', {}, h('button', { class: 'fila', type: 'button', onclick: () => detalle(m) },
    h('span', {}, h('span', { class: m.revertido_por ? 'tachado' : '' }, m.descripcion || TIPO_MOV[m.tipo]),
      h('small', {}, m.duenos.map(etiqueta), m.metodo === 'simulador' ? h('span', { class: 'et sim' }, 'Simulado') : null, `${TIPO_MOV[m.tipo]} · ${fecha(m.fecha)}${m.revertido_por ? ' · Revertido' : ''}`)),
    num(m.monto, m.revertido_por ? 'tachado' : '')))));
}
function detalle(m) {
  const d = dialogo(h('div', { class: 'cuerpo' }, h('h2', {}, `${TIPO_MOV[m.tipo]} · movimiento ${m.id}`), h('p', { class: 'medio num' }, pesos(m.monto)), m.descripcion ? h('p', {}, m.descripcion) : null,
    h('dl', { class: 'datos' }, dato('Fecha', fecha(m.fecha)), dato('Registrado', new Date(m.creado).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })), dato('Forma', m.metodo === 'simulador' ? `Simulador ${m.folio}` : m.metodo === 'automatico' ? 'Automático' : 'Manual'),
      m.autorizacion ? dato(`Autorización de ${nombre('mama')}`, `${m.autorizacion.medio}${m.autorizacion.nota ? `: ${m.autorizacion.nota}` : ''}`) : null),
    DUENOS.filter((x) => m.duenos.includes(x)).map((x) => h('div', {}, etiqueta(x), h('table', { class: 'tabla' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Cuenta'), h('th', { scope: 'col' }, 'Cargo'), h('th', { scope: 'col' }, 'Abono'))),
      h('tbody', {}, m.lineas.filter((l) => l.dueno === x).map((l) => h('tr', {}, h('th', { scope: 'row' }, l.nombre), h('td', {}, l.monto > 0 ? num(l.monto) : ''), h('td', {}, l.monto < 0 ? num(-l.monto) : ''))))))),
    m.revertido_por ? h('p', { class: 'suave' }, `Revertido por el movimiento ${m.revertido_por}.`) : null,
    h('div', { class: 'acciones' }, boton('Cerrar', () => d.close()), !m.revertido_por && !m.reverso_de ? boton('Corregir', () => { d.close(); F.reverso(m); }, 'peligro') : null)));
}
function tarjetaObl(o) {
  const hoy = isoLocal();
  return h('article', { class: 'obl' },
    h('div', { class: 'cab' }, h('div', {}, h('b', {}, `${nombre(o.deudor)} debe a ${nombre(o.acreedor)}`), h('p', { class: 'suave' }, o.motivo || 'Sin motivo escrito')), h('span', { class: 'medio num' }, pesos(o.saldo))),
    h('dl', { class: 'datos' }, dato('Capital inicial', num(o.original)), dato('Intereses', num(o.intereses)), dato('Pagado', num(o.pagado)), dato('Aporta', nombre(o.acreedor)), dato('Recibió', nombre(o.recibe)), dato('Administra', nombre(o.administra)), dato('Fecha', fecha(o.fecha)),
      o.tasa_mensual ? dato('Tasa', `${o.tasa_mensual} % mensual`) : null, o.vence ? dato('Vence', h('span', { class: o.saldo > 0 && o.vence < hoy ? 'mal' : '' }, fecha(o.vence), o.saldo > 0 && o.vence < hoy ? ' (vencido)' : '')) : null),
    h('div', { class: 'acciones' }, o.saldo > 0 ? [boton('Registrar abono', () => F.abono(o), 'mini'), o.uso_id ? null : boton('Cargar interés', () => F.interes(o), 'mini')] : h('span', { class: 'et' }, o.estado === 'anulado' ? 'Anulado' : 'Liquidado'),
      boton('Ver movimientos', () => verHistorial(`obligacion=${o.id}`), 'mini')));
}
async function verHistorial(f) {
  try { const ms = await api(`/movimientos?${f}`); const d = dialogo(h('div', { class: 'cuerpo' }, h('h2', {}, 'Historial'), listaMovimientos(ms), boton('Cerrar', () => d.close()))); } catch (e) { avisar(e.message); }
}
function grupoObl(t, lista, sin, ...acc) {
  const viejas = lista.filter((o) => o.saldo === 0);
  const abiertas = lista.filter((o) => o.saldo > 0);
  return h('section', { class: 'hoja plana' }, cab(t, ...acc), abiertas.length ? abiertas.map(tarjetaObl) : vacio(sin),
    viejas.length ? h('details', { class: 'obl' }, h('summary', {}, `Liquidados o anulados (${viejas.length})`), viejas.map(tarjetaObl)) : null);
}
function pendientes() {
  if (!D.pendientes.length) return null;
  return h('section', { class: 'hoja plana' }, cab(`Esperan la autorización de ${nombre('mama')}`), h('ul', { class: 'lista' }, D.pendientes.map((p) => h('li', { class: 'fila' },
    h('span', {}, p.op.tipo === 'reverso' ? `Corregir el movimiento ${p.op.asiento_id}: ${p.op.descripcion}` : p.op.descripcion || TIPO_MOV[p.op.tipo], h('small', {}, `${TIPO_MOV[p.op.tipo]} · ${fecha(p.op.fecha)}${p.op.monto ? ` · ${pesos(p.op.monto)}` : ''}`)),
    h('span', { class: 'acciones' },
      boton('Ya autorizó', () => formulario({ titulo: `Autorización de ${nombre('mama')}`, campos: camposAutorizacion(), boton: 'Confirmar movimiento', enviar: async (x) => terminar(await api('/pendiente', { id: p.id, accion: 'autorizar', ...x })) }), 'mini p'),
      boton('No autorizó', () => formulario({ titulo: '¿Descartar esta solicitud?', intro: 'No se moverá ningún dinero.', campos: [], boton: 'Descartar', enviar: async () => { await api('/pendiente', { id: p.id, accion: 'rechazar' }); avisar('Solicitud descartada'); await actualizar(); } }), 'mini'))))));
}

// ---------- Pantallas ----------
function tablaEstado() {
  const { yo, mama, total } = D.resumen;
  const fila = (t, k, { signo = 1, conTotal = true, clase } = {}) => h('tr', { class: clase }, h('th', { scope: 'row' }, t),
    h('td', { 'data-n': nombre('yo') }, num(signo * yo[k])), h('td', { 'data-n': nombre('mama') }, num(signo * mama[k])), h('td', { 'data-n': 'Entre los dos' }, conTotal ? num(signo * total[k]) : '—'));
  return h('table', { class: 'tabla estado' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Concepto'), h('th', { scope: 'col', class: 'c-yo' }, nombre('yo')), h('th', { scope: 'col', class: 'c-mama' }, nombre('mama')), h('th', { scope: 'col' }, 'Entre los dos'))),
    h('tbody', {}, fila('Dinero guardado', 'dinero'), fila('Prestado a familiares', 'prestado'), fila('Nos deben, con intereses', 'nos_deben'), fila('Deudas con otras personas', 'deudas'), fila('Crédito bancario utilizado', 'credito'), fila('Total que se debe', 'debe'),
      fila('Le debe el otro', 'interno_cobrar', { conTotal: false }), fila('Le debe al otro', 'interno_pagar', { conTotal: false }), fila('Patrimonio neto', 'neto', { clase: 'fin' })));
}
const MENU = [
  ['resumen', 'Resumen general', async () => {
    const ms = await api('/movimientos?limite=8'), t = D.resumen;
    const vencidos = D.obligaciones.filter((o) => o.saldo > 0 && o.vence && o.vence < isoLocal());
    return [titulo('Resumen general', null, boton('Registrar', registrar, 'p')), pendientes(),
      vencidos.length ? h('div', { class: 'aviso' }, h('p', {}, `Pagos vencidos: ${vencidos.map((o) => `${nombre(o.deudor)} (${pesos(o.saldo)})`).join(', ')}.`)) : null,
      h('section', { class: 'hoja' }, h('h2', {}, 'Dinero guardado entre los dos'), h('p', { class: 'grande num' }, pesos(t.total.dinero)), propiedad(t.yo.dinero, t.mama.dinero)),
      plana('Cuánto es de cada quien', tablaEstado()), plana('Últimos movimientos', listaMovimientos(ms))];
  }],
  ['yo', () => 'Mi dinero', () => vistaDueno('yo')],
  ['mama', () => `Dinero de ${nombre('mama')}`, () => vistaDueno('mama')],
  ['caja', 'Caja central', async () => {
    const t = D.resumen, ms = await api('/movimientos?caja=1&limite=50');
    const cj = (d) => D.cuentas.find((c) => c.dueno === d && c.tipo === 'caja').id;
    return [titulo('Caja central', 'El dinero está junto, pero cada peso conserva su propietario.', boton('Depositar', () => F.deposito('yo', cj('yo')), 'p'), boton('Retirar', () => F.retiro('yo', cj('yo'))), boton('Transferir', () => F.transferencia('yo', cj('yo'))), boton('Prestar', () => F.prestamo())),
      h('section', { class: 'hoja' }, h('h2', {}, 'Debe haber en la caja'), h('p', { class: 'grande num' }, pesos(t.total.caja)), propiedad(t.yo.caja, t.mama.caja)), plana('Movimientos de la caja', listaMovimientos(ms))];
  }],
  ['prestamos', 'Préstamos familiares', () => {
    const os = D.obligaciones.filter((o) => !o.uso_id);
    return [titulo('Préstamos familiares', null, boton('Nuevo préstamo', () => F.prestamo(), 'p'), boton('Préstamo entre nosotros', F.interno)),
      ...DUENOS.map((d) => { const x = grupoObl(`Dinero prestado por ${nombre(d)}`, os.filter((o) => o.acreedor === d && !o.interna), 'No hay préstamos vigentes.'); x.classList.add('dueno', d); return x; }),
      grupoObl('Préstamos entre nosotros', os.filter((o) => o.interna), 'No se deben nada entre ustedes por préstamos.'),
      plana('Familiares', D.contactos.length ? h('ul', { class: 'lista' }, D.contactos.map((c) => {
        const debe = os.filter((o) => o.deudor === `c${c.id}`).reduce((s, o) => s + o.saldo, 0);
        return h('li', {}, h('button', { class: 'fila', type: 'button', onclick: () => F.contacto(c) }, h('span', {}, c.nombre, h('small', {}, [c.parentesco, c.telefono, c.archivado ? 'Archivado' : ''].filter(Boolean).join(' · '))), h('span', {}, debe ? ['Debe ', num(debe)] : 'Sin adeudo')));
      })) : vacio('Agrega a tus hermanos y demás familiares para registrar préstamos.'), boton('Agregar familiar', () => F.contacto(), 'mini'))];
  }],
  ['creditos', 'Créditos', () => [titulo('Créditos', 'La deuda con el banco es del titular. Lo que se deben entre ustedes se muestra aparte.', boton('Nueva línea', () => F.credito(), 'p')),
    D.creditos.length ? D.creditos.map((c) => h('section', { class: `hoja plana dueno ${c.titular}` },
      cab(`${c.nombre}${c.archivado ? ' (archivado)' : ''}`, c.archivado ? null : boton('Registrar uso', () => F.uso(c), 'mini p'), c.utilizado > 0 ? boton('Pagar al banco', () => F.pagoCredito(c), 'mini') : null, boton('Editar', () => F.credito(c), 'mini')),
      h('div', { class: 'obl' }, h('dl', { class: 'datos' }, dato('Titular', nombre(c.titular)), dato('Banco', c.banco || '—'), dato('Se debe al banco', num(c.utilizado)), dato('Disponible', num(c.disponible)), dato('Límite', num(c.limite)), dato('Pueden usarla', c.compartida ? 'Ambos' : nombre(c.titular)))),
      c.usos.length ? c.usos.map((u) => h('article', { class: 'obl' },
        h('div', { class: 'cab' }, h('div', {}, h('b', {}, u.motivo), h('p', { class: 'suave' }, `Lo utilizó ${nombre(u.usuario)} · Reembolsa ${nombre(u.responsable)} · ${fecha(u.fecha)}`)), u.anulado ? h('span', { class: 'et' }, 'Anulado') : null),
        h('dl', { class: 'datos' }, dato('Cantidad', num(u.cantidad)), dato('Intereses y comisiones', num(u.cargos)), dato('Pagado al banco', num(u.pagado)), dato('Pendiente con el banco', num(u.saldo_banco)),
          u.responsable !== c.titular ? dato(`${nombre(u.responsable)} debe a ${nombre(c.titular)}`, num(u.saldo_interno)) : null),
        h('div', { class: 'acciones' }, u.anulado ? null : boton('Cargo del banco', () => F.cargo(u), 'mini'), u.saldo_interno > 0 ? boton(`Reembolso a ${nombre(c.titular)}`, () => F.abono(D.obligaciones.find((o) => o.id === u.obligacion_id)), 'mini') : null, boton('Ver movimientos', () => verHistorial(`uso=${u.id}`), 'mini')))) : vacio('Todavía no se ha utilizado.')))
      : h('section', { class: 'hoja' }, h('p', { class: 'suave' }, `Agrega tu crédito personal y el de ${nombre('mama')} para controlar cuánto se ha utilizado.`))]],
  ['deudas', 'Deudas', () => {
    const t = D.resumen;
    return [titulo('Deudas', null, boton('Registrar deuda', () => F.deuda(), 'p')),
      h('section', { class: 'hoja' }, h('h2', {}, 'Total que se debe fuera de la familia'), h('p', { class: 'grande num' }, pesos(t.total.debe)), propiedad(t.yo.debe, t.mama.debe)),
      ...DUENOS.map((d) => { const x = grupoObl(`${nombre(d)} debe a otras personas`, D.obligaciones.filter((o) => o.deudor === d && !o.interna), 'Sin deudas vigentes.'); x.classList.add('dueno', d); return x; }),
      plana('Con el banco', D.creditos.some((c) => c.utilizado > 0) ? h('ul', { class: 'lista' }, D.creditos.filter((c) => c.utilizado > 0).map((c) => h('li', { class: 'fila' }, h('span', {}, etiqueta(c.titular), c.nombre), h('span', { class: 'acciones' }, num(c.utilizado), boton('Pagar', () => F.pagoCredito(c), 'mini'))))) : vacio('No se debe nada a los bancos.')),
      grupoObl('Entre nosotros', D.obligaciones.filter((o) => o.interna), 'No se deben nada entre ustedes.')];
  }],
  ['flujo', 'Ingresos y gastos', async () => {
    periodo ??= mesActual();
    const [r, i, g] = await Promise.all([api(`/reporte?${new URLSearchParams(periodo)}`), ...['ingreso', 'gasto'].map((t) => api(`/movimientos?${new URLSearchParams({ ...periodo, tipo: t })}`))]);
    return [titulo('Ingresos y gastos', null, boton('Registrar gasto', () => F.gasto(), 'p'), boton('Registrar ingreso', () => F.ingreso())), selectorPeriodo(), resultados(r),
      plana('Detalle', listaMovimientos([...i, ...g].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id), 'No hay ingresos ni gastos en estas fechas.')),
      plana('Categorías', h('ul', { class: 'lista' }, D.cuentas.filter((c) => c.tipo === 'categoria' && !c.sistema).map((c) => h('li', {}, h('button', { class: 'fila', type: 'button', onclick: () => F.cuenta(c) }, h('span', {}, etiqueta(c.dueno), c.nombre, c.archivada ? ' (archivada)' : ''), h('span', { class: 'suave' }, c.clase === 'gasto' ? 'Gasto' : 'Ingreso'))))), boton('Nueva categoría', () => F.cuenta(null, 'yo', true), 'mini'))];
  }],
  ['movimientos', 'Movimientos', async () => {
    const q = new URLSearchParams(Object.entries(filtros).filter(([, v]) => v));
    const ms = await api(`/movimientos?${q}`);
    const ctl = (k, label, el) => { el.value = filtros[k] ?? ''; el.addEventListener('change', () => { filtros[k] = el.value; pintar(); }); return h('label', { class: 'campo' }, label, el); };
    const sel = (ops) => h('select', {}, h('option', { value: '' }, 'Todos'), ops.map((o) => h('option', { value: o[0] }, o[1])));
    return [titulo('Movimientos', 'El historial es permanente: lo confirmado no se edita ni se borra.', boton('Registrar', registrar, 'p'), h('a', { class: 'b', href: `/api/movimientos.csv?${q}`, download: true }, 'Descargar para Excel')),
      h('section', { class: 'hoja' }, h('div', { class: 'filtros' }, ctl('q', 'Buscar', h('input', { type: 'search' })), ctl('dueno', 'Propietario', sel(opDuenos())), ctl('tipo', 'Tipo', sel(Object.entries(TIPO_MOV))), ctl('desde', 'Desde', h('input', { type: 'date' })), ctl('hasta', 'Hasta', h('input', { type: 'date' })), boton('Quitar filtros', () => { filtros = {}; pintar(); }))),
      h('section', { class: 'hoja plana' }, listaMovimientos(ms, 'Ningún movimiento coincide.'), ms.length === 200 ? h('p', { class: 'vacio' }, 'Se muestran los 200 más recientes. Usa las fechas para ver otros.') : null)];
  }],
  ['reportes', 'Reportes', async () => {
    periodo ??= mesActual();
    return [titulo('Reportes', null, EN_ANDROID ? null : boton('Imprimir o guardar PDF', () => print()), h('a', { class: 'b', href: `/api/movimientos.csv?${new URLSearchParams(periodo)}`, download: true }, 'Descargar para Excel')), selectorPeriodo(),
      resultados(await api(`/reporte?${new URLSearchParams(periodo)}`)), plana(`Situación al ${fecha(isoLocal())}`, tablaEstado()),
      h('p', { class: 'suave' }, '«Entre los dos» no suma lo que se deben uno al otro, para no contarlo dos veces.')];
  }],
  ['config', 'Configuración', () => [titulo('Configuración'),
    h('section', { class: 'hoja' }, cab('General', boton('Editar', () => formulario({ titulo: 'General', campos: [{ k: 'nombre_yo', label: 'Tu nombre', valor: D.config.nombre_yo, max: 30 }, { k: 'nombre_mama', label: 'Nombre de mamá', valor: D.config.nombre_mama, max: 30 }, { k: 'moneda', label: 'Moneda', valor: D.config.moneda, max: 3, ayuda: 'MXN, USD, COP… Solo cambia el símbolo; no convierte cantidades.' }], enviar: async (x) => { await api('/config', x); await actualizar(); } }), 'mini')),
      h('dl', { class: 'datos' }, dato('Administrador', D.config.nombre_yo), dato('Segunda propietaria', D.config.nombre_mama), dato('Moneda', D.config.moneda))),
    EN_ANDROID ? null : h('section', { class: 'hoja' }, h('h2', {}, 'Aplicación para Android'), h('p', {}, 'Con el celular en el mismo Wi-Fi, abre esta dirección en Chrome para descargar e instalar la aplicación:'), D.direcciones.map((x) => h('p', { class: 'medio' }, `${x}/finanzas.apk`)),
      h('p', { class: 'suave' }, `Al abrirla toca «Buscar mi PC». Esta PC es ${D.direcciones.map((x) => x.replace('http://', '')).join(' o ')}.`)),
    h('section', { class: 'hoja' }, h('h2', {}, 'Respaldo'), h('p', {}, `Cada día se guarda una copia en la PC, dentro de ${D.carpeta}, en «respaldos». Descarga otra de vez en cuando y guárdala en una memoria USB, por si la PC se daña.`), h('div', { class: 'acciones' }, h('a', { class: 'b p', href: '/api/respaldo', download: true }, 'Descargar respaldo'))),
    plana('Simulador de pagos', D.simulaciones.length ? h('ul', { class: 'lista' }, D.simulaciones.map((s) => h('li', { class: 'fila' }, h('span', {}, s.folio, h('small', {}, `${TIPO_MOV[s.tipo]} · ${fecha(s.fecha)} · ${s.estado === 'aprobado' ? 'Aprobado' : 'Rechazado'}`)), num(s.monto)))) : vacio('Aquí aparecerán los pagos electrónicos simulados. No mueven dinero real.')),
    h('section', { class: 'hoja' }, h('h2', {}, 'Acceso'), h('div', { class: 'acciones' },
      boton('Cambiar contraseña', () => formulario({ titulo: 'Cambiar contraseña', campos: [{ k: 'actual', label: 'Contraseña actual', tipo: 'clave', auto: 'current-password' }, { k: 'nueva', label: 'Contraseña nueva', tipo: 'clave', min: 8, auto: 'new-password' }], enviar: async (x) => { await api('/clave', x); avisar('Contraseña cambiada. Se cerró la sesión en los demás dispositivos.'); } })),
      boton('Cerrar sesión', async () => { await api('/salir', {}); location.reload(); })))]],
];

async function vistaDueno(d) {
  const r = D.resumen[d], ms = await api(`/movimientos?dueno=${d}&limite=30`);
  const cs = D.cuentas.filter((c) => c.dueno === d && c.tipo !== 'categoria');
  return [titulo(d === 'yo' ? 'Mi dinero' : `Dinero de ${nombre(d)}`, null, boton('Depósito', () => F.deposito(d), 'p'), boton('Retiro', () => F.retiro(d)), boton('Transferencia', () => F.transferencia(d)), boton('Ingreso', () => F.ingreso(d)), boton('Gasto', () => F.gasto(d))),
    h('section', { class: `hoja dueno ${d}` }, h('h2', {}, 'Dinero propio'), h('p', { class: 'grande num' }, pesos(r.dinero)),
      h('dl', { class: 'datos' }, dato('Prestado', num(r.prestado)), dato('Intereses por cobrar', num(r.intereses_cobrar)), dato(`Le debe ${nombre(otro(d))}`, num(r.interno_cobrar)), dato('Deudas', num(r.deudas)), dato('Crédito utilizado', num(r.credito)), dato(`Debe a ${nombre(otro(d))}`, num(r.interno_pagar)), dato('Patrimonio neto', num(r.neto)), cs.some((c) => c.tasa_anual) ? dato('Rendimiento por acreditar', num(cs.reduce((s, c) => s + (c.por_acreditar ?? 0), 0))) : null),
      cs.some((c) => c.tasa_anual) ? h('p', { class: 'suave' }, 'El rendimiento por acreditar es un cálculo y todavía no está sumado al saldo. Se acredita solo al terminar cada mes, o cuando actualizas la cuenta con el saldo del banco.') : null),
    plana('Cuentas', h('ul', { class: 'lista' }, cs.map((c) => h('li', { class: 'fila' }, h('span', {}, c.nombre, h('small', {}, TIPO_CUENTA[c.tipo], c.archivada ? ' · Archivada' : ''),
      c.tasa_anual || c.por_acreditar ? h('small', {}, `${c.tasa_anual} % anual${c.tope ? ` hasta ${pesos(c.tope)}` : ''} · genera cerca de ${pesos(c.rendimiento_diario)} al día`) : null,
      c.tasa_anual || c.por_acreditar ? h('small', {}, `Por acreditar: ${pesos(c.por_acreditar)} · Acreditado: ${pesos(c.rendimiento_total)}`) : null), h('span', { class: 'acciones' }, num(c.saldo), boton('Historial', () => verHistorial(`cuenta=${c.id}`), 'mini'), c.tasa_anual || c.por_acreditar ? boton('Actualizar saldo', () => F.rendimiento(c), 'mini') : null, c.sistema ? null : boton('Editar', () => F.cuenta(c), 'mini'))))), boton('Nueva cuenta', () => F.cuenta(null, d), 'mini')),
    plana('Historial', listaMovimientos(ms))];
}
function mesActual() { const h2 = isoLocal(); return { desde: `${h2.slice(0, 8)}01`, hasta: h2 }; }
function selectorPeriodo() {
  const f = (k, l) => h('label', { class: 'campo' }, l, h('input', { type: 'date', value: periodo[k], onchange: (e) => { if (e.target.value) { periodo = { ...periodo, [k]: e.target.value }; pintar(); } } }));
  const año = isoLocal().slice(0, 4);
  return h('section', { class: 'hoja' }, h('div', { class: 'filtros' }, f('desde', 'Desde'), f('hasta', 'Hasta'), boton('Este mes', () => { periodo = mesActual(); pintar(); }), boton('Este año', () => { periodo = { desde: `${año}-01-01`, hasta: isoLocal() }; pintar(); })));
}
function resultados(r) {
  const filas = (xs, t, total) => [h('tr', { class: 'fin' }, h('th', { scope: 'row' }, t), h('td', {}, num(total))), xs.map((x) => h('tr', {}, h('th', { scope: 'row' }, x.nombre), h('td', {}, num(x.monto))))];
  return h('div', { class: 'dos' }, DUENOS.map((d) => h('section', { class: `hoja plana dueno ${d}` }, cab(nombre(d)), h('table', { class: 'tabla' }, h('tbody', {}, filas(r[d].ingresos, 'Ingresos', r[d].total_ingresos), filas(r[d].gastos, 'Gastos', r[d].total_gastos),
    h('tr', { class: 'fin' }, h('th', { scope: 'row' }, r[d].resultado < 0 ? 'Faltante' : 'Sobrante'), h('td', { class: r[d].resultado < 0 ? 'mal' : 'bien' }, num(Math.abs(r[d].resultado)))))))));
}

// ---------- Marco ----------
const texto = (t) => (typeof t === 'function' ? t() : t);
let turno = 0;
async function pintar() {
  const mio = ++turno;
  const id = location.hash.slice(1) || 'resumen';
  const p = MENU.find((m) => m[0] === id) ?? MENU[0];
  let contenido;
  try { contenido = (await p[2]()).flat(); } catch (e) { contenido = [h('p', { class: 'error' }, e.message), boton('Reintentar', actualizar)]; }
  if (mio !== turno) return; // ya se eligió otra pantalla
  const enlace = (m, t) => h('a', { href: `#${m[0]}`, 'aria-current': m === p ? 'page' : null }, t ?? texto(m[1]));
  const de = (k) => MENU.find((m) => m[0] === k);
  const marco = h('div', { class: 'marco' },
    h('nav', { class: 'menu', 'aria-label': 'Menú principal' }, h('strong', {}, 'Finanzas familiares'), MENU.map((m) => enlace(m))),
    h('main', {}, contenido.filter(Boolean)),
    h('nav', { class: 'abajo', 'aria-label': 'Accesos rápidos' }, enlace(de('resumen'), 'Resumen'), enlace(de('caja'), 'Caja'), h('button', { class: 'mas', type: 'button', onclick: registrar }, '+ Registrar'), enlace(de('prestamos'), 'Préstamos'),
      h('button', { type: 'button', onclick: () => marco.classList.toggle('menu-abierto') }, 'Menú')));
  marco.addEventListener('click', (e) => { if (e.target.closest('nav.menu a')) marco.classList.remove('menu-abierto'); });
  document.title = `${texto(p[1])} · Finanzas familiares`;
  raiz.replaceChildren(marco);
}
async function actualizar() {
  D = await api('/datos');
  fijarMoneda(D.config.moneda);
  await pintar();
}
function entrada(estado) {
  const nuevo = !estado.configurado;
  const cn = h('input', { required: true, maxlength: 30, autocomplete: 'given-name' });
  const c1 = h('input', { type: 'password', required: true, minlength: nuevo ? 8 : null, autocomplete: nuevo ? 'new-password' : 'current-password' });
  const c2 = h('input', { type: 'password', required: true, autocomplete: 'new-password' });
  const error = h('p', { class: 'error', role: 'alert', hidden: true });
  const cuerpo = nuevo && !estado.local
    ? [h('h1', {}, 'Finanzas familiares'), h('p', {}, 'Primero abre la aplicación en la PC donde está instalada y crea ahí la contraseña.')]
    : [h('h1', {}, 'Finanzas familiares'), h('p', { class: 'suave' }, nuevo ? 'Crea la contraseña del administrador. Será el único acceso; mínimo 8 caracteres.' : 'Escribe tu contraseña para entrar.'),
      nuevo ? h('label', { class: 'campo' }, 'Tu nombre', cn) : null, h('label', { class: 'campo' }, 'Contraseña', c1), nuevo ? h('label', { class: 'campo' }, 'Repite la contraseña', c2) : null, error, h('button', { class: 'b p', type: 'submit' }, nuevo ? 'Crear y entrar' : 'Entrar')];
  raiz.replaceChildren(h('div', { class: 'entrada' }, h('form', {
    class: 'hoja',
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        if (nuevo && c1.value !== c2.value) throw new Error('Las contraseñas no coinciden.');
        await api(nuevo ? '/configurar' : '/entrar', { clave: c1.value, nombre: cn.value });
        await actualizar();
      } catch (x) { error.textContent = x.message; error.hidden = false; }
    },
  }, cuerpo)));
  if (cn.isConnected) cn.focus(); else if (c1.isConnected) c1.focus();
}

addEventListener('hashchange', () => { if (D) { scrollTo(0, 0); pintar(); } });
// Al volver a la aplicación se leen los datos por si cambiaron desde otro dispositivo.
document.addEventListener('visibilitychange', () => { if (D && !document.hidden && !document.querySelector('dialog')) actualizar().catch((e) => avisar(e.message)); });

try {
  const e = await api('/estado');
  if (e.sesion) await actualizar(); else entrada(e);
} catch (e) { raiz.replaceChildren(h('div', { class: 'entrada' }, h('p', { class: 'error' }, e.message))); }
