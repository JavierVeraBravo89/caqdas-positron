// Asistente de planillas y encuestas (I4): cada fila es un caso; las columnas
// de texto abierto pasan a fuentes y las de atributos a variables.
(function () {
  'use strict';
  const { rpc, host, h, clear, add, put, button, errorBox, guard, select, toast } = window.QDA;
  const app = document.getElementById('app');
  const st = { path: window.QDA.args.path, sheet: undefined, roles: {}, types: {}, naming: 'per_cell', preview: null };
  const TYPES = [['Text', 'Texto'], ['Integer', 'Número entero'], ['Float', 'Número decimal'], ['Boolean', 'Sí / No'], ['Date', 'Fecha'], ['DateTime', 'Fecha y hora']];
  const ROLES = [['id', 'Identificador del caso'], ['text', 'Texto abierto → fuente'], ['var', 'Atributo → variable'], ['skip', 'No importar']];

  window.QDA.onArgs((a) => { st.path = a.path; st.sheet = undefined; st.roles = {}; st.types = {}; load(); });

  async function load() {
    put(app, h('h1', 'Importar planilla'), h('p.nota', 'Leyendo ' + st.path.split(/[\\/]/).pop() + '…'));
    const params = { path: st.path };
    if (st.sheet) params.sheet = st.sheet;
    const r = await rpc('table.preview', params).catch((e) => e);
    if (r instanceof Error) { put(app, h('h1', 'Importar planilla'), errorBox(r)); return; }
    st.preview = r.preview;
    st.sheet = r.preview.sheet;
    guessRoles();
    draw();
  }

  /** Propuesta inicial: la primera columna con valores únicos es el identificador; los textos largos son fuentes. */
  function guessRoles() {
    const pv = st.preview;
    const n = pv.n_rows;
    let id = Object.keys(st.roles).find((k) => st.roles[k] === 'id');
    for (const c of pv.columns) {
      if (st.roles[c.name]) continue;
      st.types[c.name] = c.inferred_type;
      const avg = c.examples.length ? c.examples.reduce((a, x) => a + x.length, 0) / c.examples.length : 0;
      if (!id && c.n_missing === 0 && c.n_distinct === n) { st.roles[c.name] = 'id'; id = c.name; }
      else if (c.inferred_type === 'Text' && (avg > 30 || (avg > 12 && c.n_distinct >= 0.8 * (n - c.n_missing)) || c.n_distinct > Math.max(10, n * 0.8))) st.roles[c.name] = 'text';
      else st.roles[c.name] = 'var';
    }
  }

  function setRole(name, role) {
    if (role === 'id') for (const k of Object.keys(st.roles)) if (st.roles[k] === 'id') st.roles[k] = 'var';
    st.roles[name] = role;
    draw();
  }

  function spec() {
    const cols = st.preview.columns.map((c) => c.name);
    return {
      path: st.path, sheet: st.sheet,
      id_column: cols.find((c) => st.roles[c] === 'id'),
      text_columns: cols.filter((c) => st.roles[c] === 'text'),
      variable_columns: cols.filter((c) => st.roles[c] === 'var').map((c) => ({ column: c, type: st.types[c] })),
      source_naming: st.naming,
    };
  }

  function draw() {
    const pv = st.preview;
    const sp = spec();
    put(app, 
      h('h1', 'Importar planilla: ' + st.path.split(/[\\/]/).pop()),
      h('p.tenue', `${pv.n_rows} filas. Cada fila será un caso, nombrado con la columna identificador. Indica qué hacer con cada columna.`),
      pv.sheets.length > 1 ? h('div.fila', h('label', 'Hoja: ', select(pv.sheets.map((s) => [s, s]), st.sheet, (v) => { st.sheet = v; st.roles = {}; load(); }))) : null,
      h('div.tabla-envoltura', h('table.tabla',
        h('thead', h('tr', h('th', 'Columna'), h('th', 'Qué es'), h('th', 'Tipo'), h('th', 'Ejemplos'), h('th.num', 'Vacías'))),
        h('tbody', pv.columns.map((c) => h('tr',
          h('td', h('strong', c.name)),
          h('td', select(ROLES, st.roles[c.name], (v) => setRole(c.name, v), { style: { minWidth: '200px' } })),
          h('td', st.roles[c.name] === 'var' ? select(TYPES, st.types[c.name], (v) => { st.types[c.name] = v; }, { style: { minWidth: '150px' } }) : h('span.tenue', '—')),
          h('td.tenue', c.examples.map((x) => (x.length > 60 ? x.slice(0, 60) + '…' : x)).join(' · ')),
          h('td.num', c.n_missing)))))),
      h('h2', 'Fuentes'),
      h('div.fila',
        h('label', h('input', { type: 'radio', name: 'n', checked: st.naming === 'per_cell', onchange: () => { st.naming = 'per_cell'; draw(); } }), 'Una fuente por respuesta (por ejemplo «P01 – opinión»)'),
        h('label', h('input', { type: 'radio', name: 'n', checked: st.naming === 'per_row', onchange: () => { st.naming = 'per_row'; draw(); } }), 'Una fuente por fila, con todas sus respuestas')),
      h('p.nota', resumen(sp)),
      h('details', h('summary', 'Ver las primeras filas'), h('div.tabla-envoltura', h('table.tabla',
        h('thead', h('tr', pv.columns.map((c) => h('th', c.name)))),
        h('tbody', pv.rows.map((r) => h('tr', r.map((v) => h('td', v === null ? '' : String(v).slice(0, 120))))))))),
      h('div#resultado'),
      h('div.fila', button('Importar', run, null, { disabled: !sp.id_column }), !sp.id_column ? h('span.nota', 'Elige una columna como identificador del caso.') : null),
    );
  }

  function resumen(sp) {
    const n = st.preview.n_rows;
    const fuentes = sp.source_naming === 'per_cell' ? n * sp.text_columns.length : (sp.text_columns.length ? n : 0);
    return `Se crearán o actualizarán hasta ${n} casos, unas ${fuentes} fuentes y ${sp.variable_columns.length} variables.`;
  }

  async function run() {
    const out = document.getElementById('resultado');
    await guard(async () => {
      const r = await rpc('table.import', { spec: spec() });
      const rep = r.report;
      put(out, h('div.aviso.ok',
        h('strong', 'Importación lista. '),
        `${rep.cases_created} casos nuevos, ${rep.cases_updated} actualizados, ${rep.sources.length} fuentes y ${rep.variables.length} variables.`,
        h('div.fila', button('Ver casos y variables', () => host('openPanel', { kind: 'cases' }), 'chico'))));
      if (rep.skipped_rows.length) {
        add(out, h('div.aviso.atencion', h('strong', `${rep.skipped_rows.length} filas no se importaron:`),
          h('ul', rep.skipped_rows.slice(0, 30).map((s) => h('li', `fila ${s.row}: ${s.reason}`)))));
      }
      toast('Planilla importada.');
    }, out);
  }

  load();
})();
