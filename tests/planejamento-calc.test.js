// Testes da calculadora de planejamento. Rode com:  node --test tests/
// Os valores esperados vêm do material de referência (Mavic Pro a 31,1 m, 0,5 ha, sobreposição 80/70).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../firebase/public/planejamento-calc.js');

const perto = (real, esperado, tol, msg) =>
  assert.ok(Math.abs(real - esperado) <= tol, `${msg || ''} esperado ≈ ${esperado} (±${tol}), veio ${real}`);

const FOTO = {
  alt: 31.1, ovFrontal: 80, ovLateral: 70, intervalo: 2.2, velMax: 15,
  largura: 70.7, comprimento: 70.7, cruzada: true, extraMin: 0, autonomiaMin: 27, reservaPct: 25,
};

test('GSD e área da foto a 31,1 m (anexo: 1,01 cm/px, ~40,8 × 30,6 m)', () => {
  const r = C.planejarFoto(FOTO);
  assert.equal(r.ok, true);
  perto(r.gsdCm, 1.01, 0.01, 'GSD cm/px');
  perto(r.footW, 40.6, 0.5, 'largura no chão');
  perto(r.footH, 30.4, 0.5, 'altura no chão');
});

test('espaçamentos e velocidade (anexo: 12,2 m entre linhas, 6,1 m entre fotos, 2,8 m/s)', () => {
  const r = C.planejarFoto(FOTO);
  perto(r.passoLinha, 12.2, 0.1, 'entre linhas');
  perto(r.passoFoto, 6.1, 0.1, 'entre fotos');
  perto(r.vel, 2.8, 0.05, 'velocidade');
  assert.equal(r.limitadoPelaVelocidade, false);
});

test('aproximação por área bate com o anexo (≈ 820 m e ≈ 134 fotos para 4993 m² com passagem cruzada)', () => {
  const r = C.planejarFoto(FOTO);
  const a = C.aproximacaoPorArea(4993, r.passoLinha, r.passoFoto, true);
  perto(a.distancia, 820, 5, 'distância por área');
  perto(a.fotos, 134, 1.5, 'fotos por área');
});

test('missão completa fica na mesma ordem de grandeza do anexo (~6 min, ~1 km, 140 fotos no app)', () => {
  const r = C.planejarFoto(FOTO);
  assert.ok(r.distancia > 800 && r.distancia < 1200, `distância ${r.distancia}`);
  perto(r.tempoTotal / 60, 6, 1.5, 'minutos');
  perto(r.fotos, 140, 8, 'fotos (o Litchi mostrou 140)');
  assert.ok(r.bateria.usoPct < 100, 'cabe numa bateria');
});

test('a velocidade é limitada pelo drone e isso é sinalizado', () => {
  const r = C.planejarFoto(Object.assign({}, FOTO, { intervalo: 0.5, velMax: 5 }));
  assert.equal(r.limitadoPelaVelocidade, true);
  assert.equal(r.vel, 5);
  assert.ok(r.intervaloEfetivo > 0.5);
});

test('tempo e fotos caem com o quadrado da altitude (anexo: de 30 para 60 m ≈ ¼)', () => {
  const grande = Object.assign({}, FOTO, { largura: 600, comprimento: 600, cruzada: false });
  const t = C.tabelaAltitudes(grande, [30, 60]);
  const razao = t[1].tempoTotal / t[0].tempoTotal;
  assert.ok(razao > 0.2 && razao < 0.32, `razão ${razao}`);
  assert.ok(t[1].fotos < t[0].fotos / 3);
});

test('a margem da grade aumenta percurso, fotos e tempo', () => {
  const sem = C.planejarFoto(FOTO);
  const com = C.planejarFoto(Object.assign({}, FOTO, { margem: 12 }));
  assert.ok(com.distancia > sem.distancia && com.fotos > sem.fotos && com.tempoTotal > sem.tempoTotal);
  assert.equal(C.planejarFoto(Object.assign({}, FOTO, { margem: -1 })).ok, false);
});

