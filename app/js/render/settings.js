// render/settings.js — Configurações (tela mínima do MVP, §10 do PRD)
import { S, fontesDaBiblioteca, songIdsDasFontes, SEM_FONTE } from '../state.js';
import { I, esc } from '../icons.js';
import { DB } from '../db.js';
import { SCROLL_MIN, SCROLL_MAX } from '../scroll-speed.js';
import { t, getLang } from '../i18n.js';
import { VERSION } from '../version.js';

export function renderSettings() {
  const st = S.settings;
  return `<div class="screen">
    <div class="topbar">
      <button class="btn-icon" data-a="goHome" title="${t('common.back')}">${I.back()}</button>
      <div class="page-title">${t('settings.title')}</div>
    </div>
    <div class="content-scroll" style="padding:26px 28px">
      <div class="settings-wrap">

        <button class="setting-row link" data-a="goAdd">
          <div style="width:46px;height:46px;flex-shrink:0;border-radius:12px;display:flex;align-items:center;justify-content:center;background:var(--accent-tint2);color:var(--accent)">${I.plus(22, 2.4)}</div>
          <div class="info"><div class="t title">${t('settings.addSong.title')}</div><div class="s">${t('settings.addSong.sub')}</div></div>
          ${I.chevR()}
        </button>

        ${blocoImportar()}
        ${blocoExportar()}

        <button class="setting-row link" data-a="goChordbook">
          <div style="width:46px;height:46px;flex-shrink:0;border-radius:12px;display:flex;align-items:center;justify-content:center;background:var(--accent-tint2);color:var(--accent)">${I.gridChord(22)}</div>
          <div class="info"><div class="t title">${t('settings.chordbook.title')}</div><div class="s">${t('settings.chordbook.sub')}</div></div>
          ${I.chevR()}
        </button>

        <div class="setting-row">
          <div class="info"><div class="t">${t('settings.awake.title')}</div><div class="s">${t('settings.awake.sub')}</div></div>
          <button class="toggle-sw ${st.awake ? 'on' : ''}" data-a="toggleAwake"><span></span></button>
        </div>

        <div class="setting-row">
          <div class="info"><div class="t">${t('settings.theme.title')}</div><div class="s">${t('settings.theme.sub')}</div></div>
          <div class="seg-mini">
            <button class="${st.theme === 'dark' ? 'on' : ''}" data-a="setTheme" data-id="dark">${t('settings.theme.dark')}</button>
            <button class="${st.theme === 'light' ? 'on' : ''}" data-a="setTheme" data-id="light">${t('settings.theme.light')}</button>
          </div>
        </div>

        <div class="setting-row">
          <div class="info"><div class="t">${t('settings.lang.title')}</div><div class="s">${t('settings.lang.sub')}</div></div>
          <div class="seg-mini">
            <button class="${st.lang === 'pt' ? 'on' : ''}" data-a="setLang" data-id="pt">${t('settings.lang.pt')}</button>
            <button class="${st.lang === 'en' ? 'on' : ''}" data-a="setLang" data-id="en">${t('settings.lang.en')}</button>
          </div>
        </div>

        <div class="setting-row">
          <div class="info"><div class="t">${t('settings.notation.title')}</div><div class="s">${t('settings.notation.sub')}</div></div>
          <div class="seg-mini">
            <button class="${st.chordNotation === 'br' ? 'on' : ''}" data-a="setNotation" data-id="br">${t('settings.notation.br')}</button>
            <button class="${st.chordNotation === 'intl' ? 'on' : ''}" data-a="setNotation" data-id="intl">${t('settings.notation.intl')}</button>
          </div>
        </div>

        <div class="setting-block">
          <div class="hd"><div class="t">${t('settings.zoom')}</div><div class="v" id="v-zoom">${st.cifraZoom}%</div></div>
          <input type="range" min="70" max="180" value="${st.cifraZoom}" data-in="setZoom">
        </div>

        <div class="setting-block">
          <div class="hd"><div class="t">${t('settings.speed')}</div><div class="v" id="v-speed">${st.defaultSpeed}</div></div>
          <input type="range" min="${SCROLL_MIN}" max="${SCROLL_MAX}" value="${st.defaultSpeed}" data-in="setDefSpeed">
        </div>

        <div class="setting-block">
          <div class="hd"><div class="t">${t('settings.masterVol')}</div><div class="v" id="v-master">${st.masterVol}%</div></div>
          <input type="range" min="0" max="100" value="${st.masterVol}" data-in="setMasterVol">
        </div>

        <div class="setting-row dim">
          <div class="info"><div class="t">${t('settings.audioOut.title')}</div><div class="s">${t('settings.audioOut.sub')}</div></div>
          <div style="display:flex;align-items:center;gap:8px;background:var(--surface);border:1px solid var(--border);border-radius:11px;height:44px;padding:0 14px;color:var(--muted);font-size:14px">${t('settings.audioOut.default')} ${I.chevD(16)}</div>
        </div>

        <div class="setting-block" style="padding:20px;margin-top:6px">
          <div style="font-family:var(--f-title);font-weight:600;font-size:17px;margin-bottom:4px">${t('settings.storage.heading')}</div>
          <div style="color:var(--muted);font-size:13px;margin-bottom:14px" id="storage-label">${t('storage.calculating')}</div>
          <div class="storage-bar" style="margin-bottom:0"><div id="storage-fill" style="width:2%"></div></div>
        </div>

        <button class="setting-row link" data-a="carregarDemo">
          <div style="width:46px;height:46px;flex-shrink:0;border-radius:12px;display:flex;align-items:center;justify-content:center;background:var(--teal-tint2);color:var(--teal)">${I.music(20)}</div>
          <div class="info"><div class="t title">${t('settings.demo.title')}</div><div class="s">${t('settings.demo.sub')}</div></div>
          ${I.chevR()}
        </button>

        <div class="setting-row">
          <div class="info">
            <div class="t">${t('settings.about.title')}</div>
            <div class="s">soma_play · ${t('settings.about.version')} ${VERSION}</div>
          </div>
          <a class="btn-ghost" style="height:38px;padding:0 14px;display:inline-flex;align-items:center;text-decoration:none"
             href="https://github.com/somacavalieri/somaplay/blob/main/CHANGELOG.md"
             target="_blank" rel="noopener">${t('settings.about.changelog')}</a>
        </div>

      </div>
    </div>
  </div>`;
}

