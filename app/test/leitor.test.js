// leitor.test.js — a picked file is read once, front to back.
//
// On Android a file picked from Google Drive is an address, not bytes: every
// `size`, every slice() and every stream() can cost the whole download again,
// and `size` freezes the page while it does. These tests use a stand-in for
// such a file: it counts how often it is opened and throws at everything the
// import must never touch.
// Design: docs/superpowers/specs/2026-12-05-importacao-robusta-design.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abreLeitor } from '../js/leitor.js';
import { lerManifest, copiaBlobs } from '../js/backup.js';
import { ErroImportacao } from '../js/importacao.js';
import { DB } from '../js/db.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

// `pedacos`: the chunks the provider delivers, then the end — or `falha`.
function arquivoDaNuvem(pedacos, { falha = null, nome = 'x.somaplay' } = {}) {
  const f = { name: nome, aberturas: 0, entregues: 0 };
  f.stream = () => {
    f.aberturas++;
    let i = 0;
    return new ReadableStream({
      pull(c) {
        if (i < pedacos.length) { f.entregues++; c.enqueue(typeof pedacos[i] === 'string' ? enc.encode(pedacos[i]) : pedacos[i]); i++; return; }
        if (falha) c.error(falha); else c.close();
      },
    }, { highWaterMark: 0 });
  };
  for (const proibido of ['size', 'lastModified', 'slice', 'text', 'arrayBuffer']) {
    Object.defineProperty(f, proibido, { get() { throw new Error(`the import touched file.${proibido}: on Android that downloads it again`); } });
  }
  return f;
}

const texto = async (fluxo) => new Response(fluxo).text();
const redeCaiu = () => new TypeError('network error');

test('leAte: a read crosses chunks, and what is left over serves the next one', async () => {
  const l = abreLeitor(arquivoDaNuvem(['ab', 'cde', 'f']));
  assert.equal(dec.decode(await l.leAte(3)), 'abc');
  assert.equal(dec.decode(await l.leAte(2)), 'de');
  assert.equal(l.pos, 5);
});

test('leAte: a file that ends early gives what it had', async () => {
  const l = abreLeitor(arquivoDaNuvem(['ab']));
  assert.equal(dec.decode(await l.leAte(10)), 'ab');
  assert.equal((await l.leAte(10)).length, 0);
});

test('fluxo: hands out exactly n bytes and leaves the rest for whoever comes next', async () => {
  const l = abreLeitor(arquivoDaNuvem(['abcd', 'efgh']));
  assert.equal(await texto(l.fluxo(6)), 'abcdef');
  assert.equal(await texto(l.fluxo(0)), '');
  assert.equal(await texto(l.fluxo(2)), 'gh');
});

test('pula: skips without handing anything out', async () => {
  const l = abreLeitor(arquivoDaNuvem(['abcd', 'efgh']));
  await l.pula(5);
  assert.equal(await texto(l.fluxo(3)), 'fgh');
});

test('a file that ends in the middle of a blob is incomplete, and says how much came', async () => {
  const l = abreLeitor(arquivoDaNuvem(['abcd']));
  await assert.rejects(texto(l.fluxo(9)), (e) => e instanceof ErroImportacao && e.codigo === 'incompleto' && e.params.tem === 4);
});

test('a read that breaks is "leitura", with how much came and the original error', async () => {
  const erro = redeCaiu();
  const l = abreLeitor(arquivoDaNuvem(['abcd'], { falha: erro }));
  await assert.rejects(l.leAte(9), (e) => e instanceof ErroImportacao && e.codigo === 'leitura' && e.params.tem === 4 && e.cause === erro);
});

test('aoChegar: called once, at the first byte — that is when the wait is over', async () => {
  let n = 0;
  const l = abreLeitor(arquivoDaNuvem(['ab', 'cd']), { aoChegar: () => n++ });
  assert.equal(n, 0);
  await l.leAte(1);
  await l.leAte(3);
  assert.equal(n, 1);
});

test('cancelling stops the wait at once, even when the provider never answers', async () => {
  const nunca = { name: 'x', stream: () => new ReadableStream({ pull: () => new Promise(() => {}) }) };
  const controle = new AbortController();
  const l = abreLeitor(nunca, { sinal: controle.signal });
  const lendo = l.leAte(10);
  controle.abort();
  await assert.rejects(lendo, (e) => e.name === 'AbortError');
});

