// Utilidades de interfaz: creación segura de elementos, formatos, peticiones y formularios.
export function h(etiqueta, props, ...hijos) {
  const e = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'ancho') e.style.width = v;
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...hijos.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}

let formato = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
export function fijarMoneda(m) { try { formato = new Intl.NumberFormat('es-MX', { style: 'currency', currency: m, currencyDisplay: 'narrowSymbol' }); } catch { /* se conserva la anterior */ } }
export const pesos = (c) => formato.format(c / 100);
export const num = (c, clase = '') => h('span', { class: `num ${clase}` }, pesos(c));
export const isoLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fecha = (s) => new Date(`${s}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
// Acepta 1500, 1,500 o 1,500.50 y devuelve centavos; rechaza lo ambiguo en vez de adivinar.
export function centavos(t) {
  t = String(t ?? '').replace(/[$\s]/g, '');
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(t)) return NaN;
  const [e, d = ''] = t.replaceAll(',', '').split('.');
  return Number(e) * 100 + Number(d.padEnd(2, '0'));
}
// crypto.randomUUID no existe al entrar por Wi-Fi (http), getRandomValues sí.
const nuevaClave = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

export class ErrorApi extends Error { constructor(m, codigo) { super(m); this.codigo = codigo; } }
export async function api(ruta, cuerpo) {
  let r;
  try {
    r = await fetch(`/api${ruta}`, cuerpo === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  } catch { throw new ErrorApi('No hay conexión con la PC. Revisa que esté encendida, con la aplicación abierta y en el mismo Wi-Fi.', 'red'); }
  const x = await r.json();
  if (!r.ok) {
    if (x.codigo === 'sesion') location.reload();
    throw new ErrorApi(x.error, x.codigo);
  }
  return x;
}
export function avisar(t) {
  const e = h('div', {}, t);
  document.getElementById('avisos').replaceChildren(e);
  setTimeout(() => e.remove(), 5000);
}

export function dialogo(contenido) {
  const d = h('dialog', {}, contenido);
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

/**
 * Formulario en ventana. Cada campo: { k, label, tipo, opciones, valor, ayuda, si, opcional }.
 * `opciones`, `ayuda`, `label` y `si` pueden depender de lo elegido hasta el momento.
 */
export function formulario({ titulo, intro, campos, boton = 'Guardar', enviar }) {
  const v = {};
  for (const c of campos) v[c.k] = c.valor ?? (c.tipo === 'casilla' ? false : c.tipo === 'fecha' && !c.opcional ? isoLocal() : '');
  const val = (x) => (typeof x === 'function' ? x(v) : x);
  const zona = h('div', { class: 'cuerpo' });
  zona.style.padding = '0';
  const error = h('p', { class: 'error', role: 'alert', hidden: true });
  const bGuardar = h('button', { class: 'b p', type: 'submit' }, boton);

  function pintar() {
    const activo = document.activeElement?.name;
    zona.replaceChildren(...campos.filter((c) => !c.si || c.si(v)).map((c) => {
      const cambio = (e) => { v[c.k] = c.tipo === 'casilla' ? e.target.checked : e.target.value; if (c.tipo === 'casilla' || c.opciones) pintar(); };
      const comun = { name: c.k, required: !c.opcional && c.tipo !== 'casilla' };
      if (c.tipo === 'casilla') return h('label', { class: 'casilla' }, h('input', { type: 'checkbox', name: c.k, checked: v[c.k], onchange: cambio }), h('span', {}, val(c.label)));
      let ctl;
      if (c.opciones) {
        const ops = val(c.opciones);
        if (!ops.some((o) => String(o[0]) === String(v[c.k]))) v[c.k] = ops.length ? String(ops[0][0]) : '';
        ctl = h('select', { ...comun, onchange: cambio }, ops.map((o) => h('option', { value: o[0], selected: String(o[0]) === String(v[c.k]) }, o[1])));
      } else {
        const t = { monto: { type: 'text', inputmode: 'decimal', class: 'monto', placeholder: '0.00', autocomplete: 'off' }, fecha: { type: 'date', max: c.max }, decimal: { type: 'text', inputmode: 'decimal' }, clave: { type: 'password', autocomplete: c.auto ?? 'off', minlength: c.min } }[c.tipo] ?? { type: 'text', maxlength: c.max ?? 300 };
        ctl = h('input', { ...comun, ...t, value: v[c.k], oninput: cambio });
      }
      return h('label', { class: 'campo' }, h('span', {}, val(c.label), c.opcional ? h('small', {}, ' (opcional)') : null), ctl, val(c.ayuda) ? h('small', {}, val(c.ayuda)) : null);
    }));
    if (activo) zona.querySelector(`[name="${activo}"]`)?.focus();
  }

  const clave = nuevaClave();
  const f = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (bGuardar.disabled) return;
      error.hidden = true;
      const x = {};
      for (const c of campos) {
        if (c.si && !c.si(v)) continue;
        x[c.k] = v[c.k];
        if (c.tipo === 'monto') {
          x[c.k] = c.opcional && !String(v[c.k]).trim() ? 0 : centavos(v[c.k]);
          if (Number.isNaN(x[c.k])) { error.textContent = `${val(c.label)}: escribe una cantidad como 1500 o 1,500.50`; error.hidden = false; return; }
        }
      }
      bGuardar.disabled = true;
      try { if (await enviar(x, clave) !== false) d.close(); } catch (err) { error.textContent = err.message; error.hidden = false; error.scrollIntoView({ block: 'nearest' }); } finally { bGuardar.disabled = false; }
    },
  }, h('h2', {}, titulo), intro ? h('p', { class: 'suave' }, intro) : null, zona, error,
  h('div', { class: 'acciones' }, bGuardar, h('button', { class: 'b', type: 'button', onclick: () => d.close() }, 'Cancelar')));
  pintar();
  const d = dialogo(f);
  zona.querySelector('input:not([type=checkbox]),select')?.focus();
  return d;
}