test('subir diminui o tempo de forma monótona (sem degrau artificial)', () => {
  const t = C.tabelaAltitudes(FOTO, [30, 40, 50, 60, 80, 100, 120]);
  for (let i = 1; i < t.length; i++) {
    assert.ok(t[i].tempoTotal <= t[i - 1].tempoTotal + 1e-9, `${t[i - 1].alt} m → ${t[i].alt} m`);
    assert.ok(t[i].fotos <= t[i - 1].fotos, `fotos ${t[i - 1].alt} m → ${t[i].alt} m`);
  }
});

test('altitude para um GSD alvo é o inverso do GSD', () => {
  const alt = C.altitudeParaGsd(0.01, C.CAMERA_MAVIC_PRO, 4000);
  perto(C.gsd(alt, C.CAMERA_MAVIC_PRO, 4000) * 100, 1, 1e-9, 'ida e volta');
  perto(alt, 30.7, 0.1, 'altitude para 1 cm/px');
});

const VIDEO = {
  alt: 31.1, resW: 3840, resH: 2160, recorte: 1, obturador: 500, borraoPx: 1, vel: 5,
  intervaloExtracao: 1, ovFrontalAlvo: 80, ovLateral: 70, fps: 30,
  largura: 70.7, comprimento: 70.7, cruzada: true, extraMin: 0, autonomiaMin: 27, reservaPct: 25,
};

test('vídeo 4K (anexo: 1,06 cm/px e ~23 m de altura no chão)', () => {
  const r = C.planejarVideoMapa(VIDEO);
  assert.equal(r.ok, true);
  perto(r.gsdCm, 1.06, 0.01, 'GSD 4K');
  perto(r.footH, 22.9, 0.3, 'altura no chão em 16:9');
  perto(r.footW, 40.6, 0.5, 'largura no chão');
});

test('vídeo: velocidade máxima sem borrão (anexo: 5,3 m/s a 1/500 s e 10,6 m/s a 1/1000 s)', () => {
  perto(C.planejarVideoMapa(VIDEO).velMaxSemBorrao, 5.3, 0.1, '1/500');
  perto(C.planejarVideoMapa(Object.assign({}, VIDEO, { obturador: 1000 })).velMaxSemBorrao, 10.6, 0.15, '1/1000');
});

test('vídeo: sobreposição frontal a 5 m/s extraindo 1 quadro por segundo (anexo: ≈ 78%)', () => {
  const r = C.planejarVideoMapa(VIDEO);
  perto(r.ovFrontalPct, 78, 1, 'sobreposição frontal');
  assert.equal(r.aCadaNQuadros, 30);
});

test('vídeo: 1 km a 5 m/s leva 200 s (≈ 3,3 min, como no anexo)', () => {
  // área que dá exatamente 1000 m de percurso: 1 linha de 1000 m
  const r = C.planejarVideoMapa(Object.assign({}, VIDEO, { largura: 10, comprimento: 1000, cruzada: false }));
  perto(r.distancia, 1000, 1, 'distância');
  perto(r.tempoVarredura, 200, 1, 'segundos');
});

test('vídeo: velocidade acima do limite de borrão é detectável', () => {
  const r = C.planejarVideoMapa(Object.assign({}, VIDEO, { vel: 10 }));
  assert.ok(r.borraoEsperadoPx > 1.5);
  assert.ok(10 > r.velMaxSemBorrao);
});

test('pessoas: altitude máxima por largura do quadro (anexo: ~12, ~25, ~37 e ~74 m)', () => {
  const t = C.tabelaAltitudeMaxima(0.5, 20, C.CAMERA_MAVIC_PRO, 1);
  assert.deepEqual(t.map((l) => Math.round(l.altMax)), [12, 25, 37, 74]);
});

