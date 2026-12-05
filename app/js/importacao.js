// importacao.js — the pure rules of an import: no DOM, no IndexedDB, no OPFS.
//
// An import is a queue of .somaplay files. These functions decide the order of
// the queue, whether a file arrived whole, what is still missing on this
// device, whether it fits, what to tell a person when something throws, and how
// several files become ONE library for "Substituir tudo". The engine
// (backup.js) and the runner (importador.js) only call them, which is what lets
// node --test cover the decisions without a browser.
// Design: docs/superpowers/specs/2026-12-05-importacao-robusta-design.md
import { PARTES_TODAS, normalizaPartes, fundeMusica } from './partes.js';

// How the runner recognises "the same file" when it is picked again. The
// picker gives no path, and a File cannot be kept across a reload — name and
// size are what survives.
export function chaveDoArquivo(file) {
  return `${file.name}|${file.size}`;
}

// Smallest first: if the 301 MB book is the one that fails, everything else is
// already in. Picking the same file twice (easy in the Android picker) must not
// import it twice.
export function ordenaFila(files) {
  const vistos = new Set();
  const unicos = [];
  for (const file of files || []) {
    const k = chaveDoArquivo(file);
    if (vistos.has(k)) continue;
    vistos.add(k);
    unicos.push(file);
  }
  return unicos.sort((a, b) => (a.size - b.size) || String(a.name).localeCompare(String(b.name)));
}

// A .somaplay declares the size of every blob it carries, so it knows how long
// it should be. A download or an upload that stopped early leaves it shorter
// than its own manifest says — and that is the one cheap, certain sign of it.
export function verificaInteiro(tamanho, blobsStart, blobs) {
  const declara = (blobs || []).reduce((soma, b) => soma + (b.size || 0), blobsStart);
  return { inteiro: tamanho >= declara, tem: tamanho, declara };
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

// The Chrome-on-Android failure with files from Google Drive arrives as
// NotReadableError (net::ERR_UPLOAD_FILE_CHANGED underneath); a provider that
// lost the file arrives as NotFoundError. Both mean the same thing to the
// person: pick it again, or download it to the device first.
const LEITURA = new Set(['NotReadableError', 'NotFoundError', 'SecurityError']);

export function classificaErro(e) {
  if (e instanceof ErroImportacao) return { codigo: e.codigo, params: e.params };
  const nome = e && e.name;
  if (LEITURA.has(nome)) return { codigo: 'leitura', params: {} };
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

function novaEntrada(file) {
  return { chave: chaveDoArquivo(file), nome: file.name, tamanho: file.size, estado: 'esperando', erro: null, feitos: 0, total: 0 };
}

// Files picked to start or continue a session, matched against the files the
// session already knows. One that is in never enters twice; one that failed or
// never ran starts over; one whose name matches an unfinished entry but whose
// size changed is that file downloaded again — the usual cure for "incomplete"
// — and takes that entry's place; anything else joins the session. Returns the
// new list and the queue to run, smallest first. The list it is given is not
// touched: the runner swaps it in one assignment.
export function casaEscolhidos(arquivos, files) {
  const lista = (arquivos || []).map((a) => ({ ...a }));
  const fila = [];
  for (const file of ordenaFila(files)) {
    const chave = chaveDoArquivo(file);
    let i = lista.findIndex((a) => a.chave === chave);
    if (i < 0) i = lista.findIndex((a) => a.nome === file.name && a.estado !== 'pronto');
    if (i >= 0 && lista[i].estado === 'pronto') continue;
    if (i >= 0) lista[i] = novaEntrada(file);
    else lista.push(novaEntrada(file));
    fila.push({ chave, file });
  }
  return { arquivos: lista, fila };
}

// What a session looks like after the app closed in the middle of it. The files
// are known by name and size only: the File objects died with the page, and so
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
