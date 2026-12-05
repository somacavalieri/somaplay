// render/importpanel.js — the full-screen import panel, as an HTML string.
//
// It covers the app while an import runs and stays after it ends, until the
// person closes it: the old 2.6 s toast was the whole feedback of a
// minutes-long import, and the result vanished with it. The runner
// (importador.js) owns the session and redraws this into #import-panel, outside
// #app, so a progress tick never re-renders the library behind it.
// Design: docs/superpowers/specs/2026-12-05-importacao-robusta-design.md
import { t, getLang } from '../i18n.js';
import { esc } from '../icons.js';
import { formataTamanho } from './sharesheet.js';

// How long the first byte may take before the panel suggests downloading the
// file with the Drive app first. Shorter would nag local files on a slow
// tablet; much longer leaves someone on a bad connection staring at nothing.
export const DICA_DRIVE_MS = 20000;

const ATIVOS = new Set(['lendo', 'conferindo', 'copiando', 'gravando']);
const FALHOU = new Set(['falhou', 'cancelado']);

// Counts are written plain, like every other count in the app's messages.
const num = (n) => String(n || 0);

function tempo(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  return m ? t('imp.tempo.min', { m, s: s % 60 }) : t('imp.tempo.seg', { s });
}

const nomeVisivel = (nome) => esc(String(nome || '').replace(/\.somaplay$/i, ''));

function mensagemDeErro(erro) {
  const p = (erro && erro.params) || {};
  switch (erro && erro.codigo) {
    case 'leitura': return t('imp.erro.leitura');
    case 'incompleto': return t('imp.erro.incompleto', { tem: formataTamanho(p.tem), declara: formataTamanho(p.declara) });
    case 'espaco':
      return p.precisa == null || p.livre == null
        ? t('imp.erro.espacoSemNumero')
        : t('imp.erro.espaco', { precisa: formataTamanho(p.precisa), livre: formataTamanho(p.livre) });
    case 'naoSomaplay': return t('msg.backup.notASomaplayFile');
    case 'invalido': return t('msg.backup.invalidBackup');
    case 'cancelado': return t('imp.erro.cancelado');
    case 'posTroca': return t('imp.erro.posTroca', { msg: esc(p.msg || '') });
    default: return t('imp.erro.outro', { msg: esc(p.msg || '') });
  }
}

const pct = (frac) => Math.round(Math.max(0, Math.min(1, frac || 0)) * 100);
const barra = (frac, cls = '') => `<div class="imp-bar ${cls}"><i style="width:${pct(frac)}%"></i></div>`;
// The Drive download happens before the app sees a byte, so it has no size to
// measure against: an indeterminate bar is the honest picture of it.
const barraInd = (cls = '') => `<div class="imp-bar ind ${cls}"><i></i></div>`;

// The fraction of ONE file that is done. A file whose blobs were all already
// here has nothing to copy (total 0): once it is past reading, it is done.
function fracDoArquivo(a) {
  if (a.estado === 'pronto' || a.estado === 'gravando') return 1;
  if (a.estado === 'copiando') return a.total > 0 ? a.feitos / a.total : 1;
  return 0;
}

function totais(arquivos) {
  return {
    n: arquivos.length,
    prontos: arquivos.filter((a) => a.estado === 'pronto').length,
    total: arquivos.reduce((s, a) => s + (a.tamanho || 0), 0),
    feito: arquivos.reduce((s, a) => s + (a.tamanho || 0) * fracDoArquivo(a), 0),
  };
}

function linha({ ic, cls, nome, why = '', sz = '', extra = '', row = '' }) {
  return `<div class="imp-row ${row}"><span class="ic ${cls}" aria-hidden="true">${ic}</span>`
    + `<span class="nm">${nome}${why ? `<span class="why">${why}</span>` : ''}</span>`
    + `${sz ? `<span class="sz">${sz}</span>` : ''}${extra}</div>`;
}

