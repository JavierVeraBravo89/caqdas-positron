// Vistas de análisis (A1-A6, U6): frecuencias, coocurrencias, matriz, red de
// códigos y palabras. Gráficos con Vega-Lite y Cytoscape.js incluidos en la
// extensión (sin conexión). Cada vista exporta su tabla (CSV, Excel), su
// gráfico (PNG, SVG) y muestra la llamada de R que la reproduce.
/* global vegaEmbed, cytoscape */
(function () {
  'use strict';
  const Q = window.QDA;
  const { rpc, host, h, clear, add, put, button, errorBox, guard, toast, select, flattenCodes, fmtNum, openPassage } = Q;
  const app = document.getElementById('app');
  const st = Q.state({
    tab: 'frecuencias', filter: {}, groupBy: 'none', groupVar: '', measure: 'n_codings',
    coMode: 'overlap', coDistance: 100, coMetric: 'n',
    mxColumns: 'source', mxVar: '', mxValue: 'n_codings',
    netHier: true, netCo: true, netRel: true, netMin: 1, netMode: 'overlap', netLayout: 'cose',
    wScope: 'sources', wStop: 'es', wExtra: '', wMin: 3, wTop: 100,
  });
  let flat = []; let sources = []; let cases = []; let vars = [];
  let last = null; // { method, params, result }
  let chartView = null; let cy = null;

  if (Q.args && Q.args.tab) st.tab = Q.args.tab;
  Q.onArgs((a) => { if (a && a.tab) { st.tab = a.tab; draw(); } });

  const TABS = [['frecuencias', 'Frecuencias'], ['coocurrencias', 'Coocurrencias'], ['matriz', 'Matriz'], ['red', 'Red de códigos'], ['palabras', 'Palabras']];

  async function load() {
    const r = await Promise.all([rpc('code.list'), rpc('source.list'), rpc('case.list').catch(() => ({ cases: [] })), rpc('variable.list').catch(() => ({ variables: [] }))]).catch((e) => e);
    if (r instanceof Error) { put(app, errorBox(r)); return; }
    flat = flattenCodes(r[0].codes); sources = r[1].sources; cases = r[2].cases; vars = r[3].variables;
    draw();
  }

  // --------------------------------------------------------------- marco

  function draw() {
    if (cy) { cy.destroy(); cy = null; }
    if (chartView) { chartView.finalize(); chartView = null; }
    const body = h('div');
    put(app, 
      h('div.pestañas', TABS.map(([k, label]) => button(label, () => { st.tab = k; draw(); }, st.tab === k ? 'activa' : ''))),
      filterBar(),
      body);
    ({ frecuencias, coocurrencias, matriz, red, palabras })[st.tab](body);
  }

  function activeFilters() {
    const f = st.filter; let n = 0;
    if (f.code_guids && f.code_guids.length) n++;
    if (f.source_guids && f.source_guids.length) n++;
    if (f.case_guids && f.case_guids.length) n++;
    if (f.variable) n++;
    return n;
  }

  function setFilter(k, v) {
    const f = { ...st.filter };
    if (v === undefined || (Array.isArray(v) && !v.length)) delete f[k]; else f[k] = v;
    st.filter = f;
    draw();
  }

  function filterBar() {
    const f = st.filter;
    const n = activeFilters();
    const varSel = f.variable ? vars.find((v) => v.guid === f.variable.variable_guid) : null;
    return h('details.tarjeta', { open: n > 0 },
      h('summary', n ? `Filtros (${n} activos)` : 'Filtros: todo el proyecto'),
      h('div.fila',
        button(f.code_guids ? `Códigos: ${f.code_guids.length}` : 'Elegir códigos…', pickCodes, 'secundario chico'),
        h('label', 'Fuente ', select([['', 'Todas'], ...sources.map((s) => [s.guid, s.name])], (f.source_guids || [])[0] || '', (v) => setFilter('source_guids', v ? [v] : undefined))),
        cases.length ? h('label', 'Caso ', select([['', 'Todos'], ...cases.map((c) => [c.guid, c.name])], (f.case_guids || [])[0] || '', (v) => setFilter('case_guids', v ? [v] : undefined))) : null,
        vars.length ? h('label', 'Variable ', select([['', '—'], ...vars.map((v) => [v.guid, v.name])], varSel ? varSel.guid : '', (g) => setFilter('variable', g ? { variable_guid: g, values: [] } : undefined))) : null,
        varSel ? h('label', '= ', varSel.levels && varSel.levels.length
          ? select([['', 'elige…'], ...varSel.levels.map((l) => [l, l])], (f.variable.values[0] ?? ''), (v) => setFilter('variable', { variable_guid: varSel.guid, values: v === '' ? [] : [typed(varSel, v)] }))
          : h('input', { value: f.variable.values[0] ?? '', placeholder: 'valor', onchange: (e) => setFilter('variable', { variable_guid: varSel.guid, values: e.target.value === '' ? [] : [typed(varSel, e.target.value)] }) })) : null,
        n ? button('Quitar filtros', () => { st.filter = {}; draw(); }, 'enlace') : null));
  }

  const typed = (v, x) => (v.type === 'Integer' || v.type === 'Float' ? Number(x) : v.type === 'Boolean' ? x === 'true' : x);

  /** El filtro tal como lo pide el contrato (sin una variable a medio elegir). */
  function filterParam() {
    const f = { ...st.filter };
    if (f.variable && !f.variable.values.length) delete f.variable;
    return Object.keys(f).length ? f : undefined;
  }

  function pickCodes() {
    const sel = new Set(st.filter.code_guids || []);
    const list = h('div.lista-codigos', flat.map((c) => h('label', { style: { paddingLeft: c.depth * 14 + 'px' } },
      h('input', { type: 'checkbox', checked: sel.has(c.guid), onchange: (e) => (e.target.checked ? sel.add(c.guid) : sel.delete(c.guid)) }),
      h('span.punto', { style: { background: c.color || '#888' } }), c.name)));
    Q.modal('Códigos del análisis', [h('p.nota', 'Al elegir un código entran también sus subcódigos.'), list], [
      ['Aplicar', () => setFilter('code_guids', [...sel])], ['Todos', () => setFilter('code_guids', undefined), 'secundario']]);
  }

  /** Barra de acciones de cada vista: exportar tabla, gráfico y ver el código R. */
  function actions(opts) {
    return h('div.fila',
      opts.table !== false ? [button('Tabla a Excel', () => exportTable('xlsx'), 'secundario chico'), button('Tabla a CSV', () => exportTable('csv'), 'secundario chico')] : null,
      button('Gráfico PNG', () => exportChart('png'), 'secundario chico'),
      button('Gráfico SVG', () => exportChart('svg'), 'secundario chico'),
      h('span.derecha', Q.rButton(() => last && last.result && (last.result.r_call || null),
        last && last.result && !last.result.r_call ? 'Este núcleo no devolvió la llamada de R.' : undefined)));
  }

  async function run(method, params, where) {
    const clean = JSON.parse(JSON.stringify(params));
    const r = await rpc(method, clean).catch((e) => e);
    if (r instanceof Error) { put(where, errorBox(r)); last = null; return null; }
    last = { method, params: clean, result: r };
    return r;
  }

  async function exportTable(format) {
    if (!last) return;
    if (last.method === 'analysis.network') { toast('La red se exporta como imagen; su tabla está en Coocurrencias.'); return; }
    const name = { 'analysis.frequencies': 'frecuencias', 'analysis.cooccurrence': 'coocurrencias', 'analysis.matrix': 'matriz', 'analysis.words': 'palabras' }[last.method] || 'tabla';
    const path = await host('saveFile', { defaultName: `${name}.${format}`, filters: format === 'xlsx' ? { Excel: ['xlsx'] } : { CSV: ['csv'] } });
    if (!path) return;
    await guard(async () => { await rpc('analysis.export', { method: last.method, params: last.params, path, format }); toast('Tabla guardada en ' + path); });
  }

  async function exportChart(format) {
    let data;
    if (cy) data = format === 'png' ? cy.png({ full: true, scale: 2, bg: cssVar('--vscode-editor-background') || '#ffffff' }) : networkSvg();
    else if (chartView) data = format === 'png' ? await chartView.toImageURL('png', 2) : await chartView.toSVG();
    else { toast('Esta vista no tiene gráfico.'); return; }
    await guard(() => host('saveImage', { data, format, defaultName: `${st.tab}.${format}` }));
  }

  // --------------------------------------------------------------- vega

  const cssVar = (n) => getComputedStyle(document.body).getPropertyValue(n).trim();
  function vegaConfig() {
    const fg = cssVar('--vscode-foreground') || '#333';
    const grid = cssVar('--vscode-panel-border') || '#ccc';
    const font = cssVar('--vscode-font-family') || 'sans-serif';
    return {
      background: 'transparent', font,
      axis: { labelColor: fg, titleColor: fg, gridColor: grid, domainColor: grid, tickColor: grid, labelFontSize: 12, titleFontSize: 12, labelLimit: 260 },
      legend: { labelColor: fg, titleColor: fg, labelFontSize: 12 },
      title: { color: fg }, view: { stroke: null },
      text: { color: fg },
    };
  }

  async function chart(el, spec) {
    if (chartView) { chartView.finalize(); chartView = null; }
    const full = { $schema: 'https://vega.github.io/schema/vega-lite/v6.json', config: vegaConfig(), ...spec };
    const r = await vegaEmbed(el, full, { actions: false, renderer: 'svg', tooltip: true });
    chartView = r.view;
    return r.view;
  }

  const codeColor = (g) => (flat.find((c) => c.guid === g) || {}).color || '#888888';
  const codePath = (g) => (flat.find((c) => c.guid === g) || {}).path || g;
  const treeOrder = (paths) => flat.map((c) => c.path).filter((p) => paths.includes(p));

  // ---------------------------------------------------------- frecuencias

  async function frecuencias(body) {
    const MEAS = [['n_codings', 'Codificaciones'], ['n_sources', 'Fuentes'], ['n_cases', 'Casos'], ['n_codepoints', 'Caracteres codificados']];
    const GB = [['none', 'Sin agrupar'], ['source', 'Por fuente'], ['case', 'Por caso'], ['user', 'Por codificador'], ['variable', 'Por variable']];
    const out = h('div');
    add(body, h('div.fila',
      h('label', 'Medir ', select(MEAS, st.measure, (v) => { st.measure = v; draw(); })),
      h('label', select(GB, st.groupBy, (v) => { st.groupBy = v; draw(); })),
      st.groupBy === 'variable' ? select([['', 'elige variable…'], ...vars.map((v) => [v.guid, v.name])], st.groupVar, (v) => { st.groupVar = v; draw(); }) : null), out);
    if (st.groupBy === 'variable' && !st.groupVar) { add(out, h('div.vacio', 'Elige la variable para agrupar.')); return; }
    const params = { filter: filterParam(), group_by: st.groupBy };
    if (st.groupBy === 'variable') params.variable_guid = st.groupVar;
    const r = await run('analysis.frequencies', params, out);
    if (!r) return;
    const label = MEAS.find((m) => m[0] === st.measure)[1];
    const rows = r.rows.filter((x) => st.groupBy === 'none' || x[st.measure] > 0);
    const el = h('div.grafico');
    put(out, actions({}), el);
    if (!rows.length) { add(el, h('div.vacio', 'No hay codificaciones con estos filtros.')); return; }
    const paths = [...new Set(rows.map((x) => x.code_path))];
    const grouped = st.groupBy !== 'none';
    await chart(el, {
      width: 'container', height: { step: grouped ? 22 : 20 },
      data: { values: rows },
      mark: { type: 'bar', tooltip: true, cornerRadiusEnd: 2 },
      encoding: {
        y: { field: 'code_path', type: 'nominal', sort: treeOrder(paths), title: null },
        x: { field: st.measure, type: 'quantitative', title: label, stack: grouped ? 'zero' : null, axis: { tickMinStep: 1, format: 'd' } },
        color: grouped
          ? { field: 'group_label', type: 'nominal', title: GB.find((g) => g[0] === st.groupBy)[1].replace('Por ', '') }
          : { field: 'code_path', type: 'nominal', legend: null, scale: { domain: paths, range: paths.map((p) => codeColor(rows.find((x) => x.code_path === p).code_guid)) } },
        tooltip: [{ field: 'code_path', title: 'Código' }, ...(grouped ? [{ field: 'group_label', title: 'Grupo' }] : []), { field: 'n_codings', title: 'Codificaciones' }, { field: 'n_sources', title: 'Fuentes' }, { field: 'n_cases', title: 'Casos' }],
      },
    });
    chartView.addEventListener('click', (_, item) => { if (item && item.datum && item.datum.code_guid) showSegments(out, [item.datum.code_guid], item.datum, st.groupBy); });
    add(out, Q.table(rows, [
      { key: 'code_path', label: 'Código' }, ...(grouped ? [{ key: 'group_label', label: 'Grupo' }] : []),
      { key: 'n_codings', label: 'Codificaciones', num: true }, { key: 'n_sources', label: 'Fuentes', num: true },
      { key: 'n_cases', label: 'Casos', num: true }, { key: 'n_codepoints', label: 'Caracteres', num: true, fmt: (v) => fmtNum(v, 0) },
    ], { onRow: (row) => showSegments(out, [row.code_guid], row, st.groupBy) }), h('div#pasajes'));
  }

  /** Pasajes de uno o dos códigos, opcionalmente restringidos a un grupo o a pares de tramos. */
  async function showSegments(container, codeGuids, group, groupBy, pairs) {
    let box = container.querySelector('#pasajes');
    if (!box) { box = h('div#pasajes'); container.append(box); }
    const r = await rpc('segments.query', { code_guids: codeGuids }).catch((e) => e);
    if (r instanceof Error) { put(box, errorBox(r)); return; }
    let segs = r.segments;
    const key = group && (group.group_key ?? group.column_key);
    if (groupBy && groupBy !== 'none' && key !== undefined && key !== null) segs = segs.filter((s) => inGroup(s, groupBy, key, group));
    if (pairs) { const sels = new Set(pairs.flat()); segs = segs.filter((s) => sels.has(s.selection_guid)); }
    const title = codeGuids.map(codePath).join(' + ') + (group && (group.group_label || group.column_label) ? ` · ${group.group_label || group.column_label}` : '');
    put(box, h('h3', `Pasajes: ${title}`, h('span.tenue', ` · ${segs.length}`)),
      segs.slice(0, 200).map((s) => h('div.segmento', { style: { borderLeftColor: codeColor(s.code_guid) } },
        h('div.meta', Q.chip(codeColor(s.code_guid), s.code_path), h('strong', s.source_name), button('Abrir en la fuente', () => openPassage(s), 'enlace')),
        h('div.texto', s.text))),
      segs.length > 200 ? h('p.nota', 'Se muestran los primeros 200; usa «Recuperar segmentos» para verlos todos.') : null,
      !segs.length ? h('div.vacio', 'Sin pasajes.') : null);
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function inGroup(s, by, key, group) {
    const caseGuids = s.case_guids || cases.filter((c) => c.source_guids.includes(s.source_guid)).map((c) => c.guid);
    switch (by) {
      case 'source': return s.source_guid === key;
      case 'case': return key === 'NA' ? !caseGuids.length : caseGuids.includes(key);
      case 'user': return s.coder === (group.group_label || group.column_label);
      case 'variable': {
        const v = vars.find((x) => x.guid === (st.tab === 'matriz' ? st.mxVar : st.groupVar));
        const vals = caseGuids.map((g) => (cases.find((c) => c.guid === g) || { values: {} }).values[v && v.name]).filter((x) => x !== undefined && x !== null).map(String);
        return key === 'NA' ? !vals.length : vals.includes(String(key));
      }
      default: return true;
    }
  }

  // -------------------------------------------------------- coocurrencias

  async function coocurrencias(body) {
    const MODES = [['overlap', 'Se superponen'], ['proximity', 'Están cerca'], ['same_source', 'En la misma fuente'], ['same_case', 'En el mismo caso']];
    const out = h('div');
    add(body, h('div.fila',
      h('label', 'Dos códigos coocurren si ', select(MODES, st.coMode, (v) => { st.coMode = v; draw(); })),
      st.coMode === 'proximity' ? h('label', 'a menos de ', h('input', { type: 'number', min: 0, value: st.coDistance, style: { width: '80px' }, onchange: (e) => { st.coDistance = Number(e.target.value) || 0; draw(); } }), ' caracteres') : null,
      h('label', 'Mostrar ', select([['n', 'número de coocurrencias'], ['jaccard', 'índice de Jaccard (0 a 1)']], st.coMetric, (v) => { st.coMetric = v; draw(); }))), out);
    const params = { filter: filterParam(), mode: st.coMode, include_pairs: true };
    if (st.coMode === 'proximity') params.distance = st.coDistance;
    const r = await run('analysis.cooccurrence', params, out);
    if (!r) return;
    const name = new Map(r.codes.map((c) => [c.code_guid, c.code_path]));
    const cells = r.cells.flatMap((c) => [
      { a: name.get(c.code_a), b: name.get(c.code_b), ga: c.code_a, gb: c.code_b, n: c.n, jaccard: c.jaccard, pairs: c.selection_pairs },
      { a: name.get(c.code_b), b: name.get(c.code_a), ga: c.code_b, gb: c.code_a, n: c.n, jaccard: c.jaccard, pairs: (c.selection_pairs || []).map(([x, y]) => [y, x]) },
    ]);
    const el = h('div.grafico');
    put(out, actions({}), h('p.nota', 'Haz clic en una celda para leer los pasajes donde coinciden los dos códigos.'), el);
    if (!cells.length) { add(el, h('div.vacio', 'No hay coocurrencias con estos filtros.')); return; }
    const order = r.codes.map((c) => c.code_path);
    await chart(el, {
      width: { step: 34 }, height: { step: 24 },
      data: { values: cells },
      encoding: {
        x: { field: 'b', type: 'nominal', sort: order, title: null, axis: { labelAngle: -40 } },
        y: { field: 'a', type: 'nominal', sort: order, title: null },
      },
      layer: [
        { mark: { type: 'rect', tooltip: true }, encoding: { color: { field: st.coMetric, type: 'quantitative', title: st.coMetric === 'n' ? 'Coocurrencias' : 'Jaccard', scale: { scheme: 'blues' } }, tooltip: [{ field: 'a', title: 'Código' }, { field: 'b', title: 'Con' }, { field: 'n', title: 'Coocurrencias' }, { field: 'jaccard', title: 'Jaccard', format: '.2f' }] } },
        { mark: { type: 'text', fontSize: 11 }, encoding: { text: { field: st.coMetric, type: 'quantitative', format: st.coMetric === 'n' ? 'd' : '.2f' }, color: { condition: { test: `datum.${st.coMetric} > ${st.coMetric === 'n' ? Math.max(...cells.map((c) => c.n)) / 2 : 0.5}`, value: 'white' }, value: 'black' } } },
      ],
    });
    chartView.addEventListener('click', (_, item) => {
      const d = item && item.datum; if (!d || !d.ga) return;
      showSegments(out, [d.ga, d.gb], { group_label: null }, 'none', st.coMode === 'overlap' || st.coMode === 'proximity' ? d.pairs : null);
    });
    add(out, Q.table(r.cells.map((c) => ({ ...c, a: name.get(c.code_a), b: name.get(c.code_b) })), [
      { key: 'a', label: 'Código' }, { key: 'b', label: 'Con' }, { key: 'n', label: 'Coocurrencias', num: true }, { key: 'jaccard', label: 'Jaccard', num: true, fmt: (v) => fmtNum(v, 2) },
    ], { sortKey: 'n', onRow: (row) => showSegments(out, [row.code_a, row.code_b], null, 'none', st.coMode === 'overlap' || st.coMode === 'proximity' ? row.selection_pairs : null) }), h('div#pasajes'));
  }

  // ---------------------------------------------------------------- matriz

  async function matriz(body) {
    const COLS = [['source', 'Fuente'], ['case', 'Caso'], ['variable', 'Valor de una variable'], ['user', 'Codificador']];
    const VALS = [['n_codings', 'Codificaciones'], ['n_units', 'Tramos'], ['pct_row', '% de la fila'], ['pct_col', '% de la columna']];
    const out = h('div');
    add(body, h('div.fila',
      h('label', 'Columnas: ', select(COLS, st.mxColumns, (v) => { st.mxColumns = v; draw(); })),
      st.mxColumns === 'variable' ? select([['', 'elige variable…'], ...vars.map((v) => [v.guid, v.name])], st.mxVar, (v) => { st.mxVar = v; draw(); }) : null,
      h('label', 'Mostrar ', select(VALS, st.mxValue, (v) => { st.mxValue = v; draw(); }))), out);
    if (st.mxColumns === 'variable' && !st.mxVar) { add(out, h('div.vacio', 'Elige la variable.')); return; }
    const params = { filter: filterParam(), columns: st.mxColumns };
    if (st.mxColumns === 'variable') params.variable_guid = st.mxVar;
    const r = await run('analysis.matrix', params, out);
    if (!r) return;
    const col = new Map(r.columns.map((c) => [c.key, c.label]));
    const row = new Map(r.rows.map((c) => [c.code_guid, c.code_path]));
    const cells = r.cells.map((c) => ({ ...c, code_path: row.get(c.code_guid), column_label: col.get(c.column_key) }));
    const pct = st.mxValue.startsWith('pct');
    const el = h('div.grafico');
    put(out, actions({}), h('p.nota', 'Haz clic en una celda para leer sus pasajes.'), el);
    if (!r.rows.length || !r.columns.length) { add(el, h('div.vacio', 'La matriz está vacía con estos filtros.')); return; }
    const max = Math.max(1, ...cells.map((c) => c[st.mxValue]));
    await chart(el, {
      width: { step: Math.max(40, Math.min(90, 900 / r.columns.length)) }, height: { step: 24 },
      data: { values: cells },
      encoding: {
        x: { field: 'column_label', type: 'nominal', sort: r.columns.map((c) => c.label), title: null, axis: { labelAngle: -35, orient: 'top' } },
        y: { field: 'code_path', type: 'nominal', sort: r.rows.map((c) => c.code_path), title: null },
      },
      layer: [
        { mark: { type: 'rect', tooltip: true }, encoding: { color: { field: st.mxValue, type: 'quantitative', title: VALS.find((v) => v[0] === st.mxValue)[1], scale: { scheme: 'greens' } }, tooltip: [{ field: 'code_path', title: 'Código' }, { field: 'column_label', title: 'Columna' }, { field: 'n_codings', title: 'Codificaciones' }, { field: 'pct_row', title: '% fila' }, { field: 'pct_col', title: '% columna' }] } },
        { mark: { type: 'text', fontSize: 11 }, encoding: { text: { condition: { test: `datum.${st.mxValue} > 0`, field: st.mxValue, type: 'quantitative', format: pct ? '.0f' : 'd' }, value: '' }, color: { condition: { test: `datum.${st.mxValue} > ${max / 2}`, value: 'white' }, value: 'black' } } },
      ],
    });
    chartView.addEventListener('click', (_, item) => { const d = item && item.datum; if (d && d.code_guid) showSegments(out, [d.code_guid], d, st.mxColumns); });
    // Tabla cruzada.
    const get = new Map(cells.map((c) => [c.code_guid + '|' + c.column_key, c]));
    add(out, h('h3', 'Tabla'), h('div.tabla-envoltura', h('table.tabla',
      h('thead', h('tr', h('th', 'Código'), r.columns.map((c) => h('th.num', c.label)))),
      h('tbody', r.rows.map((rw) => h('tr', h('td', rw.code_path), r.columns.map((c) => {
        const x = get.get(rw.code_guid + '|' + c.key);
        return h('td.num', { class: 'clic', onclick: () => showSegments(out, [rw.code_guid], { ...x, column_label: c.label }, st.mxColumns) }, x ? fmtNum(x[st.mxValue], pct ? 1 : 0) : '');
      })))))), h('div#pasajes'));
  }

  // ------------------------------------------------------------------- red

  async function red(body) {
    const out = h('div');
    const LAYOUTS = [['cose', 'Automático (fuerzas)'], ['breadthfirst', 'Árbol'], ['circle', 'Círculo'], ['concentric', 'Concéntrico'], ['grid', 'Cuadrícula']];
    const slider = h('input', { type: 'range', min: 1, max: 20, value: st.netMin, oninput: (e) => { st.netMin = Number(e.target.value); lbl.textContent = st.netMin; refetch(); } });
    const lbl = h('strong', String(st.netMin));
    add(body, h('div.fila',
      h('label', h('input', { type: 'checkbox', checked: st.netHier, onchange: (e) => { st.netHier = e.target.checked; draw(); } }), 'Jerarquía'),
      h('label', h('input', { type: 'checkbox', checked: st.netCo, onchange: (e) => { st.netCo = e.target.checked; draw(); } }), 'Coocurrencias'),
      h('label', { title: 'Relaciones con nombre entre códigos («causa», «es parte de»…), creadas en los mapas conceptuales' },
        h('input', { type: 'checkbox', checked: st.netRel, onchange: (e) => { st.netRel = e.target.checked; draw(); } }), 'Relaciones'),
      h('label', 'peso mínimo ', slider, lbl),
      h('label', 'Disposición ', select(LAYOUTS, st.netLayout, (v) => { st.netLayout = v; layout(); }))), out);
    const refetch = Q.debounce(() => fetchNet(out, slider), 200);
    await fetchNet(out, slider);
  }

  async function fetchNet(out, slider) {
    const include = [st.netHier && 'hierarchy', st.netCo && 'cooccurrence', st.netRel && 'relation'].filter(Boolean);
    const r = await run('analysis.network', { filter: filterParam(), include, min_weight: st.netMin, mode: st.netMode }, out);
    if (!r) return;
    const maxW = Math.max(1, ...r.edges.filter((e) => e.kind === 'cooccurrence').map((e) => e.weight));
    if (slider && Number(slider.max) < maxW) slider.max = String(maxW);
    if (!cy) {
      put(out, actions({ table: false }),
        h('div.fila', button('Llevar esta red a un mapa conceptual', () => networkToMap(), 'chico', { title: 'Crea un mapa editable con estos códigos en las posiciones actuales' })),
        h('p.nota', 'Arrastra los nodos para ordenarlos. El tamaño es el número de codificaciones; el grosor de la línea, las coocurrencias; las flechas verdes son relaciones con nombre. Clic en un código o en una línea para leer los pasajes.'), h('div#red'), h('div#pasajes'));
    }
    const nmax = Math.max(1, ...r.nodes.map((n) => n.n_codings));
    const fg = cssVar('--vscode-foreground') || '#333';
    const elements = [
      ...r.nodes.map((n) => ({ data: { id: n.id, label: n.label, color: n.color || '#888888', n: n.n_codings, guid: n.code_guid } })),
      ...r.edges.map((e, i) => ({ data: { id: 'e' + i, source: e.source, target: e.target, weight: e.weight, kind: e.kind, arrow: e.directed ? 'triangle' : 'none', label: e.kind === 'cooccurrence' ? String(e.weight) : (e.label || '') }, classes: e.kind })),
    ];
    const positions = cy ? Object.fromEntries(cy.nodes().map((n) => [n.id(), n.position()])) : null;
    if (cy) cy.destroy();
    cy = cytoscape({
      container: document.getElementById('red'),
      elements,
      wheelSensitivity: 0.3,
      style: [
        { selector: 'node', style: { 'background-color': 'data(color)', label: 'data(label)', color: fg, 'font-size': 14, 'text-valign': 'bottom', 'text-margin-y': 4, width: `mapData(n, 0, ${nmax}, 22, 70)`, height: `mapData(n, 0, ${nmax}, 22, 70)`, 'border-width': 1, 'border-color': fg, 'text-wrap': 'wrap', 'text-max-width': 120 } },
        { selector: 'edge', style: { width: 1, 'line-color': '#999', 'curve-style': 'bezier', opacity: 0.8 } },
        { selector: 'edge.hierarchy', style: { 'line-style': 'dashed', 'target-arrow-shape': 'triangle', 'target-arrow-color': '#999', width: 1.2 } },
        { selector: 'edge.cooccurrence', style: { width: `mapData(weight, 1, ${maxW}, 1.5, 9)`, 'line-color': '#4a90d9', label: 'data(label)', 'font-size': 10, color: fg, 'text-background-color': cssVar('--vscode-editor-background') || '#fff', 'text-background-opacity': 0.8 } },
        { selector: 'edge.relation', style: { width: 2, 'line-color': '#2e9e5b', 'target-arrow-color': '#2e9e5b', 'target-arrow-shape': 'data(arrow)', label: 'data(label)', 'font-size': 10, color: fg, 'text-rotation': 'autorotate', 'text-background-color': cssVar('--vscode-editor-background') || '#fff', 'text-background-opacity': 0.8 } },
        { selector: ':selected', style: { 'border-width': 3, 'border-color': '#e8a400', 'line-color': '#e8a400' } },
      ],
    });
    if (positions && Object.keys(positions).every((k) => cy.getElementById(k).length)) { cy.nodes().forEach((n) => { if (positions[n.id()]) n.position(positions[n.id()]); }); cy.fit(undefined, 30); } else layout();
    cy.on('tap', 'node', (e) => showSegments(out, [e.target.data('guid')], null, 'none'));
    cy.on('tap', 'edge.cooccurrence', async (e) => {
      const a = e.target.data('source'); const b = e.target.data('target');
      const co = await rpc('analysis.cooccurrence', { filter: { code_guids: [a, b], include_descendants: false }, mode: st.netMode, include_pairs: true }).catch(() => null);
      const cell = co && co.cells.find((c) => (c.code_a === a && c.code_b === b) || (c.code_a === b && c.code_b === a));
      showSegments(out, [a, b], null, 'none', cell ? cell.selection_pairs : null);
    });
  }

  function layout() {
    if (!cy) return;
    const opts = { name: st.netLayout, animate: false, padding: 30 };
    if (st.netLayout === 'cose') Object.assign(opts, { randomize: true, idealEdgeLength: () => 90, nodeRepulsion: () => 400000, nodeOverlap: 30, gravity: 0.3, componentSpacing: 90, numIter: 2500 });
    if (st.netLayout === 'breadthfirst') Object.assign(opts, { directed: true, spacingFactor: 1.1 });
    if (st.netLayout === 'concentric') Object.assign(opts, { concentric: (n) => n.data('n'), levelWidth: () => 2 });
    cy.layout(opts).run();
  }

  /** Crea un mapa conceptual con los códigos visibles, sus posiciones y las relaciones con nombre. */
  async function networkToMap() {
    if (!cy || !cy.nodes().length) { toast('La red está vacía.'); return; }
    const name = 'Mapa desde la red ' + new Date().toLocaleDateString('es');
    const ids = {};
    const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16)));
    const vertices = cy.nodes().map((n) => {
      ids[n.id()] = uuid();
      const p = n.position();
      return { guid: ids[n.id()], target_type: 'code', target_guid: n.data('guid'), label: n.data('label'), x: Math.round(p.x * 2.2), y: Math.round(p.y * 1.8), color: /^#[0-9a-f]{6}$/i.test(n.data('color')) ? n.data('color') : null, shape: 'rectangle' };
    });
    const rels = await rpc('relation.list', {}).then((r) => r.relations).catch(() => []);
    const edges = [];
    cy.edges('.relation, .hierarchy').forEach((e) => {
      const s = e.data('source'); const t = e.data('target');
      const r = e.hasClass('relation') ? rels.find((x) => x.from_code === s && x.to_code === t && x.type === e.data('label')) : null;
      edges.push({ guid: uuid(), from: ids[s], to: ids[t], label: r ? r.type : (e.hasClass('hierarchy') ? 'incluye' : null), directed: r ? r.directed : true, relation_guid: r ? r.guid : null });
    });
    const g = await guard(() => rpc('graph.save', { name, vertices, edges }));
    if (g) { toast('Mapa creado: ' + name); host('openPanel', { kind: 'maps', args: { guid: g.graph.guid } }); }
  }

  /** SVG de la red, dibujado a partir de las posiciones de Cytoscape. */
  function networkSvg() {
    const bb = cy.elements().boundingBox({ includeLabels: true });
    const pad = 20; const W = Math.ceil(bb.w + 2 * pad); const H = Math.ceil(bb.h + 2 * pad);
    const tx = (x) => (x - bb.x1 + pad).toFixed(1); const ty = (y) => (y - bb.y1 + pad).toFixed(1);
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="sans-serif">`,
      '<defs><marker id="f" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="#999"/></marker></defs>', '<rect width="100%" height="100%" fill="white"/>'];
    cy.edges().forEach((e) => {
      const s = e.sourceEndpoint(); const t = e.targetEndpoint();
      const hier = e.hasClass('hierarchy'); const rel = e.hasClass('relation');
      const arrow = hier || (rel && e.data('arrow') === 'triangle');
      parts.push(`<line x1="${tx(s.x)}" y1="${ty(s.y)}" x2="${tx(t.x)}" y2="${ty(t.y)}" stroke="${hier ? '#999' : rel ? '#2e9e5b' : '#4a90d9'}" stroke-width="${parseFloat(e.style('width')) || 1}"${hier ? ' stroke-dasharray="5,4"' : ''}${arrow ? ' marker-end="url(#f)"' : ''} opacity="0.85"/>`);
      if (!hier) { const m = e.midpoint(); parts.push(`<text x="${tx(m.x)}" y="${ty(m.y)}" font-size="10" text-anchor="middle" fill="#333">${esc(e.data('label'))}</text>`); }
    });
    cy.nodes().forEach((n) => {
      const p = n.position(); const r = n.width() / 2;
      parts.push(`<circle cx="${tx(p.x)}" cy="${ty(p.y)}" r="${r.toFixed(1)}" fill="${esc(n.data('color'))}" stroke="#333" stroke-width="1"/>`);
      parts.push(`<text x="${tx(p.x)}" y="${ty(p.y + r + 14)}" font-size="12" text-anchor="middle" fill="#222">${esc(n.data('label'))}</text>`);
    });
    parts.push('</svg>');
    return parts.join('\n');
  }

  // -------------------------------------------------------------- palabras

  async function palabras(body) {
    const out = h('div');
    const extra = h('textarea', { rows: 2, placeholder: 'Palabras que no quieres contar, separadas por coma (por ejemplo: entrevistadora, mmm, ya)', onchange: (e) => { st.wExtra = e.target.value; draw(); } });
    extra.value = st.wExtra;
    add(body, 
      h('div.fila',
        h('label', 'Contar en ', select([['sources', 'el texto completo de las fuentes'], ['codings', 'solo lo codificado']], st.wScope, (v) => { st.wScope = v; draw(); })),
        h('label', 'Palabras vacías ', select([['es', 'español'], ['en', 'inglés'], ['none', 'ninguna']], st.wStop, (v) => { st.wStop = v; draw(); })),
        h('label', 'largo mínimo ', h('input', { type: 'number', min: 1, value: st.wMin, style: { width: '60px' }, onchange: (e) => { st.wMin = Number(e.target.value) || 1; draw(); } })),
        h('label', 'mostrar ', select([[30, '30'], [100, '100'], [300, '300'], [0, 'todas']], st.wTop, (v) => { st.wTop = Number(v); draw(); }))),
      extra, out);
    const extraList = st.wExtra.split(/[,\n;]/).map((x) => x.trim()).filter(Boolean);
    const params = { filter: filterParam(), scope: st.wScope, stopwords: st.wStop, min_length: st.wMin, top: st.wTop };
    if (extraList.length) params.extra_stopwords = extraList;
    const r = await run('analysis.words', params, out);
    if (!r) return;
    const el = h('div.grafico', { style: { height: '420px' } });
    put(out, actions({}), h('p.nota', `${fmtNum(r.n_tokens, 0)} palabras contadas. Haz clic en una palabra para buscarla en las fuentes.`), el);
    if (!r.words.length) { add(el, h('div.vacio', 'No hay palabras con estos filtros.')); return; }
    await wordCloud(el, r.words.slice(0, 150));
    add(out, Q.table(r.words, [
      { key: 'word', label: 'Palabra' }, { key: 'n', label: 'Veces', num: true }, { key: 'n_sources', label: 'Fuentes', num: true },
    ], { sortKey: 'n', onRow: (w) => host('openPanel', { kind: 'retrieve', args: { tab: 'buscar', query: w.word } }) }));
  }

  async function wordCloud(el, words) {
    if (chartView) { chartView.finalize(); chartView = null; }
    const fg = cssVar('--vscode-foreground') || '#333';
    const width = Math.max(400, el.clientWidth || 700);
    const spec = {
      $schema: 'https://vega.github.io/schema/vega/v6.json',
      width, height: 400, padding: 4, background: 'transparent',
      data: [{ name: 'words', values: words }],
      scales: [{ name: 'color', type: 'ordinal', range: ['#1f77b4', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#17becf', fg] }],
      marks: [{
        type: 'text', from: { data: 'words' },
        encode: {
          enter: { text: { field: 'word' }, align: { value: 'center' }, baseline: { value: 'alphabetic' }, fill: { scale: 'color', field: 'word' }, tooltip: { signal: "datum.word + ': ' + datum.n" }, cursor: { value: 'pointer' } },
          update: { fillOpacity: { value: 1 } }, hover: { fillOpacity: { value: 0.6 } },
        },
        transform: [{ type: 'wordcloud', size: [width, 400], text: { field: 'word' }, rotate: { field: 'datum.angle' }, font: cssVar('--vscode-font-family') || 'sans-serif', fontSize: { field: 'datum.n' }, fontSizeRange: [12, 56], padding: 2 }],
      }],
    };
    const r = await vegaEmbed(el, spec, { actions: false, renderer: 'svg', mode: 'vega' });
    chartView = r.view;
    chartView.addEventListener('click', (_, item) => { if (item && item.datum && item.datum.word) host('openPanel', { kind: 'retrieve', args: { tab: 'buscar', query: item.datum.word } }); });
  }

  Q.onRevision(Q.debounce(load, 400));
  load();
})();