test('pessoas: a 31 m com quadro de 640 px cada pessoa fica com ≈ 8 px (anexo: 8–9 px)', () => {
  const r = C.planejarPessoas({
    alt: 31, larguraModeloPx: 640, pessoaM: 0.5, minPx: 20, vel: 5, fpsModelo: 5, minDeteccoes: 3,
    aspecto: 9 / 16, recorte: 1, ovLateral: 25, largura: 70.7, comprimento: 70.7, cruzada: false,
    extraMin: 0, autonomiaMin: 27, reservaPct: 25,
  });
  assert.equal(r.ok, true);
  perto(r.pxPorPessoa, 7.9, 0.3, 'px por pessoa');
  assert.equal(r.pxOk, false);
  // espaçamento entre linhas = 1,3 × altitude × (1 − sobreposição)
  perto(r.passoLinha, 1.3 * 31 * 0.75, 0.3, 'entre linhas');
  // tempo no quadro ≈ 0,73 × altitude ÷ velocidade
  perto(r.tempoNoQuadro, 0.73 * 31 / 5, 0.1, 'tempo no quadro');
});

test('pessoas: quadro de 1920 px a 30 m passa nos dois critérios', () => {
  const r = C.planejarPessoas({
    alt: 30, larguraModeloPx: 1920, pessoaM: 0.5, minPx: 20, vel: 3, fpsModelo: 5, minDeteccoes: 3,
    aspecto: 9 / 16, recorte: 1, ovLateral: 25, largura: 100, comprimento: 100, cruzada: false,
    extraMin: 0, autonomiaMin: 27, reservaPct: 25,
  });
  assert.equal(r.pxOk, true);
  assert.equal(r.deteccoesOk, true);
  assert.ok(r.altMax > 30);
});

test('entradas inválidas devolvem erros em vez de números absurdos', () => {
  const r = C.planejarFoto(Object.assign({}, FOTO, { alt: 0, ovFrontal: 100, largura: NaN }));
  assert.equal(r.ok, false);
  assert.ok(r.erros.length >= 3);
  assert.equal(C.planejarVideoMapa(Object.assign({}, VIDEO, { vel: -1 })).ok, false);
});

test('câmera inválida é recusada', () => {
  const ruim = Object.assign({}, C.CAMERA_MAVIC_PRO, { focal: 0 });
  assert.equal(C.planejarFoto(Object.assign({}, FOTO, { cam: ruim })).ok, false);
  assert.equal(C.planejarVideoMapa(Object.assign({}, VIDEO, { cam: Object.assign({}, C.CAMERA_MAVIC_PRO, { sensorW: NaN }) })).ok, false);
});

test('formatarTempo', () => {
  assert.equal(C.formatarTempo(45), '45 s');
  assert.equal(C.formatarTempo(346), '5 min 46 s');
  assert.equal(C.formatarTempo(59.6), '1 min 00 s');
  assert.equal(C.formatarTempo(3725), '1 h 02 min');
  assert.equal(C.formatarTempo(NaN), '--');
});

// ---------- catálogo de drones ----------

const MAVIC = C.DRONES['mavic-pro'];
const M4E = C.DRONES['matrice-4e'];

test('catálogo: o FOV e o equivalente de 35 mm calculados batem com os números oficiais da DJI', () => {
  // Mavic Pro: 78,8° e 26 mm. Matrice 4E (grande-angular): 84° e 24 mm.
  for (const d of [MAVIC, M4E]) {
    perto(C.fovDiagonal(d.camera), d.camera.fovOficial, 0.6, `FOV ${d.nome}`);
    perto(C.equivalente35(d.camera), d.camera.equiv35, 0.6, `equivalente 35 mm ${d.nome}`);
  }
  // o do 4E é uma conferência forte porque sensor e focal foram derivados, não publicados
  perto(C.fovDiagonal(M4E.camera), 84, 0.1, 'FOV 4E');
});

