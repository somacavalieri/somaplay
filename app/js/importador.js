// importador.js — runs an import session: the queue, the panel, the record that
// survives a closed app, and the questions asked along the way.
//
// backup.js touches the disk and importacao.js decides; this module calls them
// in order and keeps the person informed. There is one session at a time: while
// the panel is up the app behind it is inert, so nothing can start a second.
// Design: docs/superpowers/specs/2026-12-05-importacao-robusta-design.md
import { S } from './state.js';
import { t } from './i18n.js';
import {
  lerManifest, preparaManifesto, presencaDosBlobs, copiaBlobs, gravaMerge, trocaBiblioteca,
  limpaBlobsSoltos, avisosDeSubstituir, conflitosDeNotas, aplicaDecisaoNotas,
} from './backup.js';
import {
  ordenaFila, verificaInteiro, blobsQueFaltam, cabeNoEspaco, ErroImportacao, classificaErro,
  uneManifestos, leRegistro, casaEscolhidos, arquivosDoRegistro, registroDe, somaResultado,
} from './importacao.js';
import { renderPainelImportacao } from './render/importpanel.js';

const CHAVE = 'somaplay.importacao';
// Progress arrives once per chunk read, far more often than a screen needs:
// about eight frames a second looks smooth and leaves the tablet free to copy.
const QUADRO_MS = 125;

let s = null;                     // the session on screen, or null
const ganchos = { aoTerminar() {}, toast() {} };
const manifestos = new Map();     // chave → manifest, kept by "Substituir tudo" until the swap
let controle = null;              // AbortController of the file being worked on
let limpeza = Promise.resolve();  // the last session's cleanup, which the next one waits for
let relogio = null;
let ultimoQuadro = 0;
let quadroPendente = null;
let faseDesenhada = null;
let trava = null;                 // this module's own screen wake lock

const rodando = () => !!s && s.fase === 'rodando';
export const importacaoRodando = rodando;
export const painelAberto = () => !!s;

export function configuraImportador({ aoTerminar, toast } = {}) {
  if (aoTerminar) ganchos.aoTerminar = aoTerminar;
  if (toast) ganchos.toast = toast;
  const input = document.getElementById('file-import');
  if (input) {
    input.onchange = () => {
      const files = [...input.files];
      input.value = '';
      if (files.length) continuaSessao(files);
    };
  }
  // The browser drops a wake lock whenever the page is hidden; coming back
  // to a running import has to take it again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && rodando()) pedeTrava();
  });
}

// ---------- the four doors ----------

// From Settings, the welcome screen and the demo. `confirmar` is false when the
// person has nothing to lose or already said what they wanted (the demo).
export async function iniciaImportacao(files, { modo = 'merge', confirmar = true, fecharAoTerminar = false } = {}) {
  const unicos = ordenaFila([...(files || [])]);
  if (!unicos.length || s) return;
  const temAlgoAPerder = S.songs.length > 0 || S.books.length > 0;
  if (confirmar && (modo === 'merge' || temAlgoAPerder) && !confirmaInicio(unicos, modo)) return;
  s = novaSessao(modo, Date.now());
  s.fecharAoTerminar = fecharAoTerminar;
  const { arquivos, fila } = casaEscolhidos([], unicos);
  s.arquivos = arquivos;
  mostra();
  await rodaFila(fila);
}

export function cancelaImportacao() {
  if (!rodando() || s.trocando || s.cancelar) return;
  s.cancelar = true;
  if (controle) controle.abort();
  desenha(true);
}

// Fechar, Dispensar and Desistir all end here. Only the blobs this session
// wrote are candidates, and only those nothing uses go: a merge that went
// through keeps every one of them, a replace given up keeps none.
export function fechaImportacao() {
  if (!s || rodando()) return;
  const ids = [...s.blobs];
  s = null;
  manifestos.clear();
  apagaRegistro();
  esconde();
  limpeza = limpaBlobsSoltos(ids).catch((e) => { console.warn('import cleanup', e); });
  ganchos.aoTerminar();
}

