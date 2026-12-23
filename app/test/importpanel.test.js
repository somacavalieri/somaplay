// importpanel.test.js — what the import panel says in each moment.
//
// The assertions use the literal Portuguese copy, not t(key): t() falls back to
// the key itself, so `html.includes(t('x'))` would pass even with the key
// missing from both tables.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { renderPainelImportacao } from '../js/render/importpanel.js';
import { setLang } from '../js/i18n.js';

beforeEach(() => setLang('pt'));

const AGORA = 1_000_000;
const arq = (nome, estado, extra = {}) => ({ nome, tamanho: 1e6, estado, erro: null, feitos: 0, total: 0, ...extra });
const sessao = (extra) => ({
  modo: 'merge', fase: 'rodando', inicio: AGORA - 5000, fim: null, arquivos: [],
  lendoDesde: null, trocando: false, avisos: [], resultado: null, erroTroca: null, cancelar: false, ...extra,
});

test('replace that did not complete: the first thing it says is that nothing changed', () => {
  const html = renderPainelImportacao(sessao({
    modo: 'replace', fase: 'fim', fim: AGORA,
    arquivos: [arq('a.somaplay', 'pronto'), arq('livro.somaplay', 'falhou', { erro: { codigo: 'leitura', params: {} } })],
  }), AGORA);
  assert.ok(html.includes('Sua biblioteca continua exatamente como estava'));
  assert.ok(html.includes('data-a="impEscolher"'));
  assert.ok(html.includes('O arquivo não chegou ao app'));
});

// The minute between the picker closing and the app getting the file used to be
// a blank screen, and the way out only showed up after 20 s of it.
test('before the app even has the file: what is happening, for how long, the way out and the way around', () => {
  const html = renderPainelImportacao({ fase: 'entregando', modo: 'merge', desde: AGORA - 65_000 }, AGORA);
  assert.ok(html.includes('Esperando o arquivo'));
  assert.ok(html.includes('1 min 5 s'));
  assert.ok(html.includes('data-a="impCancelar"'));
  assert.ok(html.includes('Fazer o download'));
  assert.ok(html.includes('Downloads'));
});

test('waiting for the first byte of a file: its name, and the same way around from the first second', () => {
  const html = renderPainelImportacao(sessao({
    arquivos: [arq('backup.somaplay', 'lendo', { tamanho: null })], lendoDesde: AGORA - 1000,
  }), AGORA);
  assert.ok(html.includes('Esperando o arquivo'));
  assert.ok(html.includes('backup'));
  assert.ok(html.includes('Fazer o download'));
  assert.ok(!html.includes('0 KB'), 'the size is not known yet, and unknown is not zero');
});

// Files already on the device arrive in milliseconds. A whole panel that comes
// and goes between one and the next is a flicker, 36 times in a repertoire.
test('a file that arrives right away never puts the waiting panel on screen', () => {
  const html = renderPainelImportacao(sessao({
    arquivos: [arq('a.somaplay', 'pronto'), arq('b.somaplay', 'lendo', { tamanho: null })], lendoDesde: AGORA - 50,
  }), AGORA);
  assert.ok(html.includes('Importando 2 arquivos'));
  assert.ok(!html.includes('Fazer o download'));
});

// The panel is redrawn every second for the clock. Without this the bar starts
// over each time, and a wait of minutes looks stuck in a loop.
test('the waiting bar keeps moving across redraws instead of starting over', () => {
  const em = (agora) => Number(renderPainelImportacao({ fase: 'entregando', modo: 'merge', desde: AGORA }, agora).match(/--t:-(\d+)ms/)[1]);
  for (const ciclo of [1400, 1600, 2000]) {   // the panel's three animations, in app.css
    for (let i = 0; i < 90; i++) {
      const antes = em(AGORA + i * 1000) % ciclo;
      assert.equal((antes + 1000) % ciclo, em(AGORA + (i + 1) * 1000) % ciclo);
    }
  }
});

