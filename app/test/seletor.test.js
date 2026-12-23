// seletor.test.js — the system file picker, and the silence after it closes.
//
// The orders of events below were measured on Chrome 133 / Android 16:
//   local file    hidden → visible → focus → change            (together)
//   given up      hidden → visible → cancel → focus            (together)
//   cloud file    hidden → visible → focus → ... → change      (a whole download later)
// Design: docs/superpowers/specs/2026-12-05-importacao-robusta-design.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criaSeletor, SILENCIO_MS } from '../js/seletor.js';

const PEDIDO = { modo: 'merge' };

// A page and a clock made by hand: `passa` moves time and runs what was due.
function cena() {
  const documento = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const janela = new EventTarget();
  const input = Object.assign(new EventTarget(), { files: [], value: '', aberturas: 0, click() { this.aberturas++; } });
  let agora = 1000;
  let alarmes = [];
  const recebidos = [];
  let mudou = 0;
  const seletor = criaSeletor(input, {
    documento, janela, agora: () => agora,
    depois: (fn, ms) => alarmes.push({ fn, em: agora + ms }),
    aoMudar: () => mudou++,
    aoEntregar: (files, pedido, desde) => recebidos.push({ files, pedido, desde }),
  });
  const passa = (ms) => {
    agora += ms;
    const vencidos = alarmes.filter((a) => a.em <= agora);
    alarmes = alarmes.filter((a) => a.em > agora);
    vencidos.forEach((a) => a.fn());
  };
  return {
    seletor, input, passa, recebidos,
    agora: () => agora,
    mudou: () => mudou,
    abriu() { janela.dispatchEvent(new Event('blur')); documento.visibilityState = 'hidden'; documento.dispatchEvent(new Event('visibilitychange')); },
    fechou() { documento.visibilityState = 'visible'; documento.dispatchEvent(new Event('visibilitychange')); janela.dispatchEvent(new Event('focus')); },
    entrega(...files) { input.files = files; input.dispatchEvent(new Event('change')); },
    desistiu() { input.dispatchEvent(new Event('cancel')); },
  };
}

test('a local file arrives as the picker closes: nothing to wait for', () => {
  const c = cena();
  c.seletor.abre(PEDIDO);
  assert.equal(c.input.aberturas, 1);
  c.abriu(); c.fechou(); c.entrega('f1');
  c.passa(5000);
  assert.equal(c.seletor.espera(), null);
  assert.equal(c.recebidos.length, 1);
  assert.deepEqual(c.recebidos[0].files, ['f1']);
  assert.equal(c.recebidos[0].pedido, PEDIDO);
});

test('a file still in the cloud: the wait shows 0.4 s after the picker closes', () => {
  const c = cena();
  c.seletor.abre(PEDIDO);
  c.abriu(); c.passa(20_000);
  assert.equal(c.seletor.espera(), null, 'the picker is still open: nothing is being delivered');
  c.fechou();
  const fechou = c.agora();
  c.passa(SILENCIO_MS - 1);
  assert.equal(c.seletor.espera(), null);
  c.passa(1);
  assert.deepEqual(c.seletor.espera(), { fase: 'entregando', desde: fechou, pedido: PEDIDO });
  assert.equal(SILENCIO_MS, 400);
  assert.equal(c.mudou(), 1);
});

test('when the file finally arrives, whoever asked knows since when the person has been waiting', () => {
  const c = cena();
  c.seletor.abre(PEDIDO); c.abriu(); c.fechou();
  const fechou = c.agora();
  c.passa(60_000);
  c.entrega('f1', 'f2');
  assert.equal(c.seletor.espera(), null);
  assert.deepEqual(c.recebidos, [{ files: ['f1', 'f2'], pedido: PEDIDO, desde: fechou }]);
});

test('closing the picker without choosing leaves nothing behind', () => {
  const c = cena();
  c.seletor.abre(PEDIDO); c.abriu(); c.fechou(); c.desistiu();
  c.passa(5000);
  assert.equal(c.seletor.espera(), null);
  assert.equal(c.recebidos.length, 0);
});

test('giving up on the wait: the file that shows up later is ignored', () => {
  const c = cena();
  c.seletor.abre(PEDIDO); c.abriu(); c.fechou(); c.passa(3000);
  c.seletor.desiste();
  assert.equal(c.seletor.espera(), null);
  c.entrega('late');
  assert.equal(c.recebidos.length, 0);
  assert.equal(c.input.value, '', 'the input is ready for the next pick');
});

// Chrome holds the second picker until the first delivery ends — measured, and
// a reload does not free it. Without a word on screen the button looks dead.
test('picking again while the file given up on is still coming: says so, and the picker opens by itself later', () => {
  const c = cena();
  c.seletor.abre(PEDIDO); c.abriu(); c.fechou(); c.passa(3000);
  c.seletor.desiste();
  const outro = { modo: 'replace' };
  c.passa(1000);
  c.seletor.abre(outro);
  assert.equal(c.input.aberturas, 2);
  assert.deepEqual(c.seletor.espera(), { fase: 'fila', desde: c.agora(), pedido: outro });
  c.passa(9000);
  c.abriu();
  assert.equal(c.seletor.espera(), null, 'the picker opened: there is nothing left to explain');
  c.fechou(); c.entrega('f2');
  assert.deepEqual(c.recebidos.map((r) => [r.files, r.pedido]), [[['f2'], outro]]);
});

test('giving up on that second wait too: if the picker opens anyway, the choice made in it counts', () => {
  const c = cena();
  c.seletor.abre(PEDIDO); c.abriu(); c.fechou(); c.passa(3000); c.seletor.desiste();
  c.passa(1000); c.seletor.abre(PEDIDO); c.seletor.desiste();
  assert.equal(c.seletor.espera(), null);
  c.passa(9000);
  c.abriu(); c.fechou(); c.entrega('f2');
  assert.equal(c.recebidos.length, 1);
});

test('once the file given up on has come and gone, the next pick is an ordinary one', () => {
  const c = cena();
  c.seletor.abre(PEDIDO); c.abriu(); c.fechou(); c.passa(3000); c.seletor.desiste();
  c.entrega('late');
  c.seletor.abre(PEDIDO);
  assert.equal(c.seletor.espera(), null);
  assert.equal(c.input.aberturas, 2);
});

// A second click on the same input makes Chrome drop the files of the first.
test('a double tap opens one picker', () => {
  const c = cena();
  c.seletor.abre(PEDIDO); c.passa(200); c.seletor.abre(PEDIDO);
  assert.equal(c.input.aberturas, 1);
  c.abriu(); c.fechou(); c.seletor.abre(PEDIDO);
  assert.equal(c.input.aberturas, 1);
});

test('a picker the browser refused to open does not leave the button dead', () => {
  const c = cena();
  c.seletor.abre(PEDIDO);
  c.passa(1500);
  c.seletor.abre(PEDIDO);
  assert.equal(c.input.aberturas, 2);
});

test('leaving the app during the wait and coming back keeps the same clock', () => {
  const c = cena();
  c.seletor.abre(PEDIDO); c.abriu(); c.fechou();
  const fechou = c.agora();
  c.passa(5000); c.abriu(); c.passa(5000); c.fechou(); c.passa(1000);
  assert.equal(c.seletor.espera().desde, fechou);
});
