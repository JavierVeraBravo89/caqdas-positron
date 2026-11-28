// Memos (U4): lista y editor de memos vinculados al proyecto, a fuentes,
// códigos, tramos, codificaciones o casos.
(function () {
  'use strict';
  const { rpc, host, h, clear, add, put, button, errorBox, guard, toast, flattenCodes } = window.QDA;
  const app = document.getElementById('app');
  let notes = []; let names = new Map(); let spans = new Map();
  let current = null; // memo en edición: {guid?, title, text, targets}
  let dirty = false;
  let filtro = '';

  const TYPE_LABEL = { project: 'Proyecto', source: 'Fuente', selection: 'Tramo', code: 'Código', coding: 'Codificación', case: 'Caso', graph: 'Mapa' };

  function takeArgs(a) {
    if (!a) return;
    if (a.guid) current = { guid: a.guid };
    else if (a.targets) { current = { title: a.label ? `Sobre ${a.label}` : '', text: '', targets: a.targets }; dirty = false; }
  }
  window.QDA.onArgs((a) => { takeArgs(a); load(); });

  async function load() {
    const r = await Promise.all([rpc('note.list'), rpc('source.list'), rpc('code.list'), rpc('case.list').catch(() => ({ cases: [] })), host('context'),
      rpc('segments.query', {}).catch(() => ({ segments: [] })),
      rpc('graph.list').catch(() => ({ graphs: [] }))]).catch((e) => e);
    if (r instanceof Error) { put(app, h('h1', 'Memos'), errorBox(r)); return; }
    const [n, s, c, k, ctx, sg, gr] = r;
    notes = n.notes.sort((a, b) => b.modified_at.localeCompare(a.modified_at));
    names = new Map([
      ...s.sources.map((x) => [x.guid, x.name]),
      ...flattenCodes(c.codes).map((x) => [x.guid, x.path]),
      ...k.cases.map((x) => [x.guid, x.name]),
      [ctx.project.project_guid, ctx.project.name],
      ...gr.graphs.map((x) => [x.guid, x.name]),
    ]);
    // Tramos y codificaciones no tienen nombre: se muestran por su texto y su fuente.
    spans = new Map();
    for (const x of sg.segments) {
      const t = (x.text || '').replace(/\s+/g, ' ').trim();
      const short = t.length > 50 ? t.slice(0, 50) + '…' : t;
      const lab = `«${short}» (${x.source_name})`;
      spans.set(x.selection_guid, lab);
      spans.set(x.coding_guid, `${lab} con ${x.code_path}`);
    }
    if (current && current.guid && !current.text && current.text !== '') {
      const found = notes.find((x) => x.guid === current.guid);
      current = found ? { ...found } : null;
    }
    draw();
  }

  const label = (t) => `${TYPE_LABEL[t.type] || t.type}: ${spans.get(t.guid) || names.get(t.guid) || (t.type === 'selection' || t.type === 'coding' ? 'tramo sin codificar' : t.guid.slice(0, 8))}`;

  /** Vuelve a leer la lista de memos (la revisión puede llegar antes de que termine el guardado). */
  async function reloadNotes() {
    const n = await rpc('note.list').catch(() => null);
    if (n) notes = n.notes.sort((a, b) => b.modified_at.localeCompare(a.modified_at));
  }

  function draw() {
    const list = notes.filter((n) => !filtro || (n.title || '').toLowerCase().includes(filtro) || n.text.toLowerCase().includes(filtro));
    put(app, h('h1', 'Memos'), h('div.columnas',
      h('div',
        h('div.fila', button('+ Memo nuevo', async () => { if (await leave()) { current = { title: '', text: '', targets: [] }; dirty = false; draw(); } }),
          h('input', { type: 'search', placeholder: 'Buscar en memos…', value: filtro, oninput: (e) => { filtro = e.target.value.toLowerCase(); draw(); } })),
        list.length ? list.map((n) => h('div.tarjeta' + (current && current.guid === n.guid ? '.activa' : ''), {
          onclick: async () => { if (await leave()) { current = { ...n }; dirty = false; draw(); } }, style: { cursor: 'pointer' },
        }, h('strong', n.title || n.text.split('\n')[0].slice(0, 60) || '(sin título)'),
        h('div.nota', n.targets.map(label).join(' · ') || 'Sin vínculos'),
        h('div.nota', new Date(n.modified_at).toLocaleString('es')))) : h('div.vacio', 'Aún no hay memos.')),
      h('div', current ? editor() : h('div.vacio', 'Elige un memo o crea uno nuevo.'))));
  }

  /** Antes de cambiar de memo, guarda el que está en edición si tiene cambios. */
  async function leave() {
    if (!dirty || !current) return true;
    if (!current.text && !current.title) return true;
    const p = { title: current.title || null, text: current.text || '', targets: current.targets || [] };
    if (current.guid) p.guid = current.guid;
    const ok = await rpc('note.save', p).then(() => true, (e) => { toast(e.message, 'error'); return false; });
    if (ok) { toast('Guardé el memo anterior.'); dirty = false; await reloadNotes(); }
    return ok;
  }

  function editor() {
    const title = h('input', { value: current.title || '', placeholder: 'Título', style: { width: '100%', fontSize: '1.1em' }, oninput: (e) => { current.title = e.target.value; dirty = true; } });
    const text = h('textarea', { rows: 16, placeholder: 'Escribe aquí tus ideas, dudas o interpretaciones…', oninput: (e) => { current.text = e.target.value; dirty = true; } });
    text.value = current.text || '';
    const err = h('div');
    const save = () => guard(async () => {
      const p = { title: current.title || null, text: current.text || '', targets: current.targets || [] };
      if (current.guid) p.guid = current.guid;
      const r = await rpc('note.save', p);
      current = { ...r.note }; dirty = false;
      await reloadNotes();
      draw();
      toast('Memo guardado.');
    }, err);
    text.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); } });
    return h('div',
      title,
      h('div.fila', h('span.nota', 'Vinculado a:'), (current.targets || []).map((t, i) => h('span.chip', label(t), button('×', () => { current.targets.splice(i, 1); dirty = true; draw(); }, 'enlace', { title: 'Quitar vínculo' }))),
        button('+ Vincular…', link, 'secundario chico')),
      text,
      err,
      h('div.fila', button('Guardar (Ctrl+S)', save),
        current.guid ? button('Borrar memo', async () => {
          if (!(await host('confirm', { message: '¿Borrar este memo?', ok: 'Borrar' }))) return;
          await guard(async () => { await rpc('note.delete', { guid: current.guid }); current = null; dirty = false; await reloadNotes(); draw(); toast('Memo borrado.'); });
        }, 'secundario') : null,
        current.created_at ? h('span.nota.derecha', `Creado ${new Date(current.created_at).toLocaleString('es')}`) : null));
  }

  async function link() {
    const t = await host('pickTarget');
    if (!t) return;
    current.targets = current.targets || [];
    if (!current.targets.some((x) => x.type === t.type && x.guid === t.guid)) current.targets.push(t);
    if (t.label) names.set(t.guid, t.label);
    dirty = true;
    draw();
  }

  window.QDA.onRevision(() => { if (!dirty) load(); });
  takeArgs(window.QDA.args);
  load();
})();
