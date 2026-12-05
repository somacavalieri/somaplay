# Soma_play — Importação que aguenta arquivo grande e internet ruim — design

**Data:** 2026-12-05 · **Estado:** especificado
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
- A fila anda **do menor para o maior**: se o livro de 301 MB falhar, todo o resto já
  entrou.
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
- **Antes de copiar cada arquivo:** o app confere se o arquivo está **inteiro** (o tamanho
  real tem que alcançar o fim do último blob declarado no manifesto — um download ou
  upload que não terminou deixa o arquivo menor do que ele mesmo declara) e se há
  **espaço** para os bytes que faltam (`navigator.storage.estimate()`). Se não, aquele
  arquivo falha com o motivo, antes de gravar qualquer coisa dele.
- **Se o app fechar no meio,** na próxima abertura o painel volta e diz o que entrou e o
  que faltou.

### O painel

Tela inteira por cima do app (forma A dos mockups), que bloqueia o app enquanto a
importação roda — numa importação de minutos, o painel é a única coisa que importa, e tem
que ler bem com o tablet na estante. Mostra:

- o título com o modo e o tempo decorrido; **Cancelar** enquanto roda;
- a barra geral (arquivos prontos de N, MB de MB) e a fila, um arquivo por linha, com ✓,
  a barra do arquivo atual, ○ para os que esperam e ✕ com o motivo para os que falharam;
- **Esperando o arquivo** quando o primeiro byte ainda não chegou: barra que só se mexe,
  "se o arquivo está no Google Drive, o Drive está baixando antes de entregar ao app", e,
  depois de 20 s, a dica de baixar pelo app do Drive e importar da pasta Downloads;
- no fim, o **resultado fica até você fechar**: o que entrou (músicas novas/atualizadas,
  livros novos/que já estavam), o que falhou e por quê, e a ação seguinte —
  **Escolher de novo os que falharam** (continua a mesma sessão), **Fechar**;
- em "Substituir tudo" que não completou, a frase principal é **"Sua biblioteca continua
  exatamente como estava"**, com **Escolher o que falta** e **Desistir da troca**;
- se a troca vai apagar algo que o conjunto não traz (os avisos de `avisosDeSubstituir`,
  calculados sobre a **união** dos arquivos), o painel pergunta **no momento da troca**,
  com tudo copiado e nada apagado: **Substituir** / **Desistir**.

Os erros são traduzidos para o que a pessoa pode fazer (*escolha do construtor*):

| Causa | Mensagem |
|---|---|
| `NotReadableError` / `NotFoundError` na leitura | O Android não conseguiu ler o arquivo. Se ele está no Google Drive, escolha de novo; se falhar outra vez, baixe pelo app do Drive e importe da pasta Downloads. |
| arquivo menor que o declarado | O arquivo está incompleto: tem X dos Y que ele declara. O download ou o upload não terminou. |
| espaço (pré-checagem ou `QuotaExceededError`) | Falta espaço: este arquivo precisa de X, o app tem Y disponíveis. |
| não é `.somaplay` / manifesto inválido | as mensagens de hoje |
| cancelado | Cancelado — o que já entrou fica (merge) / nada mudou (substituir) |
| qualquer outro | Erro inesperado: {mensagem} |

## Escolhas do construtor

- **Cópia em fluxo.** Cada blob é copiado com `blob.stream().pipeTo(writable)` sobre o
  `FileSystemWritableFileStream` do OPFS, contando bytes no caminho. Dá progresso dentro do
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
  interrupção.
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

- Baixar do Drive por dentro do app (caminho C).
- Progresso do download do Drive — o Android não o informa ao app.
- Importar uma pasta inteira de uma vez: o Chrome do Android não oferece seletor de pasta.
- Mudar o formato `.somaplay`: tudo isto funciona com o formato de hoje, e todo arquivo
  antigo continua importando.

## Verificação

1. `node --test` para as funções puras novas (`app/js/importacao.js`): ordem da fila,
   arquivo inteiro, bytes que faltam, espaço, classificação de erro, união de manifestos
   para a troca, registro da sessão, plano do export em partes.
2. `node --check` nos módulos tocados.
3. **No navegador**, numa porta nova para não tocar a biblioteca de `localhost:8137`:
   importar o backup real em partes; um arquivo truncado; uma falha de leitura simulada;
   Cancelar no meio; recarregar a página no meio de uma importação; "Substituir tudo" com
   uma falha — e conferir que a biblioteca antiga continua lá.
4. **No tablet**, pelo usuário: o mesmo conjunto escolhido direto do Google Drive.