// atualização assíncrona do uso de armazenamento (patch direto)
export async function fillStorageInfo() {
  const el = document.getElementById('storage-label');
  const fill = document.getElementById('storage-fill');
  if (!el) return;
  const est = await DB.storageEstimate();
  const dec = getLang() === 'pt' ? ',' : '.';
  const gb = (n) => (n / (1024 ** 3)).toFixed(n > 1024 ** 3 ? 1 : 2).replace('.', dec);
  if (est.quota) {
    el.textContent = t('storage.used', { used: gb(est.usage), total: gb(est.quota) });
    if (fill) fill.style.width = Math.max(2, Math.min(100, (est.usage / est.quota) * 100)) + '%';
  } else {
    el.textContent = t('storage.unavailable');
  }
}

// Decide se o botão Exportar tem o que fazer (F2 do review final; corrigido
// na rodada seguinte — ver F1/F2 do segundo review). `n` já chega filtrado
// por fonte — pode ser 0 numa biblioteca sem música nenhuma.
//
// `exportaLivros` NÃO é "a biblioteca tem livro" — é "este export, do jeito
// que está configurado agora, vai carregar os livros junto": a caixa Livros
// marcada E uma estante não vazia. Usar só "a estante não é vazia" foi o bug
// do review anterior — destravava o botão e prometia livro no rótulo quando o
// arquivo não ia levar nenhum. Pura, para testar sem DOM.
export function podeExportarBackup({ n, temConteudo, exportaLivros }) {
  return (n > 0 && temConteudo) || !!exportaLivros;
}

