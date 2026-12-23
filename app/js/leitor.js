// leitor.js — reads a picked file exactly once, front to back.
//
// On Android a file picked from Google Drive is not bytes: it is an address the
// Drive app may have to download again every time something opens it. Chrome
// opens it for every file.size (twice, and with the page frozen while it
// waits), for every slice() and for every stream(). And when the download
// fails, size answers 0 and slice().text() answers '' — no error at all. The
// 0.21.0 import asked for the size five times before drawing its first frame:
// on a connection that failed, 80 s of frozen screen and 15 download attempts
// for one file, reported as "this is not a backup".
//
// So an import opens ONE stream and takes what it needs as the bytes go by.
// stream() is the only read that neither freezes the page nor hides a failure.
// Never add a file.size, file.lastModified, slice() or postMessage(file) to the
// import path: app/test/leitor.test.js throws at every one of them.
// Design: docs/superpowers/specs/2026-12-05-importacao-robusta-design.md
import { ErroImportacao } from './importacao.js';

// `sinal` cancels, also while the provider has not answered yet. `aoChegar`
// runs once, at the first byte: the moment the wait for the download is over.
export function abreLeitor(blob, { sinal = null, aoChegar = null } = {}) {
  const origem = blob.stream().getReader();
  let sobra = null;    // bytes that arrived and nobody took yet
  let chegaram = 0;    // bytes that arrived
  let pos = 0;         // bytes taken: where the next read starts

  const cancelado = () => !!(sinal && sinal.aborted);
  const motivo = () => sinal.reason || new DOMException('Aborted', 'AbortError');
  // Cancelling a reader settles its pending read() right away, without waiting
  // for a provider that may take minutes to give up.
  const solta = () => { origem.cancel().catch(() => {}); };
  if (cancelado()) solta();
  else if (sinal) sinal.addEventListener('abort', solta, { once: true });

  // The next piece, `max` bytes at most, or null when the file is over.
  async function pedaco(max) {
    while (!sobra || !sobra.length) {
      if (cancelado()) throw motivo();
      let r;
      try { r = await origem.read(); } catch (e) {
        if (cancelado()) throw motivo();
        throw Object.assign(new ErroImportacao('leitura', { tem: chegaram }), { cause: e });
      }
      if (cancelado()) throw motivo();
      if (r.done) return null;
      if (!chegaram && r.value.length && aoChegar) aoChegar();
      chegaram += r.value.length;
      sobra = r.value;
    }
    const p = sobra.subarray(0, max);
    sobra = sobra.subarray(p.length);
    pos += p.length;
    return p;
  }

  const acabou = () => new ErroImportacao('incompleto', { tem: chegaram });

  return {
    get pos() { return pos; },

    // Up to `n` bytes in one piece; fewer only when the file ended.
    async leAte(n) {
      const partes = [];
      let falta = n;
      while (falta > 0) {
        const p = await pedaco(falta);
        if (!p) break;
        partes.push(p);
        falta -= p.length;
      }
      const tudo = new Uint8Array(n - falta);
      let em = 0;
      for (const p of partes) { tudo.set(p, em); em += p.length; }
      return tudo;
    },

    async pula(n) {
      let falta = n;
      while (falta > 0) {
        const p = await pedaco(falta);
        if (!p) throw acabou();
        falta -= p.length;
      }
    },

    // The next `n` bytes as a stream of their own. Nothing is read before
    // someone asks (highWaterMark 0), so what comes after them stays in place.
    fluxo(n) {
      let falta = n;
      return new ReadableStream({
        async pull(ctl) {
          if (falta > 0) {
            const p = await pedaco(falta);
            if (!p) throw acabou();
            falta -= p.length;
            ctl.enqueue(p);
          }
          if (falta <= 0) ctl.close();
        },
      }, { highWaterMark: 0 });
    },

    fecha() {
      if (sinal) sinal.removeEventListener('abort', solta);
      solta();
    },
  };
}
