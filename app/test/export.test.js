// export.test.js — o recorte que a exportação filtrada usa.
//
// O motor não sabe o que é fonte: recebe um conjunto de ids de música e um de
// ids de lista, e devolve as três coleções recortadas. É esse desenho que deixa
// "exportar este artista" e "exportar esta lista" entrarem depois sem mexer
// aqui.
//
// A asserção que mais importa é a primeira: com null nos dois, o recorte
// devolve a biblioteca inteira. É ela que garante que o backup completo — o
// caminho que todo usuário já usa hoje — não regrediu quando o filtro entrou.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recorteParaExport, recorteDeFontes, nomeDoExport, stampDeHoje, avisosDeSubstituir,
  conflitosDeNotas, aplicaDecisaoNotas, arquivosDoExport } from '../js/backup.js';
import { PARTES_TODAS, PARTES_DE_MUSICA, fundeMusica, podaPorPartes } from '../js/partes.js';

// 'ar3' não tem música de propósito: sem ele, o teste do recorte nulo passaria
// mesmo se os artistas fossem filtrados, e a asserção que mais importa não
// poderia falhar. Ele é o que separa "devolveu tudo" de "filtrou e coube".
const lib = () => ({
  artists: [{ id: 'ar1', name: 'Gil' }, { id: 'ar2', name: 'Caetano' }, { id: 'ar3', name: 'Sem músicas' }],
  songs: [
    { id: 's1', artistId: 'ar1', fonte: 'Songbook' },
    { id: 's2', artistId: 'ar1', fonte: 'CifraClub' },
    { id: 's3', artistId: 'ar2', fonte: 'CifraClub' },
  ],
  lists: [
    { id: 'l1', nome: 'Show', musicas: ['s1', 's3'] },
    { id: 'l2', nome: 'Estudo', musicas: ['s2'] },
  ],
});

test('null nos dois campos devolve a biblioteca inteira', () => {
  const estado = lib();
  const r = recorteParaExport(estado, { songIds: null, listIds: null });
  assert.deepEqual(r.artists, estado.artists);
  assert.deepEqual(r.songs, estado.songs);
  assert.deepEqual(r.lists, estado.lists);
});

test('sem o segundo argumento, também devolve tudo', () => {
  const estado = lib();
  assert.deepEqual(recorteParaExport(estado).songs, estado.songs);
});

test('leva só as músicas do conjunto', () => {
  const r = recorteParaExport(lib(), { songIds: new Set(['s1']) });
  assert.deepEqual(r.songs.map((s) => s.id), ['s1']);
});

test('leva só os artistas que têm música no recorte', () => {
  const r = recorteParaExport(lib(), { songIds: new Set(['s1']) });
  assert.deepEqual(r.artists.map((a) => a.id), ['ar1']);
});

test('as listas viajam inteiras, com os ids órfãos preservados', () => {
  // 's3' fica de fora do recorte, mas continua na lista: quando a outra fonte
  // for importada, a lista se completa sozinha no destino.
  const r = recorteParaExport(lib(), { songIds: new Set(['s1']) });
  assert.deepEqual(r.lists.map((l) => l.id), ['l1', 'l2']);
  assert.deepEqual(r.lists[0].musicas, ['s1', 's3']);
});

test('listIds recorta as listas — é o que "exportar esta lista" vai usar', () => {
  const r = recorteParaExport(lib(), { songIds: null, listIds: new Set(['l1']) });
  assert.deepEqual(r.lists.map((l) => l.id), ['l1']);
});

test('conjunto vazio devolve recorte vazio, sem quebrar', () => {
  const r = recorteParaExport(lib(), { songIds: new Set() });
  assert.deepEqual(r.songs, []);
  assert.deepEqual(r.artists, []);
});

test('não muta o estado recebido', () => {
  const estado = lib();
  recorteParaExport(estado, { songIds: new Set(['s1']) });
  assert.equal(estado.songs.length, 3);
  assert.equal(estado.artists.length, 3);
});

test('tolera biblioteca com campos ausentes', () => {
  const r = recorteParaExport({}, { songIds: new Set(['s1']) });
  assert.deepEqual(r, { artists: [], songs: [], lists: [] });
});