function linhaArquivo(a) {
  const nome = nomeVisivel(a.nome);
  const sz = formataTamanho(a.tamanho);
  if (a.estado === 'pronto') return linha({ ic: '✓', cls: 'ok', nome, sz });
  if (FALHOU.has(a.estado)) return linha({ ic: '✕', cls: 'err', nome, why: mensagemDeErro(a.erro), sz });
  if (a.estado === 'lendo') return linha({ ic: '●', cls: 'run', nome: `<b>${nome}</b>`, why: t('imp.row.lendo'), sz });
  if (a.estado === 'conferindo') return linha({ ic: '●', cls: 'run', nome: `<b>${nome}</b>`, why: t('imp.row.conferindo'), sz });
  if (a.estado === 'gravando') return linha({ ic: '●', cls: 'run', nome: `<b>${nome}</b>`, why: t('imp.row.gravando'), sz });
  if (a.estado === 'copiando') {
    return linha({
      ic: '●', cls: 'run', nome: `<b>${nome}</b>`, row: 'atual',
      sz: t('imp.tot.mb', { feito: formataTamanho(a.feitos), total: formataTamanho(a.total) }),
      extra: barra(fracDoArquivo(a)),
    });
  }
  return linha({ ic: '○', cls: 'wait', nome: `<span class="wait">${nome}</span>`, sz });
}

// The queue as it is read from across the room: failures first (they are what
// needs a decision), then what is in — summarised once there are more than two
// — the file being worked on, and the next two still waiting.
function fila(arquivos) {
  const falhas = arquivos.filter((a) => FALHOU.has(a.estado));
  const prontos = arquivos.filter((a) => a.estado === 'pronto');
  const atuais = arquivos.filter((a) => ATIVOS.has(a.estado));
  const esperando = arquivos.filter((a) => a.estado === 'esperando');
  const out = falhas.map(linhaArquivo);
  if (prontos.length > 2) {
    const antes = prontos.slice(0, -1);
    out.push(linha({
      ic: '✓', cls: 'ok', nome: t('imp.row.jaEntraram', { n: num(antes.length) }),
      sz: formataTamanho(antes.reduce((s, a) => s + (a.tamanho || 0), 0)),
    }));
    out.push(linhaArquivo(prontos[prontos.length - 1]));
  } else out.push(...prontos.map(linhaArquivo));
  out.push(...atuais.map(linhaArquivo));
  out.push(...esperando.slice(0, 2).map(linhaArquivo));
  if (esperando.length > 2) {
    out.push(linha({ ic: '○', cls: 'wait', nome: `<span class="wait">${t('imp.row.maisN', { n: num(esperando.length - 2) })}</span>` }));
  }
  return out.length ? `<div class="imp-list">${out.join('')}</div>` : '';
}

function blocoTotais(tot, comBarra) {
  return `<div class="imp-tots"><div class="imp-tot">`
    + `<span>${t('imp.tot.arquivos', { ok: num(tot.prontos), n: num(tot.n) })}</span>`
    + `<span class="mut">${t('imp.tot.mb', { feito: formataTamanho(tot.feito), total: formataTamanho(tot.total) })}</span>`
    + `</div>${comBarra ? barra(tot.total ? tot.feito / tot.total : 0, 'big') : ''}</div>`;
}

const botao = (acao, rotulo, primario = false, extra = '') =>
  `<button class="${primario ? 'btn-primary' : 'btn-ghost lg'}" data-a="${acao}" ${extra}>${rotulo}</button>`;
const acoes = (...botoes) => `<div class="imp-acts">${botoes.join('')}</div>`;

function cabeca(titulo, sub, direita = '') {
  return `<div class="imp-head"><div class="imp-head-txt"><h2 class="imp-title" id="imp-title">${titulo}</h2>`
    + `${sub ? `<div class="imp-sub">${sub}</div>` : ''}</div>${direita}</div>`;
}

function resultadoMerge(r) {
  if (!r) return '';
  const ok = (nome, sz) => linha({ ic: '✓', cls: 'ok', nome, sz });
  const rows = [];
  if ((r.livrosNovos || 0) + (r.livrosJa || 0) > 0) {
    rows.push(ok(t('imp.res.livros'), t('imp.res.livrosVal', {
      novos: num(r.livrosNovos), novoWord: t(r.livrosNovos === 1 ? 'imp.word.novo' : 'imp.word.novos'),
      ja: num(r.livrosJa), jaWord: t(r.livrosJa === 1 ? 'imp.word.jaEstava' : 'imp.word.jaEstavam'),
    })));
  }
  if (r.listas) rows.push(ok(t('imp.res.listas'), num(r.listas)));
  // A file of books only brings no song, and "+0 new · 0 updated" would be
  // the loudest line on the screen. The songs line stays when it is all there is.
  if ((r.novas || 0) + (r.atualizadas || 0) > 0 || !rows.length) {
    rows.unshift(ok(t('imp.res.musicas'), t('imp.res.musicasVal', {
      novas: num(r.novas), novaWord: t(r.novas === 1 ? 'msg.backup.mergedNew' : 'msg.backup.mergedNewPlural'),
      atualizadas: num(r.atualizadas), atualizadaWord: t(r.atualizadas === 1 ? 'msg.backup.mergedUpdated' : 'msg.backup.mergedUpdatedPlural'),
    })));
  }
  return `<div class="imp-list">${rows.join('')}</div>`;
}