export async function confirmaTroca() {
  if (!s || s.fase !== 'confirmar-troca') return;
  s.fase = 'rodando';
  liga();
  await troca();
}

export function escolheDeNovo() {
  if (!s || rodando()) return;
  document.getElementById('file-import')?.click();
}

// At boot. A session that was still running when the app closed comes back as
// the "did not finish" panel; one that had ended but was never dismissed only
// leaves its loose blobs behind, and those go in silence.
export function retomaSeInterrompida() {
  let r = null;
  try { r = leRegistro(localStorage.getItem(CHAVE)); } catch (e) { r = null; }
  if (!r || !r.emAndamento) {
    apagaRegistro();
    if (r) limpeza = limpaBlobsSoltos(r.blobs).catch((e) => { console.warn('import cleanup', e); });
    return;
  }
  s = novaSessao(r.modo, Date.now());
  Object.assign(s, { id: r.id, fase: 'interrompida', quando: r.quando, arquivos: arquivosDoRegistro(r), blobs: new Set(r.blobs) });
  mostra();
}

// ---------- the session ----------

function novaSessao(modo, agora) {
  return {
    id: String(agora), modo, fase: 'rodando', inicio: agora, fim: null, quando: agora,
    // One clock per session, not per file: a repertoire imported in 36 files
    // lands together at the top of Recentes, as it did when it was one file.
    agora,
    arquivos: [], lendoDesde: null, trocando: false, avisos: [], resultado: null, erroTroca: null,
    cancelar: false, blobs: new Set(), decisaoNotas: null, fecharAoTerminar: false, uniao: null,
  };
}

function confirmaInicio(files, modo) {
  const n = files.length;
  if (modo === 'merge') {
    return confirm(n === 1 ? t('msg.backup.confirmMerge', { name: files[0].name }) : t('msg.backup.confirmMergeN', { n }));
  }
  const count = S.songs.length;
  const song = count === 1 ? t('common.song') : t('common.songs');
  return confirm(n === 1
    ? t('msg.backup.confirmReplace', { name: files[0].name, count, song })
    : t('msg.backup.confirmReplaceN', { n, count, song }));
}

// "Escolher de novo": the picks continue the session on screen.
async function continuaSessao(files) {
  if (!s || rodando()) return;
  const { arquivos, fila } = casaEscolhidos(s.arquivos, files);
  if (!fila.length) { ganchos.toast(t('imp.toast.jaEntraram')); return; }
  s.arquivos = arquivos;
  Object.assign(s, { inicio: Date.now(), fim: null, erroTroca: null, avisos: [], cancelar: false });
  await rodaFila(fila);
}

async function rodaFila(fila) {
  s.fase = 'rodando';
  liga();
  salva();
  desenha(true);
  await limpeza;
  for (const { chave, file } of fila) {
    if (s.cancelar) break;
    const a = s.arquivos.find((x) => x.chave === chave);
    if (a) await processaArquivo(a, file);
  }
  const prontos = s.arquivos.every((a) => a.estado === 'pronto' && (s.modo === 'merge' || manifestos.has(a.chave)));
  if (s.modo === 'replace' && prontos && !s.cancelar) return preparaTroca();
  encerra();
}