// --- nome do arquivo -------------------------------------------------------
// Quatro arquivos chamados somaplay-backup-2026-08-11 na pasta de Downloads não
// servem para nada. O nome diz o recorte e, quando cifra e áudio se separam,
// diz também qual metade é esta.
const PALAVRAS = { cifras: 'cifras', audio: 'audio', livros: 'livros' };

test('sem recorte, o miolo é o de sempre', () => {
  assert.equal(recorteDeFontes(null, 'fontes'), 'backup');
  assert.equal(recorteDeFontes([], 'fontes'), 'backup');
});

test('uma fonte vira o nome dela; o slug tira acento e espaço', () => {
  assert.equal(recorteDeFontes(['Songbook'], 'fontes'), 'songbook');
  assert.equal(recorteDeFontes(['Coletâneas VJ'], 'fontes'), 'coletaneas-vj');
});

test('o balde sem fonte tem nome legível', () => {
  assert.equal(recorteDeFontes(['__sem_fonte'], 'fontes'), 'sem-fonte');
});

test('duas ou mais fontes viram a contagem, na língua do app', () => {
  assert.equal(recorteDeFontes(['A', 'B', 'C'], 'fontes'), '3-fontes');
  assert.equal(recorteDeFontes(['A', 'B'], 'sources'), '2-sources');
});

test('uma fonte que vira slug vazio cai no miolo genérico', () => {
  assert.equal(recorteDeFontes(['###'], 'fontes'), 'backup');
});

test('todas as partes não qualificam nada — o backup mantém o nome de hoje', () => {
  assert.equal(nomeDoExport('backup', '2026-08-15', PARTES_TODAS, PALAVRAS), 'somaplay-backup-2026-08-15.somaplay');
  assert.equal(nomeDoExport('backup', '2026-08-15', null, PALAVRAS), 'somaplay-backup-2026-08-15.somaplay');
  assert.equal(nomeDoExport('songbook', '2026-08-15', PARTES_TODAS, PALAVRAS), 'somaplay-songbook-2026-08-15.somaplay');
});

test('cifra e audio juntas também não qualificam', () => {
  assert.equal(nomeDoExport('show-sabado', '2026-08-15', ['cifra', 'audio'], PALAVRAS), 'somaplay-show-sabado-2026-08-15.somaplay');
});

test('cifra sozinha e audio sozinho viram sufixo', () => {
  assert.equal(nomeDoExport('show-sabado', '2026-08-15', ['cifra'], PALAVRAS), 'somaplay-show-sabado-cifras-2026-08-15.somaplay');
  assert.equal(nomeDoExport('show-sabado', '2026-08-15', ['audio'], PALAVRAS), 'somaplay-show-sabado-audio-2026-08-15.somaplay');
  assert.equal(nomeDoExport('songbook', '2026-08-15', ['cifra', 'pessoal'], PALAVRAS), 'somaplay-songbook-cifras-2026-08-15.somaplay');
});

test('tirar só o pessoal não muda o nome', () => {
  assert.equal(nomeDoExport('backup', '2026-08-15', ['cifra', 'audio'], PALAVRAS), 'somaplay-backup-2026-08-15.somaplay');
});

// Um arquivo só de livros precisa se chamar de livros. Sem isto ele sai como
// `somaplay-backup-<data>.somaplay` — o MESMO nome de um backup completo — e a
// pessoa com os dois na pasta de Downloads não tem como saber qual é qual antes
// de importar. O qualificador só aparece quando cifra e áudio estão os DOIS
// fora: com música dentro, o arquivo é sobre a música, e livro é bagagem.
test('só livros vira sufixo — senão o arquivo tem o nome de um backup completo', () => {
  assert.equal(nomeDoExport('backup', '2026-08-15', ['livros'], PALAVRAS), 'somaplay-backup-livros-2026-08-15.somaplay');
  assert.equal(nomeDoExport('backup', '2026-08-15', ['livros', 'pessoal'], PALAVRAS), 'somaplay-backup-livros-2026-08-15.somaplay');
});

test('com cifra ou áudio dentro, o nome continua sendo sobre a música', () => {
  assert.equal(nomeDoExport('backup', '2026-08-15', ['cifra', 'audio', 'livros'], PALAVRAS), 'somaplay-backup-2026-08-15.somaplay');
  assert.equal(nomeDoExport('backup', '2026-08-15', ['cifra', 'livros'], PALAVRAS), 'somaplay-backup-cifras-2026-08-15.somaplay');
});

