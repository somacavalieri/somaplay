// importacao.test.js — the pure rules behind a queued, resumable import.
//
// Nothing here touches a browser: the queue order, "is this file whole", "what
// is left to copy", "is there room", how an exception becomes something a
// person can act on, and how several files become one library for "Substituir
// tudo". The engine (backup.js) and the runner (importador.js) only call these.
// Design: docs/superpowers/specs/2026-12-05-importacao-robusta-design.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ordenaFila, tamanhoDeclarado, blobsQueFaltam, cabeNoEspaco,
  ErroImportacao, classificaErro, uneManifestos, leRegistro, planoDoExport, posicoesDosBlobs,
  casaEscolhidos, podeTentarDeNovo, arquivosDoRegistro, registroDe, somaResultado,
} from '../js/importacao.js';
import { lerManifest, blobsSoltos } from '../js/backup.js';
import { abreLeitor } from '../js/leitor.js';
import { PARTES_TODAS } from '../js/partes.js';

// A picked file as the rules may see it: a name and nothing else. On Android
// asking for the size can cost the whole download (leitor.js), so it throws.
const f = (name) => ({ name, get size() { throw new Error(`a rule asked for the size of ${name}`); } });

test('ordenaFila: the library goes first and the books last', () => {
  const fila = ordenaFila([f('somaplay-livro-b-2026-12-05.somaplay'), f('somaplay-backup-2026-12-05.somaplay'), f('somaplay-livro-a-2026-12-05.somaplay')]);
  assert.deepEqual(fila.map((x) => x.name),
    ['somaplay-backup-2026-12-05.somaplay', 'somaplay-livro-a-2026-12-05.somaplay', 'somaplay-livro-b-2026-12-05.somaplay']);
});

test('ordenaFila: two files with the same name both stay — they may be different files', () => {
  assert.equal(ordenaFila([f('a'), f('a')]).length, 2);
});

test('tamanhoDeclarado: the header says how long the whole file is', () => {
  assert.equal(tamanhoDeclarado(10, [{ size: 40 }, { size: 50 }]), 100);
  assert.equal(tamanhoDeclarado(10, []), 10);
});

test('blobsQueFaltam: only a blob already here with the same size is skipped', () => {
  const blobs = [{ id: 'a', size: 5 }, { id: 'b', size: 7 }, { id: 'c', size: 9 }];
  // 'b' exists with another size (a copy cut short); 'c' is unknown — the
  // IndexedDB fallback cannot stat a blob, so blobSize answers null.
  const r = blobsQueFaltam(blobs, new Map([['a', 5], ['b', 3], ['c', null]]));
  assert.deepEqual(r.faltam.map((b) => b.id), ['b', 'c']);
  assert.equal(r.bytes, 16);
});

test('cabeNoEspaco: a browser that reports no quota does not block the import', () => {
  assert.deepEqual(cabeNoEspaco(10, { usage: 0, quota: 0 }), { cabe: true, livre: null });
});

test('cabeNoEspaco: needing more than is free does not fit, and says how much is free', () => {
  assert.deepEqual(cabeNoEspaco(60, { usage: 50, quota: 100 }), { cabe: false, livre: 50 });
  assert.equal(cabeNoEspaco(50, { usage: 50, quota: 100 }).cabe, true);
});

test('classificaErro: our own errors keep their code and numbers', () => {
  assert.deepEqual(
    classificaErro(new ErroImportacao('incompleto', { tem: 1, declara: 2 })),
    { codigo: 'incompleto', params: { tem: 1, declara: 2 } },
  );
});

// Reading the picked file only happens in leitor.js, which labels its own
// failures. The same error names coming from anywhere else are this device's
// storage, and "Drive could not download it" would send someone the wrong way.
test('classificaErro: a storage error is not blamed on the file that was picked', () => {
  assert.equal(classificaErro({ name: 'NotReadableError', message: 'x' }).codigo, 'outro');
  assert.equal(classificaErro({ name: 'NotFoundError', message: 'x' }).codigo, 'outro');
});

test('classificaErro: a full disk during the copy becomes "espaco" without numbers', () => {
  assert.deepEqual(classificaErro({ name: 'QuotaExceededError', message: 'x' }), { codigo: 'espaco', params: {} });
});

test('classificaErro: an abort is a cancel, anything else keeps its message', () => {
  assert.equal(classificaErro({ name: 'AbortError', message: 'x' }).codigo, 'cancelado');
  assert.deepEqual(classificaErro(new Error('boom')), { codigo: 'outro', params: { msg: 'boom' } });
});

