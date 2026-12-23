# Soma_play — Importação que aguenta arquivo grande e internet ruim — design

**Data:** 2026-12-05 · **Estado:** implementado na 0.21.0; revisado em 2026-12-23 (0.21.1)
depois do primeiro teste no tablet — ver "Medido num Android de verdade"
**Origem:** pedido do usuário — "quando eu importo um arquivo grande de bkp do somaplay em
outro device ele não aparece uma barra de carregamento e quando o arquivo é muito grande
como os arquivos que possuem livros, eles nem são importados (…) Falta feedback do sistema
durante a importação, o que não fica claro para o usuário se tem algum erro ou não."
O arquivo chega no tablet **escolhido direto do Google Drive** pelo seletor do Android.

Decidido em conversa, com mockups: o caminho **B** (núcleo robusto + vários arquivos em vez
de um gigante) e o painel em **tela inteira** (forma A). O comportamento da fila foi aprovado
como descrito em "A importação" abaixo. O resto foi deixado para o construtor decidir ("as
formas que você acredita serem as melhores") — essas escolhas estão marcadas como *escolha
do construtor*.

## O problema, medido no código

O backup completo de 2026-09-04 tem **840 MB**, dos quais **826 MB são os 35 PDFs de
livro** e 52 MB o resto (6.169 músicas, 284 artistas, 10 listas). A importação de hoje
(`importLibrary`, `backup.js`) tem seis defeitos que somam o que o usuário descreveu:

1. **"Substituir tudo" apaga antes de gravar.** `DB.wipe()` roda antes da primeira escrita.
   Qualquer falha no meio — espaço, tablet dormindo, app fechado, leitura quebrada — deixa
   o aparelho sem a biblioteca antiga e sem a nova.
2. **O único retorno é um toast de 2,6 s.** "Importando biblioteca…" some em 2,6 s; o
   resultado e o erro também. O resto da importação acontece com a tela parada.
3. **Nada se aproveita numa nova tentativa.** Todo blob é regravado do zero — inclusive no
   merge, onde `fundeLivros` mantém o registro do livro que o aparelho já tem, mas os bytes
   do PDF são copiados de novo. E o que uma tentativa falha gravou fica órfão no OPFS, sem
   limpeza.
4. **Ninguém confere o espaço** antes de começar.
5. **6.169 transações** de IndexedDB, uma por música (`putSong` em laço).
6. **O app lê o arquivo antes da confirmação**, e com o arquivo no Drive essa leitura
   espera o Drive baixar tudo — sem nada na tela.

### O que o Drive e o Chrome fazem com isso

- **O app não enxerga o download do Drive.** Ele pede o primeiro byte e fica esperando;
  o Drive baixa por conta própria e não informa quanto falta. Pelo seletor do Android, não
  existe barra de progresso possível nessa etapa — só "esperando", com o tempo correndo.
- **O Chrome no Android tem um defeito antigo com arquivo de provedor em nuvem** (o
  GutenbergKit documenta e aponta o
  [bug do Chromium 40123366](https://issues.chromium.org/issues/40123366); Telerik e o
  fórum do Dropbox relatam o mesmo): a leitura quebra no meio
  (`ERR_UPLOAD_FILE_CHANGED`, que no JavaScript chega como `NotReadableError`), e são os
  arquivos grandes que mais falham. A saída que todos usam é ter o arquivo já baixado no
  aparelho antes de ler.

Os dois fatos juntos dizem onde está a alavanca: **arquivo menor**. Um backup de 840 MB
depende de o Drive entregar 840 MB sem o Chrome tropeçar; uma sincronização de 52 MB, não.

### Medido num Android de verdade (2026-12-23)

No tablet, a 0.21.0 ainda falhou: quase um minuto sem nada na tela depois de escolher o
arquivo, depois o painel "esperando" sem fim, depois "O arquivo não entrou". O caso foi
reproduzido num emulador (Android 16, Chrome 133) com um provedor de arquivos de teste que
imita uma nuvem — para ele, *abrir* um arquivo é baixá-lo inteiro — e conferido no código do
Chromium. O que se descobriu:

- **Entre o seletor fechar e o app receber o arquivo, o Chrome abre cada arquivo escolhido,
  um por um, sem avisar a página.** Com o arquivo na nuvem isso é um download inteiro. Não há
  evento, não há progresso, e uma falha ali é engolida: o arquivo chega ao app mesmo assim.
  O que a página vê é só a ordem dos eventos: escondida → visível → foco → (silêncio) →
  `change`. Com arquivo local, `change` vem junto com o foco; ao desistir, `cancel` também.
- **Perguntar o tamanho custa um download.** `file.size` abre o arquivo de novo (duas vezes),
  e faz isso **na thread principal, com a página congelada**. Se falha, devolve 0, sem erro.
  Cada `slice()` também reabre, e um `slice().text()` que falha devolve texto vazio, sem erro.
- **A 0.21.0 lia `file.size` cinco vezes antes de desenhar o painel.** Com uma nuvem que
  falha em 8 s: 80 s de tela congelada, 15 tentativas de download para uma escolha só, e no
  fim a mensagem errada — "Arquivo não é um backup do Soma_play", para um arquivo que nem
  chegou.
- **`file.stream()` é a única leitura que não congela a página e que conta quando falha**
  (`TypeError: network error`).
- **Ler um arquivo inteiro uma vez são 7 aberturas em sequência**, por `stream()` ou por
  `fetch()` de uma URL de blob: o Chrome confere existência e tamanho duas vezes antes de abrir
  para ler. Somando a de antes do `change` e duas em paralelo, são 10 por escolha. Numa nuvem
  que guarda o que baixou só a primeira custa; numa que não guarda, cada uma é um download
  inteiro. Não se sabe se o Drive guarda a cópia de um arquivo grande: o app dele tem um
  [ajuste de tamanho do cache](https://www.slashgear.com/1256395/how-to-clear-the-google-drive-app-cache-on-your-android-phone),
  de 100 MB a 1 GB, e não se achou o que acontece com um arquivo maior que ele. Se não guarda,
  nenhuma página consegue evitar isso.
- **O seletor novo (`showOpenFilePicker`, Chrome 132+) não ajuda:** também abre o arquivo antes
  de responder, e somou 11 aberturas contra 10. Descartado.
- **O mesmo `File` pode ser lido de novo** quando a rede volta. Não precisa escolher outra vez.
- **Enquanto o Android não termina de entregar uma escolha, o Chrome não abre outro seletor
  naquela aba** — nem depois de recarregar a página. O pedido fica numa fila e o seletor abre
  sozinho quando o primeiro termina. Fechar o app e abrir de novo libera na hora.

O provedor de teste imita o Drive; o Drive de verdade, numa conta de verdade, não foi testado.
O modelo explica os dois sintomas do tablet.

## Caminhos considerados

| | O quê | Custo | Por que caiu / ficou |
|---|---|---|---|
| A | Núcleo robusto + plano B claro (re-escolher, baixar antes) | menor | o arquivo continua sendo um só, de 840 MB |
| **B** | **A + vários arquivos em vez de um gigante** | médio | **escolhido** — ataca o tamanho sem amarrar o app a ninguém |
| C | O app baixa direto do Google Drive (OAuth + API, download em pedaços com Range) | o maior | projeto no Google Cloud, login, código do Google carregado da rede (primeira dependência externa além do pdf.js), verificação de escopo, e cada fork precisaria do próprio projeto. Fica como evolução se B não bastar |

## Decisão

### O export: livros sempre em arquivos próprios

Com a caixa **Livros** marcada em Configurações → Exportar, o export deixa de produzir um
arquivo único. Sai **a biblioteca** num arquivo (as partes marcadas, **sem** declarar
`livros`) e **cada livro num arquivo seu** (`partes: ['livros']`, o mesmo arquivo que o
"Exportar livro" do menu do livro já gera, com o mesmo nome:
`somaplay-livro-<titulo>-<data>.somaplay`).

A opção de arquivo único foi retirada de propósito: é exatamente ele que quebra no tablet.
O Chrome pede uma vez permissão para baixar vários arquivos; o subtítulo da caixa avisa
que cada livro sai separado.

A biblioteca sai quando há música a exportar (a regra de hoje, `n > 0 && temConteudo`).
Só livros marcados → só os arquivos de livro. A folha de compartilhar (lista/artista) não
muda: ela nunca levou livro.

### A importação: vários arquivos, uma fila

- O seletor aceita **vários arquivos** (`<input multiple>`), em Configurações e na tela de
  boas-vindas.
- A fila anda com **a biblioteca primeiro e os livros por último** (pelo nome,
  `somaplay-livro-*`). Era "do menor para o maior" até a 0.21.0; saber o tamanho custa um
  download (ver acima), e a intenção continua valendo: uma falha num livro só atinge aquele
  livro, e a música já entrou.
- **Cada arquivo é lido uma vez só, do começo ao fim**, por um único `file.stream()`
  (`leitor.js`). O app nunca pergunta o tamanho, nunca fatia e nunca manda o arquivo para um
  worker. O tamanho total sai do cabeçalho do próprio arquivo. O que já está no aparelho
  passa sem ser gravado, e a leitura para no último blob que falta.
- **"Importar / atualizar":** cada arquivo entra assim que termina — o seu merge é gravado
  ali, e a biblioteca já o tem. Uma falha só atinge aquele arquivo.
- **"Substituir tudo":** os arquivos escolhidos valem como **um backup só**. Tudo é copiado
  antes; a troca acontece **uma vez, no fim, só se todos entraram**, numa única transação
  de IndexedDB sobre `artists`, `songs`, `lists` e `books`. Até lá a biblioteca antiga fica
  intacta — e continua intacta se algo falhar. Depois da troca, os blobs que a biblioteca
  nova não usa são apagados (é o que o `wipe()` fazia, só que depois e não antes).
- **Retomar:** um blob cujo id já existe no aparelho com o mesmo tamanho é pulado. Isso é
  seguro porque id de blob é imutável — todo conteúdo novo nasce com `uid()` novo
  (`addedit.js`, `criarLivro`, `duplicarMusicaNoTom`). É o que faz "escolher de novo"
  continuar de onde parou, e o que faz um livro que o tablet já tem não ser copiado outra
  vez.
- **Antes de copiar cada arquivo** o app confere se há **espaço** para os bytes que faltam
  (`navigator.storage.estimate()`). Se não há, aquele arquivo falha com o motivo, antes de
  gravar qualquer coisa dele.
- **Um arquivo incompleto** (download ou upload que não terminou) aparece quando a leitura
  acaba antes do fim que o cabeçalho declara. Até a 0.21.0 isso era conferido antes da cópia,
  pelo tamanho; agora o que já foi copiado fica guardado, e a próxima tentativa o aproveita.
- **Tentar de novo sem escolher de novo:** enquanto o app está aberto ele ainda tem os
  arquivos na mão, e pode relê-los. "Escolher de novo" fica para trazer outra cópia — a que
  foi baixada pelo app do Drive.
- **Quem é quem numa nova escolha** se decide pelo nome, sem tamanho. `livro (1).somaplay` é
  como o Android chama um download repetido de `livro.somaplay`, e toma o lugar dele se ele
  não tinha entrado.
- **Se o app fechar no meio,** na próxima abertura o painel volta e diz o que entrou e o
  que faltou.

### O painel

Tela inteira por cima do app (forma A dos mockups), que bloqueia o app enquanto a
importação roda — numa importação de minutos, o painel é a única coisa que importa, e tem
que ler bem com o tablet na estante. Mostra:

- o título com o modo e o tempo decorrido; **Cancelar** enquanto roda;
- a barra geral e a fila, um arquivo por linha, com ✓, a barra do arquivo atual, ○ para os que
  esperam e ✕ com o motivo para os que falharam. A barra geral **conta arquivos, em partes
  iguais, e nunca recua**: um arquivo que falhou está resolvido, e os tamanhos só vão sendo
  conhecidos ao longo da fila. Ao lado, quantos entraram e quantos MB vieram ("X de Y" só
  quando é um arquivo);
- **Esperando o arquivo** quando o primeiro byte ainda não chegou: barra que só se mexe,
  o tempo correndo, "se ele está no Google Drive, o Drive está baixando agora", e a dica de
  baixar pelo app do Drive e importar da pasta Downloads. **Este painel aparece assim que o
  seletor fecha** (0,4 s de silêncio bastam para saber que o arquivo não é local), e não só
  quando o app recebe o arquivo; a dica está lá desde o começo, e não depois de 20 s. A tela
  fica acesa desde esse momento. O mesmo 0,4 s vale entre um arquivo e outro da fila: arquivo
  local chega em milissegundos, e um painel que vai e volta é uma piscada;
- **O Android ainda está ocupado** quando a pessoa cancelou essa espera e quer escolher outro
  arquivo antes de a primeira entrega acabar: diz que o seletor abre sozinho, e que fechar e
  abrir o app resolve na hora;
- no fim, o **resultado fica até você fechar**: o que entrou (músicas novas/atualizadas,
  livros novos/que já estavam), o que falhou e por quê, e a ação seguinte —
  **Escolher de novo** (continua a mesma sessão), **Tentar de novo** (relê os mesmos
  arquivos), **Fechar**. Quando o arquivo não chegou, o painel mostra os três passos do
  caminho que não depende da internet na hora de importar;
- em "Substituir tudo" que não completou, a frase principal é **"Sua biblioteca continua
  exatamente como estava"**, com **Escolher o que falta** e **Desistir da troca**;
- se a troca vai apagar algo que o conjunto não traz (os avisos de `avisosDeSubstituir`,
  calculados sobre a **união** dos arquivos), o painel pergunta **no momento da troca**,
  com tudo copiado e nada apagado: **Substituir** / **Desistir**.

Os erros são traduzidos para o que a pessoa pode fazer (*escolha do construtor*):

| Causa | Mensagem |
|---|---|
| a leitura falha antes do primeiro byte | O arquivo não chegou ao app. Se ele está no Google Drive, o Drive não conseguiu baixá-lo. |
| a leitura falha no meio | O arquivo parou de chegar em X de Y. |
| chega um arquivo de 0 byte | O arquivo chegou vazio. (com o que fazer) |
| arquivo menor que o declarado | O arquivo está incompleto: tem X dos Y que ele declara. O download ou o upload não terminou. |
| espaço (pré-checagem ou `QuotaExceededError`) | Falta espaço: este arquivo precisa de X, o app tem Y disponíveis. |
| não é `.somaplay` / manifesto inválido | as mensagens de hoje |
| cancelado | Cancelado — o que já entrou fica (merge) / nada mudou (substituir) |
| qualquer outro | Erro inesperado: {mensagem} |

## Escolhas do construtor

- **Cópia em fluxo.** Cada blob é um trecho da leitura única do arquivo (`leitor.fluxo(n)`),
  levado com `pipeTo` ao `FileSystemWritableFileStream` do OPFS, contando bytes no caminho. Dá progresso dentro do
  livro de 301 MB, deixa Cancelar abortar no meio (o arquivo temporário do OPFS é
  descartado, nada pela metade fica com o nome do blob) e lê o arquivo em ordem, que é o
  padrão de acesso mais gentil com um provedor de conteúdo. No fallback IndexedDB (sem
  OPFS) o blob é gravado inteiro, como hoje.
- **Gravação em lote.** O merge de um arquivo grava artistas, músicas, listas e livros numa
  transação só; a troca do "Substituir tudo" também. Acaba com as 6.169 transações.
- **Um relógio por sessão**, não por arquivo: o repertório importado em 36 arquivos chega
  junto no topo de Recentes, como já chegava num.
- **A pergunta das anotações** (quando o arquivo traz anotação diferente da local) é feita
  uma vez por sessão, no primeiro arquivo que tiver conflito, e vale para os seguintes.
- **Registro da sessão em `localStorage`** (`somaplay.importacao`): modo, arquivos e estado
  de cada um, e os ids de blob gravados por arquivos que ainda não entraram. Não vai em
  `S.settings` de propósito — `settings` viaja dentro do backup (`pessoal`), e uma
  importação pendente é fato deste aparelho. É o que permite o aviso depois de uma
  interrupção. O Chrome leva `localStorage` ao disco com alguns segundos de atraso: se o app
  for morto nesse intervalo, o aviso pode não vir, ou listar como faltando um arquivo que já
  entrou. Escolhê-lo de novo não copia nada.
- **Limpeza só do que a importação escreveu.** Ao Fechar ou Dispensar uma sessão que não
  completou, apagam-se os blobs que ela gravou e que nenhuma música ou livro usa. Nunca
  uma varredura geral no merge: um campo de blob esquecido em `blobIdsDasMusicas` viraria
  perda de dado. A varredura geral só acontece depois de uma troca completa do
  "Substituir tudo", que hoje já apaga tudo antes.
- **Tela acesa** durante a importação (Wake Lock próprio, independente do ajuste
  "manter a tela acesa"), e `beforeunload` avisando no desktop.
- **A demo** passa pelo mesmo motor e pelo mesmo painel, mas fecha sozinha quando dá certo
  — o resultado da demo é a biblioteca cheia atrás.
- **Confirmações de início continuam nativas** (`confirm()`), como no resto do app: o merge
  pergunta como hoje (agora com a contagem de arquivos), o substituir pergunta antes de
  copiar e diz que nada é apagado até todos os arquivos entrarem.

## Fora do escopo

- Baixar do Drive por dentro do app (caminho C) — ver abaixo.
- Progresso do download do Drive pelo seletor — o Android não o informa ao app.
- Importar uma pasta inteira de uma vez: o Chrome do Android não oferece seletor de pasta.
- Mudar o formato `.somaplay`: tudo isto funciona com o formato de hoje, e todo arquivo
  antigo continua importando.

## Caminho C — o que se sabe (2026-12-23)

A 0.21.1 acaba com o que era culpa do app, mas não muda o fato de fundo: pelo seletor do
Android, quem baixa é o Drive, o app não vê o progresso e uma queda recomeça do zero. Só
tirando o seletor do caminho o app passa a controlar o download. **É decisão do usuário, ainda
em aberto.** O que já foi verificado:

- **Dá para retomar e mostrar progresso real:** a API do Drive aceita `Range` em
  `files.get?alt=media`, e o CORS responde para `authorization, range` a partir de uma página
  estática. Só os blobs que faltam precisariam ser baixados.
- **O escopo `drive.file` não é sensível:** sem verificação do Google e sem limite de usuários.
  Ele só enxerga os arquivos que o próprio app criou — logo, o app também precisa **salvar**
  no Drive ("Salvar no Google Drive" no computador, "Buscar do Google Drive" no tablet).
- **O login pode ser um redirecionamento comum** ao Google, sem carregar script de terceiro.
- **Custa:** um projeto no Google Cloud criado pelo dono do app, um login dentro do app, e o
  primeiro serviço de rede de um app que até aqui não fala com ninguém.

## Verificação

1. `node --test` para as funções puras novas (`app/js/importacao.js`): ordem da fila,
   arquivo inteiro, bytes que faltam, espaço, classificação de erro, união de manifestos
   para a troca, registro da sessão, plano do export em partes.
2. `node --check` nos módulos tocados.
3. **No navegador**, numa porta nova para não tocar a biblioteca de `localhost:8137`:
   importar o backup real em partes; um arquivo truncado; uma falha de leitura simulada;
   Cancelar no meio; recarregar a página no meio de uma importação; "Substituir tudo" com
   uma falha — e conferir que a biblioteca antiga continua lá.
4. **No Android de teste** (0.21.1), com o provedor que imita a nuvem: entrega que falha, que
   demora, que não guarda o que baixou e que corta no meio; arquivo local; desistir no
   seletor; cancelar a espera e escolher outro; tentar de novo com a rede de volta.
   **Feito em 2026-12-23**, mais: um livro de 315 MB da pasta Downloads (3 s); quatro arquivos
   juntos com um cortado; cancelar em 30% e tentar de novo; o app morto no meio da cópia e
   retomado; "Substituir tudo" com um arquivo quebrado (biblioteca intacta) e com o conjunto
   inteiro. No Chrome do computador (159): a demo, três arquivos juntos e o "(1)".
5. **No tablet**, pelo usuário: o mesmo conjunto escolhido direto do Google Drive.
