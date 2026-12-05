# Importação robusta — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** importar vários `.somaplay` de uma vez, com um painel que mostra o andamento do
começo ao fim, sem nunca perder a biblioteca numa falha, retomando de onde parou; e
exportar os livros em arquivos próprios.

**Architecture:** a lógica pura (fila, arquivo inteiro, espaço, erros, união de
manifestos, plano do export) mora em `app/js/importacao.js`, testada em Node. O motor que
toca DB e OPFS fica em `backup.js`/`db.js`. Um orquestrador novo, `app/js/importador.js`,
roda a sessão e desenha o painel (`app/js/render/importpanel.js`) num contêiner próprio,
`#import-panel`, fora do `#app` — o progresso não re-renderiza o app inteiro.

**Tech Stack:** ES modules sem build, IndexedDB, OPFS (`FileSystemWritableFileStream` +
`pipeTo`), Wake Lock, `localStorage`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-05-importacao-robusta-design.md`

## Global Constraints

- Comentários de arquivo novo em inglês; arquivo já comentado em português continua em português.
- Toda string visível nas DUAS tabelas (`i18n/pt.js`, `i18n/en.js`), produzida em tempo de render.
- Nenhum `data-*` traduzido; nomes de arquivo do usuário sempre passam por `esc()`.
- Todo módulo novo em `app/js/` entra no `SHELL` de `app/sw.js`.
- Release MINOR: `0.20.0 → 0.21.0`, em `app/js/version.js` e na linha 2 de `app/sw.js`, com entrada no `CHANGELOG.md` trazendo os números de precache.
- `DB_NAME` não muda. Nenhuma mudança no formato `.somaplay`.
- Commits em inglês, na branch `feat/importacao-robusta`.

## Review Focus

1. O mesmo arquivo escolhido duas vezes no seletor → entra uma vez só (`ordenaFila`, Task 1).
2. Um backup antigo, sem `partes`, num "Substituir tudo" de vários arquivos → lido como completo, sem livros, e o aviso de livros aparece antes da troca (`uneManifestos`, Task 1).
3. Nome de arquivo com HTML (`<img src=x>.somaplay`) → aparece escapado no painel (Task 4).
4. Aparelho sem OPFS (fallback IndexedDB) → `blobSize` devolve `null`, nada é pulado, a cópia continua funcionando (`blobsQueFaltam`, Task 1).
5. Navegador que não informa cota (`quota: 0`) → a importação não é bloqueada por "falta de espaço" (`cabeNoEspaco`, Task 1).

---

### Task 1: lógica pura da importação

**Files:**
- Create: `app/js/importacao.js`
- Test: `app/test/importacao.test.js`

**Interfaces:**
- Produces:
  - `chaveDoArquivo(file: {name, size}) → string` — `${name}|${size}`
  - `ordenaFila(files: File[]) → File[]` — sem duplicatas por chave, do menor para o maior (empate: nome)
  - `verificaInteiro(tamanho: number, blobsStart: number, blobs: {size}[]) → { inteiro, tem, declara }`
  - `blobsQueFaltam(blobs: {id,size}[], presentes: Map<id, number|null>) → { faltam: blob[], bytes: number }`
  - `cabeNoEspaco(precisa: number, est: {usage, quota}) → { cabe: boolean, livre: number|null }`
  - `class ErroImportacao extends Error` — `codigo` ∈ `incompleto | espaco | naoSomaplay | invalido | cancelado`, `params`
  - `classificaErro(e) → { codigo, params }` — `leitura` (NotReadableError, NotFoundError, SecurityError), `espaco` (QuotaExceededError), `cancelado` (AbortError), `outro` (`{ msg }`)
  - `uneManifestos(manifests: object[], agora: number) → { artists, songs, lists, books, chordbook, settings, partes, temCifra, temPessoal }`
  - `leRegistro(texto: string|null) → registro|null`
  - `planoDoExport({ partes, nMusicas, temConteudo, books }) → { biblioteca: boolean, livros: book[] }`

- [ ] **Step 1: testes que falham** — `app/test/importacao.test.js`, um `test()` por função:
  - `ordenaFila([f('b',30), f('a',10), f('a',10), f('c',20)])` → nomes `['a','c','b']`.
  - `verificaInteiro(100, 10, [{size:40},{size:50}])` → `{inteiro:true, tem:100, declara:100}`; `verificaInteiro(80, 10, …)` → `inteiro:false, tem:80, declara:100`; tamanho 120 → `inteiro:true`.
  - `blobsQueFaltam([{id:'a',size:5},{id:'b',size:7},{id:'c',size:9}], new Map([['a',5],['b',3],['c',null]]))` → `faltam` ids `['b','c']`, `bytes: 16`.
  - `cabeNoEspaco(10, {usage:0, quota:0})` → `{cabe:true, livre:null}`; `cabeNoEspaco(60, {usage:50, quota:100})` → `{cabe:false, livre:50}`; `cabeNoEspaco(50, …)` → `cabe:true`.
  - `classificaErro(new ErroImportacao('incompleto', {tem:1, declara:2}))` → `{codigo:'incompleto', params:{tem:1, declara:2}}`; `{name:'NotReadableError'}` → `leitura`; `{name:'QuotaExceededError'}` → `espaco`, `params: {}`; `{name:'AbortError'}` → `cancelado`; `new Error('x')` → `{codigo:'outro', params:{msg:'x'}}`.
  - `uneManifestos`: biblioteca `partes: PARTES_TODAS`, `books: []`, músicas `s1` (sem `cifra`, sem `createdAt`) e `s2`, `chordbook: [{name:'C'}]`, `settings: {awake:true}`; livro `partes: ['livros']`, `books: [{id:'b1'}]`, `songs: []`, `chordbook: [{name:'X'}]`. Resultado: `books` ids `['b1']`; `chordbook` nomes `['C']` (o do arquivo de livro não entra); `songs[0].cifra` existe e `createdAt === agora`; `settings.awake === true`; `partes` contém as cinco. Mesmo id em dois manifestos → vence o último. Manifesto legado (sem `partes`, sem `books`) → `partes` = `PARTES_TODAS`, `books: []`.
  - `leRegistro('{"modo":"merge","arquivos":[],"blobs":[]}')` → objeto; `leRegistro('lixo')`, `leRegistro(null)`, `leRegistro('{"modo":"merge"}')` → `null`.
  - `planoDoExport({partes: PARTES_TODAS, nMusicas: 3, temConteudo: true, books: [b1,b2]})` → `{biblioteca:true, livros:[b1,b2]}`; sem `livros` em `partes` → `livros: []`; `temConteudo:false` → `biblioteca:false`; `nMusicas: 0` → `biblioteca:false`.
- [ ] **Step 2:** `cd app && node --test test/importacao.test.js` → FAIL (módulo não existe).
- [ ] **Step 3: implementar `app/js/importacao.js`.** `uneManifestos` usa `normalizaPartes` e `fundeMusica(null, s, partesDoArquivo, agora)` de `partes.js` para cada música, com o `partes` do PRÓPRIO manifesto; `books` só de manifestos que declaram `livros`; `chordbook` (por `name`) só dos que declaram `cifra`; `settings` do último que declara `pessoal` e tem `settings`; `partes` na ordem de `PARTES_TODAS`.
- [ ] **Step 4:** `node --test test/importacao.test.js` → PASS.
- [ ] **Step 5:** commit `feat(import): pure helpers for a queued, resumable import`.

### Task 2: camada de banco — lote, troca atômica, cópia em fluxo

**Files:**
- Modify: `app/js/db.js` (remove `wipe`, que só `importLibrary` usava)

**Interfaces:**
- Produces (em `DB`):
  - `putRegistros({ artists=[], songs=[], lists=[], books=[] }) → Promise` — uma transação sobre as quatro stores
  - `replaceLibrary({ artists, songs, lists, books }) → Promise` — uma transação: `clear()` + `put` nas quatro
  - `saveBlobStream(id, blob, { aoAvancar(n), sinal } = {}) → Promise` — OPFS: `createWritable()` + `blob.stream().pipeThrough(contador).pipeTo(w, { signal })`; sem OPFS: `put` inteiro e `aoAvancar(blob.size)`
  - `deleteBlobs(ids) → Promise`
  - `apagaBlobsFora(usados: Set<string>) → Promise<number>` — apaga todo blob cujo id não está em `usados`

- [ ] **Step 1:** implementar; `node --check js/db.js` → sem saída.
- [ ] **Step 2:** commit `feat(db): batched writes, an atomic library swap and streamed blob copy`.

(Verificado no navegador na Task 5 — não há DOM nem IndexedDB no Node.)

### Task 3: motor da importação em `backup.js`

**Files:**
- Modify: `app/js/backup.js` (remove `importLibrary`)

**Interfaces:**
- Consumes: Task 1 (`ErroImportacao`), Task 2 (`DB.*`).
- Produces:
  - `lerManifest(file)` — agora lança `ErroImportacao('naoSomaplay')` e `ErroImportacao('invalido')` (inclusive JSON que não parseia)
  - `preparaManifesto(manifest) → manifest` — `limpaHTML` nas anotações (a regra que estava em `importLibrary`)
  - `presencaDosBlobs(blobs) → Promise<Map<id, number|null>>` — `DB.blobSize` de cada um
  - `copiaBlobs(file, blobsStart, blobs, faltam: Set<id>, { aoAvancar, aoGravar(id), sinal }) → Promise` — percorre `blobs` em ordem calculando o offset; só copia os de `faltam`
  - `gravaMerge(manifest, agora) → Promise<{ added, updated, booksAdded, booksJa, lists, songs }>` — `mergePlan` + `DB.putRegistros` + `mergeChordbookRecords` se declara `cifra` + `recarregaEstado`
  - `trocaBiblioteca(uniao) → Promise<{ artists, songs, lists, books }>` — `DB.replaceLibrary`, `replaceChordbook` se `temCifra`, settings se `temPessoal` (sem `lang`, `chordNotation`, `chordNotationTouched`, como hoje), `recarregaEstado`, depois `DB.apagaBlobsFora(blobs usados por S.songs e S.books)`
  - `recarregaEstado() → Promise` — o bloco de recarga que estava no fim de `importLibrary`
  - `limpaBlobsSoltos(ids) → Promise<number>` — apaga dos `ids` só os que nenhuma música ou livro de `S` usa
  - `baixaVarios(files) → Promise` — `baixaArquivo` um por um, com 400 ms entre eles

- [ ] **Step 1:** implementar; `node --check js/backup.js`; `node --test` inteiro → PASS (os testes de `avisosDeSubstituir`, `conflitosDeNotas` e da demo continuam verdes).
- [ ] **Step 2:** commit `feat(import): a resumable engine that never wipes before it writes`.

### Task 4: o painel

**Files:**
- Create: `app/js/render/importpanel.js`
- Modify: `app/css/app.css`, `app/js/i18n/pt.js`, `app/js/i18n/en.js`
- Test: `app/test/importpanel.test.js`

**Interfaces:**
- Consumes: `formataTamanho` (`render/sharesheet.js`), `esc` (`icons.js`), `t`, `getLang`.
- Produces: `renderPainelImportacao(sessao, agora: number) → string`, onde `sessao` é
  `{ modo, fase: 'rodando'|'confirmar-troca'|'fim'|'interrompida', inicio, fim, arquivos:
  [{ nome, tamanho, estado: 'esperando'|'lendo'|'copiando'|'gravando'|'pronto'|'falhou'|'cancelado', erro: {codigo, params}|null, feitos, total }],
  lendoDesde, trocando, avisos: string[], resultado, erroTroca, cancelar }`.
  Ações (`data-a`): `impCancelar`, `impFechar`, `impEscolher`, `impSubstituir`.
  Limiar da dica do Drive: `DICA_DRIVE_MS = 20000` (exportado).

- [ ] **Step 1: testes que falham** — `app/test/importpanel.test.js`:
  - substituir com um arquivo `falhou` em `fim` → contém `t('imp.good.intacta')` e `data-a="impEscolher"`.
  - `lendo` com `lendoDesde = agora - 25000` → contém `t('imp.dica.drive')`; com `agora - 5000` → não contém.
  - merge `fim` tudo `pronto` → contém `t('imp.title.prontoN', {n: 2})`, não contém `impCancelar`.
  - `interrompida` → contém `data-a="impFechar"` e `data-a="impEscolher"`.
  - arquivo com nome `<img src=x>.somaplay` → saída contém `&lt;img` e não contém `<img src=x>`.
- [ ] **Step 2:** `node --test test/importpanel.test.js` → FAIL.
- [ ] **Step 3:** implementar o render (layout dos mockups aprovados: cabeçalho com título e
  modo · tempo; barra geral `prontos de N` e `MB de MB`; fila com ✓ resumidos quando passam
  de dois, a linha atual com barra, ✕ com o motivo, ○ dos dois próximos + "e mais N";
  caixas de dica, de "biblioteca intacta" e de avisos; ações). Chaves `imp.*` nas duas
  tabelas; textos das mensagens de erro como na tabela da spec. CSS `#import-panel` em tela
  inteira (`position:fixed; inset:0; z-index:90`), classes `.imp-*`, barra indeterminada
  animada.
