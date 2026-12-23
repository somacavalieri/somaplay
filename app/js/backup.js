// backup.js — exporta/importa a biblioteca inteira num arquivo .somaplay
// Formato: "SOMAPLAY1\n" + tamanho do JSON (10 dígitos) + "\n" + JSON + bytes dos blobs
// concatenados na ordem do manifest. Sem base64 — leitura por slice (memória ok).
import { DB } from './db.js';
import { S, blobIdsDasMusicas } from './state.js';
import { mergePlan } from './merge.js';
import { chordbookRecords, replaceChordbook, mergeChordbookRecords } from './chordbook.js';
import { t } from './i18n.js';
import { PARTES_TODAS, normalizaPartes, podaPorPartes } from './partes.js';
import { ErroImportacao, posicoesDosBlobs, planoDoExport, tamanhoDeclarado } from './importacao.js';
import { blobIdsDosLivros } from './books.js';
import { limpaHTML } from './anotacoes.js';

const MAGIC = 'SOMAPLAY1\n';

// O recorte de uma exportação. Não sabe o que é fonte: recebe conjuntos de ids
// prontos, e por isso um eixo novo (artista, lista) entra sem mexer aqui.
// null em qualquer campo significa "tudo" — e com null nos dois o resultado é
// a biblioteca inteira, que é o caminho do backup completo de sempre.
//
// Artista sem música no recorte fica de fora: um artista vazio no destino é
// lixo para o usuário apagar à mão. As listas, ao contrário, viajam inteiras —
// são só ids, não pesam nada, e os que faltam se resolvem quando a outra fonte
// for importada. Podá-las perderia dado: o merge substitui a lista pelo id.
export function recorteParaExport(estado, sel) {
  const { artists = [], songs = [], lists = [] } = estado || {};
  const { songIds = null, listIds = null } = sel || {};
  const songsOut = songIds ? songs.filter((s) => songIds.has(s.id)) : songs;
  const comMusica = new Set(songsOut.map((s) => s.artistId));
  const artistsOut = songIds ? artists.filter((a) => comMusica.has(a.id)) : artists;
  const listsOut = listIds ? lists.filter((l) => listIds.has(l.id)) : lists;
  return { artists: artistsOut, songs: songsOut, lists: listsOut };
}