// O bloco Exportar. As linhas vêm de fontesDaBiblioteca — mais usadas primeiro,
// "Sem fonte" por último. O data-id carrega a GRAFIA SALVA da fonte, nunca
// traduzida: ela é conteúdo do usuário. Só o balde usa o sentinela, com o
// rótulo traduzido no que se vê.
//
// Cada linha tem dois botões: marcar (seleção do export) e a lixeira (apagar
// aquelas músicas). São ações opostas na mesma linha, e o que as separa é o
// confirm(), que nomeia a fonte e a contagem.
function blocoExportar() {
  const fontes = fontesDaBiblioteca(S.songs);
  const sel = S.exportFontes;                        // null = todas
  const marcada = (nome) => sel === null || sel.includes(nome);
  const n = sel === null ? S.songs.length : songIdsDasFontes(S.songs, sel).size;
  const rotulo = (f) => (f.nome === SEM_FONTE ? t('home.fonte.none') : f.nome);

  // A linha mestra só existe com duas fontes ou mais: com uma só ela seria uma
  // cópia da linha de baixo. As LINHAS, ao contrário, aparecem a partir de uma
  // — senão uma biblioteca de teste com fonte única ficaria sem lixeira
  // nenhuma, que é justamente o caso que motivou o recurso.
  const mestra = fontes.length < 2 ? '' : `
    <button class="check-row" data-a="toggleExportAll">
      <span class="checkbox ${sel === null ? 'on' : ''}">${sel === null ? I.check(15) : ''}</span>
      <span class="nm">${t('home.fonte.all')}</span>
      <span class="ct">${S.songs.length}</span>
    </button>
    <div style="height:1px;background:var(--border);margin:4px 12px"></div>`;

  const linhas = mestra + fontes.map((f) => {
    const del = esc(t('settings.export.delFonte', { name: rotulo(f) }));
    return `
    <div class="check-row has-del">
      <button class="check-main" data-a="toggleExportFonte" data-id="${esc(f.nome)}">
        <span class="checkbox ${marcada(f.nome) ? 'on' : ''}">${marcada(f.nome) ? I.check(15) : ''}</span>
        <span class="nm">${esc(rotulo(f))}</span>
        <span class="ct">${f.n}</span>
      </button>
      <button class="del" data-a="deleteFonteAsk" data-id="${esc(f.nome)}" title="${del}" aria-label="${del}">${I.trash(16)}</button>
    </div>`;
  }).join('');

  // As caixas SÃO o vocabulário de partes, sem tradução de conceito. O data-id
  // vai cru: nome de parte é constante interna, nunca conteúdo do usuário, e
  // por isso nunca passa por t().
  //
  // Livros vem por último, e é a única com contagem: é uma coleção de topo como
  // as listas, e é a única cuja marcação decide entre um arquivo de dezenas e
  // um de centenas de MB. A contagem é o aviso de peso que o registro de livro
  // permite dar — ele não guarda tamanho, então é quantos, não quanto.
  const caixas = [
    { id: 'cifra', label: t('settings.export.partCifra'), on: S.exportPartes.includes('cifra') },
    { id: 'audio', label: t('settings.export.partAudio'), on: S.exportPartes.includes('audio') },
    { id: 'listas', label: t('settings.export.partListas'), on: S.exportListas },
    { id: 'pessoal', label: t('settings.export.partPessoal'), on: S.exportPartes.includes('pessoal') },
    // O subtítulo avisa ANTES do clique que cada livro sai num arquivo seu —
    // e que o navegador vai pedir, uma vez, para baixar vários.
    { id: 'livros', label: t('settings.export.partLivros'), sub: t('settings.export.partLivrosSub'), on: S.exportPartes.includes('livros'), ct: S.books.length },
  ].map((c) => `
    <button class="check-row" data-a="${c.id === 'listas' ? 'toggleExportListas' : 'toggleExportParte'}" data-id="${c.id}">
      <span class="checkbox ${c.on ? 'on' : ''}">${c.on ? I.check(15) : ''}</span>
      <span class="nm">${c.label}${c.sub ? `<span class="sub">${c.sub}</span>` : ''}</span>
      ${c.ct === undefined ? '' : `<span class="ct">${c.ct}</span>`}
    </button>`).join('');

  // Cifras e Áudio ambas desmarcadas geram um arquivo sem conteúdo nenhum. É
  // acidente, não caso de uso — o botão trava, pela mesma regra de "nenhuma
  // fonte marcada". Mas um aparelho que só tem livros (F2 do review final) não
  // tem cifra nem áudio para desmarcar, e mesmo assim tem o que exportar: as
  // duas caixas não decidem mais sozinhas se o botão trava.
  const temConteudo = S.exportPartes.some((p) => p === 'cifra' || p === 'audio');
  const exportaLivros = S.books.length > 0 && S.exportPartes.includes('livros');
  const podeExportar = podeExportarBackup({ n, temConteudo, exportaLivros });

  // As duas contagens do rótulo, cada uma zerada pela sua própria condição —
  // e é aqui que o rótulo para de mentir. `n` sozinho conta as músicas da fonte
  // marcada mesmo com Cifras e Áudio desmarcadas, quando na verdade música
  // nenhuma viaja; sem o `temConteudo &&` um export só de livros diria
  // "Exportar 6058 músicas". Habilitado ⟺ uma das duas é > 0, que é
  // exatamente podeExportarBackup — o teste varre as combinações para
  // as duas leituras não poderem divergir de novo.
  const nMusicas = temConteudo ? n : 0;
  const nLivros = exportaLivros ? S.books.length : 0;
  const palavraM = t(nMusicas === 1 ? 'common.song' : 'common.songs');
  const palavraL = t(nLivros === 1 ? 'common.book' : 'common.books');

  const acao = nMusicas && nLivros
    ? t('settings.export.actionBoth', { count: nMusicas, song: palavraM, countBooks: nLivros, book: palavraL })
    : nMusicas
      ? t('settings.export.action', { count: nMusicas, song: palavraM })
      : nLivros
        ? t('settings.export.action', { count: nLivros, song: palavraL })
        : !temConteudo && !exportaLivros
          ? t('settings.export.nothingPart')
          : t('settings.export.nothing');

  return `<div class="setting-block" style="padding:20px;margin-top:6px">
    <div style="font-family:var(--f-title);font-weight:600;font-size:17px;margin-bottom:4px">${t('settings.export.heading')}</div>
    <div style="color:var(--muted);font-size:13px;margin-bottom:10px">${t('settings.export.sub')}</div>
    ${linhas}
    <div style="color:var(--muted);font-size:12px;margin:16px 2px 6px;text-transform:uppercase;letter-spacing:.04em">${t('settings.export.what')}</div>
    ${caixas}
    <button class="btn-primary" style="width:100%;margin-top:12px" data-a="exportBackup" ${podeExportar ? '' : 'disabled'}>${I.download()}${acao}</button>
  </div>`;
}

// O bloco Importar. A hierarquia é o recado: adicionar/atualizar é o botão de
// todo dia, substituir é destrutivo e por isso é fantasma e vermelho.
function blocoImportar() {
  return `<div class="setting-block" style="padding:20px;margin-top:6px">
    <div style="font-family:var(--f-title);font-weight:600;font-size:17px;margin-bottom:14px">${t('settings.import.heading')}</div>
    <button class="btn-primary" style="width:100%" data-a="importBackupMerge">${I.uploadSm()}${t('settings.import.merge')}</button>
    <div style="color:var(--muted);font-size:13px;margin:8px 2px 18px">${t('settings.import.mergeSub')}</div>
    <button class="btn-ghost danger" style="width:100%;height:44px" data-a="importBackup">${t('settings.import.replace')}</button>
    <div style="color:var(--muted);font-size:13px;margin:8px 2px 0">${t('settings.import.replaceSub')}</div>
    <div style="color:var(--muted);font-size:13px;line-height:1.5;margin:16px 2px 0;padding-top:14px;border-top:1px solid var(--border)">${t('settings.import.drive')}</div>
  </div>`;
}