- [ ] **Step 4:** `node --test` → PASS (inclui a paridade de i18n).
- [ ] **Step 5:** commit `feat(import): a full-screen panel that stays until you close it`.

### Task 5: o orquestrador e a ligação com o app

**Files:**
- Create: `app/js/importador.js`
- Modify: `app/js/main.js`, `app/index.html`, `app/js/render/settings.js`, `app/js/render/welcome.js`, `app/sw.js` (SHELL)

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces:
  - `configuraImportador({ aoTerminar(), toast(msg) })`
  - `iniciaImportacao(files, { modo: 'merge'|'replace', confirmar = true, fecharAoTerminar = false }) → Promise`
  - `cancelaImportacao()`, `fechaImportacao()` (Fechar/Dispensar/Desistir: limpa os blobs soltos da sessão, apaga o registro, esconde o painel), `confirmaTroca()`, `escolheDeNovo()` (abre `#file-import`, `multiple`), `retomaSeInterrompida()` (boot), `importacaoRodando() → boolean`
  - Registro em `localStorage['somaplay.importacao']`: `{ id, modo, quando, emAndamento, arquivos: [{chave, nome, tamanho, estado}], blobs: [ids] }`

Comportamento fixado pela spec: fila de `ordenaFila`; por arquivo: `lerManifest` (estado
`lendo`) → `verificaInteiro` → `preparaManifesto` → `presencaDosBlobs`/`blobsQueFaltam` →
`cabeNoEspaco` → `copiaBlobs` (estado `copiando`) → merge: pergunta de anotações uma vez por
sessão + `gravaMerge`; substituir: guarda o manifesto. No fim do substituir sem falhas:
`uneManifestos` → `avisosDeSubstituir` da união (só se havia algo a perder) → `confirmar-troca`
ou `trocaBiblioteca`. Cancelar aborta o `AbortController`; esperando o arquivo, encerra na
hora e ignora a leitura que chegar depois. Wake Lock próprio durante a sessão,
`beforeunload` enquanto roda, desenho limitado a ~8 por segundo e um tique de 1 s para o
tempo e a dica. Boot: registro com `emAndamento` → painel `interrompida`; registro encerrado
→ limpa os blobs soltos e apaga em silêncio.