export function stampDeHoje(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

const slug = (parte) => String(parte || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')  // tira acento
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// O miolo do nome quando o recorte é por fonte. Sem seleção é 'backup', e é isso
// que faz um backup completo continuar se chamando o que sempre se chamou.
// `palavraFontes` chega de fora ("fontes"/"sources") para a função ficar pura:
// nome de arquivo não é dado persistido, então traduzir aqui é seguro.
export function recorteDeFontes(fontes, palavraFontes) {
  if (!fontes || !fontes.length) return 'backup';
  if (fontes.length === 1) return slug(fontes[0]) || 'backup';
  return `${fontes.length}-${slug(palavraFontes)}`;
}

// `recorte` é o miolo: de recorteDeFontes, ou o nome de uma lista/artista.
//
// A regra do qualificador é uma só, e vale nas duas superfícies: cifra e audio
// JUNTAS não qualificam nada; sozinhas viram sufixo. `pessoal` e as listas ficam
// fora do nome — quatro sufixos combinados dariam
// somaplay-show-sabado-cifras-sem-listas-…, que não ajuda ninguém a escolher um
// arquivo na pasta de Downloads.
export function nomeDoExport(recorte, stamp, partes, palavras = {}) {
  const ps = partes || PARTES_TODAS;
  const temCifra = ps.includes('cifra');
  const temAudio = ps.includes('audio');
  // `livros` só qualifica quando cifra e áudio estão os DOIS fora — um arquivo
  // que leva música é sobre a música, e o livro é bagagem. Sem esta linha um
  // export só de livros sai como `somaplay-backup-<data>.somaplay`, o MESMO
  // nome de um backup completo, e os dois na pasta de Downloads ficam
  // indistinguíveis antes de importar. Nem cifra, nem áudio, nem livro não
  // ganha sufixo: não há palavra que descreva isso, e um `undefined` no meio do
  // nome seria pior que nenhum sufixo.
  const qual = temCifra !== temAudio
    ? slug(temCifra ? palavras.cifras : palavras.audio)
    : (!temCifra && ps.includes('livros') ? slug(palavras.livros) : '');
  return `somaplay-${slug(recorte) || 'backup'}-${qual ? `${qual}-` : ''}${stamp}.somaplay`;
}

// Sem argumento, o comportamento é o de sempre: a biblioteca inteira, todas as
// partes.
export async function exportLibrary({ songIds = null, listIds = null, bookIds = null, partes = null, fileName = null } = {}) {
  const ps = partes || PARTES_TODAS;
  const corte = recorteParaExport({ artists: S.artists, songs: S.songs, lists: S.lists }, { songIds, listIds });
  // Podar PRIMEIRO, coletar depois: um pacote só de áudio tem registros sem
  // cifra.imagens, então blobIdsDasMusicas naturalmente devolve só os stems.
  // Ela NÃO ganha um parâmetro `partes` — é a definição única de "quais blobs
  // são desta música" (state.js:279), e um segundo eixo de verdade ali é
  // exatamente como apagar e exportar passam a discordar.
  const podadas = podaPorPartes(corte.songs, ps);
  // Livro só viaja quando o arquivo declara que fala de livro. Um pacote de
  // repertório não arrasta 300 MB de songbook junto.
  const books = ps.includes('livros')
    ? (bookIds ? S.books.filter((b) => bookIds.has(b.id)) : S.books)
    : [];
  const blobIds = [...blobIdsDasMusicas(podadas), ...blobIdsDosLivros(books)];
  const parts = [];
  const manifestBlobs = [];
  for (const id of blobIds) {
    const b = await DB.getBlob(id);
    if (!b) continue;
    manifestBlobs.push({ id, size: b.size, type: b.type || 'application/octet-stream' });
    parts.push(b);
  }
  // `version` continua 1: um arquivo parcial é um .somaplay v1 legítimo, e
  // `partes` ausente significa completo — que é como todo arquivo antigo é lido.
  const manifest = {
    version: 1,
    app: 'soma_play',
    partes: ps,
    artists: corte.artists,
    songs: podadas,
    lists: corte.lists,
    books,
    blobs: manifestBlobs,
  };
  if (ps.includes('cifra')) manifest.chordbook = chordbookRecords();
  if (ps.includes('pessoal')) manifest.settings = S.settings;
  const json = JSON.stringify(manifest);
  const header = MAGIC + String(new TextEncoder().encode(json).byteLength).padStart(10, '0') + '\n' + json;
  // `palavras` real, não `{}`: sem ela um recorte parcial que caia neste
  // fallback perderia o qualificador (cifras/áudio) do nome, e um backup
  // parcial ficaria com o mesmo nome de um completo.
  const nome = fileName || nomeDoExport('backup', stampDeHoje(), ps, {
    cifras: t('share.word.cifras'), audio: t('share.word.audio'), livros: t('share.word.livros'),
  });
  return new File([header, ...parts], nome, { type: 'application/octet-stream' });
}

// O que o botão Exportar de Configurações grava, arquivo por arquivo, como os
// argumentos de exportLibrary. Pura, para o teste ver o que sai sem navegador.
//
// Com a caixa Livros marcada, cada livro sai num arquivo seu — o arquivo único
// de centenas de MB é exatamente o que o Android não consegue ler do Drive.
//
// A biblioteca declara `livros` e não leva nenhum (`bookIds` vazio). A spec
// pedia "sem declarar livros", e foi vencida por um motivo só: exportCompleto
// (partes.js) exige TODAS as partes, e sem `livros` o backup completo cairia na
// cópia campo a campo, perdendo em silêncio qualquer campo fora de CAMPOS. Na
// volta tanto faz: o merge mantém a estante quando o arquivo não traz livro, e
// o substituir decide pelo CONTEÚDO (`books`), não pela declaração.
//
// O livro sai com o MESMO nome do "Exportar livro" do menu do livro — `{}` nas
// palavras, de propósito: o recorte já diz `livro-`. `songIds`/`listIds`
// vazios, e não null: null é "tudo" no recorte, e arrastaria a biblioteca
// inteira para dentro do arquivo de um livro.
export function arquivosDoExport({ partes, nMusicas, temConteudo, books, songIds, listIds, recorte, stamp, palavras }) {
  const plano = planoDoExport({ partes, nMusicas, temConteudo, books });
  const out = [];
  if (plano.biblioteca) {
    out.push({ songIds, listIds, bookIds: new Set(), partes, fileName: nomeDoExport(recorte, stamp, partes, palavras) });
  }
  for (const b of plano.livros) {
    out.push({
      songIds: new Set(), listIds: new Set(), bookIds: new Set([b.id]), partes: ['livros'],
      fileName: nomeDoExport(`livro-${b.titulo}`, stamp, ['livros'], {}),
    });
  }
  return out;
}

// O caminho de sempre: o arquivo cai na pasta de downloads. É o que Exportar
// (backup) usa, porque backup é "me dê um arquivo para guardar" — abrir a folha
// do sistema para isso obrigaria a escolher um destino a cada vez.
export function baixaArquivo(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// Devolve false só quando a pessoa desistiu na folha do sistema: nada foi
// entregue, e quem chama não pode dizer que foi.
export async function entregaArquivo(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    // Desistir não é falha: sai quieto, sem baixar e sem toast de erro.
    catch (e) { if (e && e.name === 'AbortError') return false; }
    // Qualquer OUTRA falha do compartilhamento cai no download de propósito:
    // a pessoa continua ficando com o arquivo, só por outro caminho.
  }
  baixaArquivo(file);
  return true;
}

// Lê só o cabeçalho: magic + tamanho + JSON. O import precisa disso, e o
// diálogo de confirmação do "Substituir tudo" vai precisar do mesmo
// cabeçalho, por isso a função existe sozinha.
//
// Recebe um LEITOR (leitor.js), e não o arquivo: no Android, cada slice() de um
// arquivo que está no Google Drive pode custar o download inteiro outra vez, e
// uma leitura que falha volta vazia, sem erro. O leitor abre o arquivo uma vez só
// e fica parado no primeiro byte dos blobs, pronto para copiaBlobs.
//
// Os erros saem com CÓDIGO (ErroImportacao), não com texto traduzido: quem
// mostra é o painel, e é ele que decide a frase. Um JSON que não parseia é
// "backup inválido" — antes ele vazava como SyntaxError cru para a tela. Um
// arquivo que chegou sem byte nenhum é "vazio", e não "não é um backup": o que
// faltou foi a entrega, e é isso que a pessoa pode resolver.
export async function lerManifest(leitor) {
  const jsonStart = MAGIC.length + 11;
  const cabeca = await leitor.leAte(jsonStart);
  if (!cabeca.length) throw new ErroImportacao('vazio');
  const headProbe = new TextDecoder().decode(cabeca);
  if (!headProbe.startsWith(MAGIC)) throw new ErroImportacao('naoSomaplay');
  const jsonLen = parseInt(headProbe.slice(MAGIC.length, MAGIC.length + 10), 10);
  if (!Number.isInteger(jsonLen)) throw new ErroImportacao('invalido');
  const json = await leitor.leAte(jsonLen);
  // O cabeçalho cortado no meio não diz o tamanho total: sem números.
  if (json.length < jsonLen) throw new ErroImportacao('incompleto');
  let manifest;
  try { manifest = JSON.parse(new TextDecoder().decode(json)); } catch (e) { throw new ErroImportacao('invalido'); }
  if (!manifest || !manifest.songs || !manifest.artists) throw new ErroImportacao('invalido');
  return { manifest, blobsStart: jsonStart + jsonLen };
}

// Devolve NOMES DE CHAVE, não texto traduzido: assim a função continua pura e o
// teste não depende da tabela de i18n.
//
// Recebe o MANIFEST inteiro, e não só `partes`, porque os eixos que somem num
// "substituir tudo" moram em lugares diferentes do arquivo: cifra/áudio/pessoal
// no campo `partes`, listas e livros na presença de `lists` e `books`.
//
// `pessoal` avisa. A regra antiga — "perder as favoritas num substituir tudo é o
// que substituir sempre fez" — era verdade até esta branch: ANTES dela todo
// .somaplay carregava as favoritas, então substituir nunca as perdia. É esta
// branch que fabrica o arquivo que perde, e ele tem o MESMO NOME de um backup
// completo (`pessoal` e as listas não qualificam o nome, de propósito). Sem o
// aviso, o único sinal de que a biblioteca foi reescrita sem favorita, sem
// createdAt, sem ajustes e sem lista nenhuma seria a biblioteca depois.
//
// Um `partes` que não é array vem de arquivo corrompido ou feito à mão, e
// normalizaPartes o lê como completo — a mesma leitura do resto da importação.
// A guarda mora aqui, e não em quem chama, para a função ser total.
//
// No "Substituir tudo" de vários arquivos quem chama passa a UNIÃO deles
// (uneManifestos), no momento da troca: é o conjunto que substitui, não cada
// arquivo — um arquivo de livro sozinho não traz cifra, mas o conjunto traz.
export function avisosDeSubstituir({ partes, lists, books } = {}, { temListas = false, temLivros = false } = {}) {
  const ps = normalizaPartes(partes);
  const out = [];
  if (!ps.includes('audio')) out.push('msg.backup.replaceNoAudio');
  if (!ps.includes('cifra')) out.push('msg.backup.replaceNoCifra');
  if (!ps.includes('pessoal')) out.push('msg.backup.replaceNoPessoal');
  // Assimétrico de propósito: o arquivo TRAZER anotação não avisa nada — isso é
  // substituir normal. O aviso é só para quando ele NÃO traz: aí a anotação
  // some sem nada para tomar o lugar dela, e substituir não pergunta por
  // música (essa pergunta é só do merge, em conflitosDeNotas).
  if (!ps.includes('anotacoes')) out.push('msg.backup.replaceNoAnotacoes');
  // Só avisa quando há o que perder: um aparelho sem lista nenhuma não perde
  // nada, e o aviso viraria ruído no import de quem nunca criou uma lista.
  if (!(Array.isArray(lists) && lists.length) && temListas) out.push('msg.backup.replaceNoLists');
  // `livros` olha o CONTEÚDO (`books`), não a declaração (`partes`) — ao
  // contrário de cifra/áudio/pessoal, e pelo MESMO motivo de `lists` acima.
  // cifra/áudio/pessoal podem confiar em `partes` porque as três existiam em
  // todo .somaplay já escrito: um arquivo antigo sem o campo `partes` volta de
  // normalizaPartes() como "declara as três", e essa leitura sempre foi
  // verdade para elas. `livros` é conceito novo — todo .somaplay gravado antes
  // desta tarefa não tem a MENOR ideia do que é um livro, e ainda assim
  // normalizaPartes(undefined) devolve PARTES_TODAS, que agora INCLUI
  // 'livros'. Testar `ps.includes('livros')` nesse arquivo dá `true` — a
  // leitura "arquivo completo" o lê como se declarasse livro — e um "Substituir
  // tudo" com exatamente esse arquivo (todo backup existente até ontem) apagaria
  // a estante inteira sem aviso nenhum, restaurando zero livros porque um
  // arquivo desses estruturalmente não pode carregar nenhum. Olhar `books` em
  // vez de `partes` é o que faz "o arquivo nunca falou de livro" e "o arquivo
  // fala de livro mas não trouxe nenhum" avisarem igual, que é a distinção que
  // `lists` já resolve há mais tempo.
  if (!(Array.isArray(books) && books.length) && temLivros) out.push('msg.backup.replaceNoBooks');
  return out;
}

// A anotação é o único campo que o merge sobrescreve e que foi digitado à mão.
// Sem anotação de um dos lados, ou com as duas iguais, não há o que perguntar.
//
// Pura e chamada pelo chamador, como avisosDeSubstituir.
//
// Na prática só faz sentido perguntar no MERGE — no substituir a biblioteca
// inteira é trocada pela do conjunto, então "manter a minha" não tem onde
// pousar; ali o aviso certo é avisosDeSubstituir, não esta pergunta por música.
// A função continua total e sem saber de modo, de propósito: quem decide se
// pergunta é o chamador (importador.js), não ela.
export function conflitosDeNotas(atuais, doArquivo, partes) {
  if (!normalizaPartes(partes).includes('anotacoes')) return [];
  const mapa = new Map((atuais || []).map((s) => [s.id, s]));
  return (doArquivo || []).filter((f) => {
    const a = mapa.get(f.id);
    const minha = String((a && a.anotacoes) || '').trim();
    const dela = String(f.anotacoes || '').trim();
    return minha && dela && minha !== dela;
  }).map((f) => f.id);
}

// "Manter as minhas" só vale para as músicas onde os dois lados de fato
// colidem — `conflitosNotas` é a lista exata que conflitosDeNotas() já
// calculou, no chamador, antes de gravar o arquivo. Apagar de TODO
// `songs` trataria um arquivo de 10 músicas, com 1 em conflito, como se as
// 10 tivessem colidido: a resposta "manter a minha" apagaria a anotação das
// outras 9, que nem apareceram na pergunta. Pura para ficar testável sem
// DOMParser nem IndexedDB.
export function aplicaDecisaoNotas(songs, decisaoNotas, conflitosNotas) {
  if (decisaoNotas !== 'manter') return;
  const emConflito = new Set(conflitosNotas);
  for (const s of songs || []) {
    if (emConflito.has(s.id)) delete s.anotacoes;
  }
}

// ---------- o motor da importação ----------
// Quem orquestra a fila, o painel e as perguntas é importador.js; daqui saem as
// peças que tocam o disco. Design: docs/superpowers/specs/2026-12-05-importacao-robusta-design.md

// Antes de qualquer gravação: o .somaplay chegou de fora (WhatsApp, outro
// aparelho) e a anotação vai direto para um innerHTML — sem isto um arquivo
// malicioso ou só malformado escreveria HTML cru na biblioteca. Vale nos dois
// modos, e por isso roda logo depois de ler o cabeçalho.
export function preparaManifesto(manifest) {
  for (const s of manifest.songs || []) {
    if (s.anotacoes) s.anotacoes = limpaHTML(s.anotacoes);
  }
  return manifest;
}

// O que já está neste aparelho, blob a blob: id → tamanho (null quando não dá
// para saber — o fallback IndexedDB não mede sem carregar o blob inteiro).
export async function presencaDosBlobs(blobs) {
  const presentes = new Map();
  for (const b of blobs || []) presentes.set(b.id, await DB.blobSize(b.id));
  return presentes;
}

// Copia, em ordem, os blobs de `faltam`; os outros já estão aqui e só passam pelo
// leitor. Para no último que falta: num arquivo de 840 MB com um blob por copiar,
// o que vem depois dele nem é lido. O leitor não conhece o tamanho do arquivo —
// quem conhece é o cabeçalho —, por isso o total declarado entra no erro aqui.
export async function copiaBlobs(leitor, blobsStart, blobs, faltam, { aoAvancar = null, sinal = null } = {}) {
  let restam = faltam.size;
  try {
    for (const p of posicoesDosBlobs(blobsStart, blobs)) {
      if (!restam) return;
      if (!faltam.has(p.id)) continue;
      await leitor.pula(p.inicio - leitor.pos);
      await DB.saveBlobStream(p.id, leitor.fluxo(p.size), { type: p.type, aoAvancar, sinal });
      restam--;
    }
  } catch (e) {
    if (e instanceof ErroImportacao) e.params.declara = tamanhoDeclarado(blobsStart, blobs);
    throw e;
  }
}

// O merge de UM arquivo, gravado numa transação só. A música que vai para o
// disco é a FUNDIDA (mergePlan → fundeMusica): é isso que mantém o áudio e as
// favoritas de quem recebe. Ausência não é deleção, também no dicionário.
export async function gravaMerge(manifest, agora) {
  const partes = normalizaPartes(manifest.partes);
  const plan = mergePlan({ artists: S.artists, songs: S.songs, lists: S.lists, books: S.books }, manifest, agora);
  await DB.putRegistros({ artists: plan.artists, songs: plan.songs, lists: plan.lists, books: plan.books });
  if (partes.includes('cifra')) await mergeChordbookRecords(manifest.chordbook || []);
  await recarregaEstado();
  const trouxeLivros = partes.includes('livros') ? (manifest.books || []).length : 0;
  return {
    added: plan.added,
    updated: plan.updated,
    booksAdded: plan.booksAdded,
    booksJa: trouxeLivros - plan.booksAdded,
    lists: plan.lists.length,
    songs: plan.songs.length,
  };
}

// A troca do "Substituir tudo", com tudo já copiado: as quatro coleções numa
// transação (se abortar, a biblioteca antiga continua inteira), depois o
// dicionário e os ajustes — só quando algum arquivo declara a parte deles —, e
// por último os blobs que a biblioteca nova não usa. Esta é a única varredura
// geral de blobs do app: é o que o wipe() fazia ANTES de gravar, feito depois.
export async function trocaBiblioteca(uniao) {
  await DB.replaceLibrary(uniao);
  // Daqui para baixo a troca JÁ aconteceu. Uma falha agora não pode chegar ao
  // painel como as outras — ele diria "sua biblioteca continua como estava",
  // e ela não continua. `posTroca` é o código que separa os dois casos.
  try {
    await depoisDaTroca(uniao);
  } catch (e) {
    throw new ErroImportacao('posTroca', { msg: (e && e.message) || String(e) });
  }
  return { artists: S.artists.length, songs: S.songs.length, lists: S.lists.length, books: S.books.length };
}

async function depoisDaTroca(uniao) {
  if (uniao.temCifra) await replaceChordbook(uniao.chordbook || []);
  if (uniao.temPessoal && uniao.settings) {
    // lang/notação são preferências do aparelho: não viajam entre bibliotecas
    const { lang, chordNotation, chordNotationTouched, ...rest } = uniao.settings;
    S.settings = { ...S.settings, ...rest };
    await DB.saveSettings(S.settings);
  }
  await recarregaEstado();
  await DB.apagaBlobsFora(new Set([...blobIdsDasMusicas(S.songs), ...blobIdsDosLivros(S.books)]));
}

// Recarrega o estado do IndexedDB — a mesma leitura do boot, nos dois modos.
export async function recarregaEstado() {
  const all = await DB.loadAll();
  S.artists = all.artists.sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  S.songs = all.songs;
  S.lists = all.lists;
  S.books = (all.books || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

// Dos `ids` que uma importação gravou, os que nenhuma música e nenhum livro
// usa. Pura de propósito: é a guarda que impede a limpeza de uma sessão
// abandonada de apagar um blob que outro caminho passou a citar.
export function blobsSoltos(ids, songs, books) {
  const usados = new Set([...blobIdsDasMusicas(songs || []), ...blobIdsDosLivros(books || [])]);
  return [...new Set(ids || [])].filter((id) => !usados.has(id));
}

// Limpa o que uma sessão que não completou deixou para trás: só ids que ELA
// gravou, e só os soltos. Nunca uma varredura geral no merge.
export async function limpaBlobsSoltos(ids) {
  const soltos = blobsSoltos(ids, S.songs, S.books);
  await DB.deleteBlobs(soltos);
  return soltos.length;
}

// Vários downloads em sequência. O intervalo é o que deixa o Chrome tratá-los
// como downloads separados — e ele pede, uma vez, permissão para baixar vários.
export async function baixaVarios(files, intervalo = 400) {
  for (let i = 0; i < files.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, intervalo));
    baixaArquivo(files[i]);
  }
}