test('catálogo: GSD do Matrice 4E (≈ 2,73 cm/px a 100 m, ou H/36,6) e ida e volta altitude ↔ GSD', () => {
  const cam = M4E.camera;
  perto(C.gsd(100, cam, cam.fotoW) * 100, 2.73, 0.01, 'GSD a 100 m');
  const alt = C.altitudeParaGsd(0.02, cam, cam.fotoW);
  perto(alt, 73.2, 0.2, 'altitude para 2 cm/px');
  perto(C.gsd(alt, cam, cam.fotoW) * 100, 2, 1e-9, 'ida e volta');
  // vídeo 4K com recorte: a relação também é reversível
  const a2 = C.altitudeParaGsd(0.015, cam, 3840, 1.25);
  perto(C.gsd(a2, cam, 3840, 1.25) * 100, 1.5, 1e-9, 'ida e volta no vídeo');
});

test('catálogo: cada drone tem padrões coerentes e gera um plano válido', () => {
  for (const d of [MAVIC, M4E]) {
    for (const f of d.formatosFoto) assert.ok(f.intervaloPadrao >= f.intervaloMin, `${d.nome} ${f.id}`);
    assert.ok(d.velMax <= d.velMaxFabricante + 1e-9, `${d.nome} velMax`);
    const f = d.formatosFoto[0];
    const r = C.planejarFoto({
      cam: d.camera, alt: 60, ovFrontal: 80, ovLateral: 70, intervalo: f.intervaloPadrao, intervaloMin: f.intervaloMin,
      velMax: d.velMax, largura: 200, comprimento: 300, cruzada: false, extraMin: 3, autonomiaMin: d.autonomiaMin, reservaPct: 25,
    });
    assert.equal(r.ok, true, `${d.nome}: ${r.erros}`);
    for (const m of d.videoModos) assert.ok(m.fpsMax >= 24, `${d.nome} ${m.id}`);
  }
});

test('intervalo mínimo por modelo e formato: abaixo do mínimo é recusado, igual ao mínimo passa', () => {
  const base = { alt: 60, ovFrontal: 80, ovLateral: 70, velMax: 21, largura: 100, comprimento: 100, cruzada: false,
    extraMin: 0, autonomiaMin: 49, reservaPct: 25, cam: M4E.camera };
  const jpeg = M4E.formatosFoto[0], raw = M4E.formatosFoto[1];
  assert.equal(C.planejarFoto(Object.assign({}, base, { intervalo: 0.4, intervaloMin: jpeg.intervaloMin })).ok, false);
  assert.equal(C.planejarFoto(Object.assign({}, base, { intervalo: 0.5, intervaloMin: jpeg.intervaloMin })).ok, true);
  // com RAW o mínimo do 4E sobe para 2 s
  const r = C.planejarFoto(Object.assign({}, base, { intervalo: 1, intervaloMin: raw.intervaloMin }));
  assert.equal(r.ok, false);
  assert.match(r.erros.join(' '), /mínimo/);
  // Mavic Pro: 2 s em JPEG, 5 s com RAW
  assert.equal(C.formatoFoto(MAVIC, 'jpeg').intervaloMin, 2);
  assert.equal(C.formatoFoto(MAVIC, 'raw').intervaloMin, 5);
  assert.equal(C.formatoFoto(MAVIC, 'inexistente').id, 'jpeg'); // id desconhecido → o primeiro
});