test('a palavra de livros também vem traduzida de fora', () => {
  assert.equal(nomeDoExport('backup', '2026-08-15', ['livros'], { cifras: 'charts', audio: 'audio', livros: 'books' }),
    'somaplay-backup-books-2026-08-15.somaplay');
});

// Nem cifra, nem áudio, nem livro: não há sufixo que descreva isso, e um
// `undefined` no meio do nome seria pior que nenhum.
test('sem cifra, sem áudio e sem livro não há sufixo', () => {
  assert.equal(nomeDoExport('backup', '2026-08-15', ['pessoal'], PALAVRAS), 'somaplay-backup-2026-08-15.somaplay');
});

test('a palavra do sufixo vem traduzida de fora', () => {
  assert.equal(nomeDoExport('setlist', '2026-08-15', ['cifra'], { cifras: 'charts', audio: 'audio' }), 'somaplay-setlist-charts-2026-08-15.somaplay');
});

test('o nome de uma lista é slugado', () => {
  assert.equal(nomeDoExport('Show de Sábado!', '2026-08-15', PARTES_TODAS, PALAVRAS), 'somaplay-show-de-sabado-2026-08-15.somaplay');
});

test('recorte vazio cai no nome genérico', () => {
  assert.equal(nomeDoExport('', '2026-08-15', PARTES_TODAS, PALAVRAS), 'somaplay-backup-2026-08-15.somaplay');
});

test('o carimbo de data é zero-padded', () => {
  assert.equal(stampDeHoje(new Date(2026, 0, 5)), '2026-01-05');
});

// --- o aviso do substituir -------------------------------------------------
// "Substituir tudo" com um arquivo parcial apaga o que o arquivo não traz. É a
// leitura honesta de "substituir", mas é fácil de fazer sem querer e é
// irreversível. A função devolve NOMES DE CHAVE, não texto: assim ela é pura e
// o teste não depende da tabela de tradução.
//
// A armadilha que a função existe para fechar: um export sem `pessoal` e sem
// listas tem o MESMO NOME de um backup completo, porque nem `pessoal` nem as
// listas qualificam o nome. Meses depois não há como distinguir os dois na pasta
// de Downloads — a única defesa é este aviso.
const COMPLETO = { partes: PARTES_TODAS, lists: [{ id: 'l1' }] };

test('arquivo completo não gera aviso nenhum', () => {
  assert.deepEqual(avisosDeSubstituir(COMPLETO, { temListas: true }), []);
  assert.deepEqual(avisosDeSubstituir({ lists: [{ id: 'l1' }] }, { temListas: true }), []);
});

test('arquivo sem áudio avisa que o áudio some', () => {
  assert.deepEqual(avisosDeSubstituir({ ...COMPLETO, partes: ['cifra', 'pessoal', 'anotacoes'] }, { temListas: true }),
    ['msg.backup.replaceNoAudio']);
});

test('pacote só de áudio avisa que as cifras somem', () => {
  assert.deepEqual(avisosDeSubstituir({ ...COMPLETO, partes: ['audio', 'pessoal', 'anotacoes'] }, { temListas: true }),
    ['msg.backup.replaceNoCifra']);
});

// A regra que esta branch fabricou: antes dela todo .somaplay levava as
// favoritas, então substituir nunca as perdia. Agora perde, e em silêncio.
test('arquivo sem o pessoal avisa que favoritas e ajustes somem', () => {
  assert.deepEqual(avisosDeSubstituir({ partes: ['cifra', 'audio', 'anotacoes'], lists: [{ id: 'l1' }] }, { temListas: true }),
    ['msg.backup.replaceNoPessoal']);
});

// Assimétrico de propósito: o arquivo TER anotação e ser substituído não avisa
// nada — é substituir normal. O aviso é só para quando ele NÃO traz nenhuma, e
// a de quem já escreveu some sem nada para tomar o lugar.
test('arquivo sem anotação avisa que a anotação some', () => {
  // As três partes de então, escritas por extenso DE PROPÓSITO: o assunto do
  // teste é um arquivo que não declara 'anotacoes'. Trocar isto por
  // PARTES_DE_MUSICA (que passou a incluí-la) faria o teste passar a testar o
  // contrário do que o nome diz.
  assert.deepEqual(avisosDeSubstituir({ partes: ['cifra', 'audio', 'pessoal'], lists: [{ id: 'l1' }] }, { temListas: true }),
    ['msg.backup.replaceNoAnotacoes']);
});

