// importacao.js — the pure rules of an import: no DOM, no IndexedDB, no OPFS.
//
// An import is a queue of .somaplay files. These functions decide the order of
// the queue, which file is which when it is picked again, what is still missing
// on this device, whether it fits, what to tell a person when something throws,
// and how several files become ONE library for "Substituir tudo". The engine
// (backup.js) and the runner (importador.js) only call them, which is what lets
// node --test cover the decisions without a browser.
// Design: docs/superpowers/specs/2026-12-05-importacao-robusta-design.md
import { PARTES_TODAS, normalizaPartes, fundeMusica } from './partes.js';

// The only thing these rules may know about a picked file is its NAME. On
// Android its size can cost the whole download, with the page frozen
// (leitor.js), so nothing here ever reads file.size.

// The library first and the books last: the music is what someone is waiting
// for, and the books are the files that take minutes. The name is the one
// arquivosDoExport (backup.js) gives them.
const LIVRO = /^somaplay-livro-/i;
export function ordenaFila(files) {
  return [...(files || [])].sort((a, b) => (LIVRO.test(a.name) - LIVRO.test(b.name))
    || String(a.name).localeCompare(String(b.name)));
}

// A .somaplay declares the size of every blob it carries, so its own header
// says how long it is — without asking the file, which on Android can cost a
// whole download (leitor.js). A file that ends before this is one whose
// download or upload stopped early.
export function tamanhoDeclarado(blobsStart, blobs) {
  return (blobs || []).reduce((soma, b) => soma + (b.size || 0), blobsStart);
}

// Where each blob lives inside the file: right after the header, in manifest
// order, each one starting where the previous ended. The format has no index;
// this IS the index, and a mistake here would corrupt every import.
export function posicoesDosBlobs(blobsStart, blobs) {
  let inicio = blobsStart;
  return (blobs || []).map((b) => {
    const p = { ...b, inicio, fim: inicio + b.size };
    inicio = p.fim;
    return p;
  });
}

// A blob id is never reused for other bytes (every new file gets a fresh uid),
// so "this id is already here with this size" means "these bytes are already
// here". That is what makes a retry continue instead of starting over, and what
// keeps a book the device already has from being copied again. `null` — the
// IndexedDB fallback cannot stat a blob — means "copy it", never "skip it".
export function blobsQueFaltam(blobs, presentes) {
  const faltam = (blobs || []).filter((b) => presentes.get(b.id) !== b.size);
  return { faltam, bytes: faltam.reduce((soma, b) => soma + b.size, 0) };
}

// A browser that does not report a quota gets the benefit of the doubt: the
// copy itself still fails cleanly with QuotaExceededError if the disk is full.
export function cabeNoEspaco(precisa, { usage = 0, quota = 0 } = {}) {
  if (!quota) return { cabe: true, livre: null };
  const livre = Math.max(0, quota - usage);
  return { cabe: precisa <= livre, livre };
}

// The errors this import raises on purpose. `codigo` picks the message; the
// message itself is only for logs — what a person reads comes from i18n.
export class ErroImportacao extends Error {
  constructor(codigo, params = {}) {
    super(codigo);
    this.name = 'ErroImportacao';
    this.codigo = codigo;
    this.params = params;
  }
}

// A failure to read the picked file never arrives here with the browser's name:
// leitor.js, the only place that reads it, has already labelled it 'leitura'.
// A NotReadableError that does reach this is the device's own storage.
export function classificaErro(e) {
  if (e instanceof ErroImportacao) return { codigo: e.codigo, params: e.params };
  const nome = e && e.name;
  if (nome === 'QuotaExceededError') return { codigo: 'espaco', params: {} };
  if (nome === 'AbortError') return { codigo: 'cancelado', params: {} };
  return { codigo: 'outro', params: { msg: (e && e.message) || String(e) } };
}

// Several files that together mean ONE library, for "Substituir tudo". Each
// song goes through fundeMusica with the parts of ITS OWN file — a book file
// declares only `livros` and must not decide anything about a song. Collections
// only come from files that declare them: books from `livros`, the chord
// dictionary from `cifra`, settings from `pessoal`, exactly the guards the
// single-file import already had. The same id twice: the later file wins.
export function uneManifestos(manifests, agora) {
  const artists = new Map();
  const songs = new Map();
  const lists = new Map();
  const books = new Map();
  const chordbook = new Map();
  const declaradas = new Set();
  let settings = null;
  for (const m of manifests || []) {
    const partes = normalizaPartes(m.partes);
    partes.forEach((p) => declaradas.add(p));
    for (const a of m.artists || []) artists.set(a.id, a);
    for (const s of m.songs || []) songs.set(s.id, fundeMusica(null, s, partes, agora));
    for (const l of m.lists || []) lists.set(l.id, l);
    if (partes.includes('livros')) for (const b of m.books || []) if (b && b.id) books.set(b.id, b);
    if (partes.includes('cifra')) for (const c of m.chordbook || []) if (c && c.name) chordbook.set(c.name, c);
    if (partes.includes('pessoal') && m.settings) settings = m.settings;
  }
  return {
    artists: [...artists.values()],
    songs: [...songs.values()],
    lists: [...lists.values()],
    books: [...books.values()],
    chordbook: [...chordbook.values()],
    settings,
    partes: PARTES_TODAS.filter((p) => declaradas.has(p)),
    temCifra: declaradas.has('cifra'),
    temPessoal: declaradas.has('pessoal'),
  };
}