test('o intervalo do modelo limita a velocidade: 4E (0,5 s) voa bem mais rápido que o Mavic Pro (2 s)', () => {
  const comum = { alt: 30, ovFrontal: 80, ovLateral: 70, largura: 100, comprimento: 100, cruzada: false, extraMin: 0, reservaPct: 25 };
  const mp = C.planejarFoto(Object.assign({}, comum, { cam: MAVIC.camera, intervalo: 2, intervaloMin: 2, velMax: 15, autonomiaMin: 27 }));
  const m4 = C.planejarFoto(Object.assign({}, comum, { cam: M4E.camera, intervalo: 0.5, intervaloMin: 0.5, velMax: 21, autonomiaMin: 49 }));
  assert.ok(m4.vel > 2 * mp.vel, `4E ${m4.vel} vs Mavic ${mp.vel}`);
  assert.equal(mp.limitadoPelaVelocidade, false);
});

test('vídeo: quadros por segundo acima do máximo do modo são recusados', () => {
  const v = Object.assign({}, VIDEO, { fps: 60, fpsMax: 30 });
  assert.equal(C.planejarVideoMapa(v).ok, false);
  assert.equal(C.planejarVideoMapa(Object.assign({}, VIDEO, { fps: 30, fpsMax: 30 })).ok, true);
});

// ---------- geometria de áreas ----------

test('projeção local: 0,001° × 0,001° vale ≈ 12 364 m² no equador e metade a 60° de latitude', () => {
  const quad = (lat) => [[lat, 10], [lat, 10.001], [lat + 0.001, 10.001], [lat + 0.001, 10]];
  perto(C.areaPoligono(C.projetar(quad(0)).pts), 111.195 ** 2, 15, 'equador');
  perto(C.areaPoligono(C.projetar(quad(60)).pts), 111.195 * 111.195 * 0.5, 15, '60°'); // 1° de longitude = cos(60°)·111,2 km
});

test('projeção local: ida e volta devolve os mesmos vértices', () => {
  const ll = [[-23.5505, -46.6333], [-23.5498, -46.6321], [-23.5512, -46.6317]];
  const p = C.projetar(ll);
  const volta = C.desprojetar(p.pts, p.ref);
  volta.forEach((q, i) => { perto(q[0], ll[i][0], 1e-9, 'lat'); perto(q[1], ll[i][1], 1e-9, 'lng'); });
});

test('área e perímetro de polígonos conhecidos', () => {
  perto(C.areaPoligono([[0, 0], [10, 0], [10, 5], [0, 5]]), 50, 1e-9, 'retângulo');
  perto(C.areaPoligono([[0, 0], [10, 0], [0, 6]]), 30, 1e-9, 'triângulo');
  perto(C.areaPoligono([[0, 0], [10, 0], [10, 10], [5, 10], [5, 5], [0, 5]]), 75, 1e-9, 'em L');
  perto(C.perimetroPoligono([[0, 0], [10, 0], [10, 5], [0, 5]]), 30, 1e-9, 'perímetro');
});

const girar = (pts, grausAntiHorario, dx, dy) => {
  const a = grausAntiHorario * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return pts.map((q) => [q[0] * c - q[1] * s + (dx || 0), q[0] * s + q[1] * c + (dy || 0)]);
};

test('menor retângulo: acha 100 × 40 m e a direção do lado maior mesmo girado', () => {
  const ret = [[0, 0], [100, 0], [100, 40], [0, 40]];
  const r0 = C.retanguloMinimo(ret);
  perto(r0.comprimento, 100, 1e-6); perto(r0.largura, 40, 1e-6); perto(r0.rumoGraus, 90, 1e-6, 'lado maior leste-oeste = rumo 90°');
  const r30 = C.retanguloMinimo(girar(ret, 30, 500, -200)); // lado maior a 30° do leste → rumo 60°
  perto(r30.comprimento, 100, 1e-6); perto(r30.largura, 40, 1e-6); perto(r30.rumoGraus, 60, 1e-6, 'rumo');
  const norte = C.retanguloMinimo([[0, 0], [40, 0], [40, 100], [0, 100]]); // lado maior norte-sul
  perto(norte.rumoGraus % 180, 0, 1e-6, 'norte-sul = rumo 0°');
});

