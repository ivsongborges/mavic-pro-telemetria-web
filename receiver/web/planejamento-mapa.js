/* Mapa do planejamento: desenhar a área a mapear/percorrer (polígono) e mostrar o percurso planejado.
 *
 * Só navegador; depende do Leaflet (window.L). Não calcula nada de missão: devolve os vértices
 * [lat, lng] por `aoMudar` e recebe de volta o percurso para desenhar (`setPlano`). As contas
 * (área, retângulo mínimo, varredura) ficam em planejamento-calc.js.
 *
 *   const mapa = MissionMap.criar({ el, aoMudar(vertices|null), aoMudarModo(modo), aoMudarSelecao(bool) });
 *   mapa.iniciarDesenho()  clique no mapa para marcar vértices; clique no 1º ponto (ou "concluir") fecha
 *   mapa.setPoligono(vertices, ajustarVista)   restaura um desenho salvo
 *   mapa.setPlano([{ pts: [[lat, lng]...], cor, tracejado }])   desenha o percurso planejado
 */
(function (root) {
  'use strict';

  function criar(opts) {
    const L = root.L;
    const mapa = L.map(opts.el, { zoomControl: true }).setView(opts.centro || [-15.78, -47.93], opts.zoom || 4);
    const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' });
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, attribution: 'Imagens &copy; Esri' });
    osm.addTo(mapa);
    L.control.layers({ 'Mapa (OpenStreetMap)': osm, 'Satélite (Esri)': sat }, null, { position: 'topright' }).addTo(mapa);
    L.control.scale({ metric: true, imperial: false }).addTo(mapa);

    const camadaDesenho = L.layerGroup().addTo(mapa);   // contorno em andamento
    const camadaPoligono = L.layerGroup().addTo(mapa);  // polígono fechado + vértices editáveis
    const camadaPlano = L.layerGroup().addTo(mapa);     // percurso planejado

    let pts = [];            // vértices [lat, lng]
    let modo = 'ocioso';     // 'ocioso' | 'desenhando'
    let selecionado = -1;    // vértice selecionado (para excluir)
    let elastico = null;     // linha do último ponto até o cursor, enquanto desenha

    const notificar = (fn, ...a) => { if (typeof fn === 'function') fn(...a); };
    const copia = () => pts.map((q) => [q[0], q[1]]);
    const iconeVertice = (sel) => L.divIcon({ className: 'vtx' + (sel ? ' sel' : ''), iconSize: [18, 18], iconAnchor: [9, 9] });
    const iconeMeio = L.divIcon({ className: 'mid', iconSize: [12, 12], iconAnchor: [6, 6] });

    function definirModo(m) {
      modo = m;
      opts.el.classList.toggle('desenhando', m === 'desenhando');
      if (m === 'desenhando') mapa.doubleClickZoom.disable(); else mapa.doubleClickZoom.enable();
      notificar(opts.aoMudarModo, m);
    }

    // ---------- desenho em andamento ----------
    function renderDesenho() {
      camadaDesenho.clearLayers();
      elastico = null;
      if (!pts.length) return;
      L.polyline(pts, { color: '#fbbf24', weight: 3, dashArray: '6 6' }).addTo(camadaDesenho);
      pts.forEach((p, i) => L.circleMarker(p, {
        radius: i === 0 ? 8 : 5, color: '#fff', weight: 2, fillColor: i === 0 ? '#34d399' : '#fbbf24', fillOpacity: 1, interactive: false,
      }).addTo(camadaDesenho));
      elastico = L.polyline([pts[pts.length - 1], pts[pts.length - 1]], { color: '#fbbf24', weight: 2, opacity: .6, interactive: false })
        .addTo(camadaDesenho);
    }

    mapa.on('mousemove', (ev) => {
      if (modo === 'desenhando' && elastico && pts.length) elastico.setLatLngs([pts[pts.length - 1], ev.latlng]);
    });

    mapa.on('click', (ev) => {
      if (modo !== 'desenhando') return;
      if (pts.length >= 3) { // clicar perto do 1º ponto fecha o contorno
        const a = mapa.latLngToContainerPoint(ev.latlng), b = mapa.latLngToContainerPoint(L.latLng(pts[0]));
        if (a.distanceTo(b) < 14) { concluir(); return; }
      }
      pts.push([ev.latlng.lat, ev.latlng.lng]);
      renderDesenho();
    });

    // ---------- polígono fechado (editável) ----------
    function renderPoligono() {
      camadaPoligono.clearLayers();
      if (pts.length < 3) return;
      const pol = L.polygon(pts, { color: '#38bdf8', weight: 2, fillColor: '#38bdf8', fillOpacity: .15, interactive: false })
        .addTo(camadaPoligono);
      const meios = [];
      const posMeio = (i) => {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      };
      pts.forEach((p, i) => {
        const mk = L.marker(p, { draggable: true, icon: iconeVertice(i === selecionado), keyboard: false }).addTo(camadaPoligono);
        mk.on('click', () => {
          selecionado = selecionado === i ? -1 : i;
          renderPoligono();
          notificar(opts.aoMudarSelecao, selecionado >= 0);
        });
        mk.on('dblclick', (ev) => { L.DomEvent.stop(ev); excluirVertice(i); });
        mk.on('drag', () => {
          const ll = mk.getLatLng();
          pts[i] = [ll.lat, ll.lng];
          pol.setLatLngs(pts);
          meios.forEach((m, k) => m.setLatLng(posMeio(k)));
        });
        mk.on('dragend', () => notificar(opts.aoMudar, copia()));
      });
      pts.forEach((p, i) => {
        const m = L.marker(posMeio(i), { icon: iconeMeio, keyboard: false, title: 'Clique para criar um vértice aqui' })
          .addTo(camadaPoligono);
        m.on('click', () => {
          pts.splice(i + 1, 0, posMeio(i));
          selecionado = i + 1;
          renderPoligono();
          notificar(opts.aoMudarSelecao, true);
          notificar(opts.aoMudar, copia());
        });
        meios.push(m);
      });
    }

    function excluirVertice(i) {
      const k = i === undefined ? selecionado : i;
      if (k < 0 || pts.length <= 3) return false;
      pts.splice(k, 1);
      selecionado = -1;
      renderPoligono();
      notificar(opts.aoMudarSelecao, false);
      notificar(opts.aoMudar, copia());
      return true;
    }

    // ---------- ações ----------
    function iniciarDesenho() {
      pts = []; selecionado = -1;
      camadaPoligono.clearLayers(); camadaPlano.clearLayers(); camadaDesenho.clearLayers();
      notificar(opts.aoMudarSelecao, false);
      notificar(opts.aoMudar, null);   // antes de mudar o modo: quem escuta atualiza a tela e depois mostra a instrução
      definirModo('desenhando');
    }

    function concluir() {
      if (modo !== 'desenhando') return false;
      if (pts.length < 3) return false;
      camadaDesenho.clearLayers();
      definirModo('ocioso');
      renderPoligono();
      notificar(opts.aoMudar, copia());
      return true;
    }

    function desfazer() {
      if (modo !== 'desenhando' || !pts.length) return;
      pts.pop();
      renderDesenho();
    }

    function limpar() {
      pts = []; selecionado = -1;
      camadaDesenho.clearLayers(); camadaPoligono.clearLayers(); camadaPlano.clearLayers();
      notificar(opts.aoMudarSelecao, false);
      notificar(opts.aoMudar, null);
      definirModo('ocioso');
    }

    function setPoligono(vertices, ajustarVista) {
      pts = (vertices || []).map((q) => [q[0], q[1]]);
      selecionado = -1;
      camadaDesenho.clearLayers();
      renderPoligono();
      if (ajustarVista && pts.length >= 3) mapa.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 19 });
    }

    function setPlano(caminhos) {
      camadaPlano.clearLayers();
      (caminhos || []).forEach((c, i) => {
        if (!c.pts || c.pts.length < 2) return;
        L.polyline(c.pts, { color: c.cor || '#34d399', weight: 2, opacity: .9, dashArray: c.tracejado ? '5 5' : null, interactive: false })
          .addTo(camadaPlano);
        if (i === 0) {
          L.circleMarker(c.pts[0], { radius: 6, color: '#fff', weight: 2, fillColor: '#34d399', fillOpacity: 1, interactive: false })
            .bindTooltip('início', { permanent: false }).addTo(camadaPlano);
        }
      });
    }

    function irPara(lat, lng, zoom) {
      mapa.setView([lat, lng], zoom || Math.max(mapa.getZoom(), 17));
    }

    function minhaLocalizacao(cb) {
      if (!navigator.geolocation) { notificar(cb, 'Este navegador não oferece localização.'); return; }
      navigator.geolocation.getCurrentPosition(
        (pos) => { irPara(pos.coords.latitude, pos.coords.longitude, 17); notificar(cb, null); },
        () => notificar(cb, 'Não foi possível obter a localização (permissão negada ou indisponível).'),
        { enableHighAccuracy: true, timeout: 10000 });
    }

    return {
      mapa, iniciarDesenho, concluir, desfazer, limpar, setPoligono, setPlano, irPara, minhaLocalizacao, excluirVertice,
      invalidar: () => mapa.invalidateSize(),
      modo: () => modo,
      vertices: () => copia(),
    };
  }

  root.MissionMap = { criar };
})(typeof self !== 'undefined' ? self : this);
