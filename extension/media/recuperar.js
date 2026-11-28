// Recuperación y búsqueda (U5): segmentos por código y búsqueda de texto con
// contexto. Un clic abre el pasaje en su fuente.
(function () {
  'use strict';
  const { rpc, host, h, clear, add, put, button, errorBox, guard, toast, select, flattenCodes, descendantsOf, rFn, openPassage } = window.QDA;
  const app = document.getElementById('app');
  const st = window.QDA.state({ tab: 'segmentos', codes: [], subcodes: true, source: '', kase: '', text: '', query: '', ignoreCase: true, codeForHits: '' });
  let flat = []; let sources = []; let cases = [];
  let lastSegParams = null; let lastSearch = null;

  const takeArgs = (a) => { if (!a) return; if (a.tab) st.tab = a.tab; if (a.code_guids) st.codes = a.code_guids; if (a.query !== undefined) st.query = a.query; };
  window.QDA.onArgs((a) => { takeArgs(a); draw(); });

  async function load() {
    const r = await Promise.all([rpc('code.list'), rpc('source.list'), rpc('case.list').catch(() => ({ cases: [] }))]).catch((e) => e);
    if (r instanceof Error) { put(app, errorBox(r)); return; }
    flat = flattenCodes(r[0].codes); sources = r[1].sources; cases = r[2].cases;
    draw();
  }

  function draw() {
    put(app, 
      h('div.pestañas',
        button('Segmentos por código', () => { st.tab = 'segmentos'; draw(); }, st.tab === 'segmentos' ? 'activa' : ''),
        button('Buscar texto', () => { st.tab = 'buscar'; draw(); }, st.tab === 'buscar' ? 'activa' : '')),
      st.tab === 'segmentos' ? segmentos() : buscar());
  }

  // -------------------------------------------------------------- segmentos

  function codeList(onchange) {
    return h('div.lista-codigos', flat.map((c) => h('label', { style: { paddingLeft: c.depth * 14 + 'px' } },
      h('input', { type: 'checkbox', checked: st.codes.includes(c.guid), onchange: (e) => {
        st.codes = e.target.checked ? [...st.codes, c.guid] : st.codes.filter((g) => g !== c.guid);
        onchange();
      } }),
      h('span.punto', { style: { background: c.color || '#888' } }), c.name, h('span.tenue', ` ${c.n_codings || 0}`))));
  }

  function segmentos() {
    const out = h('div');
    const run = window.QDA.debounce(() => query(out), 150);
    const left = h('div',
      h('h3', 'Códigos'),
      codeList(run),
      h('div.fila', h('label', h('input', { type: 'checkbox', checked: st.subcodes, onchange: (e) => { st.subcodes = e.target.checked; run(); } }), 'Incluir subcódigos'),
        button('Ninguno', () => { st.codes = []; draw(); }, 'enlace')),
      h('h3', 'Filtros'),
      h('div.fila', h('label', 'Fuente ', select([['', 'Todas'], ...sources.map((s) => [s.guid, s.name])], st.source, (v) => { st.source = v; run(); }))),
      cases.length ? h('div.fila', h('label', 'Caso ', select([['', 'Todos'], ...cases.map((c) => [c.guid, c.name])], st.kase, (v) => { st.kase = v; run(); }))) : null,
      h('div.fila', h('input', { type: 'search', placeholder: 'Que contenga…', value: st.text, oninput: (e) => { st.text = e.target.value; run(); } })));
    query(out);
    return h('div.columnas', left, out);
  }

  async function query(out) {
    const params = {};
    if (st.codes.length) params.code_guids = st.subcodes ? [...new Set(st.codes.flatMap((g) => descendantsOf(flat, g)))] : st.codes;
    if (st.source) params.source_guids = [st.source];
    if (st.text) params.text = st.text;
    lastSegParams = params;
    const r = await rpc('segments.query', params).catch((e) => e);
    if (r instanceof Error) { put(out, errorBox(r)); return; }
    let segs = r.segments;
    if (st.kase) {
      const c = cases.find((x) => x.guid === st.kase);
      segs = segs.filter((s) => (s.case_guids ? s.case_guids.includes(st.kase) : c && c.source_guids.includes(s.source_guid)));
    }
    const color = new Map(flat.map((c) => [c.guid, c.color]));
    const bySource = new Map();
    for (const s of segs) bySource.set(s.source_name, [...(bySource.get(s.source_name) || []), s]);
    put(out, 
      h('div.fila', h('strong', `${segs.length} segmento${segs.length === 1 ? '' : 's'}`), h('span.tenue', ` en ${bySource.size} fuente(s)`),
        h('span.derecha', button('Exportar a Excel', () => exportSeg('xlsx'), 'secundario chico'), ' ', button('CSV', () => exportSeg('csv'), 'secundario chico'), ' ',
          window.QDA.rButton(() => 'segmentos <- ' + rFn('qda_segments', lastSegParams)))),
      !st.codes.length ? h('p.nota', 'Marca uno o más códigos a la izquierda, o deja todo sin marcar para ver todos los segmentos.') : null,
      [...bySource].map(([name, list]) => h('div', h('h3', name, h('span.tenue', ` · ${list.length}`)),
        list.map((s) => h('div.segmento', { style: { borderLeftColor: color.get(s.code_guid) || '#888' } },
          h('div.meta', window.QDA.chip(color.get(s.code_guid), s.code_path), h('span', `${s.coder}`),
            button('Abrir en la fuente', () => openPassage(s), 'enlace'),
            button('Memo', () => host('openPanel', { kind: 'memo', args: { targets: [{ type: 'selection', guid: s.selection_guid }], label: `tramo de ${s.source_name}` } }), 'enlace')),
          h('div.texto', s.text))))),
      !segs.length ? h('div.vacio', 'No hay segmentos con esos filtros.') : null);
  }

  async function exportSeg(format) {
    const path = await host('saveFile', { defaultName: 'segmentos.' + format, filters: format === 'xlsx' ? { Excel: ['xlsx'] } : { CSV: ['csv'] } });
    if (!path) return;
    await guard(async () => { await rpc('analysis.export', { method: 'segments.query', params: lastSegParams || {}, path, format }); toast('Exportado a ' + path); });
  }

  // -------------------------------------------------------------- buscar

  function buscar() {
    const out = h('div');
    const input = h('input', { type: 'search', placeholder: 'Palabra o frase…', value: st.query, style: { minWidth: '260px' }, onkeydown: (e) => { if (e.key === 'Enter') { st.query = input.value; search(out); } } });
    setTimeout(() => input.focus(), 0);
    if (st.query) search(out);
    return h('div',
      h('div.fila', input, button('Buscar', () => { st.query = input.value; search(out); }),
        h('label', h('input', { type: 'checkbox', checked: st.ignoreCase, onchange: (e) => { st.ignoreCase = e.target.checked; } }), 'Sin distinguir mayúsculas'),
        h('label', 'en ', select([['', 'todas las fuentes'], ...sources.map((s) => [s.guid, s.name])], st.source, (v) => { st.source = v; }))),
      out);
  }

  async function search(out) {
    if (!st.query) return;
    const params = { query: st.query, ignore_case: st.ignoreCase };
    if (st.source) params.source_guids = [st.source];
    lastSearch = params;
    const r = await rpc('search.text', params).catch((e) => e);
    if (r instanceof Error) { put(out, errorBox(r)); return; }
    const hits = r.hits;
    const codable = flat.filter((c) => c.is_codable);
    put(out, 
      h('div.fila', h('strong', `${hits.length} resultado${hits.length === 1 ? '' : 's'}`),
        h('span.derecha', window.QDA.rButton(() => 'resultados <- ' + rFn('qda_search', lastSearch)))),
      hits.length ? h('div.tarjeta', h('div.fila', h('span', 'Codificar todos los resultados con '),
        select([['', 'elige un código…'], ...codable.map((c) => [c.guid, c.path])], st.codeForHits, (v) => { st.codeForHits = v; }),
        button('Codificar', () => codeAll(hits), 'chico'),
        h('span.nota', 'Codifica solo la palabra o frase encontrada; luego puedes ampliar cada tramo en la fuente.'))) : null,
      hits.map((x) => h('div.segmento', h('div.meta', h('strong', x.source_name), button('Abrir en la fuente', () => openPassage(x), 'enlace')),
        h('div.texto', highlight(x.context, st.query, st.ignoreCase)))),
      !hits.length ? h('div.vacio', 'Sin resultados.') : null);
  }

  function highlight(text, q, ic) {
    const out = []; const hay = ic ? text.toLocaleLowerCase() : text; const needle = ic ? q.toLocaleLowerCase() : q;
    let i = 0;
    for (let j = hay.indexOf(needle); j >= 0 && needle; j = hay.indexOf(needle, j + needle.length)) {
      out.push(text.slice(i, j), h('mark', text.slice(j, j + needle.length)));
      i = j + needle.length;
    }
    out.push(text.slice(i));
    return out;
  }

  async function codeAll(hits) {
    if (!st.codeForHits) { toast('Elige primero el código.'); return; }
    let ok = 0; let dup = 0;
    for (const x of hits) {
      const r = await rpc('coding.add', { source_guid: x.source_guid, start: x.start, end: x.end, code_guid: st.codeForHits }).then(() => 'ok', (e) => (e.code === 'E_CONFLICT' ? 'dup' : e));
      if (r === 'ok') ok++; else if (r === 'dup') dup++; else { toast(r.message, 'error'); break; }
    }
    toast(`Codifiqué ${ok} resultado(s)${dup ? `; ${dup} ya tenían ese código` : ''}.`);
  }

  window.QDA.onRevision(async () => {
    const r = await Promise.all([rpc('code.list'), rpc('source.list')]).catch(() => null);
    if (r) { flat = flattenCodes(r[0].codes); sources = r[1].sources; }
    if (st.tab === 'segmentos' && !document.activeElement?.matches('input[type=search]')) draw();
  });
  takeArgs(window.QDA.args);
  load();
})();
