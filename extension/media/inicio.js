// Panel «Inicio» (U1): crear, abrir y cerrar proyecto, importar archivos por
// diálogo o arrastrándolos, y acceso a todas las vistas sin escribir código.
(function () {
  'use strict';
  const { rpc, host, h, clear, add, put, button, guard, toast } = window.QDA;
  document.body.classList.add('barra');
  const app = document.getElementById('app');

  const FORMATOS = 'Word (.docx), LibreOffice (.odt), RTF, PDF con texto, HTML, Markdown, texto (.txt), subtítulos (.srt, .vtt), planillas (.csv, .xlsx) y libros de códigos REFI-QDA (.qdc)';

  async function draw() {
    const ctx = await host('context');
    clear(app);
    if (!ctx.connected) return drawClosed();
    const stats = h('div.estadisticas');
    add(app, 
      h('h1', ctx.project.name),
      h('p.tenue', ctx.mock ? 'Simulador (sin R): los cambios no se guardan al cerrar.' : ctx.project.path),
      stats,
      h('h2', 'Agregar material'),
      dropZone(),
      button(['Elegir archivos…'], () => guard(() => host('importFiles')), 'grande'),
      h('p.nota', 'Se aceptan ', FORMATOS, '.'),
      h('h2', 'Organizar'),
      big('Casos y variables', 'Personas, grupos o sitios con sus atributos', () => host('openPanel', { kind: 'cases' })),
      big('Memos', 'Notas sobre el proyecto, fuentes, códigos o casos', () => host('openPanel', { kind: 'memo' })),
      h('div.fila',
        button('Importar libro de códigos (.qdc)', () => guard(() => host('importQdc')), 'secundario chico'),
        button('Exportar libro de códigos', () => guard(() => host('exportQdc')), 'secundario chico')),
      h('h2', 'Explorar y analizar'),
      big('Recuperar segmentos', 'Todo lo codificado con uno o más códigos', () => host('openPanel', { kind: 'retrieve', args: { tab: 'segmentos' } })),
      big('Buscar texto', 'Palabras o frases en todas las fuentes', () => host('openPanel', { kind: 'retrieve', args: { tab: 'buscar' } })),
      big('Frecuencias', 'Cuánto se usa cada código, por fuente, caso o variable', () => host('openPanel', { kind: 'analysis', args: { tab: 'frecuencias' } })),
      big('Coocurrencias', 'Qué códigos aparecen juntos', () => host('openPanel', { kind: 'analysis', args: { tab: 'coocurrencias' } })),
      big('Matriz de códigos', 'Códigos por fuente, caso, variable o codificador', () => host('openPanel', { kind: 'analysis', args: { tab: 'matriz' } })),
      big('Red de códigos', 'Mapa de la jerarquía y las coocurrencias', () => host('openPanel', { kind: 'analysis', args: { tab: 'red' } })),
      big('Mapas conceptuales', 'Dibuja cómo se relacionan códigos, fuentes, casos y memos', () => host('openPanel', { kind: 'maps' })),
      big('Palabras', 'Palabras más frecuentes y nube de palabras', () => host('openPanel', { kind: 'analysis', args: { tab: 'palabras' } })),
      h('h2', 'Proyecto'),
      h('div.fila',
        button('Respaldar ahora', () => guard(() => host('backup')), 'secundario'),
        button('Cerrar proyecto', () => host('command', { id: 'qda.disconnect' }), 'secundario'),
        ctx.sessionSync ? button('Llevar segmentos a R', () => host('command', { id: 'qda.syncSession' }), 'secundario') : null),
      h('p.nota', 'Para codificar: abre una fuente en el panel «Fuentes», selecciona texto y usa el botón derecho → «Codificar selección…», o Ctrl+Alt+C.'),
    );
    fillStats(stats);
  }

  async function fillStats(el) {
    await guard(async () => {
      const [s, c] = await Promise.all([rpc('source.list'), rpc('code.list')]);
      const flat = window.QDA.flattenCodes(c.codes);
      const nCases = await rpc('case.list').then((r) => r.cases.length, () => null);
      const item = (n, label) => h('div', h('b', n), label);
      put(el, 
        item(s.sources.length, 'fuentes'), item(flat.length, 'códigos'),
        item(s.sources.reduce((a, x) => a + x.n_codings, 0), 'codificaciones'),
        nCases === null ? null : item(nCases, 'casos'));
    });
  }

  function drawClosed() {
    add(app, 
      h('h1', 'Codifica'),
      h('p', 'Análisis cualitativo dentro de Positron. Todo se puede hacer con botones; el código R está siempre a mano si lo quieres.'),
      big('Nuevo proyecto', 'Crea un archivo .qda vacío', () => guard(() => host('command', { id: 'qda.newProject' }))),
      big('Abrir proyecto', 'Un archivo .qda existente', () => guard(() => host('command', { id: 'qda.openProject' }))),
      big('Proyecto de ejemplo', 'Cuatro entrevistas ya codificadas para aprender', () => guard(() => host('command', { id: 'qda.createExample' }))),
      h('h2', 'Sin R instalado'),
      big('Probar con el simulador', 'El mismo ejemplo, sin R; no guarda cambios', () => guard(() => host('command', { id: 'qda.mock.start' })), 'secundario'),
      h('p.nota', 'Formatos que se pueden importar: ', FORMATOS, '.'),
    );
  }

  function big(title, sub, fn, cls) {
    return h('button.grande' + (cls ? '.' + cls : ''), { type: 'button', onclick: fn }, h('span', title, h('span.sub', sub)));
  }

  /** Zona para soltar archivos. Positron abre el archivo si no se mantiene Mayús. */
  function dropZone() {
    const z = h('div.soltar', { tabindex: 0 },
      h('div', h('strong', 'Arrastra archivos aquí')),
      h('div.nota', 'Mantén presionada la tecla Mayús al soltarlos. También puedes soltarlos sobre el panel «Fuentes».'));
    const on = (e) => { e.preventDefault(); z.classList.add('encima'); };
    const off = () => z.classList.remove('encima');
    z.addEventListener('dragenter', on);
    z.addEventListener('dragover', on);
    z.addEventListener('dragleave', off);
    z.addEventListener('drop', async (e) => {
      e.preventDefault(); off();
      const files = [...(e.dataTransfer.files || [])];
      const uris = (e.dataTransfer.getData('text/uri-list') || '').split(/\r?\n/).filter((u) => u && !u.startsWith('#'));
      if (!files.length && !uris.length) { toast('No recibí archivos. Mantén Mayús al soltar.'); return; }
      await guard(async () => {
        if (uris.length && !files.length) return host('importUris', { uris });
        const items = [];
        for (const f of files) {
          if (f.size > 50 * 1024 * 1024) { toast(`«${f.name}» pesa más de 50 MB; usa «Elegir archivos…».`); continue; }
          items.push({ name: f.name, base64: await toBase64(f) });
        }
        if (items.length) await host('importDropped', { files: items });
      });
    });
    return z;
  }

  function toBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
  }

  window.QDA.onContext(draw);
  window.QDA.onRevision(() => { const el = document.querySelector('.estadisticas'); if (el) fillStats(el); });
  draw();
})();
