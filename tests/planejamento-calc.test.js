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

test('as cópias servidas pelo dashboard local e pelo Firebase são idênticas', () => {
  const raiz = path.join(__dirname, '..');
  for (const arq of ['planejamento.html', 'planejamento-calc.js']) {
    const a = fs.readFileSync(path.join(raiz, 'firebase', 'public', arq));
    const b = fs.readFileSync(path.join(raiz, 'receiver', 'web', arq));
    assert.ok(a.equals(b), `${arq} difere entre firebase/public e receiver/web — rode: python tools/sync_planejamento.py`);
  }
});