// The session record lives in localStorage, which anything can write to. A
// record that does not look like one is no record: the app must never fail to
// open because of it.
export function leRegistro(texto) {
  if (!texto) return null;
  let r;
  try { r = JSON.parse(texto); } catch (e) { return null; }
  if (!r || (r.modo !== 'merge' && r.modo !== 'replace')) return null;
  if (!Array.isArray(r.arquivos) || !Array.isArray(r.blobs)) return null;
  return r;
}

// What the Export button produces. With books checked, every book leaves as a
// file of its own — the single 840 MB file is exactly what breaks on a tablet
// reading from Google Drive. The library leaves when there is music to export,
// the same rule the button already followed.
export function planoDoExport({ partes, nMusicas, temConteudo, books }) {
  return {
    biblioteca: nMusicas > 0 && !!temConteudo,
    livros: (partes || []).includes('livros') ? (books || []) : [],
  };
}

// ---- the session ----

// `tamanho` stays unknown until the file's own header says it.
function novaEntrada(chave, nome) {
  return { chave, nome, tamanho: null, estado: 'esperando', erro: null, feitos: 0, total: 0 };
}

// "livro (1).somaplay" is what Android calls livro.somaplay when it is
// downloaded a second time. The names this app exports never carry parentheses.
const nomeBase = (nome) => String(nome || '').replace(/ ?\(\d+\)(?=(\.[^.]*)?$)/, '');

// Files picked to start or continue a session, matched by name against the
// files the session already knows. One that is in never enters twice; one that
// failed or never ran starts over, and so does its second download, which takes
// its place; anything else joins the session. Two picked files with the same
// name are two files: dropping one could lose somebody's songs, and importing
// the same one twice changes nothing. Returns the new list and the queue to
// run. The list it is given is not touched: the runner swaps it in one
// assignment.
export function casaEscolhidos(arquivos, files) {
  const lista = (arquivos || []).map((a) => ({ ...a }));
  const fila = [];
  const casadas = new Set();   // keys this pick already answered for
  for (const file of ordenaFila(files)) {
    const acha = (serve) => lista.findIndex((a) => !casadas.has(a.chave) && serve(a));
    const mesmoNome = (a) => a.nome === file.name;
    let i = acha((a) => mesmoNome(a) && a.estado !== 'pronto');
    if (i < 0) i = acha(mesmoNome);
    if (i < 0) i = acha((a) => a.estado !== 'pronto' && nomeBase(a.nome) === nomeBase(file.name));
    if (i >= 0 && lista[i].estado === 'pronto') { casadas.add(lista[i].chave); continue; }
    if (i < 0) i = lista.length;
    const chave = lista[i] ? lista[i].chave : chaveLivre(lista, file.name);
    lista[i] = novaEntrada(chave, file.name);
    casadas.add(chave);
    fila.push({ chave, file });
  }
  return { arquivos: lista, fila };
}

function chaveLivre(lista, nome) {
  let chave = nome;
  for (let n = 2; lista.some((a) => a.chave === chave); n++) chave = `${nome}#${n}`;
  return chave;
}

// Whether reading the SAME file again could end differently. A File stays
// readable while the page is open, so when the network comes back a new
// attempt needs no new trip through the picker. When the bytes did arrive and
// they are wrong, the same file will only say the same thing again.
const DEFINITIVOS = new Set(['naoSomaplay', 'invalido']);
export function podeTentarDeNovo(a) {
  return a.estado !== 'pronto' && !(a.erro && DEFINITIVOS.has(a.erro.codigo));
}

// What a session looks like after the app closed in the middle of it. The files
// are known by name only: the File objects died with the page, and so
// did the manifests that "Substituir tudo" keeps until the swap — so a replace
// starts every file over (their blobs are still here and will be skipped), and
// only a merge, whose files went into the library one by one, keeps what got in.
export function arquivosDoRegistro(r) {
  return ((r && r.arquivos) || []).map((a) => ({
    chave: a.chave, nome: a.nome, tamanho: a.tamanho,
    estado: r.modo === 'merge' && a.estado === 'pronto' ? 'pronto' : 'esperando',
    erro: null, feitos: 0, total: 0,
  }));
}

// The part of a session that survives a reload, for localStorage. `quando` is
// the moment of the last write, which is as close as the app can get to "when
// it stopped". A session that ended is no longer in progress: the next open
// cleans up after it in silence instead of showing the panel.
export function registroDe(s, agora) {
  return {
    id: s.id,
    modo: s.modo,
    quando: agora,
    emAndamento: s.fase !== 'fim',
    arquivos: s.arquivos.map(({ chave, nome, tamanho, estado }) => ({ chave, nome, tamanho, estado })),
    blobs: [...s.blobs],
  };
}

// The merge result of one more file, added to what the panel reports. The
// engine speaks mergePlan's names; the panel speaks its copy's.
export function somaResultado(acc, res) {
  const a = acc || { novas: 0, atualizadas: 0, livrosNovos: 0, livrosJa: 0, listas: 0 };
  return {
    novas: a.novas + (res.added || 0),
    atualizadas: a.atualizadas + (res.updated || 0),
    livrosNovos: a.livrosNovos + (res.booksAdded || 0),
    livrosJa: a.livrosJa + (res.booksJa || 0),
    listas: a.listas + (res.lists || 0),
  };
}