- [ ] **Step 1:** `index.html` ganha `<div id="import-panel" hidden></div>` e
  `<input type="file" id="file-import" accept=".somaplay" multiple hidden>`; os dois
  `#file-backup` ganham `multiple`; `wireBackupInput` passa a lista inteira;
  `importarArquivo` sai de `main.js`; `carregarDemo` usa `fecharAoTerminar: true`;
  `SHELL` ganha `./js/importacao.js`, `./js/importador.js`, `./js/render/importpanel.js`.
- [ ] **Step 2:** `node --check` em todo módulo tocado; `node --test` → PASS (`shell.test.js` cobre o SHELL).
- [ ] **Step 3: no navegador** (porta nova, perfil isolado): importar biblioteca + livros em
  partes (merge) e ver o painel do começo ao fim; reimportar e ver os livros pulados;
  arquivo truncado → falha "incompleto" e o resto entra; leitura que falha (simulada) →
  "Escolher de novo" continua; Cancelar no meio; recarregar no meio → painel
  `interrompida`; "Substituir tudo" com uma falha → biblioteca antiga intacta; "Substituir
  tudo" completo → biblioteca nova e blobs antigos apagados.
- [ ] **Step 4:** commit `feat(import): queue several files, resume, and say what happened`.

### Task 6: export com livros em arquivos próprios

