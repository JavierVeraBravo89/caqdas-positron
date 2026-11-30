// Visor de imagen, audio y video (etapa B): codificar regiones de una imagen,
// intervalos de un audio o video, y el texto de su transcripción, que se
// sigue mientras suena. Todo con el ratón; nada de código.
(function () {
  'use strict';
  const Q = window.QDA;
  const { rpc, host, h, clear, add, put, button, errorBox, guard, toast, flattenCodes } = Q;
  const app = document.getElementById('app');
  const st = Q.state({ code: '', follow: true });
  let guid = Q.args && Q.args.guid;
  let focus = Q.args && Q.args.focus; // { region } o { time } para abrir en ese lugar
  let src = null; let media = null; let uri = null; let flat = []; let segs = []; let points = [];
  let player = null; let sel = null; // selección en curso: {x,y,w,h} o {start_ms,end_ms}
  let syncMode = false; let ui = {};

  Q.onArgs((a) => { if (!a) return; if (a.guid && a.guid !== guid) { guid = a.guid; uri = null; } focus = a.focus; load(); });
  Q.onRevision(() => load(true));

  // ------------------------------------------------------------ utilidades

  const cp = (s) => Array.from(s);
  const fmt = (ms, tenths) => {
    if (ms === undefined || ms === null || Number.isNaN(ms)) return '–';
    const t = Math.max(0, Math.round(ms));
    const hh = Math.floor(t / 3600000); const mm = Math.floor(t / 60000) % 60; const ss = Math.floor(t / 1000) % 60;
    const d = tenths ? '.' + Math.floor((t % 1000) / 100) : '';
    return (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0') + d;
  };
  const codeOf = (g) => flat.find((c) => c.guid === g);
  const colorOf = (g) => (codeOf(g) && codeOf(g).color) || '#888888';
  const alpha = (hex, a) => {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    return m ? `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${a})` : `rgba(128,128,128,${a})`;
  };
  const kindLabel = { image: 'Imagen', audio: 'Audio', video: 'Video' };

  // Selecciones de la fuente con sus códigos (de source.get).
  const selections = (kind) => (src ? src.selections.filter((s) => (s.kind || 'text') === kind && s.codings && s.codings.length) : []);

  // ------------------------------------------------------------ carga

  async function load(keep) {
    if (!guid) { put(app, h('p', 'Abre una imagen, un audio o un video desde el panel «Fuentes».')); return; }
    const r = await Promise.all([rpc('source.get', { guid }), rpc('code.list'), rpc('segments.query', { source_guids: [guid] })]).catch((e) => e);
    if (r instanceof Error) { put(app, errorBox(r)); return; }
    src = r[0].source; flat = flattenCodes(r[1].codes); segs = r[2].segments;
    if (!media || !keep) {
      const m = await guard(() => host('mediaUri', { guid }), app);
      if (!m) return;
      media = m.media; uri = m.uri;
    }
    points = src.kind === 'image' ? [] : ((await rpc('sync.list', { source_guid: guid }).catch(() => ({ points: [] }))).points || []);
    if (!st.code || !codeOf(st.code)) st.code = (flat.find((c) => c.is_codable) || {}).guid || '';
    if (keep && ui.root && ui.root.isConnected && (player || ui.img)) { refreshParts(); return; }
    draw();
  }

  // ------------------------------------------------------------ página

  function draw() {
    const info = [kindLabel[media.kind], media.width ? `${media.width} × ${media.height} px` : null,
      media.duration_ms ? fmt(media.duration_ms) : null, (src.original_format || '').toUpperCase(),
      media.bytes ? `${Q.fmtNum(media.bytes / 1048576, 1)} MB` : null].filter(Boolean).join(' · ');
    ui = {};
    ui.root = h('div.medios');
    ui.codes = h('div.fila.barra-codigo');
    ui.side = h('div.lado');
    ui.list = h('div');
    const stage = media.kind === 'image' ? imageStage() : avStage();
    put(app, ui.root);
    add(ui.root,
      h('h1', src.name),
      h('p.tenue', info),
      ui.codes,
      h('div.medios-cuerpo', stage, ui.side),
      h('h2', 'Codificaciones de esta fuente'),
      ui.list);
    refreshParts();
    if (focus) { applyFocus(focus); focus = null; }
  }

  function refreshParts() {
    drawCodePicker();
    if (media.kind === 'image') drawRegions(); else { drawTimeline(); drawTranscript(); }
    drawSide();
    drawList();
  }

  function drawCodePicker() {
    const codable = flat.filter((c) => c.is_codable);
    put(ui.codes,
      h('label', 'Código para codificar ',
        Q.select(codable.length ? codable.map((c) => [c.guid, ' '.repeat(c.depth * 3) + c.name]) : [['', '(no hay códigos)']], st.code, (v) => { st.code = v; drawSide(); })),
      h('span.punto', { style: { background: colorOf(st.code) } }),
      button('Nuevo código…', async () => {
        const name = await host('prompt', { prompt: 'Nombre del código nuevo' });
        if (!name || !String(name).trim()) return;
        const r = await guard(() => rpc('code.create', { name: String(name).trim() }));
        if (r) { st.code = r.code.guid; await load(true); }
      }, 'secundario'));
  }

  // ------------------------------------------------------------ imagen

  function imageStage() {
    ui.img = h('img.medio-imagen', { src: uri, alt: src.name, draggable: 'false' });
    ui.layer = h('div.capa-regiones');
    ui.box = h('div.marco-imagen', ui.img, ui.layer);
    ui.img.addEventListener('load', drawRegions);
    ui.img.addEventListener('error', () => put(ui.box, h('div.aviso.error', 'No se pudo mostrar la imagen. Revisa que el archivo siga en la carpeta de medios del proyecto.')));
    window.addEventListener('resize', drawRegions);
    // Dibujar una región arrastrando.
    let start = null;
    const at = (e) => {
      const r = ui.img.getBoundingClientRect();
      const k = media.width / r.width;
      return { x: Math.max(0, Math.min(media.width, Math.round((e.clientX - r.left) * k))), y: Math.max(0, Math.min(media.height, Math.round((e.clientY - r.top) * k))) };
    };
    ui.layer.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.region')) return;
      start = at(e); sel = { x: start.x, y: start.y, w: 0, h: 0 };
      ui.layer.setPointerCapture(e.pointerId);
      drawRegions();
    });
    ui.layer.addEventListener('pointermove', (e) => {
      if (!start) return;
      const p = at(e);
      sel = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
      drawRegions();
    });
    ui.layer.addEventListener('pointerup', () => {
      if (!start) return;
      start = null;
      if (!sel || sel.w < 3 || sel.h < 3) sel = null;
      drawRegions(); drawSide();
    });
    return h('div.escenario',
      h('p.nota', 'Arrastra sobre la imagen para marcar una región, elige el código y pulsa «Codificar región». Haz clic en una región para ver sus códigos.'),
      ui.box);
  }

  function regionBox(r, cls, color, title, onclick) {
    const k = ui.img.clientWidth / media.width;
    return h('div.region' + (cls ? '.' + cls : ''), {
      title, onclick,
      style: { left: r.x * k + 'px', top: r.y * k + 'px', width: r.w * k + 'px', height: r.h * k + 'px', borderColor: color, background: alpha(color, cls === 'nueva' ? 0.12 : 0.18) },
    });
  }

  function drawRegions() {
    if (!ui.layer || !ui.img || !ui.img.complete || !ui.img.clientWidth) return;
    clear(ui.layer);
    for (const s of selections('region')) {
      const names = s.codings.map((c) => (codeOf(c.code_guid) || {}).name || '?');
      const b = regionBox(s.region, ui.picked === s.guid ? 'elegida' : '', colorOf(s.codings[0].code_guid), names.join(', '), (e) => { e.stopPropagation(); ui.picked = s.guid; sel = null; drawRegions(); drawSide(); });
      b.append(h('span.etiqueta-region', { style: { background: colorOf(s.codings[0].code_guid) } }, names.join(', ')));
      ui.layer.append(b);
    }
    if (sel) ui.layer.append(regionBox(sel, 'nueva', colorOf(st.code), 'Región nueva'));
  }

  // ------------------------------------------------------------ audio y video

  function avStage() {
    player = h(media.kind === 'video' ? 'video.medio-video' : 'audio.medio-audio', { src: uri, controls: true, preload: 'metadata' });
    player.addEventListener('error', () => {
      const ext = (src.original_format || '').toUpperCase();
      ui.playerMsg && put(ui.playerMsg, h('div.aviso.error', h('strong', 'Positron no puede reproducir este archivo. '),
        `El formato ${ext} usa un códec que Positron no incluye. Si instalas el paquete av de R (install.packages("av")) y vuelves a importar el archivo, el núcleo lo convierte solo a un formato que sí se reproduce.`,
        h('div.instalar', button('Copiar la instalación', () => host('copy', { text: 'install.packages("av")' }), 'chico'), ' ',
          button('Ejecutar en R', () => host('runR', { code: 'install.packages("av")' }), 'chico'))));
    });
    player.addEventListener('timeupdate', () => { drawPlayhead(); followTranscript(); });
    player.addEventListener('loadedmetadata', () => drawTimeline());
    ui.playerMsg = h('div');
    ui.timeline = h('div.linea-tiempo');
    ui.transcript = h('div.transcripcion');
    ui.syncBar = h('div.fila');
    // Atajos: I marca el inicio, O el final, Espacio reproduce o pausa.
    document.addEventListener('keydown', (e) => {
      if (/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) return;
      if (e.key === 'i' || e.key === 'I') { markIn(); e.preventDefault(); }
      if (e.key === 'o' || e.key === 'O') { markOut(); e.preventDefault(); }
    });
    return h('div.escenario',
      player, ui.playerMsg,
      h('div.fila',
        button('Marcar inicio (I)', markIn, 'secundario', { title: 'Usa el instante actual como inicio del intervalo' }),
        button('Marcar final (O)', markOut, 'secundario', { title: 'Usa el instante actual como final del intervalo' }),
        h('span.tenue', 'o arrastra sobre la línea de tiempo')),
      ui.timeline,
      src.text ? h('h2', 'Transcripción') : null,
      src.text ? ui.syncBar : null,
      src.text ? ui.transcript : h('p.nota', 'Este medio no tiene transcripción. Si importas junto a él un archivo .vtt o .srt con el mismo nombre (por ejemplo entrevista.mp4 y entrevista.vtt), la transcripción aparece aquí, sincronizada.'));
  }

  const nowMs = () => Math.round((player ? player.currentTime : 0) * 1000);
  const duration = () => media.duration_ms || (player && Number.isFinite(player.duration) ? Math.round(player.duration * 1000) : 0);

  function markIn() {
    const t = nowMs();
    sel = { start_ms: t, end_ms: sel && sel.end_ms > t ? sel.end_ms : Math.min(duration() || t + 5000, t + 5000) };
    drawTimeline(); drawSide();
  }
  function markOut() {
    const t = nowMs();
    sel = { start_ms: sel && sel.start_ms < t ? sel.start_ms : Math.max(0, t - 5000), end_ms: t };
    if (sel.end_ms <= sel.start_ms) sel = null;
    drawTimeline(); drawSide();
  }

  function drawTimeline() {
    if (!ui.timeline) return;
    const dur = duration();
    clear(ui.timeline);
    if (!dur) { ui.timeline.append(h('p.nota', 'Cargando la duración…')); return; }
    const pct = (ms) => (100 * ms / dur) + '%';
    // Una fila por código con intervalos, más la fila de la selección.
    const byCode = new Map();
    for (const s of selections('time')) for (const c of s.codings) {
      if (!byCode.has(c.code_guid)) byCode.set(c.code_guid, []);
      byCode.get(c.code_guid).push(s);
    }
    const track = h('div.pista');
    const ruler = h('div.regla');
    const step = dur > 3600000 ? 600000 : dur > 600000 ? 60000 : dur > 120000 ? 30000 : dur > 30000 ? 10000 : 2000;
    for (let t = 0; t <= dur; t += step) ruler.append(h('span.marca', { style: { left: pct(t) } }, fmt(t)));
    track.append(ruler);
    for (const [cg, list] of byCode) {
      const row = h('div.fila-pista', h('span.nombre-pista', { title: (codeOf(cg) || {}).path }, (codeOf(cg) || {}).name || '?'));
      const lane = h('div.carril');
      for (const s of list) {
        lane.append(h('div.intervalo' + (ui.picked === s.guid ? '.elegida' : ''), {
          style: { left: pct(s.time.start_ms), width: pct(s.time.end_ms - s.time.start_ms), background: colorOf(cg) },
          title: `${fmt(s.time.start_ms, true)} – ${fmt(s.time.end_ms, true)}`,
          onclick: (e) => { e.stopPropagation(); ui.picked = s.guid; sel = null; seek(s.time.start_ms); drawTimeline(); drawSide(); },
        }));
      }
      row.append(lane);
      track.append(row);
    }
    const selLane = h('div.carril.carril-seleccion');
    if (sel && sel.end_ms !== undefined) selLane.append(h('div.intervalo.nueva', { style: { left: pct(sel.start_ms), width: pct(sel.end_ms - sel.start_ms), borderColor: colorOf(st.code) } }));
    ui.playhead = h('div.cabezal');
    selLane.append(ui.playhead);
    track.append(h('div.fila-pista', h('span.nombre-pista', 'Selección'), selLane));
    // Clic: ir a ese instante. Arrastre: marcar un intervalo.
    let down = null;
    const msAt = (e) => { const r = selLane.getBoundingClientRect(); return Math.max(0, Math.min(dur, Math.round((e.clientX - r.left) / r.width * dur))); };
    selLane.addEventListener('pointerdown', (e) => { down = msAt(e); selLane.setPointerCapture(e.pointerId); });
    selLane.addEventListener('pointermove', (e) => {
      if (down === null) return;
      const t = msAt(e);
      if (Math.abs(t - down) > dur / 200) { sel = { start_ms: Math.min(down, t), end_ms: Math.max(down, t) }; drawSelOnly(selLane, pct); }
    });
    selLane.addEventListener('pointerup', (e) => {
      if (down === null) return;
      const t = msAt(e);
      if (Math.abs(t - down) <= dur / 200) seek(t); else { sel = { start_ms: Math.min(down, t), end_ms: Math.max(down, t) }; drawSide(); }
      down = null; drawTimeline();
    });
    ui.timeline.append(track);
    drawPlayhead();
  }

  function drawSelOnly(lane, pct) {
    const old = lane.querySelector('.nueva');
    if (old) old.remove();
    lane.prepend(h('div.intervalo.nueva', { style: { left: pct(sel.start_ms), width: pct(sel.end_ms - sel.start_ms), borderColor: colorOf(st.code) } }));
  }

  function drawPlayhead() {
    const dur = duration();
    if (ui.playhead && dur) ui.playhead.style.left = (100 * nowMs() / dur) + '%';
  }

  function seek(ms) { if (player) { player.currentTime = ms / 1000; drawPlayhead(); } }

  // ------------------------------------------------------------ transcripción

  // Trozo de la transcripción en que cae una posición (índice del punto).
  const segAt = (pos) => { let k = -1; points.forEach((p, i) => { if (p.position <= pos) k = i; }); return k; };

  function drawTranscript() {
    if (!ui.transcript || !src.text) return;
    const chars = cp(src.text); const n = chars.length;
    const textSels = selections('text');
    const cuts = new Set([0, n]);
    points.forEach((p) => cuts.add(Math.min(p.position, n)));
    textSels.forEach((s) => { cuts.add(s.start); cuts.add(s.end); });
    const sorted = [...cuts].sort((a, b) => a - b);
    const starts = new Set(points.map((p) => p.position));
    clear(ui.transcript);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const a = sorted[i]; const b = sorted[i + 1];
      if (b <= a) continue;
      const covering = textSels.filter((s) => s.start <= a && s.end >= b);
      const k = segAt(a);
      const attrs = { 'data-a': a, 'data-seg': k };
      if (covering.length) {
        const c = covering[covering.length - 1].codings[0].code_guid;
        attrs.style = { background: alpha(colorOf(c), 0.28), borderBottom: `2px solid ${colorOf(c)}` };
        attrs.title = covering.flatMap((s) => s.codings.map((x) => (codeOf(x.code_guid) || {}).name)).join(', ');
      }
      if (starts.has(a) && k >= 0) { attrs.class = 'inicio-trozo'; attrs['data-t'] = fmt(points[k].ms); }
      ui.transcript.append(h('span.trozo', attrs, chars.slice(a, b).join('')));
    }
    ui.transcript.onclick = (e) => {
      const s = window.getSelection();
      if (s && !s.isCollapsed) return;
      const pos = positionFromDom(e);
      if (pos === null) return;
      if (syncMode) { addPoint(pos); return; }
      const k = segAt(pos);
      if (k >= 0) seek(points[k].ms);
    };
    ui.transcript.onmouseup = () => setTimeout(drawSide, 0);
    drawSyncBar();
    followTranscript(true);
  }

  // Posición (punto de código) del clic dentro de la transcripción.
  function positionFromDom(e) {
    let node = null; let off = 0;
    if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(e.clientX, e.clientY); if (r) { node = r.startContainer; off = r.startOffset; } }
    if (!node) return null;
    return domToPos(node, off);
  }
  function domToPos(node, off) {
    const span = node.nodeType === 3 ? node.parentElement : node;
    const piece = span && span.closest ? span.closest('.trozo') : null;
    if (!piece || !ui.transcript.contains(piece)) return null;
    const a = Number(piece.getAttribute('data-a'));
    const before = node.nodeType === 3 ? node.textContent.slice(0, off) : '';
    return a + cp(before).length;
  }
  // Selección de texto actual en la transcripción, en puntos de código.
  function textSelection() {
    const s = window.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount || !ui.transcript) return null;
    const r = s.getRangeAt(0);
    if (!ui.transcript.contains(r.commonAncestorContainer)) return null;
    const a = domToPos(r.startContainer, r.startOffset); const b = domToPos(r.endContainer, r.endOffset);
    if (a === null || b === null || b <= a) return null;
    return { start: a, end: b, text: cp(src.text).slice(a, b).join('') };
  }

  let lastSeg = null;
  function followTranscript(force) {
    if (!ui.transcript || !points.length) return;
    const t = nowMs();
    let k = -1; points.forEach((p, i) => { if (p.ms <= t) k = i; });
    if (k === lastSeg && !force) return;
    lastSeg = k;
    ui.transcript.querySelectorAll('.sonando').forEach((x) => x.classList.remove('sonando'));
    const now = ui.transcript.querySelectorAll(`[data-seg="${k}"]`);
    now.forEach((x) => x.classList.add('sonando'));
    if (st.follow && now.length && player && !player.paused) now[0].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function drawSyncBar() {
    if (!ui.syncBar) return;
    put(ui.syncBar,
      h('label', h('input', { type: 'checkbox', checked: st.follow, onchange: (e) => { st.follow = e.target.checked; } }), 'Seguir el texto al reproducir'),
      button(syncMode ? 'Terminar de sincronizar' : 'Sincronizar a mano…', () => { syncMode = !syncMode; drawSyncBar(); drawSide(); }, syncMode ? '' : 'secundario',
        { title: 'Haz clic en el texto donde empieza lo que se oye en el instante actual' }),
      h('span.tenue', points.length ? `${points.length} marcas de tiempo` : 'sin marcas de tiempo'),
      syncMode ? h('span.aviso.atencion', 'Pausa en el instante en que empieza una frase y haz clic en esa frase.') : h('span.tenue', 'Clic en el texto: ir a ese momento. Selecciona texto para codificarlo.'));
    ui.transcript && ui.transcript.classList.toggle('modo-sincronizar', syncMode);
  }

  async function addPoint(pos) {
    const t = nowMs();
    const next = points.filter((p) => p.position !== pos).concat([{ position: pos, ms: t }]).sort((a, b) => a.position - b.position);
    const r = await guard(() => rpc('sync.save', { source_guid: guid, points: next }));
    if (r) { toast(`Marca en ${fmt(t, true)}.`); await load(true); }
  }

  // ------------------------------------------------------------ panel lateral

  function drawSide() {
    if (!ui.side) return;
    const code = codeOf(st.code);
    const parts = [];
    const ts = media.kind !== 'image' ? textSelection() : null;
    if (sel && media.kind === 'image') {
      parts.push(h('div.tarjeta', h('h3', 'Región nueva'), h('p', `${sel.w} × ${sel.h} px en (${sel.x}, ${sel.y})`),
        h('div.fila', button(code ? `Codificar con «${code.name}»` : 'Elige un código', () => codeRegion({ region: sel }), '', { disabled: !code }),
          button('Descartar', () => { sel = null; drawRegions(); drawSide(); }, 'secundario'))));
    }
    if (sel && media.kind !== 'image') {
      parts.push(h('div.tarjeta', h('h3', 'Intervalo nuevo'), h('p', `${fmt(sel.start_ms, true)} – ${fmt(sel.end_ms, true)} (${Q.fmtNum((sel.end_ms - sel.start_ms) / 1000, 1)} s)`),
        h('div.fila', button(code ? `Codificar con «${code.name}»` : 'Elige un código', () => codeRegion({ time: sel }), '', { disabled: !code }),
          button('Escuchar', () => playRange(sel), 'secundario'),
          button('Descartar', () => { sel = null; drawTimeline(); drawSide(); }, 'secundario'))));
    }
    if (ts) {
      parts.push(h('div.tarjeta', h('h3', 'Texto seleccionado'), h('p.cita', ts.text.length > 160 ? ts.text.slice(0, 160) + '…' : ts.text),
        h('div.fila', button(code ? `Codificar con «${code.name}»` : 'Elige un código', () => codeText(ts), '', { disabled: !code }))));
    }
    const picked = ui.picked && src.selections.find((s) => s.guid === ui.picked);
    if (picked && picked.codings && picked.codings.length) {
      const where = picked.kind === 'region' ? `Región ${picked.region.w} × ${picked.region.h} px en (${picked.region.x}, ${picked.region.y})`
        : `Intervalo ${fmt(picked.time.start_ms, true)} – ${fmt(picked.time.end_ms, true)}`;
      parts.push(h('div.tarjeta', h('h3', where),
        picked.codings.map((c) => h('div.fila', Q.chip(colorOf(c.code_guid), (codeOf(c.code_guid) || {}).path || '?'),
          button('Quitar', () => removeCoding(c.guid), 'chico secundario'))),
        h('div.fila',
          code && !picked.codings.some((c) => c.code_guid === code.guid) ? button(`Agregar «${code.name}»`, () => codeRegion(picked.kind === 'region' ? { region: picked.region } : { time: picked.time }), 'chico') : null,
          picked.kind === 'time' ? button('Escuchar', () => playRange(picked.time), 'chico secundario') : null,
          button('Escribir memo…', () => host('openPanel', { kind: 'memo', args: { targets: [{ type: 'selection', guid: picked.guid }], label: where } }), 'chico secundario'))));
    }
    if (syncMode) {
      parts.push(h('div.tarjeta', h('h3', 'Marcas de tiempo'),
        points.length ? h('div', points.map((p) => h('div.fila',
          h('span', fmt(p.ms, true)), h('span.tenue', '«' + cp(src.text).slice(p.position, p.position + 30).join('').replace(/\n/g, ' ') + '…»'),
          button('Quitar', async () => { if (await guard(() => rpc('sync.save', { source_guid: guid, points: points.filter((x) => x !== p) }))) await load(true); }, 'chico secundario')))) : h('p.tenue', 'Aún no hay marcas.')));
    }
    if (!parts.length) {
      parts.push(h('p.nota', media.kind === 'image'
        ? 'Marca una región arrastrando sobre la imagen.'
        : 'Marca un intervalo (botones Marcar inicio y Marcar final, o arrastrando sobre la línea de tiempo) o selecciona texto de la transcripción.'));
    }
    put(ui.side, parts);
  }

  function playRange(t) {
    if (!player) return;
    seek(t.start_ms);
    void player.play();
    const stop = () => { if (player.currentTime * 1000 >= t.end_ms) { player.pause(); player.removeEventListener('timeupdate', stop); } };
    player.addEventListener('timeupdate', stop);
  }

  async function codeRegion(shape) {
    if (!st.code) { toast('Primero elige un código.'); return; }
    const r = await guard(() => rpc('coding.addRegion', { source_guid: guid, code_guid: st.code, ...shape }));
    if (r) { sel = null; ui.picked = r.selection.guid; toast(`Codificado con «${(codeOf(st.code) || {}).name}».`); await load(true); }
  }
  async function codeText(ts) {
    const r = await guard(() => rpc('coding.add', { source_guid: guid, start: ts.start, end: ts.end, code_guid: st.code }));
    if (r) { window.getSelection().removeAllRanges(); toast(`Codificado con «${(codeOf(st.code) || {}).name}».`); await load(true); }
  }
  async function removeCoding(g) {
    const r = await guard(() => rpc('coding.remove', { guid: g }));
    if (r) { toast('Codificación quitada.'); await load(true); }
  }

  // ------------------------------------------------------------ lista

  function drawList() {
    if (!ui.list) return;
    if (!segs.length) { put(ui.list, h('p.tenue', 'Aún no hay codificaciones en esta fuente.')); return; }
    const kinds = { region: 'Región', time: 'Intervalo', text: 'Texto' };
    put(ui.list, Q.table(segs.map((s) => ({ ...s, tipo: kinds[s.kind || 'text'] })), [
      { key: 'tipo', label: 'Tipo' },
      { key: 'code_path', label: 'Código', fmt: (v, r) => Q.chip(colorOf(r.code_guid), v) },
      { key: 'text', label: 'Dónde / texto', fmt: (v) => (v.length > 140 ? v.slice(0, 140) + '…' : v) },
      { key: 'coder', label: 'Quién' },
      { key: 'coding_guid', label: '', fmt: (v, r) => h('span', button('Ir', () => applyFocus(r), 'chico secundario'), ' ', button('Quitar', () => removeCoding(v), 'chico secundario')) },
    ]));
  }

  function applyFocus(f) {
    if (f.region || f.kind === 'region') {
      const s = src.selections.find((x) => x.kind === 'region' && x.region && f.region && x.region.x === f.region.x && x.region.y === f.region.y && x.region.w === f.region.w && x.region.h === f.region.h);
      if (s) ui.picked = s.guid;
      drawRegions(); drawSide();
      if (ui.box) ui.box.scrollIntoView({ block: 'nearest' });
    } else if (f.time || f.kind === 'time') {
      const s = src.selections.find((x) => x.kind === 'time' && f.time && x.time.start_ms === f.time.start_ms && x.time.end_ms === f.time.end_ms);
      if (s) ui.picked = s.guid;
      seek(f.time.start_ms); drawTimeline(); drawSide();
    } else if (f.start !== undefined && ui.transcript) {
      const k = segAt(f.start);
      if (k >= 0) seek(points[k].ms);
      const el = [...ui.transcript.querySelectorAll('.trozo')].find((x) => Number(x.getAttribute('data-a')) >= f.start);
      if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('destello'); setTimeout(() => el.classList.remove('destello'), 1500); }
    }
  }

  load();
})();