const biblioteca = () => ({
  partes: PARTES_TODAS,
  artists: [{ id: 'ar1', name: 'Gil' }],
  songs: [
    { id: 's1', artistId: 'ar1', title: 'Sem cifra' },
    { id: 's2', artistId: 'ar1', title: 'Com cifra', createdAt: 7, cifra: { tipo: 'texto', imagens: [], texto: 'x', acordes: [], digitacoes: {} } },
  ],
  lists: [{ id: 'l1', nome: 'Show', musicas: ['s1'] }],
  books: [],
  chordbook: [{ name: 'C' }],
  settings: { awake: true },
});
const livro = () => ({
  partes: ['livros'], artists: [], songs: [], lists: [],
  books: [{ id: 'b1', titulo: 'Fake Book' }],
  chordbook: [{ name: 'X' }],
});

test('uneManifestos: a library file and a book file become one complete library', () => {
  const u = uneManifestos([biblioteca(), livro()], 1000);
  assert.deepEqual(u.books.map((b) => b.id), ['b1']);
  assert.deepEqual(u.lists.map((l) => l.id), ['l1']);
  assert.deepEqual(u.artists.map((a) => a.id), ['ar1']);
  assert.deepEqual(u.partes, PARTES_TODAS);
  assert.equal(u.temCifra, true);
  assert.equal(u.temPessoal, true);
  assert.equal(u.settings.awake, true);
});

test('uneManifestos: the dictionary only comes from files that declare cifra', () => {
  const u = uneManifestos([biblioteca(), livro()], 1000);
  assert.deepEqual(u.chordbook.map((c) => c.name), ['C']);
});

test('uneManifestos: every song leaves with a cifra and a date', () => {
  const u = uneManifestos([biblioteca()], 1000);
  const s1 = u.songs.find((s) => s.id === 's1');
  const s2 = u.songs.find((s) => s.id === 's2');
  assert.ok(s1.cifra && Array.isArray(s1.cifra.imagens));
  assert.equal(s1.createdAt, 1000);
  assert.equal(s2.createdAt, 7);
});

test('uneManifestos: the same id in two files — the later file wins', () => {
  const a = biblioteca();
  const b = { partes: PARTES_TODAS, artists: [], songs: [{ id: 's2', artistId: 'ar1', title: 'Nova versão' }], lists: [], books: [] };
  const u = uneManifestos([a, b], 1000);
  assert.equal(u.songs.filter((s) => s.id === 's2').length, 1);
  assert.equal(u.songs.find((s) => s.id === 's2').title, 'Nova versão');
});

test('uneManifestos: an old file with no `partes` reads as complete and carries no books', () => {
  const antigo = { artists: [{ id: 'ar1', name: 'Gil' }], songs: [{ id: 's1', artistId: 'ar1', title: 'x' }], lists: [] };
  const u = uneManifestos([antigo], 1000);
  assert.deepEqual(u.partes, PARTES_TODAS);
  assert.deepEqual(u.books, []);
});

test('uneManifestos: a book file alone declares only books', () => {
  const u = uneManifestos([livro()], 1000);
  assert.deepEqual(u.partes, ['livros']);
  assert.equal(u.temCifra, false);
  assert.equal(u.temPessoal, false);
});

test('leRegistro: a valid record comes back as an object', () => {
  const r = leRegistro('{"modo":"merge","arquivos":[],"blobs":[]}');
  assert.equal(r.modo, 'merge');
});

test('leRegistro: anything else is no record at all', () => {
  assert.equal(leRegistro('lixo'), null);
  assert.equal(leRegistro(null), null);
  assert.equal(leRegistro('{"modo":"merge"}'), null);
  assert.equal(leRegistro('{"modo":"outro","arquivos":[],"blobs":[]}'), null);
});

const b1 = { id: 'b1' };
const b2 = { id: 'b2' };

test('planoDoExport: with books checked, the library and every book leave separately', () => {
  assert.deepEqual(
    planoDoExport({ partes: PARTES_TODAS, nMusicas: 3, temConteudo: true, books: [b1, b2] }),
    { biblioteca: true, livros: [b1, b2] },
  );
});

test('planoDoExport: books unchecked — one file, as before', () => {
  const ps = PARTES_TODAS.filter((p) => p !== 'livros');
  assert.deepEqual(planoDoExport({ partes: ps, nMusicas: 3, temConteudo: true, books: [b1] }), { biblioteca: true, livros: [] });
});

test('planoDoExport: no music to export — only the books leave', () => {
  assert.equal(planoDoExport({ partes: PARTES_TODAS, nMusicas: 3, temConteudo: false, books: [b1] }).biblioteca, false);
  assert.equal(planoDoExport({ partes: PARTES_TODAS, nMusicas: 0, temConteudo: true, books: [b1] }).biblioteca, false);
});

// ---- the engine's parts that run without a browser ----

