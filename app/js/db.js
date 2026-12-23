// db.js — persistência: IndexedDB (metadados) + OPFS (arquivos grandes; fallback IDB)
// Modelo (v1): artists { id, name, av } · songs { id, artistId, title, tom, favorita,
//   createdAt, cifra{tipo,imagens[],texto,acordes[],digitacoes{}}, letra, stems[], full[] }
//   lists { id, nome, fixada, musicas[] } · settings { key:'main', ... }
//   books { id, titulo, autor, fileName, blobId, capaBlobId, paginas, bytes, ultimaPagina, createdAt }

import { t } from './i18n.js';

const DB_NAME = 'somaplay';
const DB_VERSION = 3;

let _db = null;
let _opfsRoot = null; // null = ainda não checado; false = indisponível

function idb() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('artists')) d.createObjectStore('artists', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('songs')) d.createObjectStore('songs', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('lists')) d.createObjectStore('lists', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings', { keyPath: 'key' });
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs', { keyPath: 'id' }); // fallback OPFS
      if (!d.objectStoreNames.contains('chordbook')) d.createObjectStore('chordbook', { keyPath: 'name' });
      if (!d.objectStoreNames.contains('books')) d.createObjectStore('books', { keyPath: 'id' });
    };
    // Outra aba/janela do Soma Play com uma conexão v1 aberta impede o upgrade —
    // sem isto, open() nunca resolve nem rejeita e o boot fica travado em silêncio.
    req.onblocked = () => reject(new Error(t('msg.db.blockedByOtherTab')));
    req.onsuccess = () => {
      _db = req.result;
      // Se outra aba abrir uma versão mais nova do banco, solta esta conexão pra
      // não ser ela a bloquear a atualização da outra aba.
      _db.onversionchange = () => { _db.close(); _db = null; };
      resolve(_db);
    };
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode, fn) {
  return idb().then((d) => new Promise((resolve, reject) => {
    const trx = d.transaction(store, mode);
    const s = trx.objectStore(store);
    const out = fn(s);
    trx.oncomplete = () => resolve(out && out._result !== undefined ? out._result : out);
    trx.onerror = () => reject(trx.error);
    // Sem isto uma transação abortada sem erro no request — cota estourada, ou a
    // conexão fechada pelo onversionchange quando outra aba faz upgrade — deixa
    // esta Promise pendurada pra sempre: nenhum toast, e o finally de quem chamou
    // nunca roda, então a guarda de reentrância (ex.: apagandoFonte) trava até recarregar.
    trx.onabort = () => reject(trx.error || new Error(t('msg.db.transactionAborted')));
  }));
}

// Uma transação sobre várias stores: ou tudo grava, ou nada grava. É o que faz a
// troca do "Substituir tudo" ser atômica — se ela abortar no meio (cota, aba
// fechada), o IndexedDB desfaz o clear() junto e a biblioteca antiga continua lá.
const COLECOES = ['artists', 'songs', 'lists', 'books'];
function txColecoes(fn) {
  return idb().then((d) => emTransacao(d.transaction(COLECOES, 'readwrite'), fn));
}

// Roda `fn` dentro de `trx` e devolve a promessa do commit. Uma exceção
// SÍNCRONA de `fn` precisa abortar a transação na mão: um put() de registro
// sem chave válida (arquivo malformado ou feito à mão) lança na hora, e o
// IndexedDB só aborta sozinho quando a exceção sai de um handler de evento
// dele. Sem o abort(), a transação faria commit do clear() e dos puts
// anteriores — a biblioteca apagada sob um painel dizendo que ela continua
// como estava.
export function emTransacao(trx, fn) {
  return new Promise((resolve, reject) => {
    trx.oncomplete = () => resolve();
    trx.onerror = () => reject(trx.error);
    trx.onabort = () => reject(trx.error || new Error(t('msg.db.transactionAborted')));
    try {
      fn((nome) => trx.objectStore(nome));
    } catch (e) {
      try { trx.abort(); } catch (e2) { /* já terminou: o reject abaixo é o que vale */ }
      reject(e);
    }
  });
}

function reqAll(store) {
  return idb().then((d) => new Promise((resolve, reject) => {
    const r = d.transaction(store, 'readonly').objectStore(store).getAll();
    r.onsuccess = () => resolve(r.result || []);
    r.onerror = () => reject(r.error);
  }));
}

// ---------- OPFS ----------
async function opfs() {
  if (_opfsRoot !== null) return _opfsRoot;
  try {
    if (navigator.storage && navigator.storage.getDirectory) {
      const root = await navigator.storage.getDirectory();
      _opfsRoot = await root.getDirectoryHandle('library', { create: true });
    } else _opfsRoot = false;
  } catch (e) { _opfsRoot = false; }
  return _opfsRoot;
}