test('polígono que se cruza ou tem pouca área é recusado', () => {
  assert.equal(C.autoIntersecta([[0, 0], [10, 10], [10, 0], [0, 10]]), true); // gravata
  assert.equal(C.autoIntersecta([[0, 0], [10, 0], [10, 10], [0, 10]]), false);
  assert.equal(C.autoIntersecta([[0, 0], [10, 0], [10, 10], [5, 10], [5, 5], [0, 5]]), false); // em L
  assert.equal(C.errosPoligono([[0, 0], [10, 0], [10, 10], [0, 10]]).length, 0);
  assert.ok(C.errosPoligono([[0, 0], [10, 0]]).length > 0);
  assert.ok(C.errosPoligono([[0, 0], [0.5, 0], [0.5, 0.5]]).length > 0);
});

test('varredura: um retângulo desenhado, em qualquer posição e rumo, dá o mesmo que largura × comprimento', () => {
  const W = 70.7, L = 120, pl = 12.18, pf = 6.09;
  const ref = C.varredura(W, L, pl, pf, false);
  for (const rot of [0, 23, 90, 141]) {
    const poly = girar([[0, 0], [L, 0], [L, W], [0, W]], rot, 1234, -987);
    // linhas paralelas ao comprimento: o rumo do lado maior
    const rumo = C.retanguloMinimo(poly).rumoGraus;
    const v = C.varreduraPoligono(poly, rumo, pl, pf, 0, false);
    assert.equal(v.fotos, ref.fotos, `fotos a ${rot}°`);
    perto(v.distancia, ref.distancia, ref.distancia * 0.005, `distância a ${rot}°`);
  }
});

test('rumo automático: num retângulo comprido, as linhas seguem (quase) o lado maior e nunca perdem para ele', () => {
  const poly = girar([[0, 0], [300, 0], [300, 40], [0, 40]], 25);
  const lado = C.retanguloMinimo(poly).rumoGraus;
  const r = C.melhorRumo(poly, 12, 6, 0, false);
  const dif = Math.min(Math.abs(r - lado), 180 - Math.abs(r - lado));
  // pode desviar alguns graus do lado maior: com 4 linhas o espaçamento cai a 10 m (limite 12 m),
  // e com 5 linhas levemente inclinadas fica em ~11 m, voando menos
  assert.ok(dif <= 10, `rumo ${r}°, lado maior ${lado}°`);
  const auto = C.varreduraPoligono(poly, r, 12, 6, 0, false).distancia;
  const alinhado = C.varreduraPoligono(poly, lado, 12, 6, 0, false).distancia;
  const perpendicular = C.varreduraPoligono(poly, lado + 90, 12, 6, 0, false).distancia;
  assert.ok(auto <= alinhado + 1e-6, `automático ${auto} vs alinhado ${alinhado}`);
  // nesta geometria o ganho é modesto (~10%): 4 linhas de 300 m × 25 linhas de 40 m + 24 transições de 12 m
  assert.ok(auto <= perpendicular + 1e-6, `automático ${auto} vs perpendicular ${perpendicular}`);
  assert.ok(auto < 0.95 * perpendicular, `automático ${auto} vs perpendicular ${perpendicular}`);
});

test('serpentina: a escolha do sentido não depende de qual lado a linha curta fica (simetria)', () => {
  // retângulo girado: inclinar +3° ou −3° em relação ao lado maior é imagem espelhada → mesmo percurso
  const poly = girar([[0, 0], [300, 0], [300, 40], [0, 40]], 25);
  const lado = C.retanguloMinimo(poly).rumoGraus;
  const mais = C.varreduraPoligono(poly, lado + 3, 12, 6, 0, false);
  const menos = C.varreduraPoligono(poly, lado - 3, 12, 6, 0, false);
  perto(mais.distancia, menos.distancia, 1, 'distância');
  assert.equal(mais.fotos, menos.fotos);
});