test('arquivo sem lista avisa quando o aparelho tem listas', () => {
  assert.deepEqual(avisosDeSubstituir({ partes: PARTES_TODAS, lists: [] }, { temListas: true }),
    ['msg.backup.replaceNoLists']);
});

test('arquivo COM lista não gera o aviso de listas', () => {
  assert.deepEqual(avisosDeSubstituir({ partes: PARTES_TODAS, lists: [{ id: 'l1' }] }, { temListas: true }), []);
});

// Não há o que perder: quem nunca criou uma lista não pode ser avisado de que
// vai perder as suas.
test('arquivo sem lista NÃO avisa se o aparelho também não tem', () => {
  assert.deepEqual(avisosDeSubstituir({ partes: PARTES_TODAS, lists: [] }, { temListas: false }), []);
  assert.deepEqual(avisosDeSubstituir({ partes: PARTES_TODAS, lists: [] }), []);
});

// `livros` olha CONTEÚDO (`books`), não declaração (`partes`) — ao contrário
// de cifra/áudio/pessoal, e pelo MESMO motivo de `lists`. DB.wipe() apaga a
// estante e os blobs dos PDFs no modo substituir; sem o aviso certo esse era
// o único dos quatro eixos sem sinal nenhum antes do "Substituir tudo".
test('arquivo sem livro (conteúdo vazio) avisa quando o aparelho tem livros', () => {
  assert.deepEqual(avisosDeSubstituir({ partes: PARTES_DE_MUSICA, lists: [{ id: 'l1' }], books: [] }, { temListas: true, temLivros: true }),
    ['msg.backup.replaceNoBooks']);
});

// A REGRESSÃO que motivou trocar de eixo: um .somaplay gravado ANTES desta
// tarefa não tem `partes` nem `books` — nenhum dos dois. normalizaPartes(undefined)
// devolve PARTES_TODAS, que agora INCLUI 'livros', então testar a declaração
// (`ps.includes('livros')`) leria esse arquivo como "fala de livro" e nunca
// avisaria — e é exatamente esse arquivo, o único tipo que existe na prática
// hoje, que "Substituir tudo" apagaria a estante inteira sem aviso nenhum.
test('arquivo ANTIGO (sem partes, sem books) avisa quando o aparelho tem livros', () => {
  assert.deepEqual(avisosDeSubstituir({ lists: [{ id: 'l1' }] }, { temListas: true, temLivros: true }),
    ['msg.backup.replaceNoBooks']);
});

test('arquivo COM livros (conteúdo) não gera o aviso de livros, mesmo que `partes` não declare', () => {
  // partes deliberadamente SEM 'livros': prova que quem decide é o conteúdo.
  assert.deepEqual(avisosDeSubstituir({ partes: PARTES_DE_MUSICA, lists: [{ id: 'l1' }], books: [{ id: 'l1' }] }, { temListas: true, temLivros: true }), []);
});

// Não há o que perder: um aparelho sem livro nenhum não é avisado de nada.
test('arquivo sem livro NÃO avisa se o aparelho também não tem', () => {
  assert.deepEqual(avisosDeSubstituir({ partes: PARTES_DE_MUSICA, lists: [], books: [] }, { temListas: false, temLivros: false }), []);
  assert.deepEqual(avisosDeSubstituir({ partes: PARTES_DE_MUSICA, lists: [] }), []);
});

test('os dois eixos se acumulam, na ordem do dano', () => {
  // O arquivo da folha de compartilhar, mais perigoso de todos: só cifras.
  assert.deepEqual(avisosDeSubstituir({ partes: ['cifra'], lists: [] }, { temListas: true }), [
    'msg.backup.replaceNoAudio',
    'msg.backup.replaceNoPessoal',
    'msg.backup.replaceNoAnotacoes',
    'msg.backup.replaceNoLists',
  ]);
  assert.deepEqual(avisosDeSubstituir({ partes: ['audio'], lists: [] }, { temListas: true }), [
    'msg.backup.replaceNoCifra',
    'msg.backup.replaceNoPessoal',
    'msg.backup.replaceNoAnotacoes',
    'msg.backup.replaceNoLists',
  ]);
});

