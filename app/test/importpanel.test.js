// importpanel.test.js — what the import panel says in each moment.
//
// The assertions use the literal Portuguese copy, not t(key): t() falls back to
// the key itself, so `html.includes(t('x'))` would pass even with the key
// missing from both tables.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { renderPainelImportacao, DICA_DRIVE_MS } from '../js/render/importpanel.js';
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
  assert.ok(html.includes('O Android não conseguiu ler o arquivo'));
});

test('waiting for the first byte: the Drive tip appears only after 20 s', () => {
  assert.equal(DICA_DRIVE_MS, 20000);
  const esperando = (ms) => renderPainelImportacao(sessao({
    arquivos: [arq('backup.somaplay', 'lendo')], lendoDesde: AGORA - ms,
  }), AGORA);
  assert.ok(esperando(25000).includes('Fazer download'));
  assert.ok(!esperando(5000).includes('Fazer download'));
  assert.ok(esperando(5000).includes('Esperando o arquivo'));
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
