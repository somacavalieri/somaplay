// seletor.js — the system file picker, and the silence after it closes.
//
// Between the picker closing and the page getting its files, Chrome on Android
// opens every one of them, in sequence, and says nothing. For a file in Google
// Drive, opening is downloading: it can take minutes, and until 0.21.1 the app
// looked as if the tap had done nothing. No event marks that wait, but its
// edges can be seen: with a local file `change` comes along with the focus, and
// so does `cancel` when the person gives up. Neither of them within 0.4 s means
// that something is being fetched.
//
// This module only tells the moments apart. What to show is importador.js's.
// Design: docs/superpowers/specs/2026-12-05-importacao-robusta-design.md

export const SILENCIO_MS = 400;
// Two taps this close are one. The second would open another picker after the
// first, and Chrome would throw away the files picked in the first.
const TOQUE_DUPLO_MS = 1000;

// `aoMudar` runs when espera() may answer something else; `aoEntregar` gets the
// files, what was asked when the picker opened, and since when the person has
// been waiting.
export function criaSeletor(input, {
  aoMudar, aoEntregar, documento = document, janela = window, agora = Date.now, depois = setTimeout,
}) {
  let p = null;   // the pick in progress

  function abre(pedido) {
    if (p && !p.desistiu && (p.saiu || agora() - p.quando < TOQUE_DUPLO_MS)) return;
    // The person gave up on a pick that Android has not finished delivering.
    // Chrome opens no other picker in this tab until it does — not even after a
    // reload — and then opens it by itself.
    const presa = !!p && p.desistiu;
    p = { pedido, quando: agora(), saiu: false, voltou: null, visivel: presa, naFila: presa, desistiu: false };
    input.click();
    if (presa) aoMudar();
  }

  function saiu() {
    if (!p) return;
    p.saiu = true;
    if (!p.naFila) return;
    // The held picker opened. Whatever is chosen in it is wanted, even if the
    // person had closed the panel that was explaining the wait.
    Object.assign(p, { naFila: false, visivel: false, desistiu: false });
    aoMudar();
  }

  function voltou() {
    if (!p || !p.saiu || p.voltou || documento.visibilityState !== 'visible') return;
    const esta = p;
    p.voltou = agora();
    depois(() => {
      if (p !== esta || p.desistiu) return;
      p.visivel = true;
      aoMudar();
    }, SILENCIO_MS);
  }

  function acabou(files) {
    const esta = p;
    p = null;
    if (!esta) return;
    if (files.length && !esta.desistiu) aoEntregar(files, esta.pedido, esta.voltou || agora());
    else aoMudar();
  }

  input.addEventListener('change', () => {
    const files = [...input.files];
    input.value = '';
    acabou(files);
  });
  input.addEventListener('cancel', () => acabou([]));
  janela.addEventListener('blur', saiu);
  janela.addEventListener('focus', voltou);
  documento.addEventListener('visibilitychange', () => (documento.visibilityState === 'visible' ? voltou() : saiu()));

  return {
    abre,
    // Android cannot be told to stop: the app only stops waiting for it.
    desiste() {
      if (!p) return;
      p.desistiu = true;
      p.visivel = false;
      aoMudar();
    },
    // What the person is waiting for right now, or null.
    espera() {
      if (!p || !p.visivel) return null;
      return { fase: p.naFila ? 'fila' : 'entregando', desde: p.voltou || p.quando, pedido: p.pedido };
    },
  };
}
