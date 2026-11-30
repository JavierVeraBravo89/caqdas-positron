// Importar documentos (U1, I1-I3): vista previa de cada archivo, caso
// opcional y resultado. Las planillas y los .qdc tienen su propio camino.
(function () {
  'use strict';
  const { rpc, host, h, clear, add, put, button, errorBox, guard, toast } = window.QDA;
  const app = document.getElementById('app');
  let paths = (window.QDA.args && window.QDA.args.paths) || [];
  let caseGuid = '';
  let lastReport = null;

  window.QDA.onArgs((a) => { paths = [...new Set([...paths, ...(a.paths || [])])]; draw(); });

  async function draw() {
    clear(app);
    add(app, h('h1', 'Importar documentos'),
      h('p.tenue', 'Revisa cómo quedará el texto de cada archivo antes de importarlo. Lo que ves es exactamente lo que se codificará.'));
    if (lastReport) { const r = h('div'); showReport(r, lastReport); add(app, r); }
    if (!paths.length) { add(app, h('div.vacio', lastReport ? 'Listo. Puedes cerrar esta pestaña o importar más.' : 'No hay archivos por importar.'), button('Elegir archivos…', () => host('importFiles'))); return; }

    const cases = await rpc('case.list').then((r) => r.cases, () => null);
    const caseRow = h('div.fila', h('label', 'Asignar a un caso: ', window.QDA.select(
      [['', '(ninguno)'], ...(cases || []).map((c) => [c.guid, c.name]), ['__nuevo', 'Caso nuevo…']], caseGuid,
      async (v) => {
        if (v === '__nuevo') {
          const name = await host('prompt', { prompt: 'Nombre del caso nuevo (por ejemplo, el código del participante)' });
          if (name) { const r = await guard(() => rpc('case.save', { name })); if (r) caseGuid = r.case.guid; }
          draw(); return;
        }
        caseGuid = v;
      })), cases === null ? h('span.nota', 'Los casos necesitan un núcleo más nuevo.') : null);
    if (cases !== null) add(app, caseRow);

    const list = h('div');
    add(app, list);
    let ok = 0;
    for (const p of paths) {
      const name = p.split(/[\\/]/).pop();
      const card = h('div.tarjeta', h('div.fila', h('strong', name), h('span.derecha', button('Quitar', () => { paths = paths.filter((x) => x !== p); draw(); }, 'secundario chico'))));
      add(list, card);
      const body = h('div', h('span.nota', 'Leyendo…'));
      add(card, body);
      const r = await rpc('source.importPreview', { path: p }).catch((e) => e);
      clear(body);
      if (r instanceof Error) {
        if (r.code === 'E_NOT_IMPLEMENTED') { add(body, h('p.nota', 'Este núcleo no tiene vista previa; el archivo se importará igual si su formato está soportado.')); ok++; continue; }
        add(body, errorBox(r));
        continue;
      }
      ok++;
      const pv = r.preview;
      add(body, h('div.nota', `Formato ${pv.format.toUpperCase()} · ${pv.n_codepoints.toLocaleString('es')} caracteres`));
      for (const w of pv.warnings) add(body, h('div.aviso.atencion', w));
      add(body, h('details', h('summary', 'Ver el comienzo del texto'), h('pre.codigo-r', pv.text_head + (pv.n_codepoints > 2000 ? '\n…' : ''))));
    }
    const result = h('div');
    add(app, h('div.fila',
      button(`Importar ${ok} archivo${ok === 1 ? '' : 's'}`, async () => {
        await guard(async () => {
          const params = { paths };
          if (caseGuid) params.case_guid = caseGuid;
          const r = await rpc('source.import', params);
          lastReport = r.report;
          paths = r.report.skipped.map((s) => s.path);
          if (r.report.imported.length) toast(`Importé ${r.report.imported.length} fuente(s).`);
          draw();
        }, result);
      }, null, { disabled: !ok }),
      button('Agregar más archivos…', () => host('importFiles'), 'secundario')),
    result);
  }

  function showReport(el, rep) {
    clear(el);
    if (rep.imported.length) {
      add(el, h('div.aviso.ok', h('strong', `Se importaron ${rep.imported.length} fuente(s). `),
        rep.imported.map((s) => h('div', button(s.name, () => host('command', { id: 'qda.openSource', args: [s.guid, s.name] }), 'enlace'), ` · ${s.n_codepoints.toLocaleString('es')} caracteres`))));
    }
    for (const s of rep.skipped) add(el, h('div.aviso.error', h('strong', s.path.split(/[\\/]/).pop() + ': '), s.reason));
    for (const w of rep.warnings || []) add(el, h('div.aviso.atencion', h('strong', w.path.split(/[\\/]/).pop() + ': '), w.message));
  }

  draw();
})();