test('Android still busy with a file that was given up on: says what will happen, and how not to wait', () => {
  const html = renderPainelImportacao({ fase: 'fila', modo: 'merge', desde: AGORA - 3000 }, AGORA);
  assert.ok(html.includes('O Android ainda está ocupado'));
  assert.ok(html.includes('abrir sozinho'));
  assert.ok(html.includes('Feche o app e abra de novo'));
  assert.ok(html.includes('data-a="impCancelar"'));
});

const naoChegou = (extra = {}) => sessao({
  fase: 'fim', fim: AGORA, repetiveis: 1,
  arquivos: [arq('backup.somaplay', 'falhou', { tamanho: null, erro: { codigo: 'leitura', params: { tem: 0 } } })], ...extra,
});

test('a file that did not arrive: the steps that work, naming the button on the screen', () => {
  const html = renderPainelImportacao(naoChegou(), AGORA);
  assert.ok(html.includes('O arquivo não chegou ao app'));
  assert.ok(!html.includes('não é um backup'));
  assert.ok(html.includes('Abra o app do Google Drive'));
  assert.ok(html.includes('toque em "Escolher de novo" e pegue o arquivo na pasta Downloads'));
  assert.ok(html.includes('data-a="impEscolher"'));
  assert.ok(html.includes('data-a="impTentar"'));
});

test('several files that did not arrive: the steps name that button', () => {
  const erro = { codigo: 'leitura', params: { tem: 0 } };
  const html = renderPainelImportacao(naoChegou({ arquivos: [arq('a.somaplay', 'falhou', { erro }), arq('b.somaplay', 'falhou', { erro })] }), AGORA);
  assert.ok(html.includes('toque em "Escolher de novo os 2 que faltam" e pegue os arquivos na pasta Downloads'));
});

test('"Tentar de novo" only when the app can still read the files', () => {
  assert.ok(!renderPainelImportacao(naoChegou({ repetiveis: 0 }), AGORA).includes('impTentar'));
});

test('a replace missing a file offers the same steps and the same second try', () => {
  const html = renderPainelImportacao(naoChegou({ modo: 'replace' }), AGORA);
  assert.ok(html.includes('Sua biblioteca continua exatamente como estava'));
  assert.ok(html.includes('toque em "Escolher o que falta" e pegue o arquivo na pasta Downloads'));
  assert.ok(html.includes('data-a="impTentar"'));
});

test('a file that is simply not a backup gets no lesson about Google Drive', () => {
  const html = renderPainelImportacao(naoChegou({
    repetiveis: 0, arquivos: [arq('foto.somaplay', 'falhou', { erro: { codigo: 'naoSomaplay', params: {} } })],
  }), AGORA);
  assert.ok(!html.includes('Abra o app do Google Drive'));
});

test('a download that broke halfway says where it stopped', () => {
  const html = renderPainelImportacao(naoChegou({
    arquivos: [arq('livro.somaplay', 'falhou', { erro: { codigo: 'leitura', params: { tem: 120e6, declara: 301e6 } } })],
  }), AGORA);
  assert.ok(html.includes('O arquivo parou de chegar em 120 MB de 301 MB'));
});

test('an empty file, and a file cut in its header, say so without inventing numbers', () => {
  const com = (codigo) => renderPainelImportacao(naoChegou({
    arquivos: [arq('x.somaplay', 'falhou', { tamanho: null, erro: { codigo, params: {} } })],
  }), AGORA);
  assert.ok(com('vazio').includes('O arquivo chegou vazio'));
  assert.ok(com('incompleto').includes('O arquivo está incompleto. O download ou o upload não terminou.'));
});

test('totals while some sizes are still unknown: files done, and how much so far', () => {
  const html = renderPainelImportacao(sessao({
    arquivos: [arq('a.somaplay', 'pronto', { tamanho: 52e6 }), arq('b.somaplay', 'copiando', { tamanho: 100e6, feitos: 50e6, total: 100e6 }),
      arq('c.somaplay', 'esperando', { tamanho: null }), arq('d.somaplay', 'esperando', { tamanho: null })],
  }), AGORA);
  assert.ok(html.includes('1 de 4 arquivos'));
  assert.ok(html.includes('102 MB até agora'));
  assert.ok(html.includes('width:38%'), 'one file and a half out of four');
  assert.ok(!html.includes('0 KB'));
});