const MAGIC = 'SOMAPLAY1\n';
const comCabecalho = (json) => MAGIC + String(new TextEncoder().encode(json).byteLength).padStart(10, '0') + '\n' + json;
const arquivo = (conteudo) => abreLeitor(new File([conteudo], 'x.somaplay'));

test('lerManifest: a file that is not a .somaplay says so by code', async () => {
  await assert.rejects(lerManifest(arquivo('PK\u0003\u0004 a zip file')),
    (e) => e instanceof ErroImportacao && e.codigo === 'naoSomaplay');
});

test('lerManifest: a header whose JSON does not parse is an invalid backup', async () => {
  await assert.rejects(lerManifest(arquivo(comCabecalho('{quebrado'))),
    (e) => e instanceof ErroImportacao && e.codigo === 'invalido');
});

test('lerManifest: a manifest without songs or artists is an invalid backup', async () => {
  await assert.rejects(lerManifest(arquivo(comCabecalho('{"songs":[]}'))),
    (e) => e instanceof ErroImportacao && e.codigo === 'invalido');
});

test('lerManifest: a good header says where the blobs start', async () => {
  const json = '{"artists":[],"songs":[]}';
  const { manifest, blobsStart } = await lerManifest(arquivo(comCabecalho(json) + 'BLOB'));
  assert.deepEqual(manifest.songs, []);
  assert.equal(blobsStart, MAGIC.length + 11 + json.length);
});

test('posicoesDosBlobs: each blob starts where the previous one ended', () => {
  const ps = posicoesDosBlobs(10, [{ id: 'a', size: 3 }, { id: 'b', size: 5 }]);
  assert.deepEqual(ps.map((p) => [p.id, p.inicio, p.fim]), [['a', 10, 13], ['b', 13, 18]]);
});

test('blobsSoltos: only ids that no song and no book uses are loose', () => {
  const songs = [{ cifra: { imagens: [{ blobId: 'a' }] }, stems: [{ blobId: 's' }], full: [] }];
  const books = [{ blobId: 'p', capaBlobId: 'c' }];
  assert.deepEqual(blobsSoltos(['a', 'b', 's', 'p', 'c', 'z'], songs, books), ['b', 'z']);
});

// ---- the session: what a re-pick means, what survives a closed app ----

const entrada = (nome, estado, extra = {}) =>
  ({ chave: nome, nome, tamanho: null, estado, erro: null, feitos: 0, total: 0, ...extra });
const nomes = (lista) => lista.map((a) => a.nome);
const estados = (lista) => lista.map((a) => a.estado);

test('casaEscolhidos: a file that is already in is never imported twice', () => {
  const { arquivos, fila } = casaEscolhidos([entrada('a', 'pronto')], [f('a')]);
  assert.equal(fila.length, 0);
  assert.deepEqual(estados(arquivos), ['pronto']);
});

test('casaEscolhidos: a failed file picked again starts over, without its old error', () => {
  const antes = [entrada('a', 'pronto'), entrada('b', 'falhou', { erro: { codigo: 'leitura', params: {} }, feitos: 5, total: 20, tamanho: 30 })];
  const { arquivos, fila } = casaEscolhidos(antes, [f('a'), f('b')]);
  assert.deepEqual(fila.map((x) => x.file.name), ['b']);
  assert.equal(fila[0].chave, 'b');
  assert.deepEqual(arquivos[1], entrada('b', 'esperando'));
  assert.equal(antes[1].estado, 'falhou', 'the session it was given is not mutated');
});

test('casaEscolhidos: "livro (1)" is livro downloaded again, and takes the place of the one that failed', () => {
  const antes = [entrada('livro.somaplay', 'falhou')];
  const { arquivos, fila } = casaEscolhidos(antes, [f('livro (1).somaplay')]);
  assert.deepEqual(nomes(arquivos), ['livro (1).somaplay']);
  assert.equal(fila.length, 1);
  assert.equal(fila[0].chave, arquivos[0].chave);
});

test('casaEscolhidos: "(1)" also matches the other way round, and other parentheses are just a name', () => {
  assert.deepEqual(nomes(casaEscolhidos([entrada('livro (2).somaplay', 'falhou')], [f('livro.somaplay')]).arquivos), ['livro.somaplay']);
  assert.equal(casaEscolhidos([entrada('show.somaplay', 'falhou')], [f('show (ao vivo).somaplay')]).arquivos.length, 2);
});

test('casaEscolhidos: a copy of a file that is in does not take its place — it joins', () => {
  const { arquivos, fila } = casaEscolhidos([entrada('livro.somaplay', 'pronto')], [f('livro (1).somaplay')]);
  assert.deepEqual(estados(arquivos), ['pronto', 'esperando']);
  assert.equal(fila.length, 1);
});

