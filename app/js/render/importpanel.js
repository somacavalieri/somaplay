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
import { SILENCIO_MS } from '../seletor.js';

const ATIVOS = new Set(['lendo', 'conferindo', 'copiando', 'gravando']);
const FALHOU = new Set(['falhou', 'cancelado']);
// The file did not get here whole. Whatever broke on the way, the cure is the
// same: have it on the device before importing.
const NAO_CHEGOU = new Set(['leitura', 'vazio', 'incompleto']);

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
    case 'leitura':
      return p.tem && p.declara
        ? t('imp.erro.parou', { tem: formataTamanho(p.tem), declara: formataTamanho(p.declara) })
        : t('imp.erro.leitura');
    case 'vazio': return t('imp.erro.vazio');
    case 'incompleto':
      return p.tem && p.declara
        ? t('imp.erro.incompleto', { tem: formataTamanho(p.tem), declara: formataTamanho(p.declara) })
        : t('imp.erro.incompletoSemNumero');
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
const barraInd = () => '<div class="imp-bar ind big"><i></i></div>';

// The fraction of ONE file that is done. A file whose blobs were all already
// here has nothing to copy (total 0): once it is past reading, it is done.
function fracDoArquivo(a) {
  if (a.estado === 'pronto' || a.estado === 'gravando') return 1;
  if (a.estado === 'copiando') return a.total > 0 ? a.feitos / a.total : 1;
  return 0;
}

// A file's size is only known once its header has been read — asking for it
// earlier can cost the whole download (leitor.js). So the bar counts files, an
// equal part each, and a failed one is over with: measured in bytes it went
// back whenever a file failed or a big one followed a small one, and a bar that
// goes back reads as work being lost. The number beside it says how much came,
// and how much is left only when there is a single file to measure.
function totais(arquivos) {
  const n = arquivos.length;
  const soma = (vale) => arquivos.reduce((s, a) => s + vale(a), 0);
  return {
    n,
    total: n === 1 ? arquivos[0].tamanho : null,
    feito: soma((a) => (a.tamanho || 0) * fracDoArquivo(a)),
    prontos: arquivos.filter((a) => a.estado === 'pronto').length,
    frac: n ? soma((a) => (FALHOU.has(a.estado) ? 1 : fracDoArquivo(a))) / n : 0,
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
      ic: '✓', cls: 'ok', nome: t('imp.row.jaEntraram', { n: num(antes.length) }), sz: formataTamanho(totais(antes).feito || null),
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
    + `<span class="mut">${tot.total
      ? t('imp.tot.mb', { feito: formataTamanho(tot.feito), total: formataTamanho(tot.total) })
      : (tot.feito ? t('imp.tot.ate', { feito: formataTamanho(tot.feito) }) : '')}</span>`
    + `</div>${comBarra ? barra(tot.frac, 'big') : ''}</div>`;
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

// The way that does not depend on the connection at the moment of importing,
// step by step. `botaoEscolher` is the label of the button on this very screen.
function passosDoDrive(falhas, botaoEscolher) {
  if (!falhas.some((a) => a.erro && NAO_CHEGOU.has(a.erro.codigo))) return '';
  const ultimo = t(falhas.length === 1 ? 'imp.passos.3' : 'imp.passos.3n', { botao: botaoEscolher });
  return `<div class="imp-tip"><b>${t('imp.passos.titulo')}</b>`
    + `<ol><li>${t('imp.passos.1')}</li><li>${t('imp.passos.2')}</li><li>${ultimo}</li></ol></div>`;
}

// The wait for the file, before and after the app has it: Drive is downloading
// and says nothing about it, so the panel says what is going on and shows, from
// the first second, the way that does not depend on it.
function corpoDaEspera() {
  return barraInd()
    + `<div class="imp-text">${t('imp.lendo.texto')}</div>`
    + `<div class="imp-tip">${t('imp.dica.drive')}</div>`;
}

// The picker closed and the app has nothing yet, not even a file name.
function painelEntregando(s, agora) {
  return cabeca(t('imp.title.esperando'), `${t(`imp.modo.${s.modo}`)} · ${tempo(agora - s.desde)}`, botao('impCancelar', t('imp.btn.cancelar')))
    + corpoDaEspera();
}

// The person gave up on a file and wants another, and Android will not open
// the picker while it is still trying to deliver the first one.
function painelFila(s, agora) {
  return cabeca(t('imp.title.fila'), tempo(agora - s.desde), botao('impCancelar', t('imp.btn.cancelar')))
    + barraInd()
    + `<div class="imp-text">${t('imp.fila.texto')}</div>`
    + `<div class="imp-tip">${t('imp.fila.dica')}</div>`;
}

function painelRodando(s, agora) {
  const modo = t(`imp.modo.${s.modo}`);
  if (s.trocando) {
    return cabeca(t('imp.title.trocando'), `${modo} · ${tempo(agora - s.inicio)}`)
      + barraInd() + `<div class="imp-text">${t('imp.trocando.texto')}</div>`;
  }
  const cancelar = s.cancelar
    ? botao('impCancelar', t('imp.btn.cancelando'), false, 'disabled')
    : botao('impCancelar', t('imp.btn.cancelar'));
  const tot = totais(s.arquivos);
  const atual = s.arquivos.find((a) => ATIVOS.has(a.estado));

  // Shorter than that it is a file arriving, not a wait: the row says so, and
  // the panel does not come and go between one local file and the next.
  const espera = agora - (s.lendoDesde || agora);
  if (atual && atual.estado === 'lendo' && espera >= SILENCIO_MS) {
    return cabeca(t('imp.title.esperando'), `${nomeVisivel(atual.nome)} · ${tempo(espera)}`, cancelar)
      + corpoDaEspera()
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
  // Only while the app still holds the picked files (importador.js counts them).
  const tentar = s.repetiveis ? [botao('impTentar', t('imp.btn.tentar'))] : [];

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
      + passosDoDrive(falhas, t('imp.btn.escolherFalta'))
      + acoes(botao('impFechar', t('imp.btn.desistirTroca')), ...tentar, botao('impEscolher', t('imp.btn.escolherFalta'), true));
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
    + `<div class="imp-text">${t(tot.prontos ? 'imp.texto.ficou' : 'imp.texto.nadaMudou')}</div>`
    + passosDoDrive(falhas, escolher)
    + acoes(botao('impFechar', t('imp.btn.fechar')), ...tentar, botao('impEscolher', escolher, true));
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

// Every redraw makes new elements, and their animations would start over: once
// a second the waiting bar jumped back to the beginning, and a wait of minutes
// looked stuck in a loop. `--t` starts each one where the last left off. It is
// a multiple of the three animations app.css gives the panel (1.4, 1.6 and 2 s).
const CICLO_MS = 56000;

export function renderPainelImportacao(s, agora) {
  if (!s) return '';
  let corpo;
  if (s.fase === 'entregando') corpo = painelEntregando(s, agora);
  else if (s.fase === 'fila') corpo = painelFila(s, agora);
  else if (s.fase === 'interrompida') corpo = painelInterrompida(s);
  else if (s.fase === 'confirmar-troca') corpo = painelConfirmaTroca(s);
  else if (s.fase === 'fim') corpo = painelFim(s);
  else corpo = painelRodando(s, agora);
  return `<div class="imp" style="--t:-${agora % CICLO_MS}ms" role="dialog" aria-modal="true" aria-labelledby="imp-title">${corpo}</div>`;
}