const largura = (html) => Number(html.match(/imp-bar big"><i style="width:(\d+)%/)[1]);

test('the bar never goes back: not when a file fails, not when a big file follows a small one', () => {
  const passos = [
    [arq('a.somaplay', 'copiando', { tamanho: 5e6, feitos: 4e6, total: 5e6 }), arq('b.somaplay', 'esperando', { tamanho: null }), arq('c.somaplay', 'esperando', { tamanho: null })],
    [arq('a.somaplay', 'pronto', { tamanho: 5e6 }), arq('b.somaplay', 'copiando', { tamanho: 42e6, feitos: 21e6, total: 42e6 }), arq('c.somaplay', 'esperando', { tamanho: null })],
    [arq('a.somaplay', 'pronto', { tamanho: 5e6 }), arq('b.somaplay', 'falhou', { tamanho: 42e6, feitos: 21e6, total: 42e6 }), arq('c.somaplay', 'esperando', { tamanho: null })],
    [arq('a.somaplay', 'pronto', { tamanho: 5e6 }), arq('b.somaplay', 'falhou', { tamanho: 42e6 }), arq('c.somaplay', 'copiando', { tamanho: 315e6, feitos: 0, total: 315e6 })],
    [arq('a.somaplay', 'pronto', { tamanho: 5e6 }), arq('b.somaplay', 'falhou', { tamanho: 42e6 }), arq('c.somaplay', 'copiando', { tamanho: 315e6, feitos: 300e6, total: 315e6 })],
  ].map((arquivos) => largura(renderPainelImportacao(sessao({ arquivos }), AGORA)));
  assert.deepEqual(passos, [...passos].sort((x, y) => x - y));
  assert.ok(passos.at(-1) > 95, 'and it gets to the end even with a file that failed');
});

test('totals once every size is known: how much of how much', () => {
  const html = renderPainelImportacao(sessao({ arquivos: [arq('b.somaplay', 'copiando', { tamanho: 100e6, feitos: 25e6, total: 100e6 })] }), AGORA);
  assert.ok(html.includes('25 MB de 100 MB'));
  assert.ok(html.includes('width:25%'));
});

test('while it runs there is a way out, and the totals say where it is', () => {
  const html = renderPainelImportacao(sessao({
    arquivos: [arq('a.somaplay', 'pronto'), arq('b.somaplay', 'copiando', { feitos: 5e5, total: 1e6 }), arq('c.somaplay', 'esperando')],
  }), AGORA);
  assert.ok(html.includes('data-a="impCancelar"'));
  assert.ok(html.includes('1 de 3'));
});

test('merge that finished: the result stays, with no Cancel', () => {
  const html = renderPainelImportacao(sessao({
    fase: 'fim', fim: AGORA,
    arquivos: [arq('a.somaplay', 'pronto'), arq('b.somaplay', 'pronto')],
    resultado: { novas: 12, atualizadas: 6157, livrosNovos: 1, livrosJa: 34, listas: 10 },
  }), AGORA);
  assert.ok(html.includes('Pronto, os 2 arquivos entraram'));
  assert.ok(html.includes('6157'));
  assert.ok(!html.includes('impCancelar'));
  assert.ok(html.includes('data-a="impFechar"'));
});

test('after an interruption: dismiss or pick what is missing', () => {
  const html = renderPainelImportacao(sessao({
    fase: 'interrompida', quando: AGORA - 3600e3,
    arquivos: [arq('a.somaplay', 'pronto'), arq('b.somaplay', 'esperando'), arq('c.somaplay', 'copiando')],
  }), AGORA);
  assert.ok(html.includes('A última importação não terminou'));
  assert.ok(html.includes('data-a="impFechar"'));
  assert.ok(html.includes('data-a="impEscolher"'));
});