test('casaEscolhidos: a file the session did not know joins it', () => {
  const { arquivos, fila } = casaEscolhidos([entrada('a', 'falhou')], [f('novo'), f('a')]);
  assert.deepEqual(nomes(arquivos), ['a', 'novo']);
  assert.deepEqual(fila.map((x) => x.chave), ['a', 'novo']);
});

test('casaEscolhidos: two picked files with the same name are two entries, each with its own key', () => {
  const { arquivos, fila } = casaEscolhidos([], [f('a'), f('a')]);
  assert.deepEqual(nomes(arquivos), ['a', 'a']);
  assert.equal(new Set(arquivos.map((a) => a.chave)).size, 2);
  assert.deepEqual(fila.map((x) => x.chave), arquivos.map((a) => a.chave));
});

test('casaEscolhidos: picking those two again finds the two of them', () => {
  const antes = casaEscolhidos([], [f('a'), f('a')]).arquivos.map((a) => ({ ...a, estado: 'falhou' }));
  const { arquivos, fila } = casaEscolhidos(antes, [f('a'), f('a')]);
  assert.equal(arquivos.length, 2);
  assert.equal(fila.length, 2);
});

test('podeTentarDeNovo: reading the same file again can help when it did not arrive', () => {
  const falhou = (codigo) => podeTentarDeNovo(entrada('a', 'falhou', { erro: { codigo, params: {} } }));
  for (const codigo of ['leitura', 'vazio', 'incompleto', 'espaco', 'outro']) assert.equal(falhou(codigo), true, codigo);
  // The bytes are here and they are wrong: the same file will say the same.
  assert.equal(falhou('naoSomaplay'), false);
  assert.equal(falhou('invalido'), false);
  assert.equal(podeTentarDeNovo(entrada('a', 'cancelado')), true);
  assert.equal(podeTentarDeNovo(entrada('a', 'esperando')), true);
  assert.equal(podeTentarDeNovo(entrada('a', 'pronto')), false);
});

test('arquivosDoRegistro: after a closed app, a merge keeps what got in', () => {
  const r = { modo: 'merge', arquivos: [
    { chave: 'a|10', nome: 'a', tamanho: 10, estado: 'pronto' },
    { chave: 'b|20', nome: 'b', tamanho: 20, estado: 'copiando' },
  ], blobs: [] };
  assert.deepEqual(arquivosDoRegistro(r).map((a) => a.estado), ['pronto', 'esperando']);
});

test('arquivosDoRegistro: a replace starts every file over — its manifests died with the page', () => {
  const r = { modo: 'replace', arquivos: [
    { chave: 'a|10', nome: 'a', tamanho: 10, estado: 'pronto' },
    { chave: 'b|20', nome: 'b', tamanho: 20, estado: 'falhou' },
  ], blobs: [] };
  const arquivos = arquivosDoRegistro(r);
  assert.deepEqual(arquivos.map((a) => a.estado), ['esperando', 'esperando']);
  assert.deepEqual(arquivos[0], { chave: 'a|10', nome: 'a', tamanho: 10, estado: 'esperando', erro: null, feitos: 0, total: 0 });
});

test('registroDe: only what survives a reload is written, and it reads back', () => {
  const s = {
    id: 's1', modo: 'replace', fase: 'rodando', blobs: new Set(['x', 'y']),
    arquivos: [entrada('a', 'copiando', { chave: 'a|10', tamanho: 10, feitos: 3, total: 10 })],
  };
  const r = registroDe(s, 1234);
  assert.deepEqual(r, {
    id: 's1', modo: 'replace', quando: 1234, emAndamento: true,
    arquivos: [{ chave: 'a|10', nome: 'a', tamanho: 10, estado: 'copiando' }], blobs: ['x', 'y'],
  });
  assert.deepEqual(leRegistro(JSON.stringify(r)), r);
});

test('registroDe: a session waiting to swap is still in progress; a finished one is not', () => {
  const base = { id: 's', modo: 'merge', blobs: new Set(), arquivos: [] };
  assert.equal(registroDe({ ...base, fase: 'confirmar-troca' }, 0).emAndamento, true);
  assert.equal(registroDe({ ...base, fase: 'interrompida' }, 0).emAndamento, true);
  assert.equal(registroDe({ ...base, fase: 'fim' }, 0).emAndamento, false);
});

test('somaResultado: each merged file adds to what the panel reports', () => {
  let r = somaResultado(null, { added: 2, updated: 5, booksAdded: 0, booksJa: 0, lists: 3, songs: 7 });
  r = somaResultado(r, { added: 0, updated: 0, booksAdded: 1, booksJa: 2, lists: 0, songs: 0 });
  assert.deepEqual(r, { novas: 2, atualizadas: 5, livrosNovos: 1, livrosJa: 2, listas: 3 });
});