function resultadoTroca(r) {
  if (!r) return '';
  return `<div class="imp-list">${[
    [t('imp.res.artistas'), r.artistas], [t('imp.res.musicas'), r.musicas],
    [t('imp.res.listas'), r.listas], [t('imp.res.livros'), r.livros],
  ].map(([nome, v]) => linha({ ic: '✓', cls: 'ok', nome, sz: num(v) })).join('')}</div>`;
}

function nomesQueFaltam(arquivos) {
  const nomes = arquivos.slice(0, 2).map((a) => nomeVisivel(a.nome)).join(', ');
  return arquivos.length > 2 ? `${nomes} ${t('imp.row.maisN', { n: num(arquivos.length - 2) })}` : nomes;
}

function painelRodando(s, agora) {
  const modo = t(`imp.modo.${s.modo}`);
  if (s.trocando) {
    return cabeca(t('imp.title.trocando'), `${modo} · ${tempo(agora - s.inicio)}`)
      + barraInd('big') + `<div class="imp-text">${t('imp.trocando.texto')}</div>`;
  }
  const cancelar = s.cancelar
    ? botao('impCancelar', t('imp.btn.cancelando'), false, 'disabled')
    : botao('impCancelar', t('imp.btn.cancelar'));
  const tot = totais(s.arquivos);
  const atual = s.arquivos.find((a) => ATIVOS.has(a.estado));

  if (atual && atual.estado === 'lendo') {
    const espera = agora - (s.lendoDesde || agora);
    return cabeca(t('imp.title.esperando'), `${nomeVisivel(atual.nome)} · ${formataTamanho(atual.tamanho)} · ${tempo(espera)}`, cancelar)
      + barraInd('big')
      + `<div class="imp-text">${t('imp.lendo.texto')}</div>`
      + (espera >= DICA_DRIVE_MS ? `<div class="imp-tip">${t('imp.dica.drive')}</div>` : '')
      + (tot.n > 1 ? blocoTotais(tot, false) + fila(s.arquivos) : '');
  }
  const titulo = tot.n === 1 ? t('imp.title.importando1') : t('imp.title.importandoN', { n: num(tot.n) });
  return cabeca(titulo, `${modo} · ${tempo(agora - s.inicio)}`, cancelar)
    + blocoTotais(tot, true)
    + fila(s.arquivos)
    + `<div class="imp-tip">${t('imp.nota.mantenha')} ${t(s.modo === 'merge' ? 'imp.nota.cancelaMerge' : 'imp.nota.cancelaReplace')}</div>`;
}