async function processaArquivo(a, file) {
  controle = new AbortController();
  const sinal = controle.signal;
  Object.assign(a, { estado: 'lendo', erro: null, feitos: 0, total: 0 });
  s.lendoDesde = Date.now();
  desenha(true);
  try {
    // The first read is where Google Drive makes the app wait for the whole
    // download. Cancel cannot interrupt the provider, so it stops waiting
    // instead: the race settles on the abort and the late read is ignored.
    const { manifest, blobsStart } = await comCancelar(lerManifest(file), sinal);
    const inteiro = verificaInteiro(file.size, blobsStart, manifest.blobs);
    if (!inteiro.inteiro) throw new ErroImportacao('incompleto', { tem: inteiro.tem, declara: inteiro.declara });
    preparaManifesto(manifest);
    a.estado = 'conferindo';
    s.lendoDesde = null;
    desenha(true);
    const { faltam, bytes } = blobsQueFaltam(manifest.blobs, await presencaDosBlobs(manifest.blobs));
    const espaco = cabeNoEspaco(bytes, await estimativa());
    if (!espaco.cabe) throw new ErroImportacao('espaco', { precisa: bytes, livre: espaco.livre });
    if (sinal.aborted) throw sinal.reason;
    // Written down BEFORE the copy: if the app dies in the middle, the next
    // open knows which blobs this session may have left behind.
    for (const b of faltam) s.blobs.add(b.id);
    salva();
    Object.assign(a, { estado: 'copiando', total: bytes, feitos: 0 });
    desenha(true);
    await copiaBlobs(file, blobsStart, manifest.blobs, new Set(faltam.map((b) => b.id)), {
      aoAvancar: (n) => { a.feitos += n; desenha(); },
      sinal,
    });
    if (sinal.aborted) throw sinal.reason;
    if (s.modo === 'merge') {
      a.estado = 'gravando';
      desenha(true);
      decideNotas(manifest);
      s.resultado = somaResultado(s.resultado, await gravaMerge(manifest, s.agora));
    } else {
      manifestos.set(a.chave, manifest);
    }
    a.estado = 'pronto';
  } catch (e) {
    if (s.cancelar) {
      a.estado = 'cancelado';
      a.erro = { codigo: 'cancelado', params: {} };
    } else {
      a.estado = 'falhou';
      const erro = classificaErro(e);
      // An AbortError nobody asked for is not a cancel: say what it was.
      a.erro = erro.codigo === 'cancelado' ? { codigo: 'outro', params: { msg: (e && e.message) || String(e) } } : erro;
      if (a.erro.codigo === 'outro') console.error(e);
    }
  } finally {
    controle = null;
    s.lendoDesde = null;
    salva();
    desenha(true);
  }
}

function comCancelar(promessa, sinal) {
  return new Promise((resolve, reject) => {
    const aborta = () => reject(sinal.reason || new DOMException('Aborted', 'AbortError'));
    if (sinal.aborted) { aborta(); return; }
    sinal.addEventListener('abort', aborta, { once: true });
    promessa.then(resolve, reject).finally(() => sinal.removeEventListener('abort', aborta));
  });
}

async function estimativa() {
  try { return navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {}; }
  catch (e) { return {}; }
}

// The notes question (a file brings a note different from the one typed here)
// is asked once per session, at the first file that has a conflict, and the
// answer holds for the files after it. Merge only: a replace has nowhere to
// keep "mine", and its warning is avisosDeSubstituir.
function decideNotas(manifest) {
  const conflitos = conflitosDeNotas(S.songs, manifest.songs, manifest.partes);
  if (!conflitos.length) return;
  if (s.decisaoNotas == null) {
    s.decisaoNotas = confirm(t('msg.notas.confirmReplace', { n: conflitos.length })) ? 'substituir' : 'manter';
  }
  aplicaDecisaoNotas(manifest.songs, s.decisaoNotas, conflitos);
}

// Every file copied: the set becomes one library. If the swap would delete
// something the set does not bring, the panel asks now — everything is
// copied, nothing is deleted, and the answer can still change what happens.
async function preparaTroca() {
  s.uniao = uneManifestos(s.arquivos.map((a) => manifestos.get(a.chave)), s.agora);
  const temAlgoAPerder = S.songs.length > 0 || S.books.length > 0;
  s.avisos = temAlgoAPerder
    ? avisosDeSubstituir(s.uniao, { temListas: S.lists.length > 0, temLivros: S.books.length > 0 })
    : [];
  if (!s.avisos.length) { await troca(); return; }
  s.fase = 'confirmar-troca';
  desliga();
  salva();
  desenha(true);
}