test('um partes corrompido é lido como arquivo completo, não explode', () => {
  // Vale para qualquer coisa que não seja array: número, objeto, string.
  const lists = [{ id: 'l1' }];
  assert.deepEqual(avisosDeSubstituir({ partes: 42, lists }, { temListas: true }), []);
  assert.deepEqual(avisosDeSubstituir({ partes: {}, lists }, { temListas: true }), []);
  assert.deepEqual(avisosDeSubstituir({ partes: 'cifra', lists }, { temListas: true }), []);
});

test('lists malformado conta como "não traz lista"', () => {
  for (const lists of [undefined, null, 42, {}, 'l1']) {
    assert.deepEqual(avisosDeSubstituir({ partes: PARTES_TODAS, lists }, { temListas: true }),
      ['msg.backup.replaceNoLists'], String(lists));
  }
});

test('sem argumento nenhum a função é total', () => {
  // Roda ANTES do try do diálogo: quebrar aqui deixaria o import sem caminho.
  assert.deepEqual(avisosDeSubstituir(), []);
});

test('conflito so quando os dois lados tem anotacao e elas diferem', () => {
  const atuais = [
    { id: 'a', anotacoes: '<p>minha</p>' },
    { id: 'b', anotacoes: '<p>igual</p>' },
    { id: 'c' },
  ];
  const arq = [
    { id: 'a', anotacoes: '<p>do professor</p>' },
    { id: 'b', anotacoes: '<p>igual</p>' },
    { id: 'c', anotacoes: '<p>nova</p>' },
  ];
  assert.deepEqual(conflitosDeNotas(atuais, arq, ['cifra', 'anotacoes']), ['a']);
  assert.deepEqual(conflitosDeNotas(atuais, arq, ['cifra']), []);
  assert.deepEqual(conflitosDeNotas(atuais, arq, undefined), ['a']);
});

// A propriedade que a task inteira existe para garantir, e só no merge: quando
// decisaoNotas === 'manter', importLibrary apaga `anotacoes` do registro que
// veio do arquivo ANTES de chamar fundeMusica/mergePlan. Aqui está o efeito
// dessa apagada — `atual` é o registro REAL do aparelho (não null, que é o
// caso do substituir, onde não há o que manter porque o aparelho já foi
// apagado): a anotação local tem que sobreviver intacta.
test('merge com "manter": sem a chave anotacoes no arquivo, a local sobrevive', () => {
  const atual = { id: 's1', artistId: 'a1', title: 'X', anotacoes: '<p>minha</p>', tom: 'G' };
  const doArquivo = { id: 's1', artistId: 'a1', title: 'X', tom: 'A' }; // sem 'anotacoes': já apagada
  const r = fundeMusica(atual, doArquivo, PARTES_TODAS, 1);
  assert.equal(r.anotacoes, '<p>minha</p>');
  assert.equal(r.tom, 'A'); // as outras partes continuam sendo fundidas normalmente
});

// I1 do final-review: "manter a minha" apagava anotacoes de TODO o arquivo,
// não só das músicas que colidiam de verdade — um professor mandando dez
// músicas com nota, com o aluno tendo nota própria em só uma, recebia ZERO
// notas de volta. `aplicaDecisaoNotas` é o que importLibrary chama agora, com
// a lista exata de conflitosDeNotas(); só ela decide quem perde o campo.
test('"manter a minha": só a música em conflito perde a anotação do arquivo, as outras a recebem', () => {
  const atuais = [
    { id: 's1', anotacoes: '<p>minha s1</p>' }, // tem nota local: vai colidir com a do arquivo
    { id: 's2' },                               // sem nota local: nada para colidir
  ];
  const doArquivo = [
    { id: 's1', anotacoes: '<p>do professor s1</p>' },
    { id: 's2', anotacoes: '<p>do professor s2</p>' },
  ];
  const partes = PARTES_TODAS;
  const conflitos = conflitosDeNotas(atuais, doArquivo, partes);
  assert.deepEqual(conflitos, ['s1']);

  aplicaDecisaoNotas(doArquivo, 'manter', conflitos);

  const s1 = fundeMusica(atuais[0], doArquivo.find((s) => s.id === 's1'), partes, 1);
  const s2 = fundeMusica(atuais[1], doArquivo.find((s) => s.id === 's2'), partes, 1);
  assert.equal(s1.anotacoes, '<p>minha s1</p>'); // conflitante: fica com a local
  assert.equal(s2.anotacoes, '<p>do professor s2</p>'); // sem conflito: recebe a do arquivo
});

