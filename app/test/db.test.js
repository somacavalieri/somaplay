// db.test.js — the transaction rule the "Substituir tudo" swap depends on.
//
// IndexedDB does not exist in node, so the transaction here is a stand-in with
// the two behaviours that matter: put() that throws on the spot, the way a
// record without a valid key makes a real IDBObjectStore throw, and abort().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emTransacao } from '../js/db.js';

function transacaoFalsa({ putLanca = null } = {}) {
  const trx = {
    abortada: false,
    gravados: [],
    objectStore: (nome) => ({
      clear() { trx.gravados.push(`${nome}:clear`); },
      put(v) {
        if (putLanca && putLanca(v)) throw new DOMException('Evaluating the key path did not yield a value.', 'DataError');
        trx.gravados.push(`${nome}:${v.id}`);
      },
    }),
    abort() { trx.abortada = true; },
  };
  return trx;
}

test('a record that makes put() throw aborts the whole transaction, clear() included', async () => {
  const trx = transacaoFalsa({ putLanca: (v) => !v.id });
  const feito = emTransacao(trx, (st) => {
    st('songs').clear();
    st('songs').put({ id: 's1' });
    st('songs').put({ title: 'no id' });
  });
  await assert.rejects(feito, (e) => e.name === 'DataError');
  assert.equal(trx.abortada, true, 'without abort() IndexedDB commits the clear() and the puts made before the throw');
});

test('a transaction that completes resolves', async () => {
  const trx = transacaoFalsa();
  const feito = emTransacao(trx, (st) => { st('songs').put({ id: 's1' }); });
  trx.oncomplete();
  await feito;
  assert.equal(trx.abortada, false);
  assert.deepEqual(trx.gravados, ['songs:s1']);
});

test('an abort from the database (quota, a closed tab) rejects with its error', async () => {
  const trx = transacaoFalsa();
  const feito = emTransacao(trx, () => {});
  trx.error = new DOMException('full', 'QuotaExceededError');
  trx.onabort();
  await assert.rejects(feito, (e) => e.name === 'QuotaExceededError');
});
