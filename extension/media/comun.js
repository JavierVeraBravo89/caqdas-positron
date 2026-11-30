// Utilidades compartidas por las páginas de la interfaz. Sin dependencias.
/* global acquireVsCodeApi */
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  let seq = 0;
  const pending = new Map();
  const revisionFns = [];
  const contextFns = [];
  const argsFns = [];

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m) return;
    if (m.type === 'reply' && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.ok) p.resolve(m.result); else p.reject(Object.assign(new Error(m.error.message), m.error));
    } else if (m.type === 'revision') revisionFns.forEach((f) => f(m.method));
    else if (m.type === 'context') contextFns.forEach((f) => f());
    else if (m.type === 'args') argsFns.forEach((f) => f(m.args));
  });

  function send(msg) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      vscode.postMessage({ ...msg, id });
    });
  }

  /** Llamada al contrato (núcleo R o simulador). */
  const rpc = (method, params) => send({ type: 'rpc', method, params: params || {} });
  /** Acción de la extensión: diálogos, abrir pasajes, copiar, consola de R. */
  const host = (name, args) => send({ type: 'host', name, args: args || {} });

  // ------------------------------------------------------------------ DOM

  /** h('div.clase#id', {atributos}, hijos...) */
  function h(sel, attrs, ...kids) {
    const [tag, ...rest] = sel.split(/(?=[.#])/);
    const el = document.createElement(tag || 'div');
    for (const r of rest) {
      if (r[0] === '.') el.classList.add(r.slice(1)); else if (r[0] === '#') el.id = r.slice(1);
    }
    if (attrs !== null && attrs !== undefined && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'class') String(v).split(/\s+/).filter(Boolean).forEach((c) => el.classList.add(c));
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'selected' || k === 'disabled') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    const add = (k) => {
      if (k === null || k === undefined || k === false) return;
      if (Array.isArray(k)) k.forEach(add);
      else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    };
    kids.forEach(add);
    return el;
  }

  const $ = (s, root) => (root || document).querySelector(s);
  const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
  /** Agrega hijos aplanando listas (Element.append convertiría una lista en texto). */
  function add(el, ...kids) {
    for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) el.append(k instanceof Node ? k : String(k));
    return el;
  }
  /** Reemplaza el contenido de el. */
  const put = (el, ...kids) => add(clear(el), ...kids);

  function select(options, value, onchange, attrs) {
    return h('select', { ...(attrs || {}), onchange: (e) => onchange(e.target.value) },
      options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, label)));
  }

  function button(label, onclick, cls, attrs) {
    const classes = (cls || '').split(/\s+/).filter(Boolean).map((c) => '.' + c).join('');
    return h('button' + classes, { type: 'button', ...(attrs || {}), onclick }, label);
  }

  // ---------------------------------------------------------------- avisos

  const FRIENDLY = {
    E_NOT_IMPLEMENTED: 'Esta función aún no está disponible en la versión del núcleo R que tienes instalada. Actualiza el paquete codifica.',
    E_NO_PROJECT: 'No hay un proyecto abierto. Ábrelo o créalo desde el panel Inicio.',
    E_READ_ONLY: 'El proyecto está abierto en solo lectura (lo creó una versión más nueva del paquete).',
    E_BUSY: 'El proyecto está ocupado por otra operación. Intenta de nuevo en unos segundos.',
    E_TRANSPORT: 'No pude comunicarme con el núcleo R. Revisa que siga abierto.',
  };

  /** Caja de error legible, con la instalación sugerida si falta una dependencia. */
  function errorBox(err) {
    const msg = FRIENDLY[err.code] || err.message || String(err);
    const box = h('div.aviso.error', h('strong', 'No se pudo completar. '), msg);
    const install = err.details && (err.details.install || err.details.hint);
    if (install) {
      box.append(h('div.instalar', 'Para resolverlo, ejecuta en la consola de R: ', h('code', install), ' ',
        button('Copiar', () => host('copy', { text: install }), 'chico'),
        button('Ejecutar en R', () => host('runR', { code: install }), 'chico')));
    }
    if (err.code && !FRIENDLY[err.code] && err.code !== 'E_INTERNAL') box.append(h('span.codigo', ` (${err.code})`));
    return box;
  }

  let toastTimer;
  function toast(text, kind) {
    let t = $('#toast');
    if (!t) { t = h('div#toast'); document.body.append(t); }
    t.className = kind || '';
    t.textContent = text;
    t.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.style.display = 'none'; }, 3500);
  }

  /** Ejecuta fn mostrando el error en `where` (o como aviso flotante). */
  async function guard(fn, where) {
    try { return await fn(); } catch (e) {
      if (where) { clear(where).append(errorBox(e)); } else toast(FRIENDLY[e.code] || e.message, 'error');
      return undefined;
    }
  }

  // --------------------------------------------------------------- modal

  function modal(title, body, actions) {
    const back = h('div.modal-fondo');
    const close = () => back.remove();
    const box = h('div.modal', { role: 'dialog', 'aria-label': title },
      h('div.modal-titulo', title, button('×', close, 'cerrar', { 'aria-label': 'Cerrar' })),
      h('div.modal-cuerpo', body),
      h('div.modal-acciones', (actions || []).map(([label, fn, cls]) => button(label, async () => { if ((await fn()) !== false) close(); }, cls)),
        button('Cerrar', close, 'secundario')));
    back.addEventListener('click', (e) => { if (e.target === back) close(); });
    document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
    back.append(box);
    document.body.append(back);
    return { close, box };
  }

  // ------------------------------------------------------------ código R

  /** Literal de R con comillas dobles. */
  function rLit(v) {
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'string') return '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
    if (typeof v === 'number') return String(v);
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (Array.isArray(v)) return 'c(' + v.map(rLit).join(', ') + ')';
    return 'list(' + Object.entries(v).map(([k, x]) => k + ' = ' + rLit(x)).join(', ') + ')';
  }
  /** codifica::fn(arg = valor, ...) omitiendo los indefinidos. */
  function rFn(fn, args, withP) {
    const parts = withP ? ['p'] : [];
    for (const [k, v] of Object.entries(args || {})) if (v !== undefined && !(Array.isArray(v) && !v.length)) parts.push(k + ' = ' + rLit(v));
    return 'codifica::' + fn + '(' + parts.join(', ') + ')';
  }

  /** Muestra la llamada de R que reproduce la vista, lista para copiar o ejecutar. */
  async function showR(call, note) {
    const ctx = await host('context');
    const full = (ctx.rPrefix ? ctx.rPrefix + '\n' : '') + call;
    const pre = h('pre.codigo-r', full);
    modal('Código R de esta vista', [
      h('p', 'Esta llamada reproduce en R lo que ves aquí. Puedes copiarla a un script para dejar tu análisis documentado y repetible.'),
      ctx.mock ? h('p.nota', 'Estás en el simulador: la ruta del proyecto es de demostración. Con un proyecto .qda real, la ruta será la tuya.') : null,
      note ? h('p.nota', note) : null,
      pre,
    ], [['Copiar', () => host('copy', { text: full }).then(() => toast('Copiado al portapapeles.'))], ['Ejecutar en la consola de R', () => host('runR', { code: full })]]);
  }

  function rButton(getCall, note) {
    return button('Ver código R', () => { const c = getCall(); if (c) showR(c, note); else toast('Primero calcula la vista.'); }, 'secundario', { title: 'Muestra y copia la llamada de R que reproduce esta vista' });
  }

  // ------------------------------------------------------------- datos

  /** Aplana el árbol de code.list con ruta y profundidad. */
  function flattenCodes(codes, depth, prefix, out) {
    out = out || []; depth = depth || 0; prefix = prefix || '';
    for (const c of codes) {
      const path = prefix ? prefix + ' > ' + c.name : c.name;
      out.push({ ...c, path, depth });
      flattenCodes(c.children || [], depth + 1, path, out);
    }
    return out;
  }

  function descendantsOf(flat, guid) {
    const out = [guid];
    // flat está en orden del árbol: cada padre aparece antes que sus hijos.
    for (const c of flat) if (c.parent_guid && out.includes(c.parent_guid) && !out.includes(c.guid)) out.push(c.guid);
    return out;
  }

  function chip(color, text) {
    return h('span.chip', h('span.punto', { style: { background: color || '#888' } }), text);
  }

  /** Tabla ordenable. columns: [{key, label, num?, fmt?(v,row)}] */
  function table(rows, columns, opts) {
    opts = opts || {};
    let sortKey = opts.sortKey; let asc = opts.asc !== undefined ? opts.asc : false;
    const wrap = h('div.tabla-envoltura');
    const draw = () => {
      const sorted = sortKey ? [...rows].sort((a, b) => {
        const x = a[sortKey]; const y = b[sortKey];
        const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), 'es', { numeric: true });
        return asc ? r : -r;
      }) : rows;
      clear(wrap).append(h('table.tabla',
        h('thead', h('tr', columns.map((c) => h('th' + (c.num ? '.num' : ''), {
          onclick: () => { if (sortKey === c.key) asc = !asc; else { sortKey = c.key; asc = !c.num; } draw(); },
          title: 'Ordenar', 'aria-sort': sortKey === c.key ? (asc ? 'ascending' : 'descending') : undefined,
        }, c.label, sortKey === c.key ? (asc ? ' ▲' : ' ▼') : '')))),
        h('tbody', sorted.map((r) => h('tr', { onclick: opts.onRow ? () => opts.onRow(r) : undefined, class: opts.onRow ? 'clic' : undefined },
          columns.map((c) => h('td' + (c.num ? '.num' : ''), c.fmt ? c.fmt(r[c.key], r) : (r[c.key] ?? '')))))),
      ));
    };
    draw();
    return wrap;
  }

  const fmtNum = (x, d) => (x === null || x === undefined ? '' : Number(x).toLocaleString('es', { maximumFractionDigits: d === undefined ? 2 : d }));

  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  /** Estado de la página que sobrevive a ocultarla (vscode.setState). */
  function state(defaults) {
    const s = Object.assign({}, defaults, vscode.getState() || {});
    return new Proxy(s, { set(o, k, v) { o[k] = v; vscode.setState(o); return true; } });
  }

  /** Abre un pasaje en el visor de fuentes. */
  const openPassage = (row) => host('openPassage', { source_guid: row.source_guid, name: row.source_name, start: row.start, end: row.end, kind: row.kind, region: row.region, time: row.time });

  window.QDA = {
    rpc, host, h, $, clear, add, put, select, button, errorBox, toast, guard, modal, rLit, rFn, showR, rButton,
    flattenCodes, descendantsOf, chip, table, fmtNum, debounce, state, openPassage,
    args: window.QDA_ARGS,
    onRevision: (f) => revisionFns.push(f),
    onContext: (f) => contextFns.push(f),
    onArgs: (f) => argsFns.push(f),
  };
})();