test('an incomplete file says how much it has and how much it declares', () => {
  const html = renderPainelImportacao(sessao({
    fase: 'fim', fim: AGORA,
    arquivos: [arq('livro.somaplay', 'falhou', { erro: { codigo: 'incompleto', params: { tem: 180e6, declara: 301e6 } } })],
  }), AGORA);
  assert.ok(html.includes('180 MB'));
  assert.ok(html.includes('301 MB'));
});

test('a file name with HTML in it is shown, never run', () => {
  const html = renderPainelImportacao(sessao({ arquivos: [arq('<img src=x>.somaplay', 'copiando', { total: 10 })] }), AGORA);
  assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('<img src=x>'));
});

test('a replace about to swap asks, with the warnings of the whole set', () => {
  const html = renderPainelImportacao(sessao({
    modo: 'replace', fase: 'confirmar-troca',
    arquivos: [arq('a.somaplay', 'pronto')], avisos: ['msg.backup.replaceNoBooks'],
  }), AGORA);
  assert.ok(html.includes('Este arquivo não tem livros') || html.includes('não tem livros'));
  assert.ok(html.includes('data-a="impSubstituir"'));
  assert.ok(html.includes('data-a="impFechar"'));
});

test('a swap that went through and failed after it never says the old library is intact', () => {
  const html = renderPainelImportacao(sessao({
    modo: 'replace', fase: 'fim', fim: AGORA,
    arquivos: [arq('a.somaplay', 'pronto')],
    erroTroca: { codigo: 'posTroca', params: { msg: 'boom' } },
  }), AGORA);
  assert.ok(!html.includes('Sua biblioteca continua exatamente como estava'));
  assert.ok(html.includes('Biblioteca substituída'));
  assert.ok(html.includes('boom'));
});

test('a swap that failed before anything changed says so', () => {
  const html = renderPainelImportacao(sessao({
    modo: 'replace', fase: 'fim', fim: AGORA,
    arquivos: [arq('a.somaplay', 'pronto')],
    erroTroca: { codigo: 'espaco', params: {} },
  }), AGORA);
  assert.ok(html.includes('Sua biblioteca continua exatamente como estava'));
  assert.ok(html.includes('Falta espaço'));
});

test('once the file is here, checking what this device already has is not "waiting on Drive"', () => {
  const html = renderPainelImportacao(sessao({ arquivos: [arq('a.somaplay', 'conferindo')], lendoDesde: null }), AGORA);
  assert.ok(!html.includes('Esperando o arquivo'));
  assert.ok(html.includes('conferindo o que já está aqui'));
  assert.ok(html.includes('data-a="impCancelar"'));
});

test('one book already here is singular', () => {
  const html = renderPainelImportacao(sessao({
    fase: 'fim', fim: AGORA, arquivos: [arq('livro.somaplay', 'pronto')],
    resultado: { novas: 0, atualizadas: 0, livrosNovos: 1, livrosJa: 1, listas: 0 },
  }), AGORA);
  assert.ok(html.includes('1 já estava aqui'));
  assert.ok(!html.includes('1 já estavam aqui'));
});

test('a file of books only does not report zero songs', () => {
  const html = renderPainelImportacao(sessao({
    fase: 'fim', fim: AGORA, arquivos: [arq('livro.somaplay', 'pronto')],
    resultado: { novas: 0, atualizadas: 0, livrosNovos: 1, livrosJa: 0, listas: 0 },
  }), AGORA);
  assert.ok(!html.includes('Músicas'));
  assert.ok(html.includes('Livros'));
});

test('a file that brought nothing still says how many songs it brought', () => {
  const html = renderPainelImportacao(sessao({
    fase: 'fim', fim: AGORA, arquivos: [arq('vazio.somaplay', 'pronto')],
    resultado: { novas: 0, atualizadas: 0, livrosNovos: 0, livrosJa: 0, listas: 0 },
  }), AGORA);
  assert.ok(html.includes('Músicas'));
});