export const DB = {
  async init() {
    await idb();
    await opfs();
    // Pede persistência pro navegador não despejar a biblioteca.
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  },

  // ---------- metadados ----------
  loadAll() {
    return Promise.all([reqAll('artists'), reqAll('songs'), reqAll('lists'), reqAll('books')])
      .then(([artists, songs, lists, books]) => ({ artists, songs: songs.map(normalizaCifra), lists, books }));
  },
  putArtist(a) { return tx('artists', 'readwrite', (s) => s.put(a)); },
  deleteArtist(id) { return tx('artists', 'readwrite', (s) => s.delete(id)); },
  putSong(sg) { return tx('songs', 'readwrite', (s) => s.put(sg)); },
  deleteSong(id) { return tx('songs', 'readwrite', (s) => s.delete(id)); },
  putList(l) { return tx('lists', 'readwrite', (s) => s.put(l)); },
  deleteList(id) { return tx('lists', 'readwrite', (s) => s.delete(id)); },
  putBook(b) { return tx('books', 'readwrite', (s) => s.put(b)); },
  deleteBook(id) { return tx('books', 'readwrite', (s) => s.delete(id)); },

  // Lote: uma transação para o conjunto inteiro. Apagar as 5.523 músicas de uma
  // fonte chamando deleteSong() seriam 5.523 transações — dezenas de segundos
  // com a tela travada. Aceitam Set ou array.
  deleteSongs(ids) { return tx('songs', 'readwrite', (s) => { for (const id of ids) s.delete(id); }); },
  deleteArtists(ids) { return tx('artists', 'readwrite', (s) => { for (const id of ids) s.delete(id); }); },
  putLists(ls) { return tx('lists', 'readwrite', (s) => { for (const l of ls) s.put(l); }); },

  // O merge de um arquivo inteiro numa transação: 6.169 músicas eram 6.169
  // transações, uma por putSong, e minutos de tablet sem retorno nenhum.
  putRegistros({ artists = [], songs = [], lists = [], books = [] } = {}) {
    return txColecoes((st) => {
      for (const a of artists) st('artists').put(a);
      for (const s of songs) st('songs').put(s);
      for (const l of lists) st('lists').put(l);
      for (const b of books) st('books').put(b);
    });
  },
  // A troca do "Substituir tudo": limpa e regrava as quatro coleções na MESMA
  // transação. Os blobs já foram copiados antes; os que sobrarem são apagados
  // depois, por quem chama (apagaBlobsFora), quando a troca já aconteceu.
  replaceLibrary({ artists = [], songs = [], lists = [], books = [] } = {}) {
    return txColecoes((st) => {
      for (const nome of COLECOES) st(nome).clear();
      for (const a of artists) st('artists').put(a);
      for (const s of songs) st('songs').put(s);
      for (const l of lists) st('lists').put(l);
      for (const b of books) st('books').put(b);
    });
  },

  loadChordbook() { return reqAll('chordbook'); },
  putChordName(rec) { return tx('chordbook', 'readwrite', (s) => s.put(rec)); },
  clearChordbook() { return tx('chordbook', 'readwrite', (s) => s.clear()); },

  loadSettings() {
    return idb().then((d) => new Promise((resolve) => {
      const r = d.transaction('settings', 'readonly').objectStore('settings').get('main');
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => resolve(null);
    }));
  },
  saveSettings(obj) { return tx('settings', 'readwrite', (s) => s.put({ key: 'main', ...obj })); },

  // ---------- blobs (OPFS com fallback IDB) ----------
  async saveBlob(id, blob) {
    const dir = await opfs();
    if (dir) {
      const fh = await dir.getFileHandle(id, { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
      return { id, store: 'opfs' };
    }
    await tx('blobs', 'readwrite', (s) => s.put({ id, blob }));
    return { id, store: 'idb' };
  },
  // A cópia de importação: em fluxo, contando bytes, e cancelável. Recebe os bytes
  // já como ReadableStream (leitor.js), nunca um pedaço do arquivo escolhido: no
  // Android, cada pedaço reabriria o arquivo no provedor da nuvem. O
  // FileSystemWritableFileStream é um WritableStream, então pipeTo() escreve
  // num arquivo temporário e só o põe no lugar quando termina — um Cancelar ou
  // uma leitura quebrada no meio aborta o temporário, e nunca fica meio PDF com
  // o nome do blob. Se o arquivo não existia antes, a entrada vazia que
  // getFileHandle({create}) cria também sai, para não sobrar um blob de 0 byte.
  // Sem OPFS o blob vai inteiro para o IndexedDB, como em saveBlob.
  async saveBlobStream(id, fluxo, { type = '', aoAvancar = null, sinal = null } = {}) {
    if (sinal && sinal.aborted) throw sinal.reason || new DOMException('Aborted', 'AbortError');
    const dir = await opfs();
    if (dir) {
      let existia = true;
      try { await dir.getFileHandle(id); } catch (e) { existia = false; }
      const fh = await dir.getFileHandle(id, { create: true });
      try {
        const w = await fh.createWritable();
        const conta = new TransformStream({
          transform(pedaco, ctl) { if (aoAvancar) aoAvancar(pedaco.byteLength); ctl.enqueue(pedaco); },
        });
        await fluxo.pipeThrough(conta).pipeTo(w, sinal ? { signal: sinal } : undefined);
      } catch (e) {
        if (!existia) { try { await dir.removeEntry(id); } catch (e2) { /* segue */ } }
        throw e;
      }
      return { id, store: 'opfs' };
    }
    const blob = await new Response(fluxo, { headers: { 'Content-Type': type } }).blob();
    await tx('blobs', 'readwrite', (s) => s.put({ id, blob }));
    if (aoAvancar) aoAvancar(blob.size);
    return { id, store: 'idb' };
  },
  async getBlob(id) {
    const dir = await opfs();
    if (dir) {
      try {
        const fh = await dir.getFileHandle(id);
        return await fh.getFile();
      } catch (e) { /* cai pro fallback */ }
    }
    return idb().then((d) => new Promise((resolve) => {
      const r = d.transaction('blobs', 'readonly').objectStore('blobs').get(id);
      r.onsuccess = () => resolve(r.result ? r.result.blob : null);
      r.onerror = () => resolve(null);
    }));
  },
  async deleteBlob(id) {
    const dir = await opfs();
    if (dir) { try { await dir.removeEntry(id); return; } catch (e) { /* segue */ } }
    return tx('blobs', 'readwrite', (s) => s.delete(id));
  },
  // Só o tamanho, sem trazer os bytes. No OPFS, getFile() é metadado — logo isto
  // é um stat. No fallback IDB não tem como saber sem carregar o blob inteiro na
  // memória, e a folha de compartilhar prefere não mostrar tamanho a travar um
  // tablet — por isso devolve null.
  async blobSize(id) {
    const dir = await opfs();
    if (!dir) return null;
    try { return (await (await dir.getFileHandle(id)).getFile()).size; }
    catch (e) { return null; }
  },
  async deleteBlobs(ids) {
    for (const id of ids) await this.deleteBlob(id);
  },
  // Apaga todo blob que `usados` não cita. Só para depois de uma troca completa
  // do "Substituir tudo" — é o que o wipe() fazia antes de gravar, feito depois.
  // Nunca no merge: um campo de blob esquecido em blobIdsDasMusicas viraria
  // perda de dado aqui.
  async apagaBlobsFora(usados) {
    let n = 0;
    for (const id of await this.listBlobIds()) {
      if (usados.has(id)) continue;
      await this.deleteBlob(id);
      n++;
    }
    return n;
  },
  async listBlobIds() {
    const ids = new Set();
    const dir = await opfs();
    if (dir) for await (const [name] of dir.entries()) ids.add(name);
    const fromIdb = await reqAll('blobs');
    fromIdb.forEach((r) => ids.add(r.id));
    return [...ids];
  },

  // URL de objeto pra usar em <img>/<audio> (chamador revoga quando trocar de tela)
  async blobURL(id) {
    if (!id) return null;
    const b = await this.getBlob(id);
    return b ? URL.createObjectURL(b) : null;
  },

  async storageEstimate() {
    if (navigator.storage && navigator.storage.estimate) {
      try { return await navigator.storage.estimate(); } catch (e) { /* ignore */ }
    }
    return { usage: 0, quota: 0 };
  },
};

// O tipo da cifra ('imagem' | 'texto') morava em cifra.fonte, nome que colidia
// com song.fonte — a procedência ('CifraClub', 'VJ'). Passou a ser cifra.tipo.
// A leitura aceita os dois: biblioteca gravada antes da mudança e arquivo
// .somaplay antigo precisam continuar abrindo. Nenhum VALOR muda de grafia.
export function normalizaCifra(song) {
  if (!song || !song.cifra) return song;
  const { fonte, ...resto } = song.cifra;
  return { ...song, cifra: { ...resto, tipo: song.cifra.tipo ?? fonte ?? null } };
}

export function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2));
}
