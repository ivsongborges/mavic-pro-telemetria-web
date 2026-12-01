/* Calculadora de planejamento de missão — funções puras, sem DOM.
 *
 * As contas seguem o material de referência (conversa sobre mapeamento com o Litchi):
 *   GSD            = altitude × largura do sensor / (focal × largura da imagem em px)
 *   área no chão   = GSD × px (largura) × GSD × px (altura)
 *   entre linhas   = largura no chão × (1 − sobreposição lateral)
 *   entre fotos    = altura no chão  × (1 − sobreposição frontal)
 *   velocidade     = espaçamento entre fotos / intervalo entre disparos
 *   tempo          = distância voada / velocidade
 *   vídeo: vel. máx. = GSD × borrão aceito (px) × obturador (1/N s)
 *   pessoas: altitude máx. = largura do quadro (px) × largura da pessoa / (px mínimos × largura/altitude)
 *
 * Unidades: metros, segundos, graus, px. GSD é devolvido em cm/px (gsdCm).
 * Usado no navegador (window.MissionCalc) e em Node (require) — veja tests/.
 *
 * Geometria: a área a cobrir pode ser um retângulo (largura × comprimento) ou um polígono desenhado no
 * mapa (pontos em metros, x = leste, y = norte). Os dois passam pela MESMA rotina de varredura
 * (passadaPoligono): o retângulo é só um polígono de 4 vértices.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MissionCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- catálogo de drones ----------
  // sensorW/focal em mm (focal REAL, não o equivalente de 35 mm). equiv35 e fovOficial são os números
  // que a DJI publica e servem só de conferência (fovDiagonal/equivalente35 recalculam a partir do sensor).
  const DRONES = {
    'mavic-pro': {
      id: 'mavic-pro',
      nome: 'DJI Mavic Pro',
      camera: {
        nome: 'Câmera do Mavic Pro (CMOS 1/2,3", 12 MP)',
        sensorW: 6.17, focal: 4.73, fotoW: 4000, fotoH: 3000,
        equiv35: 26, fovOficial: 78.8,
      },
      obturador: 'eletrônico (rolling shutter)',
      autonomiaMin: 27,   // DJI: 27 min sem vento a 25 km/h constantes
      velMax: 15,         // padrão do material de referência; a DJI informa 65 km/h (≈ 18 m/s) em modo Esportivo
      velMaxFabricante: 65 / 3.6,
      formatosFoto: [
        { id: 'jpeg', nome: 'JPEG', intervaloMin: 2, intervaloPadrao: 2.2 },
        { id: 'raw', nome: 'RAW (DNG) ou JPEG + RAW', intervaloMin: 5, intervaloPadrao: 5 },
      ],
      videoModos: [
        { id: '3840x2160', nome: '4K UHD — 3840×2160', w: 3840, h: 2160, fpsMax: 30 },
        { id: '4096x2160', nome: 'C4K — 4096×2160', w: 4096, h: 2160, fpsMax: 24 },
        { id: '2720x1530', nome: '2,7K — 2720×1530', w: 2720, h: 1530, fpsMax: 30 },
        { id: '1920x1080', nome: 'Full HD — 1920×1080', w: 1920, h: 1080, fpsMax: 96 },
      ],
      notas: [
        'A DJI publica só o equivalente de 35 mm (26 mm). Sensor de 6,17 mm de largura e focal real de 4,73 mm vêm do material de referência; com eles o FOV calculado (≈ 78,4°) fica a 0,4° do oficial (78,8°).',
        'Intervalo mínimo: 2 s em JPEG e 5 s com RAW. Esses valores vêm do suporte e dos fóruns da DJI (manual v2.0), não da página de especificações — confira no seu app.',
        'Obturador eletrônico: ative a correção de rolling shutter no processamento (Pix4D, Metashape e ODM oferecem).',
      ],
    },
    'matrice-4e': {
      id: 'matrice-4e',
      nome: 'DJI Matrice 4E (câmera grande-angular)',
      camera: {
        nome: 'Grande-angular do Matrice 4E (CMOS 4/3", 20 MP)',
        // A DJI NÃO publica o tamanho do sensor em mm nem a focal real: derivados do formato 4/3
        // (Four Thirds, 17,3 × 13,0 mm, fator de recorte 2,0) e do equivalente oficial de 24 mm → 12,0 mm.
        sensorW: 17.3, focal: 12.0, fotoW: 5280, fotoH: 3956,
        equiv35: 24, fovOficial: 84, derivada: true,
      },
      obturador: 'mecânico (2–1/2000 s) ou eletrônico',
      autonomiaMin: 49,   // DJI: 49 min (hélices padrão), sem vento, ~9 m/s, sem carga
      velMax: 21,         // DJI: 21 m/s horizontal (frente), ao nível do mar, sem vento
      velMaxFabricante: 21,
      formatosFoto: [
        { id: 'jpeg', nome: 'JPEG', intervaloMin: 0.5, intervaloPadrao: 0.7 },
        { id: 'raw', nome: 'JPEG + RAW (DNG)', intervaloMin: 2, intervaloPadrao: 2 },
      ],
      // Lista de intervalos que o aplicativo oferece (página de especificações da DJI).
      intervalosApp: {
        jpeg: [0.5, 0.7, 1, 2, 3, 5, 7, 10, 15, 20, 30, 60],
        raw: [2, 3, 5, 7, 10, 15, 20, 30, 60],
      },
      videoModos: [
        { id: '3840x2160', nome: '4K UHD — 3840×2160', w: 3840, h: 2160, fpsMax: 30 },
        { id: '1920x1080', nome: 'Full HD — 1920×1080', w: 1920, h: 1080, fpsMax: 30 },
      ],
      notas: [
        'A DJI publica 4/3", 20 MP, 5280 × 3956, 24 mm equivalente e FOV 84°, mas NÃO o tamanho do sensor em mm nem a focal real. Usamos 17,3 mm (formato 4/3) e 12,0 mm (24 mm ÷ fator de recorte 2,0): o FOV calculado fica em 84,0°, igual ao oficial. Se o manual do seu drone trouxer valores diferentes, ajuste em "Editar câmera".',
        'Obturador mecânico na grande-angular (2–1/2000 s): sem distorção de rolling shutter. A câmera teleobjetiva não é usada para mapeamento.',
        'Intervalo mínimo: 0,5 s em JPEG e 2 s com RAW. A autonomia de 49 min é medida sem vento, a ~9 m/s e sem carga: use uma reserva de bateria generosa.',
      ],
    },
  };
  const CAMERA_MAVIC_PRO = DRONES['mavic-pro'].camera;

  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const rad = (g) => g * Math.PI / 180;
  const grau = (r) => r * 180 / Math.PI;
  const norm180 = (g) => ((g % 180) + 180) % 180;
  // ceil para contar faixas/fotos. Tolera 5% de uma faixa sobrando: o quadro é bem mais largo que a
  // faixa que cada linha "possui" (sobreposição), então uma sobra dessas já fica coberta. Sem isso,
  // 3,008 faixas virariam 4 linhas e o tempo deixaria de cair de forma suave com a altitude.
  const ceilTol = (x) => Math.ceil(x - 0.05);

  /** Registra um erro se v não for número dentro de [min, max]. */
  function faixa(erros, nome, v, min, max, unidade) {
    if (!isNum(v) || v < min || v > max) {
      erros.push(`${nome}: informe um valor entre ${min} e ${max}${unidade ? ' ' + unidade : ''}`);
    }
  }

  // ---------- geometria básica da câmera ----------

  /** Largura coberta no chão (m) por uma imagem que usa a largura inteira do sensor (÷ recorte). */
  function larguraChao(alt, cam, recorte) {
    return alt * cam.sensorW / (cam.focal * (recorte || 1));
  }

  /** GSD em m/px para uma imagem com pxLargura de largura. */
  function gsd(alt, cam, pxLargura, recorte) {
    return larguraChao(alt, cam, recorte) / pxLargura;
  }

  /** Altitude (m) necessária para obter um GSD alvo (m/px). */
  function altitudeParaGsd(gsdM, cam, pxLargura, recorte) {
    return gsdM * pxLargura * cam.focal * (recorte || 1) / cam.sensorW;
  }

  /** Campo de visão diagonal (graus) da câmera, a partir do sensor e da focal reais. */
  function fovDiagonal(cam) {
    const sensorH = cam.sensorW * cam.fotoH / cam.fotoW;
    return grau(2 * Math.atan(Math.hypot(cam.sensorW, sensorH) / (2 * cam.focal)));
  }

  /** Distância focal equivalente em formato 35 mm (mm), a partir do sensor e da focal reais. */
  function equivalente35(cam) {
    const sensorH = cam.sensorW * cam.fotoH / cam.fotoW;
    return cam.focal * Math.hypot(36, 24) / Math.hypot(cam.sensorW, sensorH);
  }

  /** Formato de foto (JPEG, RAW…) de um drone do catálogo; o primeiro se o id não existir. */
  function formatoFoto(drone, id) {
    if (!drone) return null;
    return drone.formatosFoto.find((f) => f.id === id) || drone.formatosFoto[0];
  }

  // ---------- geometria de áreas (polígonos) ----------

  const R_TERRA = 6371008.8; // m, raio médio

  /**
   * Projeta vértices [lat, lng] num plano local em metros (x = leste, y = norte) em torno de `ref`
   * (por padrão a média dos vértices). É uma projeção equiretangular: erro desprezível em áreas de
   * alguns km, e não trata o antimeridiano (±180°).
   */
  function projetar(latlngs, ref) {
    const r = ref || {
      lat: latlngs.reduce((s, q) => s + q[0], 0) / latlngs.length,
      lng: latlngs.reduce((s, q) => s + q[1], 0) / latlngs.length,
    };
    const k = Math.cos(rad(r.lat));
    return { ref: r, pts: latlngs.map((q) => [rad(q[1] - r.lng) * R_TERRA * k, rad(q[0] - r.lat) * R_TERRA]) };
  }

  /** Inverso de projetar: pontos em metros → [lat, lng]. */
  function desprojetar(pts, ref) {
    const k = Math.cos(rad(ref.lat));
    return pts.map((q) => [ref.lat + grau(q[1] / R_TERRA), ref.lng + grau(q[0] / (R_TERRA * k))]);
  }

  function areaPoligono(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(s) / 2;
  }

  function perimetroPoligono(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      s += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return s;
  }

  /** Envoltória convexa (cadeia monótona de Andrew). */
  function envoltoria(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cruz = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const baixo = [];
    for (const q of p) {
      while (baixo.length >= 2 && cruz(baixo[baixo.length - 2], baixo[baixo.length - 1], q) <= 0) baixo.pop();
      baixo.push(q);
    }
    const cima = [];
    for (let i = p.length - 1; i >= 0; i--) {
      const q = p[i];
      while (cima.length >= 2 && cruz(cima[cima.length - 2], cima[cima.length - 1], q) <= 0) cima.pop();
      cima.push(q);
    }
    cima.pop(); baixo.pop();
    return baixo.concat(cima);
  }

  /**
   * Menor retângulo (por área) que envolve o polígono, com qualquer orientação. Devolve o lado maior
   * como `comprimento`, o menor como `largura`, e `rumoGraus` = direção do lado maior em graus a partir
   * do norte, no sentido horário, em [0, 180).
   */
  function retanguloMinimo(pts) {
    const h = envoltoria(pts);
    if (h.length < 2) return { largura: 0, comprimento: 0, area: 0, rumoGraus: 0 };
    let melhor = null;
    for (let i = 0; i < h.length; i++) {
      const a = h[i], b = h[(i + 1) % h.length];
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const c = Math.cos(-ang), s = Math.sin(-ang);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const q of h) {
        const x = q[0] * c - q[1] * s, y = q[0] * s + q[1] * c;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      const w = x1 - x0, hh = y1 - y0;
      if (!melhor || w * hh < melhor.area - 1e-9) melhor = { area: w * hh, w, h: hh, ang };
    }
    const longoNoX = melhor.w >= melhor.h;
    const angLongo = longoNoX ? melhor.ang : melhor.ang + Math.PI / 2; // ângulo matemático (0 = leste)
    return {
      comprimento: Math.max(melhor.w, melhor.h), largura: Math.min(melhor.w, melhor.h),
      area: melhor.area, rumoGraus: norm180(90 - grau(angLongo)),
    };
  }

  /** true se dois vértices não consecutivos têm arestas que se cruzam (polígono inválido para a área). */
  function autoIntersecta(pts) {
    const n = pts.length;
    const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      for (let j = i + 1; j < n; j++) {
        if (j === i + 1 || (i === 0 && j === n - 1)) continue; // arestas vizinhas
        const c = pts[j], d = pts[(j + 1) % n];
        const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
        if (o1 * o2 < 0 && o3 * o4 < 0) return true;
      }
    }
    return false;
  }

  /** Erros de um polígono de área (vazio se estiver ok). */
  function errosPoligono(pts) {
    const e = [];
    if (!Array.isArray(pts) || pts.length < 3 || !pts.every((q) => isNum(q[0]) && isNum(q[1]))) {
      e.push('Área desenhada: precisa de ao menos 3 vértices');
    } else if (areaPoligono(pts) < 1) {
      e.push('Área desenhada: menos de 1 m², confira os vértices');
    } else if (autoIntersecta(pts)) {
      e.push('Área desenhada: o contorno se cruza — redesenhe sem cruzar as arestas');
    }
    return e;
  }

  // ---------- varredura (grade de linhas paralelas) ----------

  /**
   * Uma passada de linhas paralelas ao `rumoGraus` (graus a partir do norte, horário) cobrindo o
   * polígono `pts` (metros). Modelo de "faixas": cada linha é dona de uma faixa de largura ≈ passoLinha
   * e cada foto de um trecho de passoFoto (é o que dá N = área / (passoLinha × passoFoto), a conta do
   * material de referência, e o que o Litchi faz). As linhas ficam no centro de n faixas iguais.
   * `margem` estende a grade em volta (bordas com sobreposição plena). passoFoto = 0 → não conta fotos
   * (vídeo). Em polígonos côncavos a linha voa de ponta a ponta (cruza o vão) e só as partes dentro
   * do polígono (+ margem) contam fotos. Não inclui o deslocamento até/de volta à decolagem.
   * Devolve linhas, distância, fotos e o `caminho` em serpentina (pontos em metros).
   */
  function passadaPoligono(pts, rumoGraus, passoLinha, passoFoto, margem) {
    const m = margem || 0;
    const t = [Math.sin(rad(rumoGraus)), Math.cos(rad(rumoGraus))]; // ao longo das linhas
    const nv = [t[1], -t[0]];                                       // transversal (à direita)
    const P = pts.map((q) => [q[0] * t[0] + q[1] * t[1], q[0] * nv[0] + q[1] * nv[1]]); // (u, v)
    let vmin = Infinity, vmax = -Infinity;
    for (const q of P) { if (q[1] < vmin) vmin = q[1]; if (q[1] > vmax) vmax = q[1]; }
    const Wm = vmax - vmin + 2 * m;
    const n = Math.max(1, ceilTol(Wm / passoLinha));
    const s = Wm / n;
    const eps = 1e-7 * Math.max(1, vmax - vmin);
    const cruzamentos = [];
    let fotos = 0;
    for (let i = 0; i < n; i++) {
      // linhas na faixa de margem (fora do polígono) usam a borda mais próxima
      const v = Math.min(Math.max(vmin - m + (i + 0.5) * s, vmin + eps), vmax - eps);
      const us = [];
      for (let k = 0; k < P.length; k++) {
        const A = P[k], B = P[(k + 1) % P.length];
        if ((A[1] <= v && B[1] > v) || (B[1] <= v && A[1] > v)) us.push(A[0] + (v - A[1]) * (B[0] - A[0]) / (B[1] - A[1]));
      }
      us.sort((x, y) => x - y);
      const segs = [];
      for (let k = 0; k + 1 < us.length; k += 2) {
        const a = us[k] - m, b = us[k + 1] + m;
        if (segs.length && a <= segs[segs.length - 1][1]) segs[segs.length - 1][1] = Math.max(segs[segs.length - 1][1], b);
        else segs.push([a, b]);
      }
      if (!segs.length) continue;
      const contagens = segs.map((sg) => (passoFoto > 0 ? Math.max(1, ceilTol((sg[1] - sg[0]) / passoFoto)) : 0));
      fotos += contagens.reduce((x, y) => x + y, 0);
      cruzamentos.push({ v, ini: segs[0][0], fim: segs[segs.length - 1][1], segs: segs.map((sg, k) => [sg[0], sg[1], contagens[k]]) });
    }
    // Serpentina: o sentido alterna a cada linha, mas com linhas de comprimentos diferentes (polígonos)
    // o ponto de partida muda muito o percurso — escolhe o melhor de 4 variantes (ordem das linhas ×
    // sentido da primeira). Em retângulos, todas dão o mesmo.
    const percurso = (ordem, primeiraIda) => {
      let dist = 0, saida = null;
      const voo = ordem.map((l, i) => {
        const ida = (i % 2 === 0) === primeiraIda;
        const entrada = ida ? l.ini : l.fim;
        if (saida !== null) dist += Math.hypot(entrada - saida, s); // troca de linha
        dist += l.fim - l.ini;
        saida = ida ? l.fim : l.ini;
        return Object.assign({}, l, { idaVolta: ida });
      });
      return { dist, voo };
    };
    let melhor = null;
    for (const ordem of [cruzamentos, cruzamentos.slice().reverse()]) {
      for (const primeiraIda of [true, false]) {
        const c = percurso(ordem, primeiraIda);
        if (!melhor || c.dist < melhor.dist - 1e-9) melhor = c;
      }
    }
    const linhas = melhor ? melhor.voo : [];
    const xy = (u, v) => [u * t[0] + v * nv[0], u * t[1] + v * nv[1]];
    const caminho = [];
    for (const l of linhas) {
      caminho.push(xy(l.idaVolta ? l.ini : l.fim, l.v), xy(l.idaVolta ? l.fim : l.ini, l.v));
    }
    return { linhas: linhas.length, distancia: melhor ? melhor.dist : 0, fotos, caminho, detalhe: { linhas, t, nv } };
  }

  /** Varredura de um retângulo largura × comprimento (linhas paralelas ao comprimento). */
  function varredura(largura, comprimento, passoLinha, passoFoto, cruzada) {
    const ret = (w, l) => [[0, 0], [l, 0], [l, w], [0, w]]; // linhas ao longo de x (rumo 90°)
    const a = passadaPoligono(ret(largura, comprimento), 90, passoLinha, passoFoto, 0);
    const b = cruzada ? passadaPoligono(ret(comprimento, largura), 90, passoLinha, passoFoto, 0)
      : { linhas: 0, distancia: 0, fotos: 0 };
    return {
      linhas: a.linhas, linhasCruzadas: b.linhas,
      distancia: a.distancia + b.distancia, fotos: a.fotos + b.fotos,
    };
  }

  /** Varredura de um polígono (pts em metros); com `cruzada`, soma uma 2ª passada girada 90°. */
  function varreduraPoligono(pts, rumoGraus, passoLinha, passoFoto, margem, cruzada) {
    const a = passadaPoligono(pts, rumoGraus, passoLinha, passoFoto, margem);
    const b = cruzada ? passadaPoligono(pts, rumoGraus + 90, passoLinha, passoFoto, margem)
      : { linhas: 0, distancia: 0, fotos: 0, caminho: [] };
    return {
      linhas: a.linhas, linhasCruzadas: b.linhas,
      distancia: a.distancia + b.distancia, fotos: a.fotos + b.fotos,
      caminho: a.caminho, caminhoCruzado: b.caminho, rumoGraus: norm180(rumoGraus),
    };
  }

  /** Rumo (0–179°) que dá o menor percurso (empate: menos fotos). Busca de 1 em 1°. */
  function melhorRumo(pts, passoLinha, passoFoto, margem, cruzada) {
    let melhor = null;
    for (let r = 0; r < 180; r++) {
      const v = varreduraPoligono(pts, r, passoLinha, passoFoto, margem, cruzada);
      if (!melhor || v.distancia < melhor.distancia - 1e-6 ||
          (Math.abs(v.distancia - melhor.distancia) <= 1e-6 && v.fotos < melhor.fotos)) {
        melhor = { rumo: r, distancia: v.distancia, fotos: v.fotos };
      }
    }
    return melhor.rumo;
  }

  /** Estimativa rápida "por área", como no material de referência (sem arredondar linhas). */
  function aproximacaoPorArea(area, passoLinha, passoFoto, cruzada) {
    const k = cruzada ? 2 : 1;
    return {
      distancia: area / passoLinha * k,
      fotos: passoFoto > 0 ? area / (passoLinha * passoFoto) * k : null,
    };
  }

  /**
   * Margem da grade (m) que dá às bordas a mesma sobreposição do miolo: meia pegada menos meio
   * espaçamento, na direção que pedir mais. (Conferido por simulação em tests/.)
   */
  function margemSugerida(footW, footH, passoLinha, passoFoto) {
    return Math.max(0, (footW - passoLinha) / 2, (footH - passoFoto) / 2);
  }

  function bateria(tempoSeg, autonomiaMin, reservaPct) {
    const usavel = autonomiaMin * (1 - reservaPct / 100) * 60;
    return { usavelSeg: usavel, usoPct: usavel > 0 ? tempoSeg / usavel * 100 : Infinity };
  }

  /**
   * Cobertura da área escolhida: polígono desenhado (p.geom) ou retângulo (largura × comprimento).
   * p.geom = { pts: [[x, y]...] em metros, rumoGraus: número | null (null = automático) }.
   */
  function cobertura(p, passoLinha, passoFoto) {
    const m = p.margem || 0;
    if (p.geom) {
      const rumo = isNum(p.geom.rumoGraus) ? norm180(p.geom.rumoGraus)
        : melhorRumo(p.geom.pts, passoLinha, passoFoto, m, p.cruzada);
      const v = varreduraPoligono(p.geom.pts, rumo, passoLinha, passoFoto, m, p.cruzada);
      const area = areaPoligono(p.geom.pts);
      return Object.assign(v, {
        poligono: true, area,
        areaComMargem: area + perimetroPoligono(p.geom.pts) * m + Math.PI * m * m,
        rumoAutomatico: !isNum(p.geom.rumoGraus),
      });
    }
    const larg = p.largura + 2 * m, comp = p.comprimento + 2 * m;
    return Object.assign(varredura(larg, comp, passoLinha, passoFoto, p.cruzada), {
      poligono: false, area: p.largura * p.comprimento, areaComMargem: larg * comp, caminho: null, rumoGraus: null,
    });
  }

  function errosCamera(e, cam) {
    faixa(e, 'Largura do sensor', cam.sensorW, 1, 50, 'mm');
    faixa(e, 'Distância focal', cam.focal, 1, 100, 'mm');
    faixa(e, 'Largura da foto', cam.fotoW, 100, 20000, 'px');
    faixa(e, 'Altura da foto', cam.fotoH, 100, 20000, 'px');
  }

  function errosBateriaEArea(e, p) {
    if (p.geom) e.push(...errosPoligono(p.geom.pts));
    else {
      faixa(e, 'Largura da área', p.largura, 1, 100000, 'm');
      faixa(e, 'Comprimento da área', p.comprimento, 1, 100000, 'm');
    }
    faixa(e, 'Margem da grade', p.margem === undefined ? 0 : p.margem, 0, 500, 'm');
    faixa(e, 'Autonomia da bateria', p.autonomiaMin, 1, 120, 'min');
    faixa(e, 'Reserva de bateria', p.reservaPct, 0, 90, '%');
    faixa(e, 'Tempo extra', p.extraMin, 0, 120, 'min');
    if (p.geom && isNum(p.geom.rumoGraus)) faixa(e, 'Direção das linhas', p.geom.rumoGraus, 0, 360, '°');
  }

  // ---------- 1) Fotos (mapeamento) ----------

  /**
   * p: { alt, ovFrontal, ovLateral, intervalo, intervaloMin?, velMax, largura, comprimento, margem?, geom?,
   *      cruzada, extraMin, autonomiaMin, reservaPct, cam? }
   */
  function planejarFoto(p) {
    const cam = p.cam || CAMERA_MAVIC_PRO;
    const e = [];
    faixa(e, 'Altitude', p.alt, 1, 500, 'm');
    faixa(e, 'Sobreposição frontal', p.ovFrontal, 0, 95, '%');
    faixa(e, 'Sobreposição lateral', p.ovLateral, 0, 95, '%');
    faixa(e, 'Intervalo entre disparos', p.intervalo, 0.1, 60, 's');
    if (isNum(p.intervalo) && isNum(p.intervaloMin) && p.intervalo < p.intervaloMin - 1e-9) {
      e.push(`Intervalo entre disparos: o mínimo do modelo/formato escolhido é ${p.intervaloMin} s`);
    }
    faixa(e, 'Velocidade máxima do drone', p.velMax, 0.5, 30, 'm/s');
    errosCamera(e, cam);
    errosBateriaEArea(e, p);
    if (e.length) return { ok: false, erros: e };

    const footW = larguraChao(p.alt, cam);
    const footH = footW * cam.fotoH / cam.fotoW;
    const gsdM = footW / cam.fotoW;
    const passoLinha = footW * (1 - p.ovLateral / 100);
    const passoFoto = footH * (1 - p.ovFrontal / 100);
    const velIdeal = passoFoto / p.intervalo;
    const vel = Math.min(velIdeal, p.velMax);
    const v = cobertura(p, passoLinha, passoFoto);
    const tempoVarredura = v.distancia / vel;
    const tempoTotal = tempoVarredura + p.extraMin * 60;
    return {
      ok: true,
      gsdCm: gsdM * 100, footW, footH, passoLinha, passoFoto,
      velIdeal, vel, limitadoPelaVelocidade: velIdeal > p.velMax + 1e-9,
      intervaloEfetivo: passoFoto / vel,
      linhas: v.linhas, linhasCruzadas: v.linhasCruzadas,
      distancia: v.distancia, fotos: v.fotos, area: v.area,
      poligono: v.poligono, rumoGraus: v.rumoGraus, rumoAutomatico: v.rumoAutomatico,
      caminho: v.caminho, caminhoCruzado: v.caminhoCruzado,
      margemSugerida: margemSugerida(footW, footH, passoLinha, passoFoto),
      tempoVarredura, tempoTotal,
      bateria: bateria(tempoTotal, p.autonomiaMin, p.reservaPct),
      aproximacao: aproximacaoPorArea(v.areaComMargem, passoLinha, passoFoto, p.cruzada),
    };
  }

  /** Mesma missão em várias altitudes — mostra como tempo e nº de fotos caem com o quadrado da altitude. */
  function tabelaAltitudes(p, altitudes) {
    return altitudes.map((alt) => {
      const r = planejarFoto(Object.assign({}, p, { alt }));
      return r.ok
        ? { alt, gsdCm: r.gsdCm, passoLinha: r.passoLinha, passoFoto: r.passoFoto, vel: r.vel,
            distancia: r.distancia, fotos: r.fotos, tempoTotal: r.tempoTotal }
        : { alt, erro: true };
    });
  }

  // ---------- 2) Vídeo para mapeamento (extração de quadros) ----------

  /**
   * p: { alt, resW, resH, recorte, obturador (N de 1/N s), borraoPx, vel, intervaloExtracao,
   *      ovFrontalAlvo, ovLateral, fps, fpsMax?, largura, comprimento, geom?, cruzada, extraMin,
   *      autonomiaMin, reservaPct, cam? }
   */
  function planejarVideoMapa(p) {
    const cam = p.cam || CAMERA_MAVIC_PRO;
    const e = [];
    faixa(e, 'Altitude', p.alt, 1, 500, 'm');
    faixa(e, 'Largura do vídeo', p.resW, 320, 8192, 'px');
    faixa(e, 'Altura do vídeo', p.resH, 240, 8192, 'px');
    faixa(e, 'Recorte do sensor', p.recorte, 1, 4, '×');
    faixa(e, 'Obturador (1/N s)', p.obturador, 30, 8000, '');
    faixa(e, 'Borrão aceito', p.borraoPx, 0.1, 20, 'px');
    faixa(e, 'Velocidade de voo', p.vel, 0.5, 30, 'm/s');
    faixa(e, 'Intervalo de extração', p.intervaloExtracao, 0.05, 30, 's');
    faixa(e, 'Sobreposição frontal alvo', p.ovFrontalAlvo, 0, 95, '%');
    faixa(e, 'Sobreposição lateral', p.ovLateral, 0, 95, '%');
    faixa(e, 'Quadros por segundo do vídeo', p.fps, 1, isNum(p.fpsMax) ? p.fpsMax : 240, 'fps');
    errosCamera(e, cam);
    errosBateriaEArea(e, p);
    if (e.length) return { ok: false, erros: e };

    const footW = larguraChao(p.alt, cam, p.recorte);
    const footH = footW * p.resH / p.resW;
    const gsdM = footW / p.resW;
    const passoLinha = footW * (1 - p.ovLateral / 100);
    const passoFotoAlvo = footH * (1 - p.ovFrontalAlvo / 100);
    const velMaxSemBorrao = gsdM * p.borraoPx * p.obturador;
    const borraoEsperadoPx = p.vel / p.obturador / gsdM;
    const ovFrontal = 1 - p.vel * p.intervaloExtracao / footH; // pode ser < 0 (há lacunas)
    const intervaloMax = passoFotoAlvo / p.vel;
    const v = cobertura(p, passoLinha, 0);
    const tempoVarredura = v.distancia / p.vel;
    const tempoTotal = tempoVarredura + p.extraMin * 60;
    return {
      ok: true,
      gsdCm: gsdM * 100, footW, footH, passoLinha,
      velMaxSemBorrao, borraoEsperadoPx,
      ovFrontalPct: ovFrontal * 100, intervaloMax,
      aCadaNQuadros: Math.max(1, Math.round(p.intervaloExtracao * p.fps)),
      linhas: v.linhas, linhasCruzadas: v.linhasCruzadas, distancia: v.distancia,
      area: v.area,
      poligono: v.poligono, rumoGraus: v.rumoGraus, rumoAutomatico: v.rumoAutomatico,
      caminho: v.caminho, caminhoCruzado: v.caminhoCruzado,
      margemSugerida: margemSugerida(footW, footH, passoLinha, passoFotoAlvo),
      tempoVarredura, tempoTotal,
      quadros: Math.ceil(tempoVarredura / p.intervaloExtracao) + 1,
      bateria: bateria(tempoTotal, p.autonomiaMin, p.reservaPct),
    };
  }

  // ---------- 3) Vídeo para detecção de pessoas (BETA) ----------

  /** Altitude máxima (m) para que uma pessoa ocupe ao menos minPx pixels no quadro processado. */
  function altitudeMaximaPessoas(larguraModeloPx, pessoaM, minPx, cam, recorte) {
    const k = cam.sensorW / (cam.focal * (recorte || 1)); // largura no chão por metro de altitude
    return larguraModeloPx * pessoaM / (minPx * k);
  }

  /**
   * p: { alt, larguraModeloPx, pessoaM, minPx, vel, fpsModelo, minDeteccoes, aspecto (altura/largura),
   *      recorte, ovLateral, largura, comprimento, geom?, cruzada, extraMin, autonomiaMin, reservaPct, cam? }
   */
  function planejarPessoas(p) {
    const cam = p.cam || CAMERA_MAVIC_PRO;
    const e = [];
    faixa(e, 'Altitude', p.alt, 1, 500, 'm');
    faixa(e, 'Largura do quadro do modelo', p.larguraModeloPx, 64, 8192, 'px');
    faixa(e, 'Largura da pessoa', p.pessoaM, 0.1, 3, 'm');
    faixa(e, 'Pixels mínimos por pessoa', p.minPx, 1, 500, 'px');
    faixa(e, 'Velocidade de voo', p.vel, 0.5, 30, 'm/s');
    faixa(e, 'Quadros processados por segundo', p.fpsModelo, 0.1, 240, 'fps');
    faixa(e, 'Detecções mínimas por pessoa', p.minDeteccoes, 1, 100, '');
    faixa(e, 'Proporção altura/largura', p.aspecto, 0.2, 2, '');
    faixa(e, 'Recorte do sensor', p.recorte, 1, 4, '×');
    faixa(e, 'Sobreposição lateral', p.ovLateral, 0, 95, '%');
    errosCamera(e, cam);
    errosBateriaEArea(e, p);
    if (e.length) return { ok: false, erros: e };

    const footW = larguraChao(p.alt, cam, p.recorte);
    const footH = footW * p.aspecto;
    const gsdEfetivoM = footW / p.larguraModeloPx;
    const pxPorPessoa = p.pessoaM / gsdEfetivoM;
    const tempoNoQuadro = footH / p.vel;
    const passoLinha = footW * (1 - p.ovLateral / 100);
    const v = cobertura(p, passoLinha, 0);
    const tempoVarredura = v.distancia / p.vel;
    const tempoTotal = tempoVarredura + p.extraMin * 60;
    return {
      ok: true,
      footW, footH, gsdEfetivoCm: gsdEfetivoM * 100,
      pxPorPessoa, pxOk: pxPorPessoa >= p.minPx,
      altMax: altitudeMaximaPessoas(p.larguraModeloPx, p.pessoaM, p.minPx, cam, p.recorte),
      tempoNoQuadro,
      deteccoes: tempoNoQuadro * p.fpsModelo,
      deteccoesOk: tempoNoQuadro * p.fpsModelo >= p.minDeteccoes,
      fpsMinimo: p.minDeteccoes / tempoNoQuadro,
      passoLinha, linhas: v.linhas, linhasCruzadas: v.linhasCruzadas, distancia: v.distancia,
      area: v.area,
      poligono: v.poligono, rumoGraus: v.rumoGraus, rumoAutomatico: v.rumoAutomatico,
      caminho: v.caminho, caminhoCruzado: v.caminhoCruzado,
      tempoVarredura, tempoTotal,
      bateria: bateria(tempoTotal, p.autonomiaMin, p.reservaPct),
    };
  }

  /** Altitude máxima por largura de quadro de modelo (a tabela do material de referência). */
  function tabelaAltitudeMaxima(pessoaM, minPx, cam, recorte, larguras) {
    return (larguras || [640, 1280, 1920, 3840]).map((w) => ({
      larguraPx: w, altMax: altitudeMaximaPessoas(w, pessoaM, minPx, cam || CAMERA_MAVIC_PRO, recorte),
    }));
  }

  // ---------- formatação ----------

  function formatarTempo(seg) {
    if (!isNum(seg) || seg < 0) return '--';
    const s = Math.round(seg);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    if (h) return `${h} h ${String(m).padStart(2, '0')} min`;
    if (m) return `${m} min ${String(r).padStart(2, '0')} s`;
    return `${r} s`;
  }

  return {
    DRONES, CAMERA_MAVIC_PRO,
    larguraChao, gsd, altitudeParaGsd, fovDiagonal, equivalente35, formatoFoto,
    projetar, desprojetar, areaPoligono, perimetroPoligono, envoltoria, retanguloMinimo,
    autoIntersecta, errosPoligono,
    passadaPoligono, varredura, varreduraPoligono, melhorRumo, aproximacaoPorArea, margemSugerida,
    planejarFoto, tabelaAltitudes, planejarVideoMapa,
    altitudeMaximaPessoas, planejarPessoas, tabelaAltitudeMaxima,
    formatarTempo,
  };
});
