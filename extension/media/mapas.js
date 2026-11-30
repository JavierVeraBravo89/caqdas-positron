// Mapas conceptuales (M1) y relaciones entre códigos (M2): un lienzo donde se
// arrastran códigos, fuentes, casos, memos e ideas libres, se unen con flechas
// con nombre y todo se guarda solo en el proyecto (graph.save reemplaza el mapa
// completo). Una flecha entre dos códigos puede guardarse además como relación
// (relation.save), que aparece en la red de códigos del panel de análisis.
/* global cytoscape */
(function () {
  'use strict';
  const Q = window.QDA;
  const { rpc, host, h, add, put, select, button, errorBox, guard, toast, modal, flattenCodes } = Q;
  const app = document.getElementById('app');

  const SUGERENCIAS = ['es parte de', 'causa', 'contradice', 'se asocia con', 'es un tipo de', 'conduce a', 'es condición de', 'es ejemplo de', 'se opone a'];
  const COLORES = ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac'];
  const TIPO = { code: 'Código', source: 'Fuente', case: 'Caso', note: 'Memo', selection: 'Fragmento', free: 'Idea libre' };
  const ICONO = { code: '', source: '📄 ', case: '👤 ', note: '📝 ', selection: '❝ ', free: '' };
  const FORMAS = [['rectangle', 'Rectángulo'], ['ellipse', 'Óvalo'], ['note', 'Nota adhesiva']];

  const st = Q.state({ graph: null, palTab: 'code' });
  let graphs = [];          // GraphSummary[]
  let g = null;             // mapa abierto: {guid, name, description, vertices, edges}
  let cy = null;
  let data = { codes: [], flat: [], sources: [], cases: [], notes: [], relations: [] };
  let undo = []; let redo = [];
  let linkFrom = null;      // vértice de origen en el modo «unir»
  let linkMode = false;
  let saving = null; let pendingSave = false; let statusEl = null;
  let filtro = '';

  const uuid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  const cssVar = (n) => getComputedStyle(document.body).getPropertyValue(n).trim();
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // ----------------------------------------------------------------- estilos

  document.head.append(h('style', `
    .mapa-cabecera { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 6px; }
    .mapa-cabecera h1 { margin: 0 8px 0 0; }
    .mapa-cuerpo { display: grid; grid-template-columns: 230px 1fr 260px; gap: 10px; align-items: stretch; }
    @media (max-width: 980px) { .mapa-cuerpo { grid-template-columns: 1fr; } }
    .paleta, .inspector { border: 1px solid var(--sep); border-radius: 6px; padding: 8px; max-height: 74vh; overflow: auto; }
    .paleta .item { display: flex; align-items: center; gap: 6px; padding: 3px 4px; border-radius: 4px; cursor: grab; user-select: none; }
    .paleta .item:hover { background: var(--vscode-list-hoverBackground); }
    .paleta .item.en-mapa { opacity: .55; }
    .paleta .item .nombre { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .paleta .item button { padding: 0 6px; }
    .paleta .pestañas button { padding: 4px 7px; font-size: .9em; }
    #mapa { width: 100%; height: 74vh; border: 1px solid var(--sep); border-radius: 6px; position: relative; }
    #mapa.unir { cursor: crosshair; outline: 2px dashed var(--vscode-focusBorder); }
    #mapa.encima { background: var(--vscode-list-dropBackground, rgba(90,140,255,.10)); }
    .estado { font-size: .88em; color: var(--vscode-descriptionForeground); }
    .colores { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0; }
    .colores button { width: 22px; height: 22px; padding: 0; border-radius: 50%; border: 2px solid transparent; }
    .colores button.activo { border-color: var(--vscode-focusBorder); }
    .inspector label { display: flex; flex-direction: column; align-items: stretch; margin: 6px 0; }
    .inspector label.linea { flex-direction: row; align-items: center; }
    .inspector input[type=text], .inspector textarea, .inspector select { width: 100%; }
    .ayuda li { margin: 3px 0; }
  `));

  // ------------------------------------------------------------------- datos

  async function loadAll() {
    const r = await Promise.all([
      rpc('graph.list'), rpc('code.list'), rpc('source.list'),
      rpc('case.list').catch(() => ({ cases: [] })), rpc('note.list').catch(() => ({ notes: [] })),
      rpc('relation.list').catch(() => ({ relations: [] })),
    ]).catch((e) => e);
    if (r instanceof Error) { put(app, h('h1', 'Mapas conceptuales'), errorBox(r)); return false; }
    const [gl, cl, sl, kl, nl, rl] = r;
    graphs = gl.graphs;
    data = { codes: cl.codes, flat: flattenCodes(cl.codes), sources: sl.sources, cases: kl.cases, notes: nl.notes, relations: rl.relations };
    return true;
  }

  /** Nombre vigente del destino de un vértice, o null si ya no existe. */
  function targetName(type, guid) {
    if (type === 'code') { const c = data.flat.find((x) => x.guid === guid); return c ? c.name : null; }
    if (type === 'source') { const s = data.sources.find((x) => x.guid === guid); return s ? s.name : null; }
    if (type === 'case') { const c = data.cases.find((x) => x.guid === guid); return c ? c.name : null; }
    if (type === 'note') { const n = data.notes.find((x) => x.guid === guid); return n ? (n.title || n.text.slice(0, 40) || 'Memo') : null; }
    if (type === 'selection') return undefined; // no hay lista de tramos: se respeta la etiqueta guardada
    return undefined;
  }
  const codeColor = (guid) => { const c = data.flat.find((x) => x.guid === guid); return c ? c.color : null; };

  async function openGraph(guid) {
    const r = await rpc('graph.get', { guid }).catch((e) => e);
    if (r instanceof Error) { toast(r.message, 'error'); st.graph = null; g = null; return draw(); }
    g = { guid: r.graph.guid, name: r.graph.name, description: r.graph.description, vertices: r.graph.vertices, edges: r.graph.edges };
    st.graph = g.guid;
    undo = []; redo = []; linkFrom = null; linkMode = false;
    syncLabels();
    draw();
  }

  /** Las etiquetas de códigos, fuentes, casos y memos siguen su nombre actual. */
  function syncLabels() {
    if (!g) return;
    for (const v of g.vertices) {
      const n = v.target_type === 'free' ? undefined : targetName(v.target_type, v.target_guid);
      v._missing = n === null;
      if (typeof n === 'string') v.label = n;
    }
  }

  // --------------------------------------------------------------- guardado

  function snapshot() { return clone({ vertices: g.vertices, edges: g.edges }); }

  /** Aplica un cambio al mapa: guarda el estado anterior para deshacer y programa el guardado. */
  function change(fn, opts) {
    undo.push(snapshot()); if (undo.length > 100) undo.shift();
    redo = [];
    fn();
    if (!opts || opts.redraw !== false) render();
    scheduleSave();
  }

  function restore(s) {
    g.vertices = s.vertices; g.edges = s.edges;
    syncLabels(); render(); scheduleSave();
  }
  function doUndo() { if (!undo.length) return toast('No hay nada que deshacer.'); redo.push(snapshot()); restore(undo.pop()); }
  function doRedo() { if (!redo.length) return toast('No hay nada que rehacer.'); undo.push(snapshot()); restore(redo.pop()); }

  const scheduleSave = Q.debounce(() => save(), 500);

  function setStatus(text) { if (statusEl) statusEl.textContent = text; }

  async function save() {
    if (!g) return;
    if (saving) { pendingSave = true; return; }
    setStatus('Guardando…');
    const params = {
      guid: g.guid, name: g.name, description: g.description,
      vertices: g.vertices.map((v) => ({ guid: v.guid, target_type: v.target_type, target_guid: v.target_type === 'free' ? null : v.target_guid, label: v.label || '', x: Math.round(v.x * 10) / 10, y: Math.round(v.y * 10) / 10, color: v.color || null, shape: v.shape || 'rectangle' })),
      edges: g.edges.map((e) => ({ guid: e.guid, from: e.from, to: e.to, label: e.label || null, directed: !!e.directed, relation_guid: e.relation_guid || null })),
    };
    saving = rpc('graph.save', params);
    try {
      const r = await saving;
      const i = graphs.findIndex((x) => x.guid === g.guid);
      const sum = { guid: r.graph.guid, name: r.graph.name, n_vertices: r.graph.vertices.length, modified_at: r.graph.modified_at };
      if (i >= 0) graphs[i] = sum; else graphs.push(sum);
      setStatus('Guardado ✓');
    } catch (e) {
      setStatus('No se pudo guardar');
      toast('No se pudo guardar el mapa: ' + e.message, 'error');
    } finally {
      saving = null;
      if (pendingSave) { pendingSave = false; save(); }
    }
  }

  // ----------------------------------------------------------------- dibujo

  function draw() {
    linkMode = false; linkFrom = null;
    if (cy) { cy.destroy(); cy = null; }
    if (!g) return drawStart();
    const nameInput = h('input', { type: 'text', value: g.name, style: { minWidth: '220px', fontSize: '1.1em', fontWeight: 600 }, 'aria-label': 'Nombre del mapa',
      onchange: (e) => { const v = e.target.value.trim(); if (!v) { e.target.value = g.name; return; } g.name = v; scheduleSave(); } });
    statusEl = h('span.estado', 'Guardado ✓');
    put(app,
      h('div.mapa-cabecera',
        h('h1', 'Mapa'), nameInput,
        select([['', '— Otro mapa —'], ...graphs.filter((x) => x.guid !== g.guid).map((x) => [x.guid, `${x.name} (${x.n_vertices})`])], '', (v) => { if (v) openGraph(v); }, { 'aria-label': 'Abrir otro mapa' }),
        button('+ Nuevo mapa', () => newGraph(), 'secundario'),
        button('Memo del mapa', () => host('openPanel', { kind: 'memo', args: { targets: [{ type: 'graph', guid: g.guid }], label: `el mapa «${g.name}»` } }), 'secundario'),
        button('Borrar mapa', () => deleteGraph(), 'secundario'),
        h('span.derecha', statusEl)),
      h('div.fila',
        button('Unir dos elementos', () => toggleLink(), 'chico', { id: 'btn-unir', title: 'Haz clic en el primer elemento y luego en el segundo. Atajo: tecla U' }),
        button('+ Idea libre', () => addFree(), 'chico secundario', { title: 'Un recuadro de texto que no está ligado a ningún código' }),
        button('Mostrar relaciones de los códigos', () => addRelations(), 'chico secundario', { title: 'Agrega las relaciones guardadas entre los códigos que ya están en el mapa' }),
        button('Ordenar automáticamente', () => autoLayout(), 'chico secundario'),
        button('Ajustar a la vista', () => fitView(), 'chico secundario'),
        button('↶ Deshacer', () => doUndo(), 'chico secundario', { title: 'Ctrl+Z' }),
        button('↷ Rehacer', () => doRedo(), 'chico secundario', { title: 'Ctrl+Y' }),
        h('span.derecha',
          button('Imagen PNG', () => exportImage('png'), 'chico secundario'),
          button('Imagen SVG', () => exportImage('svg'), 'chico secundario'), ' ',
          Q.rButton(() => `mapa <- codifica::qda_graph(${Q.rLit(g.guid)}, p)\nmapa$vertices\nrelaciones <- codifica::qda_relations(p = p)`,
            'qda_graph() devuelve los vértices y aristas del mapa; qda_relations() las relaciones entre códigos.'))),
      h('div.mapa-cuerpo', h('div.paleta#paleta'), h('div#mapa'), h('div.inspector#inspector')));
    drawPalette();
    initCanvas();
    drawInspector();
  }

  function drawStart() {
    put(app, h('h1', 'Mapas conceptuales'),
      h('p', 'Un mapa conceptual muestra cómo se relacionan tus códigos, fuentes, casos y memos. Arrástralos a un lienzo, únelos con flechas y ponle nombre a cada relación («causa», «es parte de», «contradice»…).'),
      h('div.fila', button('+ Crear un mapa nuevo', () => newGraph())),
      graphs.length ? [h('h2', 'Tus mapas'), Q.table(graphs.map((x) => ({ ...x, fecha: new Date(x.modified_at).toLocaleString('es') })),
        [{ key: 'name', label: 'Nombre' }, { key: 'n_vertices', label: 'Elementos', num: true }, { key: 'fecha', label: 'Última modificación' }],
        { onRow: (r) => openGraph(r.guid), sortKey: 'name', asc: true })] : h('div.vacio', 'Todavía no hay mapas en este proyecto.'),
      h('h2', 'Cómo se usa'),
      h('ol.ayuda',
        h('li', 'Arrastra un código (o una fuente, caso o memo) desde la lista de la izquierda hasta el lienzo, o usa su botón +.'),
        h('li', 'Pulsa «Unir dos elementos», haz clic en el primero y después en el segundo. Escribe el nombre de la relación.'),
        h('li', 'Si unes dos códigos, puedes guardar la relación en el proyecto: así aparece en la red de códigos y en R.'),
        h('li', 'Haz clic en un elemento para cambiar su color o forma, o para leer los pasajes de ese código.'),
        h('li', 'Todo se guarda solo. Deshacer: Ctrl+Z.')));
  }

  function newGraph() {
    const nameIn = h('input', { type: 'text', value: `Mapa ${graphs.length + 1}`, style: { width: '100%' } });
    const descIn = h('textarea', { rows: 2, placeholder: 'Opcional: qué quieres mostrar en este mapa' });
    const withCodes = h('input', { type: 'checkbox' });
    modal('Nuevo mapa conceptual', [
      h('label', 'Nombre ', nameIn), h('label', 'Descripción ', descIn),
      data.flat.length ? h('label', withCodes, 'Empezar con todos los códigos del libro (ordenados como árbol)') : null,
    ], [['Crear', async () => {
      const name = nameIn.value.trim();
      if (!name) { toast('Escribe un nombre.'); return false; }
      const vertices = []; const edges = [];
      if (withCodes.checked) {
        const ids = {};
        const levels = {};
        for (const c of data.flat) {
          const k = (levels[c.depth] = (levels[c.depth] || 0) + 1) - 1;
          ids[c.guid] = uuid();
          vertices.push({ guid: ids[c.guid], target_type: 'code', target_guid: c.guid, label: c.name, x: 160 * k, y: 140 * c.depth, color: null, shape: 'rectangle' });
          if (c.parent_guid && ids[c.parent_guid]) edges.push({ guid: uuid(), from: ids[c.parent_guid], to: ids[c.guid], label: 'incluye', directed: true, relation_guid: null });
        }
      }
      const r = await guard(() => rpc('graph.save', { name, description: descIn.value.trim() || null, vertices, edges }));
      if (!r) return false;
      graphs.push({ guid: r.graph.guid, name: r.graph.name, n_vertices: r.graph.vertices.length, modified_at: r.graph.modified_at });
      await openGraph(r.graph.guid);
      if (withCodes.checked) autoLayout('breadthfirst');
      return true;
    }]]);
    setTimeout(() => nameIn.select(), 30);
  }

  async function deleteGraph() {
    const ok = await host('confirm', { message: `¿Borrar el mapa «${g.name}»? Los códigos, memos y relaciones no se borran.`, ok: 'Borrar mapa' });
    if (!ok) return;
    const r = await guard(() => rpc('graph.delete', { guid: g.guid }));
    if (!r) return;
    graphs = graphs.filter((x) => x.guid !== g.guid);
    g = null; st.graph = null;
    toast('Mapa borrado.');
    draw();
  }

  // ----------------------------------------------------------------- paleta

  function onMap(type, guid) { return g.vertices.find((v) => v.target_type === type && v.target_guid === guid); }

  function drawPalette() {
    const el = document.getElementById('paleta');
    if (!el) return;
    const tabs = [['code', 'Códigos'], ['source', 'Fuentes'], ['case', 'Casos'], ['note', 'Memos']];
    let items = [];
    if (st.palTab === 'code') items = data.flat.map((c) => ({ type: 'code', guid: c.guid, name: c.name, title: c.path, depth: c.depth, color: c.color }));
    if (st.palTab === 'source') items = data.sources.map((s) => ({ type: 'source', guid: s.guid, name: s.name }));
    if (st.palTab === 'case') items = data.cases.map((c) => ({ type: 'case', guid: c.guid, name: c.name }));
    if (st.palTab === 'note') items = data.notes.map((n) => ({ type: 'note', guid: n.guid, name: n.title || n.text.slice(0, 40) || 'Memo' }));
    const f = filtro.toLowerCase();
    if (f) items = items.filter((x) => x.name.toLowerCase().includes(f));
    const search = h('input', { type: 'text', placeholder: 'Buscar…', value: filtro, style: { width: '100%' }, oninput: Q.debounce((e) => { filtro = e.target.value; drawPalette(); const s = document.querySelector('#paleta input'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 150) });
    put(el,
      h('div.pestañas', tabs.map(([k, l]) => button(l, () => { st.palTab = k; drawPalette(); }, k === st.palTab ? 'activa' : ''))),
      search,
      h('p.nota', 'Arrastra al lienzo o pulsa +.'),
      items.length ? items.map((it) => {
        const there = !!onMap(it.type, it.guid);
        const row = h('div.item' + (there ? '.en-mapa' : ''), { draggable: 'true', title: (it.title || it.name) + (there ? ' (ya está en el mapa)' : ''), style: { paddingLeft: (4 + 12 * (it.depth || 0)) + 'px' } },
          it.type === 'code' ? h('span.punto', { style: { background: it.color || '#888' } }) : h('span', ICONO[it.type].trim()),
          h('span.nombre', it.name),
          button('+', () => addTarget(it.type, it.guid, it.name), 'chico secundario', { 'aria-label': `Agregar ${it.name} al mapa` }));
        row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', JSON.stringify({ qda: 1, type: it.type, guid: it.guid, name: it.name })); e.dataTransfer.effectAllowed = 'copy'; });
        return row;
      }) : h('div.vacio', st.palTab === 'note' ? 'No hay memos.' : st.palTab === 'case' ? 'No hay casos.' : 'Nada que mostrar.'));
  }

  function selectOnly(id) { cy.$(':selected').unselect(); cy.$id(id).select(); }

  /** Un lugar libre cerca del centro de la vista, para no tapar otros elementos. */
  function freeSpot(w, hh) {
    if (!cy) return { x: 0, y: 0 };
    w = w || 220; hh = hh || 60;
    const ext = cy.extent();
    const c = { x: ext.x1 + ext.w / 2, y: ext.y1 + ext.h / 2 };
    const boxes = g.vertices.map((v) => { const d = nodeData(v); return { x: v.x, y: v.y, w: d.w + 20, h: d.h + 20 }; });
    const free = (p) => boxes.every((b) => Math.abs(b.x - p.x) * 2 >= b.w + w + 80 || Math.abs(b.y - p.y) * 2 >= b.h + hh + 80);
    for (let r = 0; r < 12; r++) {
      const n = Math.max(1, 8 * r);
      for (let k = 0; k < n; k++) {
        const a = (2 * Math.PI * k) / n;
        const p = { x: c.x + r * 240 * Math.cos(a), y: c.y + r * 140 * Math.sin(a) };
        if (free(p)) return p;
      }
    }
    return { x: c.x + 40 * g.vertices.length, y: c.y };
  }

  function addTarget(type, guid, name, pos) {
    const there = onMap(type, guid);
    if (there) { toast(`«${name}» ya está en el mapa.`); selectOnly(there.guid); return; }
    const p = pos || freeSpot();
    const v = { guid: uuid(), target_type: type, target_guid: guid, label: name, x: p.x, y: p.y, color: null, shape: type === 'note' ? 'note' : type === 'source' || type === 'case' ? 'ellipse' : 'rectangle' };
    change(() => g.vertices.push(v));
    drawPalette();
    selectOnly(v.guid);
  }

  function addFree(pos) {
    const p = pos || freeSpot();
    const v = { guid: uuid(), target_type: 'free', target_guid: null, label: 'Nueva idea', x: p.x, y: p.y, color: '#edc948', shape: 'note' };
    change(() => g.vertices.push(v));
    selectOnly(v.guid);
    setTimeout(() => { const t = document.querySelector('#inspector textarea'); if (t) { t.focus(); t.select(); } }, 30);
  }

  /** Agrega flechas para las relaciones guardadas entre códigos que ya están en el mapa. */
  async function addRelations() {
    const r = await guard(() => rpc('relation.list'));
    if (!r) return;
    data.relations = r.relations;
    const byCode = new Map(g.vertices.filter((v) => v.target_type === 'code').map((v) => [v.target_guid, v.guid]));
    const missing = r.relations.filter((x) => byCode.has(x.from_code) && byCode.has(x.to_code) && !g.edges.some((e) => e.relation_guid === x.guid));
    if (!missing.length) { toast(r.relations.length ? 'Todas las relaciones entre estos códigos ya están en el mapa.' : 'Todavía no hay relaciones guardadas entre códigos.'); return; }
    change(() => { for (const x of missing) g.edges.push({ guid: uuid(), from: byCode.get(x.from_code), to: byCode.get(x.to_code), label: x.type, directed: x.directed, relation_guid: x.guid }); });
    toast(`Agregué ${missing.length} relación(es).`);
  }

  // ----------------------------------------------------------------- lienzo

  const measure = (() => { const c = document.createElement('canvas').getContext('2d'); return (t, px) => { c.font = `${px}px sans-serif`; return c.measureText(t).width; }; })();

  function nodeData(v) {
    const text = (ICONO[v.target_type] || '') + (v.label || (v.target_type === 'free' ? '(sin texto)' : '')) + (v._missing ? ' (ya no existe)' : '');
    const lines = text.split('\n');
    const w = Math.min(220, Math.max(70, ...lines.map((l) => measure(l, 13))) + 24);
    const rows = lines.reduce((n, l) => n + Math.max(1, Math.ceil(measure(l, 13) / 196)), 0);
    const hgt = 17 * rows + 6;
    const color = v.color || (v.target_type === 'code' ? codeColor(v.target_guid) : null);
    const fill = v.shape === 'note' ? (v.color || '#fff3b0') : (cssVar('--vscode-editorWidget-background') || '#ffffff');
    return { id: v.guid, label: text, w, h: hgt, color: color || '#888888', fill, missing: v._missing ? 1 : 0, kind: v.target_type };
  }

  function elements() {
    return [
      ...g.vertices.map((v) => ({ group: 'nodes', data: nodeData(v), position: { x: v.x, y: v.y }, classes: [v.shape || 'rectangle', v._missing ? 'ausente' : ''].join(' ') })),
      ...g.edges.map((e) => ({ group: 'edges', data: { id: e.guid, source: e.from, target: e.to, label: e.label || '', arrow: e.directed ? 'triangle' : 'none' }, classes: e.relation_guid ? 'relacion' : '' })),
    ];
  }

  function initCanvas() {
    const container = document.getElementById('mapa');
    const fg = cssVar('--vscode-foreground') || '#333';
    const bg = cssVar('--vscode-editor-background') || '#fff';
    cy = cytoscape({
      container, elements: elements(), boxSelectionEnabled: true, minZoom: 0.15, maxZoom: 3,
      style: [
        { selector: 'node', style: { shape: 'round-rectangle', width: 'data(w)', height: 'data(h)', padding: 10, 'background-color': 'data(fill)', 'border-width': 2, 'border-color': 'data(color)', label: 'data(label)', color: fg, 'font-size': 13, 'text-valign': 'center', 'text-halign': 'center', 'text-wrap': 'wrap', 'text-max-width': 196 } },
        { selector: 'node.ellipse', style: { shape: 'ellipse', padding: 16 } },
        { selector: 'node.note', style: { shape: 'rectangle', 'border-width': 1, color: '#222', 'text-halign': 'center' } },
        { selector: 'node.ausente', style: { 'border-style': 'dashed', opacity: 0.6 } },
        { selector: 'edge', style: { width: 2, 'curve-style': 'bezier', 'line-color': '#8a8a8a', 'target-arrow-color': '#8a8a8a', 'target-arrow-shape': 'data(arrow)', label: 'data(label)', 'font-size': 11, color: fg, 'text-rotation': 'autorotate', 'text-background-color': bg, 'text-background-opacity': 0.9, 'text-background-padding': 2 } },
        { selector: 'edge.relacion', style: { 'line-color': '#2e9e5b', 'target-arrow-color': '#2e9e5b', width: 2.5 } },
        { selector: ':selected', style: { 'border-width': 3, 'border-color': '#e8a400', 'line-color': '#e8a400', 'target-arrow-color': '#e8a400' } },
        { selector: 'node.origen', style: { 'border-width': 4, 'border-color': '#e8a400', 'border-style': 'double' } },
      ],
      layout: { name: 'preset' },
    });
    if (g.vertices.length) fitView(); else cy.zoom(1);
    cy.on('dragfree', 'node', (e) => {
      const moved = e.target.selected() ? cy.$('node:selected') : e.target;
      const prev = snapshot();
      let changed = false;
      moved.forEach((n) => { const v = g.vertices.find((x) => x.guid === n.id()); const p = n.position(); if (v && (v.x !== p.x || v.y !== p.y)) { v.x = p.x; v.y = p.y; changed = true; } });
      if (changed) { undo.push(prev); redo = []; scheduleSave(); }
    });
    cy.on('tap', 'node', (e) => { if (linkMode) linkTap(e.target.id()); });
    cy.on('tap', (e) => { if (e.target === cy && linkMode && linkFrom) { linkFrom = null; cy.nodes().removeClass('origen'); toast('Elige el primer elemento.'); } });
    cy.on('select unselect', () => drawInspector());
    cy.on('dbltap', 'node', (e) => !linkMode && openTarget(g.vertices.find((x) => x.guid === e.target.id())));
    cy.on('dbltap', (e) => { if (e.target === cy && !linkMode) addFree(e.position); });
    // Soltar elementos de la paleta en el lienzo.
    container.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; container.classList.add('encima'); });
    container.addEventListener('dragleave', () => container.classList.remove('encima'));
    container.addEventListener('drop', (e) => {
      e.preventDefault(); container.classList.remove('encima');
      let it; try { it = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (_) { return; }
      if (!it || !it.qda) return;
      const rect = container.getBoundingClientRect(); const pan = cy.pan(); const z = cy.zoom();
      addTarget(it.type, it.guid, it.name, { x: (e.clientX - rect.left - pan.x) / z, y: (e.clientY - rect.top - pan.y) / z });
    });
  }

  /** Encuadra todo el mapa sin agrandarlo de más. */
  function fitView() {
    if (!cy || !cy.nodes().length) return;
    cy.fit(undefined, 40);
    if (cy.zoom() > 1.25) { cy.zoom(1.25); cy.center(); }
  }

  /** Vuelve a dibujar el lienzo conservando la vista. */
  function render() {
    if (!cy) return;
    const sel = new Set(cy.$(':selected').map((x) => x.id()));
    const pan = cy.pan(); const zoom = cy.zoom();
    cy.batch(() => {
      cy.elements().remove();
      cy.add(elements());
      cy.elements().forEach((x) => { if (sel.has(x.id())) x.select(); });
    });
    cy.viewport({ zoom, pan });
    if (linkFrom) cy.$id(linkFrom).addClass('origen');
    drawInspector();
  }

  function autoLayout(name) {
    if (!cy || !cy.nodes().length) return;
    const prev = snapshot();
    const opts = name === 'breadthfirst' ? { name: 'breadthfirst', directed: true, spacingFactor: 1.2, padding: 40, animate: false }
      : { name: 'cose', animate: false, padding: 40, randomize: false, idealEdgeLength: () => 140, nodeRepulsion: () => 900000, nodeOverlap: 40, numIter: 2000 };
    cy.layout(opts).run();
    cy.nodes().forEach((n) => { const v = g.vertices.find((x) => x.guid === n.id()); if (v) { v.x = n.position().x; v.y = n.position().y; } });
    undo.push(prev); redo = [];
    scheduleSave();
  }

  // -------------------------------------------------------------- unir

  function toggleLink(on, fromSelected) {
    linkMode = on === undefined ? !linkMode : on;
    linkFrom = null;
    if (cy) cy.nodes().removeClass('origen');
    const el = document.getElementById('mapa'); if (el) el.classList.toggle('unir', linkMode);
    const b = document.getElementById('btn-unir'); if (b) b.textContent = linkMode ? 'Terminar de unir' : 'Unir dos elementos';
    if (linkMode) {
      const sel = fromSelected && cy && cy.$('node:selected');
      if (sel && sel.length === 1) { linkFrom = sel.id(); sel.addClass('origen'); toast('Ahora haz clic en el segundo elemento.'); } else toast('Haz clic en el primer elemento y luego en el segundo.');
    }
  }

  function linkTap(id) {
    if (!linkFrom) { linkFrom = id; cy.$id(id).addClass('origen'); toast('Ahora haz clic en el segundo elemento.'); return; }
    if (linkFrom === id) { linkFrom = null; cy.nodes().removeClass('origen'); return; }
    const from = linkFrom; linkFrom = null; cy.nodes().removeClass('origen');
    edgeDialog(null, from, id);
  }

  const vtx = (id) => g.vertices.find((v) => v.guid === id);
  const bothCodes = (a, b) => vtx(a) && vtx(b) && vtx(a).target_type === 'code' && vtx(b).target_type === 'code';

  /** Diálogo para crear (edge = null) o editar una flecha. */
  function edgeDialog(edge, from, to) {
    from = edge ? edge.from : from; to = edge ? edge.to : to;
    const codes = bothCodes(from, to);
    const listId = 'sug-' + Math.random().toString(36).slice(2);
    const labelIn = h('input', { type: 'text', list: listId, value: edge ? (edge.label || '') : '', placeholder: 'por ejemplo: causa, es parte de, contradice', style: { width: '100%' } });
    const directed = h('input', { type: 'checkbox', checked: edge ? edge.directed : true });
    const asRel = h('input', { type: 'checkbox', checked: edge ? !!edge.relation_guid : codes });
    const chips = h('div.fila', SUGERENCIAS.map((s) => button(s, () => { labelIn.value = s; labelIn.focus(); }, 'chico secundario')));
    modal(edge ? 'Editar flecha' : 'Nueva flecha', [
      h('p', h('strong', vtx(from).label || TIPO[vtx(from).target_type]), directed.checked ? ' → ' : ' — ', h('strong', vtx(to).label || TIPO[vtx(to).target_type])),
      h('label', 'Nombre de la relación ', labelIn), h('datalist', { id: listId }, SUGERENCIAS.map((s) => h('option', { value: s }))), chips,
      h('label', directed, 'Con flecha (la relación va del primero al segundo)'),
      codes ? h('label', asRel, 'Guardar también como relación entre estos dos códigos (aparece en la red de códigos y en R)')
        : h('p.nota', 'Solo una flecha entre dos códigos puede guardarse como relación del proyecto.'),
    ], [[edge ? 'Guardar' : 'Unir', async () => {
      const label = labelIn.value.trim();
      let relGuid = edge ? edge.relation_guid : null;
      if (codes && asRel.checked) {
        if (!label) { toast('Para guardar la relación, ponle un nombre.'); return false; }
        const params = { from_code: vtx(from).target_guid, to_code: vtx(to).target_guid, type: label, directed: directed.checked };
        if (relGuid) params.guid = relGuid;
        const r = await rpc('relation.save', params).catch((e) => e);
        if (r instanceof Error) {
          if (r.code === 'E_CONFLICT' && r.details && r.details.existing_guid) relGuid = r.details.existing_guid;
          else { toast(r.message, 'error'); return false; }
        } else relGuid = r.relation.guid;
      } else if (relGuid && !asRel.checked) {
        const ok = await host('confirm', { message: '¿Quitar también la relación guardada entre estos códigos? Se borra del proyecto (y de otros mapas que la usen quedan como flechas simples).', ok: 'Quitar relación' });
        if (ok) await rpc('relation.delete', { guid: relGuid }).catch(() => null);
        relGuid = null;
      }
      change(() => {
        if (edge) { const e = g.edges.find((x) => x.guid === edge.guid); Object.assign(e, { label: label || null, directed: directed.checked, relation_guid: relGuid }); }
        else g.edges.push({ guid: uuid(), from, to, label: label || null, directed: directed.checked, relation_guid: relGuid });
        // Otras flechas de este mapa que dibujan la misma relación siguen su nombre.
        if (relGuid) for (const e of g.edges) if (e.relation_guid === relGuid) { e.label = label; e.directed = directed.checked; }
      });
      refreshRelations();
      return true;
    }]]);
    setTimeout(() => labelIn.focus(), 30);
  }

  async function refreshRelations() { const r = await rpc('relation.list').catch(() => null); if (r) data.relations = r.relations; }

  // -------------------------------------------------------------- inspector

  function removeSelected() {
    const sel = cy.$(':selected');
    if (!sel.length) return;
    const ids = new Set(sel.map((x) => x.id()));
    change(() => {
      g.vertices = g.vertices.filter((v) => !ids.has(v.guid));
      g.edges = g.edges.filter((e) => !ids.has(e.guid) && !ids.has(e.from) && !ids.has(e.to));
    });
    drawPalette();
    toast('Quitado del mapa (Ctrl+Z para deshacer). Los códigos y memos siguen en el proyecto.');
  }

  function openTarget(v) {
    if (!v || v._missing) return;
    if (v.target_type === 'code') host('openPanel', { kind: 'retrieve', args: { tab: 'segmentos', code_guids: [v.target_guid] } });
    else if (v.target_type === 'source') host('openPassage', { source_guid: v.target_guid, name: v.label });
    else if (v.target_type === 'note') host('openPanel', { kind: 'memo', args: { guid: v.target_guid } });
    else if (v.target_type === 'case') host('openPanel', { kind: 'cases' });
  }

  function colorRow(current, onpick) {
    return h('div.colores',
      button('∅', () => onpick(null), current ? '' : 'activo', { title: 'Color del código o sin color', style: { background: 'transparent', color: 'inherit' } }),
      COLORES.map((c) => button('', () => onpick(c), current === c ? 'activo' : '', { style: { background: c }, title: c, 'aria-label': 'Color ' + c })));
  }

  function drawInspector() {
    const el = document.getElementById('inspector');
    if (!el || !cy) return;
    const sel = cy.$(':selected');
    if (!sel.length) {
      put(el, h('h3', 'Detalles'), h('p.nota', 'Haz clic en un elemento o en una flecha para editarlo.'),
        h('ul.ayuda.nota',
          h('li', 'Doble clic en el fondo: nueva idea libre.'),
          h('li', 'Doble clic en un código: leer sus pasajes.'),
          h('li', 'Mayús + arrastrar: seleccionar varios.'),
          h('li', 'Supr: quitar del mapa. U: unir.')),
        h('p.nota', `${g.vertices.length} elemento(s), ${g.edges.length} flecha(s).`));
      return;
    }
    if (sel.length > 1) {
      put(el, h('h3', `${sel.length} seleccionados`),
        h('p', 'Color de todos:'), colorRow(null, (c) => change(() => { for (const v of g.vertices) if (sel.$id(v.guid).length) v.color = c; })),
        button('Quitar del mapa', () => removeSelected(), 'secundario'));
      return;
    }
    const x = sel[0];
    if (x.isNode()) {
      const v = vtx(x.id());
      if (!v) return;
      const isFree = v.target_type === 'free';
      const text = h('textarea', { rows: 3, value: v.label, onchange: (e) => change(() => { v.label = e.target.value; }) });
      text.value = v.label;
      const conn = g.edges.filter((e) => e.from === v.guid || e.to === v.guid).length;
      put(el,
        h('h3', TIPO[v.target_type]),
        v._missing ? h('div.aviso.atencion', 'Este elemento ya no existe en el proyecto (se borró). Puedes quitarlo del mapa.') : null,
        isFree ? h('label', 'Texto ', text) : h('p', h('strong', v.label)),
        h('p', 'Color'), colorRow(v.color, (c) => change(() => { v.color = c; })),
        h('label', 'Forma ', select(FORMAS, v.shape, (s) => change(() => { v.shape = s; })))
        , h('p.nota', `${conn} flecha(s).`),
        h('div.fila',
          button('Unir con otro elemento', () => toggleLink(true, true), 'chico'),
          !isFree && !v._missing ? button({ code: 'Leer pasajes del código', source: 'Abrir la fuente', note: 'Abrir el memo', case: 'Ver casos', selection: 'Abrir' }[v.target_type], () => openTarget(v), 'chico secundario') : null,
          v.target_type === 'code' && !v._missing ? button('Agregar códigos relacionados', () => addNeighbours(v), 'chico secundario', { title: 'Agrega los códigos con los que tiene relaciones guardadas' }) : null,
          button('Quitar del mapa', () => removeSelected(), 'chico secundario')));
      if (isFree) setTimeout(() => { if (document.activeElement === document.body) text.focus(); }, 0);
    } else {
      const e = g.edges.find((y) => y.guid === x.id());
      if (!e) return;
      const rel = e.relation_guid ? data.relations.find((r) => r.guid === e.relation_guid) : null;
      put(el,
        h('h3', 'Flecha'),
        h('p', h('strong', vtx(e.from).label), e.directed ? ' → ' : ' — ', h('strong', vtx(e.to).label)),
        h('p', 'Relación: ', h('strong', e.label || '(sin nombre)')),
        e.relation_guid ? h('div.aviso.ok', 'Guardada como relación entre códigos', rel && rel.n_graphs > 1 ? ` (usada en ${rel.n_graphs} mapas)` : '', '. Aparece en la red de códigos.')
          : bothCodes(e.from, e.to) ? h('p.nota', 'Es una flecha solo de este mapa. Edítala para guardarla como relación entre códigos.') : null,
        h('div.fila',
          button('Editar', () => edgeDialog(e), 'chico'),
          button('Invertir dirección', () => change(() => { const t = e.from; e.from = e.to; e.to = t; }), 'chico secundario', { disabled: !!e.relation_guid, title: e.relation_guid ? 'Para invertir una relación guardada, quítala y créala al revés' : undefined }),
          button('Quitar flecha', () => removeSelected(), 'chico secundario')));
    }
  }

  async function addNeighbours(v) {
    await refreshRelations();
    const rels = data.relations.filter((r) => r.from_code === v.target_guid || r.to_code === v.target_guid);
    if (!rels.length) { toast('Este código todavía no tiene relaciones guardadas.'); return; }
    let added = 0;
    change(() => {
      let k = 0;
      for (const r of rels) {
        const other = r.from_code === v.target_guid ? r.to_code : r.from_code;
        let ov = onMap('code', other);
        if (!ov) {
          const name = targetName('code', other); if (!name) continue;
          const ang = (2 * Math.PI * k++) / rels.length;
          ov = { guid: uuid(), target_type: 'code', target_guid: other, label: name, x: v.x + 220 * Math.cos(ang), y: v.y + 160 * Math.sin(ang), color: null, shape: 'rectangle' };
          g.vertices.push(ov); added++;
        }
        if (!g.edges.some((e) => e.relation_guid === r.guid)) {
          const a = onMap('code', r.from_code); const b = onMap('code', r.to_code);
          g.edges.push({ guid: uuid(), from: a.guid, to: b.guid, label: r.type, directed: r.directed, relation_guid: r.guid });
        }
      }
    });
    drawPalette();
    toast(added ? `Agregué ${added} código(s) relacionados.` : 'Las relaciones de este código ya están en el mapa.');
  }

  // ---------------------------------------------------------------- exportar

  async function exportImage(format) {
    if (!cy || !cy.nodes().length) { toast('El mapa está vacío.'); return; }
    const dataUrl = format === 'png' ? cy.png({ full: true, scale: 2, bg: '#ffffff' }) : mapSvg();
    const safe = g.name.replace(/[\\/:*?"<>|]+/g, '-');
    await guard(() => host('saveImage', { data: dataUrl, format, defaultName: `${safe}.${format}` }));
  }

  /** SVG del mapa a partir de las posiciones del lienzo (fondo blanco). */
  function mapSvg() {
    const bb = cy.elements().boundingBox({ includeLabels: true });
    const pad = 24; const W = Math.ceil(bb.w + 2 * pad); const H = Math.ceil(bb.h + 2 * pad);
    const tx = (x) => (x - bb.x1 + pad).toFixed(1); const ty = (y) => (y - bb.y1 + pad).toFixed(1);
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="sans-serif">`,
      '<defs><marker id="f" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="context-stroke"/></marker></defs>',
      '<rect width="100%" height="100%" fill="white"/>'];
    cy.edges().forEach((e) => {
      const s = e.sourceEndpoint(); const t = e.targetEndpoint(); const m = e.midpoint();
      const col = e.hasClass('relacion') ? '#2e9e5b' : '#8a8a8a';
      out.push(`<line x1="${tx(s.x)}" y1="${ty(s.y)}" x2="${tx(t.x)}" y2="${ty(t.y)}" stroke="${col}" stroke-width="2"${e.data('arrow') === 'triangle' ? ' marker-end="url(#f)"' : ''}/>`);
      if (e.data('label')) out.push(`<text x="${tx(m.x)}" y="${ty(m.y - 4)}" font-size="11" text-anchor="middle" fill="#333" paint-order="stroke" stroke="white" stroke-width="3">${esc(e.data('label'))}</text>`);
    });
    cy.nodes().forEach((n) => {
      const p = n.position(); const w = n.outerWidth(); const hh = n.outerHeight();
      const d = n.data(); const x = p.x - w / 2; const y = p.y - hh / 2;
      const fill = n.hasClass('note') ? d.fill : '#ffffff';
      if (n.hasClass('ellipse')) out.push(`<ellipse cx="${tx(p.x)}" cy="${ty(p.y)}" rx="${(w / 2).toFixed(1)}" ry="${(hh / 2).toFixed(1)}" fill="${esc(fill)}" stroke="${esc(d.color)}" stroke-width="2"/>`);
      else out.push(`<rect x="${tx(x)}" y="${ty(y)}" width="${w.toFixed(1)}" height="${hh.toFixed(1)}" rx="${n.hasClass('note') ? 0 : 6}" fill="${esc(fill)}" stroke="${esc(d.color)}" stroke-width="${n.hasClass('note') ? 1 : 2}"${d.missing ? ' stroke-dasharray="5,4"' : ''}/>`);
      const lines = String(d.label).split('\n');
      lines.forEach((l, i) => out.push(`<text x="${tx(p.x)}" y="${ty(p.y + (i - (lines.length - 1) / 2) * 16 + 4)}" font-size="13" text-anchor="middle" fill="#222">${esc(l)}</text>`));
    });
    out.push('</svg>');
    return out.join('\n');
  }

  // ----------------------------------------------------------------- teclado

  document.addEventListener('keydown', (e) => {
    if (!g || !cy) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
    if (typing) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); }
    else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); doRedo(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelected(); }
    else if (e.key.toLowerCase() === 'u' && !mod) toggleLink();
    else if (e.key === 'Escape' && linkMode) toggleLink(false);
  });

  // ------------------------------------------------------------- arranque

  async function start(args) {
    if (!(await loadAll())) return;
    const want = (args && args.guid) || st.graph;
    if (want && graphs.some((x) => x.guid === want)) await openGraph(want);
    else { g = null; draw(); }
  }

  Q.onArgs((a) => start(a));
  Q.onContext(() => start(null));
  // Si algo cambió fuera del mapa (códigos renombrados o borrados, memos nuevos),
  // se actualizan la paleta y los nombres sin perder lo que se está editando.
  Q.onRevision(async (method) => {
    if (!method || /^graph\./.test(method)) return;
    if (!g) { await start(null); return; }
    if (!(await loadAll())) return;
    syncLabels(); render(); drawPalette();
  });
  start(Q.args);
})();