test('fecha: lets go of the file, and is safe to call after an error', async () => {
  let cancelado = 0;
  const l = abreLeitor({ name: 'x', stream: () => new ReadableStream({ start(c) { c.enqueue(enc.encode('abc')); }, cancel() { cancelado++; } }) });
  await l.leAte(1);
  l.fecha();
  assert.equal(cancelado, 1);
  const quebrado = abreLeitor(arquivoDaNuvem([], { falha: redeCaiu() }));
  await assert.rejects(quebrado.leAte(1));
  quebrado.fecha();
});

// ---- the header and the blobs, through the reader ----

const MAGIC = 'SOMAPLAY1\n';
const cabecalho = (manifest) => {
  const json = JSON.stringify(manifest);
  return MAGIC + String(enc.encode(json).byteLength).padStart(10, '0') + '\n' + json;
};
const BLOBS = [{ id: 'a', size: 3, type: 'text/plain' }, { id: 'b', size: 4, type: 'text/plain' }, { id: 'c', size: 5, type: 'text/plain' }];
const MANIFEST = { artists: [], songs: [], blobs: BLOBS };
const INTEIRO = [cabecalho(MANIFEST), 'aaabb', 'bbccc', 'cc'];

// The disk, for the tests below: what copiaBlobs would have written.
async function copia(arquivo, faltam) {
  const gravados = {};
  const original = DB.saveBlobStream;
  DB.saveBlobStream = async (id, fluxo) => { gravados[id] = await texto(fluxo); };
  try {
    const l = abreLeitor(arquivo);
    const { manifest, blobsStart } = await lerManifest(l);
    await copiaBlobs(l, blobsStart, manifest.blobs, new Set(faltam));
    return gravados;
  } finally { DB.saveBlobStream = original; }
}

test('a whole import opens the file once and never asks its size', async () => {
  const f = arquivoDaNuvem(INTEIRO);
  assert.deepEqual(await copia(f, ['a', 'b', 'c']), { a: 'aaa', b: 'bbbb', c: 'ccccc' });
  assert.equal(f.aberturas, 1);
});

test('copiaBlobs: what is already here goes by without being written', async () => {
  assert.deepEqual(await copia(arquivoDaNuvem(INTEIRO), ['c']), { c: 'ccccc' });
});

test('copiaBlobs: with nothing left to copy it stops reading', async () => {
  const f = arquivoDaNuvem(INTEIRO);
  assert.deepEqual(await copia(f, ['a']), { a: 'aaa' });
  assert.equal(f.entregues, 2, 'the header and the chunk with "a": the rest of a 300 MB file is not read');
});

test('copiaBlobs: a file cut short is incomplete, with what came and what it declares', async () => {
  const f = arquivoDaNuvem(INTEIRO.slice(0, 2));
  const total = enc.encode(INTEIRO.join('')).length;
  const veio = enc.encode(INTEIRO.slice(0, 2).join('')).length;
  await assert.rejects(copia(f, ['a', 'b', 'c']),
    (e) => { assert.equal(e.codigo, 'incompleto'); assert.deepEqual(e.params, { tem: veio, declara: total }); return true; });
});

test('copiaBlobs: a download that breaks halfway says where it stopped', async () => {
  const f = arquivoDaNuvem(INTEIRO.slice(0, 2), { falha: redeCaiu() });
  await assert.rejects(copia(f, ['a', 'b', 'c']),
    (e) => { assert.equal(e.codigo, 'leitura'); assert.ok(e.params.tem > 0 && e.params.declara > e.params.tem); return true; });
});

test('lerManifest: a file that arrived with no bytes is "vazio", never "not a backup"', async () => {
  await assert.rejects(lerManifest(abreLeitor(arquivoDaNuvem([]))), (e) => e instanceof ErroImportacao && e.codigo === 'vazio');
});

test('lerManifest: a file the cloud failed to deliver is "leitura", never "not a backup"', async () => {
  await assert.rejects(lerManifest(abreLeitor(arquivoDaNuvem([], { falha: redeCaiu() }))),
    (e) => { assert.equal(e.codigo, 'leitura'); assert.equal(e.params.tem, 0); return true; });
});

test('lerManifest: a header cut in the middle is an incomplete file, not an invalid backup', async () => {
  const inteiro = cabecalho(MANIFEST);
  await assert.rejects(lerManifest(abreLeitor(arquivoDaNuvem([inteiro.slice(0, 40)]))), (e) => e.codigo === 'incompleto');
});