test('planejar com polígono: usa a área desenhada e dispensa largura/comprimento', () => {
  const poly = [[0, 0], [150, 0], [150, 100], [60, 100], [60, 40], [0, 40]]; // em L, 10 500 m²...
  const r = C.planejarFoto({
    alt: 50, ovFrontal: 80, ovLateral: 70, intervalo: 2.2, intervaloMin: 2, velMax: 15, margem: 0,
    geom: { pts: poly, rumoGraus: null }, cruzada: false, extraMin: 3, autonomiaMin: 27, reservaPct: 25,
  });
  assert.equal(r.ok, true, String(r.erros));
  assert.equal(r.poligono, true);
  perto(r.area, C.areaPoligono(poly), 1e-9, 'área do desenho');
  assert.ok(r.caminho.length >= 2 * r.linhas);
  assert.equal(r.rumoAutomatico, true);
  // o retângulo que envolve o L é maior, então custa mais percurso do que o polígono
  const env = C.retanguloMinimo(poly);
  const rect = C.planejarFoto({
    alt: 50, ovFrontal: 80, ovLateral: 70, intervalo: 2.2, intervaloMin: 2, velMax: 15, margem: 0,
    largura: env.largura, comprimento: env.comprimento, cruzada: false, extraMin: 3, autonomiaMin: 27, reservaPct: 25,
  });
  assert.ok(r.fotos <= rect.fotos, `${r.fotos} vs ${rect.fotos}`);
  // polígono inválido
  const ruim = C.planejarFoto({ alt: 50, ovFrontal: 80, ovLateral: 70, intervalo: 2.2, velMax: 15, margem: 0,
    geom: { pts: [[0, 0], [10, 10], [10, 0], [0, 10]], rumoGraus: 0 }, cruzada: false, extraMin: 0, autonomiaMin: 27, reservaPct: 25 });
  assert.equal(ruim.ok, false);
});

// ---------- verificação independente: a grade realmente cobre a área? ----------

/** Posições das fotos de uma passada, no referencial (u ao longo, v transversal) da própria passada. */
function posicoesFotos(passada) {
  const { linhas, t, nv } = passada.detalhe;
  const fotos = [];
  for (const l of linhas) for (const [a, b, k] of l.segs) for (let j = 0; j < k; j++) fotos.push([a + (j + 0.5) * (b - a) / k, l.v]);
  return { t, nv, fotos };
}
function dentro(pts, x, y) { // ponto em polígono (par-ímpar)
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    if ((pts[i][1] > y) !== (pts[j][1] > y) &&
        x < (pts[j][0] - pts[i][0]) * (y - pts[i][1]) / (pts[j][1] - pts[i][1]) + pts[i][0]) c = !c;
  }
  return c;
}
/** Quantas imagens cobrem cada ponto de uma grade dentro do polígono. */
function contarImagens(pts, passadas, footW, footH, passo) {
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  const pos = passadas.map(posicoesFotos);
  let min = Infinity, soma = 0, n = 0;
  for (let x = Math.min(...xs) + passo / 2; x < Math.max(...xs); x += passo) {
    for (let y = Math.min(...ys) + passo / 2; y < Math.max(...ys); y += passo) {
      if (!dentro(pts, x, y)) continue;
      let c = 0;
      for (const p of pos) {
        const u = x * p.t[0] + y * p.t[1], v = x * p.nv[0] + y * p.nv[1];
        for (const f of p.fotos) if (Math.abs(u - f[0]) <= footH / 2 && Math.abs(v - f[1]) <= footW / 2) c++;
      }
      min = Math.min(min, c); soma += c; n++;
    }
  }
  return { min, media: soma / n, n };
}