test('aplicaDecisaoNotas não mexe em nada quando a decisão é "substituir"', () => {
  const doArquivo = [{ id: 's1', anotacoes: '<p>do arquivo</p>' }];
  aplicaDecisaoNotas(doArquivo, 'substituir', ['s1']);
  assert.equal(doArquivo[0].anotacoes, '<p>do arquivo</p>');
});

// ---------- o botão Exportar com a caixa Livros: um arquivo por livro ----------
//
// O arquivo único de 840 MB é exatamente o que quebra no tablet lendo do Google
// Drive. Com Livros marcado, a biblioteca sai num arquivo e cada livro num seu,
// com o MESMO nome que o "Exportar livro" do menu do livro já dá.

const LIVROS = [{ id: 'b1', titulo: 'Songbook Gil vol. 2' }, { id: 'b2', titulo: 'Real Book' }];
const pedido = (extra) => ({
  partes: [...PARTES_TODAS], nMusicas: 3, temConteudo: true, books: LIVROS,
  songIds: null, listIds: null, recorte: 'backup', stamp: '2026-12-05', palavras: PALAVRAS, ...extra,
});

test('arquivosDoExport: com Livros marcado, a biblioteca sai sem livro e cada livro sai sozinho', () => {
  const arqs = arquivosDoExport(pedido());
  assert.equal(arqs.length, 3);
  const [bib, l1, l2] = arqs;
  assert.equal(bib.fileName, 'somaplay-backup-2026-12-05.somaplay');
  assert.equal(bib.bookIds.size, 0);
  assert.deepEqual([...l1.bookIds], ['b1']);
  assert.deepEqual([...l2.bookIds], ['b2']);
  assert.deepEqual(l1.partes, ['livros']);
  assert.equal(l1.songIds.size, 0, 'songIds null seria "todas as músicas" dentro do arquivo do livro');
  assert.equal(l1.listIds.size, 0);
  assert.equal(l1.fileName, 'somaplay-livro-songbook-gil-vol-2-2026-12-05.somaplay');
  assert.equal(l2.fileName, 'somaplay-livro-real-book-2026-12-05.somaplay');
});

// A spec dizia "sem declarar livros". Tirar `livros` do `partes` tira o export
// do caminho rápido de podaPorPartes — exportCompleto exige TODAS as partes —, e
// o backup completo passaria a copiar campo a campo, perdendo em silêncio
// qualquer campo fora de CAMPOS. Declarar livros sem trazer nenhum não muda nada
// na volta: o merge mantém a estante, e o substituir lê o CONTEÚDO (books).
test('arquivosDoExport: o arquivo da biblioteca ainda devolve o registro inteiro', () => {
  const [bib] = arquivosDoExport(pedido());
  const s = { id: 's1', artistId: 'ar1', title: 'X', campoQueAindaNaoExiste: 42 };
  assert.deepEqual(podaPorPartes([s], bib.partes), [s]);
});

test('arquivosDoExport: o recorte de fontes e de listas vale para a biblioteca, nunca para o livro', () => {
  const songIds = new Set(['s1']);
  const listIds = new Set();
  const [bib, livro] = arquivosDoExport(pedido({ songIds, listIds, recorte: 'songbook' }));
  assert.equal(bib.songIds, songIds);
  assert.equal(bib.listIds, listIds);
  assert.equal(bib.fileName, 'somaplay-songbook-2026-12-05.somaplay');
  assert.equal(livro.songIds.size, 0);
});

test('arquivosDoExport: sem música a exportar, só os livros saem', () => {
  assert.deepEqual(arquivosDoExport(pedido({ temConteudo: false })).map((a) => a.partes), [['livros'], ['livros']]);
  assert.deepEqual(arquivosDoExport(pedido({ nMusicas: 0 })).map((a) => [...a.bookIds]), [['b1'], ['b2']]);
});

test('arquivosDoExport: Livros desmarcado — um arquivo só, como antes', () => {
  const ps = PARTES_TODAS.filter((p) => p !== 'livros');
  const arqs = arquivosDoExport(pedido({ partes: ps }));
  assert.equal(arqs.length, 1);
  assert.deepEqual(arqs[0].partes, ps);
});
