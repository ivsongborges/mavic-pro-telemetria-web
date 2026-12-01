/* Calculadora de planejamento de missão (Mavic Pro) — funções puras, sem DOM.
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
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MissionCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CAMERA_MAVIC_PRO = {
    nome: 'DJI Mavic Pro (1/2,3", 12 MP)',
    sensorW: 6.17, // mm
    focal: 4.73,   // mm (real, não o equivalente 28 mm)
    fotoW: 4000,   // px
    fotoH: 3000,
  };

  const isNum = (v) => typeof v === 'number' && isFinite(v);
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

  // ---------- geometria básica ----------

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

  // ---------- varredura (grade de linhas paralelas) ----------

  /**
   * Percurso de cobertura de um retângulo largura × comprimento com linhas paralelas ao comprimento.
   * Modelo de "faixas": cada linha é dona de uma faixa de largura passoLinha e cada foto de um trecho
   * de passoFoto (é o que dá N = área / (passoLinha × passoFoto), a conta do material de referência,
   * e o que o Litchi faz). Com `cruzada`, soma uma segunda passada girada 90°. passoFoto = 0 → não
   * conta fotos (vídeo). Não inclui o deslocamento até/de volta ao ponto de decolagem.
   */
  function varredura(largura, comprimento, passoLinha, passoFoto, cruzada) {
    function passada(larg, comp) {
      const linhas = Math.max(1, ceilTol(larg / passoLinha));
      const distancia = linhas * comp + (linhas - 1) * passoLinha;
      const fotosPorLinha = passoFoto > 0 ? Math.max(1, ceilTol(comp / passoFoto)) : 0;
      return { linhas, distancia, fotos: linhas * fotosPorLinha };
    }
    const a = passada(largura, comprimento);
    const b = cruzada ? passada(comprimento, largura) : { linhas: 0, distancia: 0, fotos: 0 };
    return {
      linhas: a.linhas,
      linhasCruzadas: b.linhas,
      distancia: a.distancia + b.distancia,
      fotos: a.fotos + b.fotos,
    };
  }

  /** Estimativa rápida "por área", como no material de referência (sem arredondar linhas). */
  function aproximacaoPorArea(area, passoLinha, passoFoto, cruzada) {
    const k = cruzada ? 2 : 1;
    return {
      distancia: area / passoLinha * k,
      fotos: passoFoto > 0 ? area / (passoLinha * passoFoto) * k : null,
    };
  }

  function bateria(tempoSeg, autonomiaMin, reservaPct) {
    const usavel = autonomiaMin * (1 - reservaPct / 100) * 60;
    return { usavelSeg: usavel, usoPct: usavel > 0 ? tempoSeg / usavel * 100 : Infinity };
  }

  /** Dimensões a cobrir: a área do usuário + a margem da grade em volta (bordas com sobreposição plena). */
  function dimensoes(p) {
    const m = p.margem || 0;
    return { largura: p.largura + 2 * m, comprimento: p.comprimento + 2 * m };
  }

  function errosCamera(e, cam) {
    faixa(e, 'Largura do sensor', cam.sensorW, 1, 50, 'mm');
    faixa(e, 'Distância focal', cam.focal, 1, 100, 'mm');
    faixa(e, 'Largura da foto', cam.fotoW, 100, 20000, 'px');
    faixa(e, 'Altura da foto', cam.fotoH, 100, 20000, 'px');
  }

  function errosBateriaEArea(e, p) {
    faixa(e, 'Largura da área', p.largura, 1, 100000, 'm');
    faixa(e, 'Comprimento da área', p.comprimento, 1, 100000, 'm');
    faixa(e, 'Margem da grade', p.margem === undefined ? 0 : p.margem, 0, 500, 'm');
    faixa(e, 'Autonomia da bateria', p.autonomiaMin, 1, 120, 'min');
    faixa(e, 'Reserva de bateria', p.reservaPct, 0, 90, '%');
    faixa(e, 'Tempo extra', p.extraMin, 0, 120, 'min');
  }

  // ---------- 1) Fotos (mapeamento) ----------

  /**
   * p: { alt, ovFrontal, ovLateral, intervalo, velMax, largura, comprimento, margem?, cruzada,
   *      extraMin, autonomiaMin, reservaPct, cam? }
   */
  function planejarFoto(p) {
    const cam = p.cam || CAMERA_MAVIC_PRO;
    const e = [];
    faixa(e, 'Altitude', p.alt, 1, 500, 'm');
    faixa(e, 'Sobreposição frontal', p.ovFrontal, 0, 95, '%');
    faixa(e, 'Sobreposição lateral', p.ovLateral, 0, 95, '%');
    faixa(e, 'Intervalo entre disparos', p.intervalo, 0.1, 60, 's');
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
    const d = dimensoes(p);
    const v = varredura(d.largura, d.comprimento, passoLinha, passoFoto, p.cruzada);
    const tempoVarredura = v.distancia / vel;
    const tempoTotal = tempoVarredura + p.extraMin * 60;
    const area = p.largura * p.comprimento;
    return {
      ok: true,
      gsdCm: gsdM * 100, footW, footH, passoLinha, passoFoto,
      velIdeal, vel, limitadoPelaVelocidade: velIdeal > p.velMax + 1e-9,
      intervaloEfetivo: passoFoto / vel,
      linhas: v.linhas, linhasCruzadas: v.linhasCruzadas,
      distancia: v.distancia, fotos: v.fotos, area,
      tempoVarredura, tempoTotal,
      bateria: bateria(tempoTotal, p.autonomiaMin, p.reservaPct),
      aproximacao: aproximacaoPorArea(d.largura * d.comprimento, passoLinha, passoFoto, p.cruzada),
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
   *      ovFrontalAlvo, ovLateral, fps, largura, comprimento, cruzada, extraMin,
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
    faixa(e, 'Quadros por segundo do vídeo', p.fps, 1, 240, 'fps');
    errosCamera(e, cam);
    errosBateriaEArea(e, p);
    if (e.length) return { ok: false, erros: e };

    const footW = larguraChao(p.alt, cam, p.recorte);
    const footH = footW * p.resH / p.resW;
    const gsdM = footW / p.resW;
    const passoLinha = footW * (1 - p.ovLateral / 100);
    const velMaxSemBorrao = gsdM * p.borraoPx * p.obturador;
    const borraoEsperadoPx = p.vel / p.obturador / gsdM;
    const ovFrontal = 1 - p.vel * p.intervaloExtracao / footH; // pode ser < 0 (há lacunas)
    const intervaloMax = (1 - p.ovFrontalAlvo / 100) * footH / p.vel;
    const d = dimensoes(p);
    const v = varredura(d.largura, d.comprimento, passoLinha, 0, p.cruzada);
    const tempoVarredura = v.distancia / p.vel;
    const tempoTotal = tempoVarredura + p.extraMin * 60;
    return {
      ok: true,
      gsdCm: gsdM * 100, footW, footH, passoLinha,
      velMaxSemBorrao, borraoEsperadoPx,
      ovFrontalPct: ovFrontal * 100, intervaloMax,
      aCadaNQuadros: Math.max(1, Math.round(p.intervaloExtracao * p.fps)),
      linhas: v.linhas, linhasCruzadas: v.linhasCruzadas, distancia: v.distancia,
      area: p.largura * p.comprimento,
      tempoVarredura, tempoTotal,
      quadros: Math.ceil(tempoVarredura / p.intervaloExtracao) + 1,
      bateria: bateria(tempoTotal, p.autonomiaMin, p.reservaPct),
    };
  }

  // ---------- 3) Vídeo para detecção de pessoas ----------

  /** Altitude máxima (m) para que uma pessoa ocupe ao menos minPx pixels no quadro processado. */
  function altitudeMaximaPessoas(larguraModeloPx, pessoaM, minPx, cam, recorte) {
    const k = cam.sensorW / (cam.focal * (recorte || 1)); // largura no chão por metro de altitude
    return larguraModeloPx * pessoaM / (minPx * k);
  }

  /**
   * p: { alt, larguraModeloPx, pessoaM, minPx, vel, fpsModelo, minDeteccoes, aspecto (altura/largura),
   *      recorte, ovLateral, largura, comprimento, cruzada, extraMin, autonomiaMin, reservaPct, cam? }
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
    const d = dimensoes(p);
    const v = varredura(d.largura, d.comprimento, passoLinha, 0, p.cruzada);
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
      area: p.largura * p.comprimento,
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
    CAMERA_MAVIC_PRO,
    larguraChao, gsd, altitudeParaGsd, varredura, aproximacaoPorArea,
    planejarFoto, tabelaAltitudes, planejarVideoMapa,
    altitudeMaximaPessoas, planejarPessoas, tabelaAltitudeMaxima,
    formatarTempo,
  };
});