async function troca() {
  s.trocando = true;
  desenha(true);
  try {
    const r = await trocaBiblioteca(s.uniao);
    s.resultado = { artistas: r.artists, musicas: r.songs, listas: r.lists, livros: r.books };
  } catch (e) {
    console.error(e);
    s.erroTroca = classificaErro(e);
  }
  s.trocando = false;
  s.uniao = null;
  manifestos.clear();
  encerra();
}

function encerra() {
  s.fase = 'fim';
  s.fim = Date.now();
  desliga();
  salva();
  desenha(true);
  const ok = s.arquivos.every((a) => a.estado === 'pronto') && !s.erroTroca;
  if (ok && s.fecharAoTerminar) fechaImportacao();
}

// ---------- the record ----------

function salva() {
  if (!s) return;
  try { localStorage.setItem(CHAVE, JSON.stringify(registroDe(s, Date.now()))); }
  catch (e) { /* private mode or a full quota: the import still runs, only the recovery note is lost */ }
}

function apagaRegistro() {
  try { localStorage.removeItem(CHAVE); } catch (e) { /* same */ }
}

// ---------- screen, wake lock, leaving the page ----------

function mostra() {
  const el = document.getElementById('import-panel');
  if (!el) return;
  el.hidden = false;
  document.body.classList.add('importando');
  // The app behind the panel can be neither clicked, focused nor read aloud.
  const app = document.getElementById('app');
  if (app) app.inert = true;
  faseDesenhada = null;
  desenha(true);
}

function esconde() {
  clearTimeout(quadroPendente);
  quadroPendente = null;
  const el = document.getElementById('import-panel');
  if (el) { el.hidden = true; el.innerHTML = ''; }
  document.body.classList.remove('importando');
  const app = document.getElementById('app');
  if (app) app.inert = false;
}

function desenha(jaJa = false) {
  if (!s) return;
  const agora = Date.now();
  const falta = QUADRO_MS - (agora - ultimoQuadro);
  if (!jaJa && falta > 0) {
    if (!quadroPendente) quadroPendente = setTimeout(() => { quadroPendente = null; desenha(true); }, falta);
    return;
  }
  clearTimeout(quadroPendente);
  quadroPendente = null;
  ultimoQuadro = agora;
  const el = document.getElementById('import-panel');
  if (!el) return;
  // A redraw replaces the buttons; whoever had one focused keeps it.
  const focado = el.contains(document.activeElement) ? document.activeElement.dataset.a : null;
  el.innerHTML = renderPainelImportacao(s, agora);
  const fase = s.trocando ? 'trocando' : s.fase;
  if (fase !== faseDesenhada) {
    // A new moment (the result, a question) moves focus to its main button,
    // so a keyboard or a screen reader lands on what to do next.
    faseDesenhada = fase;
    (el.querySelector('.btn-primary') || el.querySelector('button'))?.focus();
  } else if (focado) {
    el.querySelector(`[data-a="${focado}"]`)?.focus();
  }
}

function liga() {
  window.addEventListener('beforeunload', segura);
  if (!relogio) relogio = setInterval(() => desenha(), 1000);
  pedeTrava();
}

function desliga() {
  window.removeEventListener('beforeunload', segura);
  clearInterval(relogio);
  relogio = null;
  soltaTrava();
}

function segura(e) {
  e.preventDefault();
  e.returnValue = '';
}

async function pedeTrava() {
  if (trava || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try {
    trava = await navigator.wakeLock.request('screen');
    trava.addEventListener('release', () => { trava = null; });
  } catch (e) { /* no permission or no focus: the import runs anyway */ }
}

function soltaTrava() {
  if (!trava) return;
  trava.release().catch(() => {});
  trava = null;
}
