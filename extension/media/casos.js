// Casos y variables (U3): tabla editable de casos con sus atributos, fuentes
// de cada caso y alta, cambio y baja de variables.
(function () {
  'use strict';
  const { rpc, host, h, clear, add, put, button, errorBox, guard, select, toast, modal, rFn } = window.QDA;
  const app = document.getElementById('app');
  let cases = []; let vars = []; let sources = [];
  let filtro = '';
  const TYPES = [['Text', 'Texto'], ['Integer', 'Número entero'], ['Float', 'Número decimal'], ['Boolean', 'Sí / No'], ['Date', 'Fecha'], ['DateTime', 'Fecha y hora']];
  const typeLabel = (t) => (TYPES.find((x) => x[0] === t) || [t, t])[1];

  async function load() {
    const r = await Promise.all([rpc('case.list'), rpc('variable.list'), rpc('source.list')]).catch((e) => e);
    if (r instanceof Error) { put(app, h('h1', 'Casos y variables'), errorBox(r)); return; }
    [{ cases }, { variables: vars }, { sources }] = r;
    draw();
  }

  function draw() {
    // Conservar el foco al redibujar tras guardar una celda (Tab entre celdas).
    const focusKey = document.activeElement && document.activeElement.getAttribute('data-k');
    drawTable();
    if (focusKey) { const el = document.querySelector(`[data-k="${focusKey}"]`); if (el) el.focus(); }
  }

  function drawTable() {
    const srcName = new Map(sources.map((s) => [s.guid, s.name]));
    const visible = cases.filter((c) => !filtro || c.name.toLowerCase().includes(filtro) || (c.description || '').toLowerCase().includes(filtro));
    const sinCaso = sources.filter((s) => !(s.case_guids || []).length);
    put(app, 
      h('h1', 'Casos y variables'),
      h('p.tenue', 'Un caso es una persona, grupo, institución o lugar. Sus variables (edad, comuna, rol…) permiten comparar lo codificado entre grupos. Haz clic en una celda para editarla; los cambios se guardan al salir de ella.'),
      h('div.fila',
        button('+ Caso', newCase), button('+ Variable', () => editVar()),
        button('Importar desde planilla…', () => host('importFiles', { tables: true }), 'secundario'),
        h('input', { type: 'search', placeholder: 'Filtrar casos…', value: filtro, oninput: (e) => { filtro = e.target.value.toLowerCase(); draw(); } }),
        h('span.derecha', window.QDA.rButton(() => 'casos <- ' + rFn('qda_cases', {}, true) + '\nvariables <- ' + rFn('qda_variables', {}, true)))),
      cases.length ? h('div.tabla-envoltura', h('table.tabla',
        h('thead', h('tr',
          h('th', 'Caso'), h('th', 'Descripción'), h('th', 'Fuentes'),
          vars.map((v) => h('th', { title: v.description || '' }, v.name, h('span.tenue', ' · ' + typeLabel(v.type)), ' ',
            button('✎', () => editVar(v), 'enlace', { title: 'Cambiar o borrar la variable' }))),
          h('th', ''))),
        h('tbody', visible.map((c) => h('tr',
          h('td', editable(c.name, (v) => v.trim() && save(c, { name: v.trim() }), 'n:' + c.guid)),
          h('td', editable(c.description || '', (v) => save(c, { description: v || null }), 'd:' + c.guid)),
          h('td', c.source_guids.map((g) => h('span.chip', srcName.get(g) || '?')), c.n_selections ? h('span.chip', `${c.n_selections} tramos`) : null,
            button('Asignar…', () => assign(c), 'enlace')),
          vars.map((v) => h('td', valueEditor(c, v))),
          h('td', h('div.fila',
            button('Memo', () => host('openPanel', { kind: 'memo', args: { targets: [{ type: 'case', guid: c.guid }], label: c.name } }), 'secundario chico'),
            button('Borrar', () => del(c), 'secundario chico')))))))) : h('div.vacio', 'Aún no hay casos. Crea uno con «+ Caso» o importa una planilla.'),
      sinCaso.length && cases.length ? h('p.nota', `${sinCaso.length} fuente(s) sin caso: ${sinCaso.slice(0, 8).map((s) => s.name).join(', ')}${sinCaso.length > 8 ? '…' : ''}.`) : null,
    );
  }

  function editable(value, onsave, key) {
    return h('input', { value, 'data-k': key, onchange: (e) => guard(() => onsave(e.target.value)) });
  }

  function valueEditor(c, v) {
    const cur = c.values[v.name];
    const set = (raw) => guard(async () => {
      let value = raw === '' ? null : raw;
      if (value !== null && (v.type === 'Integer' || v.type === 'Float')) value = Number(String(value).replace(',', '.'));
      if (v.type === 'Boolean' && value !== null) value = value === 'true';
      await rpc('variable.setValues', { values: [{ variable_guid: v.guid, target_type: 'case', target_guid: c.guid, value }] });
    });
    const key = 'v:' + c.guid + ':' + v.guid;
    if (v.type === 'Boolean') return select([['', ''], ['true', 'Sí'], ['false', 'No']], cur === undefined || cur === null ? '' : String(cur), set, { 'data-k': key });
    const attrs = { value: cur === undefined || cur === null ? '' : String(cur), onchange: (e) => set(e.target.value), 'data-k': key };
    if (v.type === 'Integer') Object.assign(attrs, { type: 'number', step: 1 });
    if (v.type === 'Float') Object.assign(attrs, { type: 'number', step: 'any' });
    if (v.type === 'Date') attrs.type = 'date';
    if (v.type === 'DateTime') attrs.type = 'datetime-local';
    if (v.type === 'Text' && v.levels && v.levels.length) {
      const id = 'niveles-' + v.guid;
      return h('span', h('input', { ...attrs, list: id }), h('datalist', { id }, v.levels.map((l) => h('option', { value: l }))));
    }
    return h('input', attrs);
  }

  async function save(c, fields) {
    await rpc('case.save', { guid: c.guid, name: fields.name ?? c.name, description: fields.description !== undefined ? fields.description : c.description });
  }

  async function newCase() {
    const name = await host('prompt', { prompt: 'Nombre del caso (por ejemplo P01 o «Liceo Norte»)' });
    if (!name) return;
    await guard(() => rpc('case.save', { name }));
  }

  function editVar(v) {
    const name = h('input', { value: v ? v.name : '', placeholder: 'Edad, comuna, rol…' });
    const type = select(TYPES, v ? v.type : 'Text', () => {});
    const desc = h('input', { value: v && v.description ? v.description : '', placeholder: 'Opcional' });
    const err = h('div');
    const actions = [[v ? 'Guardar' : 'Crear', async () => {
      if (!name.value.trim()) { err.textContent = 'Falta el nombre.'; return false; }
      const p = { name: name.value.trim(), type: type.value, description: desc.value || null };
      if (v) p.guid = v.guid;
      const ok = await rpc('variable.save', p).then(() => true, (e) => { put(err, errorBox(e)); return false; });
      return ok;
    }]];
    if (v) actions.push(['Borrar variable', async () => {
      if (!(await host('confirm', { message: `¿Borrar la variable «${v.name}» y todos sus valores?`, ok: 'Borrar' }))) return false;
      return rpc('variable.delete', { guid: v.guid }).then(() => true, (e) => { put(err, errorBox(e)); return false; });
    }, 'secundario']);
    modal(v ? 'Variable ' + v.name : 'Variable nueva', [
      h('div.fila', h('label', 'Nombre ', name)), h('div.fila', h('label', 'Tipo ', type)), h('div.fila', h('label', 'Descripción ', desc)),
      v ? h('p.nota', 'Si cambias el tipo, los valores se convierten; si alguno no se puede convertir, el cambio se rechaza.') : null, err,
    ], actions);
  }

  function assign(c) {
    const checks = sources.map((s) => h('label', h('input', { type: 'checkbox', value: s.guid, checked: c.source_guids.includes(s.guid) }), s.name));
    modal('Fuentes del caso ' + c.name, [h('p.nota', 'Marca las fuentes que pertenecen a este caso. Una fuente puede estar en varios casos.'), h('div.lista-codigos', checks)], [['Guardar', async () => {
      const want = new Set(checks.map((l) => l.firstChild).filter((i) => i.checked).map((i) => i.value));
      const add = [...want].filter((g) => !c.source_guids.includes(g)).map((guid) => ({ type: 'source', guid }));
      const remove = c.source_guids.filter((g) => !want.has(g)).map((guid) => ({ type: 'source', guid }));
      if (add.length || remove.length) await guard(() => rpc('case.assign', { case_guid: c.guid, add, remove }));
    }]]);
  }

  async function del(c) {
    if (!(await host('confirm', { message: `¿Borrar el caso «${c.name}»? Sus fuentes y codificaciones no se tocan.`, ok: 'Borrar' }))) return;
    await guard(() => rpc('case.delete', { guid: c.guid }));
    toast('Caso borrado.');
  }

  window.QDA.onRevision(load);
  load();
})();