**Files:**
- Modify: `app/js/main.js` (`exportBackup`), `app/js/render/settings.js` (subtítulo da caixa Livros), i18n

**Interfaces:**
- Consumes: `planoDoExport` (Task 1), `baixaVarios` (Task 3), `exportLibrary`, `nomeDoExport`.

A biblioteca sai com o `partes` marcado (inclusive `livros`) e `bookIds: new Set()` — assim
continua no caminho rápido de `podaPorPartes` (registro inteiro, nenhum campo fora de
`CAMPOS` se perde) e declara, com verdade, "falo de livros e não trago nenhum". Cada livro
sai como `exportarLivro` já gera.

- [ ] **Step 1:** implementar; `node --check`; `node --test` → PASS.
- [ ] **Step 2: no navegador:** exportar com Livros marcado → N+1 downloads; reimportar o
  conjunto num perfil limpo → biblioteca e estante completas.
- [ ] **Step 3:** commit `feat(export): books leave as their own files`.

### Task 7: release 0.21.0

**Files:**
- Modify: `app/js/version.js`, `app/sw.js` (linha 2), `CHANGELOG.md`

- [ ] **Step 1:** `0.21.0` nos dois literais; entrada `## [0.21.0] - 2026-12-05` com Added/Changed e a linha `Precache: SHELL ~X MB + VENDOR ~4.68 MB = ~Y MB.` medida.
- [ ] **Step 2:** `cd app && node --test` → todos passam (`version.test.js`, `changelog-precache.test.js`).
- [ ] **Step 3:** commit `chore(release): 0.21.0 — imports that survive big files and bad networks`.