function painelFim(s) {
  const modo = t(`imp.modo.${s.modo}`);
  const duracao = tempo((s.fim || s.inicio) - s.inicio);
  const tot = totais(s.arquivos);
  const falhas = s.arquivos.filter((a) => a.estado !== 'pronto');
  const intacta = `<div class="imp-good">${t('imp.good.intacta')}</div>`;
  const fechar = botao('impFechar', t('imp.btn.fechar'), true);

  if (s.modo === 'replace') {
    if (!falhas.length && !s.erroTroca) {
      return cabeca(t('imp.title.substituida'), `${modo} · ${duracao}`) + resultadoTroca(s.resultado) + acoes(fechar);
    }
    // posTroca: the four collections were already swapped when it failed, so
    // "your library is as it was" would be the one false sentence on screen.
    if (s.erroTroca && s.erroTroca.codigo === 'posTroca') {
      return cabeca(t('imp.title.substituida'), `${modo} · ${duracao}`)
        + `<div class="imp-warn">${mensagemDeErro(s.erroTroca)}</div>` + acoes(fechar);
    }
    if (s.erroTroca) {
      return cabeca(t('imp.title.naoSubstituida'), `${modo} · ${duracao}`) + intacta
        + `<div class="imp-warn">${t('imp.erro.troca', { msg: mensagemDeErro(s.erroTroca) })}</div>` + acoes(fechar);
    }
    return cabeca(t('imp.title.naoSubstituida'), `${modo} · ${t('imp.tot.arquivos', { ok: num(tot.prontos), n: num(tot.n) })}`)
      + intacta + fila(s.arquivos)
      + `<div class="imp-text">${t('imp.texto.faltaTroca')}</div>`
      + acoes(botao('impFechar', t('imp.btn.desistirTroca')), botao('impEscolher', t('imp.btn.escolherFalta'), true));
  }

  if (!falhas.length) {
    const titulo = tot.n === 1 ? t('imp.title.prontoUm') : t('imp.title.prontoN', { n: num(tot.n) });
    return cabeca(titulo, `${modo} · ${duracao}`) + resultadoMerge(s.resultado) + acoes(fechar);
  }
  let titulo;
  if (s.cancelar) titulo = t('imp.title.cancelada');
  else if (tot.n === 1) titulo = t('imp.title.falhouUm');
  else if (!tot.prontos) titulo = t('imp.title.nenhum', { n: num(tot.n) });
  else titulo = t('imp.title.parcial', { ok: num(tot.prontos), n: num(tot.n) });
  const escolher = falhas.length === 1 ? t('imp.btn.escolher1') : t('imp.btn.escolherN', { n: num(falhas.length) });
  return cabeca(titulo, `${modo} · ${duracao}`)
    + (tot.prontos ? resultadoMerge(s.resultado) : '')
    + fila(falhas)
    + `<div class="imp-tip">${t(tot.prontos ? 'imp.texto.escolherDeNovo' : 'imp.texto.escolherDeNovoNada')}</div>`
    + acoes(botao('impFechar', t('imp.btn.fechar')), botao('impEscolher', escolher, true));
}

function painelInterrompida(s) {
  const modo = t(`imp.modo.${s.modo}`);
  const quando = new Date(s.quando || 0).toLocaleString(getLang() === 'pt' ? 'pt-BR' : 'en-US',
    { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const prontos = s.arquivos.filter((a) => a.estado === 'pronto');
  const faltam = s.arquivos.filter((a) => a.estado !== 'pronto');
  const merge = s.modo === 'merge';
  const rows = [];
  if (prontos.length) {
    rows.push(linha({ ic: '✓', cls: 'ok', nome: prontos.length === 1 ? t('imp.row.entrou1') : t('imp.row.entraram', { n: num(prontos.length) }) }));
  }
  if (faltam.length) {
    rows.push(linha({
      ic: '○', cls: 'wait', why: nomesQueFaltam(faltam),
      nome: faltam.length === 1 ? t('imp.row.faltou1') : t('imp.row.faltaram', { n: num(faltam.length) }),
    }));
  }
  return cabeca(t('imp.title.interrompida'), `${quando} · ${modo}`)
    + (merge ? '' : `<div class="imp-good">${t('imp.good.intacta')}</div>`)
    + (rows.length ? `<div class="imp-list">${rows.join('')}</div>` : '')
    + `<div class="imp-text">${t(merge ? 'imp.texto.interrompidaMerge' : 'imp.texto.interrompidaReplace')}</div>`
    + acoes(botao('impFechar', t('imp.btn.dispensar')),
      botao('impEscolher', t(merge ? 'imp.btn.escolherFaltam' : 'imp.btn.escolherTodos'), true));
}

function painelConfirmaTroca(s) {
  const avisos = (s.avisos || []).map((k) => `<div>${t(k)}</div>`).join('');
  return cabeca(t('imp.title.confirmaTroca'), t('imp.confirmaTroca.sub'))
    + (avisos ? `<div class="imp-warn">${avisos}</div>` : '')
    + acoes(botao('impFechar', t('imp.btn.desistir')), botao('impSubstituir', t('imp.btn.substituir'), true));
}

export function renderPainelImportacao(s, agora) {
  if (!s) return '';
  let corpo;
  if (s.fase === 'interrompida') corpo = painelInterrompida(s);
  else if (s.fase === 'confirmar-troca') corpo = painelConfirmaTroca(s);
  else if (s.fase === 'fim') corpo = painelFim(s);
  else corpo = painelRodando(s, agora);
  return `<div class="imp" role="dialog" aria-modal="true" aria-labelledby="imp-title">${corpo}</div>`;
}