test('cobertura: nenhum ponto da área fica sem foto (retângulo, girado e em L), com ou sem margem', () => {
  const cam = MAVIC.camera;
  const footW = C.larguraChao(31.1, cam), footH = footW * cam.fotoH / cam.fotoW;
  const pl = footW * 0.3, pf = footH * 0.2;
  const formas = {
    retangulo: [[0, 0], [70.7, 0], [70.7, 70.7], [0, 70.7]],
    girado: girar([[0, 0], [120, 0], [120, 45], [0, 45]], 33, 50, 50),
    emL: [[0, 0], [100, 0], [100, 40], [40, 40], [40, 90], [0, 90]],
  };
  for (const [nome, pts] of Object.entries(formas)) {
    for (const margem of [0, 14]) {
      const rumo = C.melhorRumo(pts, pl, pf, margem, false);
      const pas = [C.passadaPoligono(pts, rumo, pl, pf, margem)];
      const c = contarImagens(pts, pas, footW, footH, 1);
      assert.ok(c.min >= 1, `${nome} margem ${margem}: ponto sem cobertura (mín ${c.min})`);
    }
  }
});

test('cobertura: o número de fotos calculado é o das fotos realmente posicionadas', () => {
  const pts = [[0, 0], [100, 0], [100, 40], [40, 40], [40, 90], [0, 90]];
  const p = C.passadaPoligono(pts, 15, 12.18, 6.09, 5);
  assert.equal(posicoesFotos(p).fotos.length, p.fotos);
});

test('margem sugerida: dá às bordas ~ a sobreposição do miolo, e sem margem as bordas ficam bem mais fracas', () => {
  const cam = MAVIC.camera;
  const footW = C.larguraChao(31.1, cam), footH = footW * cam.fotoH / cam.fotoW;
  const pl = footW * 0.3, pf = footH * 0.2;
  const ms = C.margemSugerida(footW, footH, pl, pf);
  perto(ms, 14.2, 0.1, 'margem sugerida (lateral manda)');
  const pts = [[0, 0], [70.7, 0], [70.7, 70.7], [0, 70.7]];
  const nominal = 1 / (0.3 * 0.2); // imagens por ponto com 80% / 70% de sobreposição
  const sem = contarImagens(pts, [C.passadaPoligono(pts, 90, pl, pf, 0)], footW, footH, 1);
  const com = contarImagens(pts, [C.passadaPoligono(pts, 90, pl, pf, ms)], footW, footH, 1);
  assert.ok(sem.min < 0.5 * nominal, `sem margem o pior ponto tem ${sem.min} imagens (nominal ${nominal.toFixed(1)})`);
  assert.ok(com.min >= 0.85 * nominal, `com a margem sugerida o pior ponto tem ${com.min} imagens (nominal ${nominal.toFixed(1)})`);
});

test('passagem cruzada: cada ponto recebe ≈ o dobro de imagens', () => {
  const cam = MAVIC.camera;
  const footW = C.larguraChao(31.1, cam), footH = footW * cam.fotoH / cam.fotoW;
  const pl = footW * 0.3, pf = footH * 0.2;
  const pts = [[0, 0], [70.7, 0], [70.7, 70.7], [0, 70.7]];
  const a = C.passadaPoligono(pts, 90, pl, pf, 14), b = C.passadaPoligono(pts, 0, pl, pf, 14);
  const um = contarImagens(pts, [a], footW, footH, 1), dois = contarImagens(pts, [a, b], footW, footH, 1);
  perto(dois.media / um.media, 2, 0.01, 'razão de imagens');
});

test('as cópias servidas pelo dashboard local e pelo Firebase são idênticas', () => {
  const raiz = path.join(__dirname, '..');
  for (const arq of ['planejamento.html', 'planejamento-calc.js', 'planejamento-mapa.js']) {
    const a = fs.readFileSync(path.join(raiz, 'firebase', 'public', arq));
    const b = fs.readFileSync(path.join(raiz, 'receiver', 'web', arq));
    assert.ok(a.equals(b), `${arq} difere entre firebase/public e receiver/web — rode: python tools/sync_planejamento.py`);
  }
});
