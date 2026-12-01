import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gerarHash, conferirSenha, conferirSenhaFicticia, PARAMETROS_ARGON2 } from '../api/_lib/senhas.js';

const PEPPER = Buffer.alloc(32, 1);
const OUTRO_PEPPER = Buffer.alloc(32, 2);

test('hash é argon2id com os parâmetros do contrato e salt de 16 bytes', async () => {
  const h = await gerarHash('senha-de-teste-1', PEPPER);
  assert.match(h, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  const salt = h.split('$')[4];
  assert.equal(Buffer.from(salt, 'base64').length, 16);
  const saida = h.split('$')[5];
  assert.equal(Buffer.from(saida, 'base64').length, PARAMETROS_ARGON2.outputLen);
});

test('mesma senha gera hashes diferentes (salt aleatório)', async () => {
  const a = await gerarHash('mesma-senha-123', PEPPER);
  const b = await gerarHash('mesma-senha-123', PEPPER);
  assert.notEqual(a, b);
});

test('verify aceita senha e pepper certos', async () => {
  const h = await gerarHash('senha-correta-9', PEPPER);
  assert.equal(await conferirSenha(h, 'senha-correta-9', PEPPER), true);
});

test('verify recusa pepper errado', async () => {
  const h = await gerarHash('senha-correta-9', PEPPER);
  assert.equal(await conferirSenha(h, 'senha-correta-9', OUTRO_PEPPER), false);
});

test('verify recusa senha errada', async () => {
  const h = await gerarHash('senha-correta-9', PEPPER);
  assert.equal(await conferirSenha(h, 'senha-errada-99', PEPPER), false);
});

test('hash ausente, de outro algoritmo ou corrompido conta como senha errada', async () => {
  assert.equal(await conferirSenha(undefined, 'x', PEPPER), false);
  assert.equal(await conferirSenha('texto-puro', 'texto-puro', PEPPER), false);
  assert.equal(await conferirSenha('$argon2i$v=19$m=1,t=1,p=1$abc$def', 'x', PEPPER), false);
  assert.equal(await conferirSenha('$argon2id$lixo', 'x', PEPPER), false);
});

test('sem pepper o hash não é gerado', async () => {
  await assert.rejects(() => gerarHash('senha-qualquer', Buffer.alloc(0)));
  await assert.rejects(() => gerarHash('senha-qualquer', undefined));
});

test('verificação fictícia sempre retorna false', async () => {
  assert.equal(await conferirSenhaFicticia('qualquer', PEPPER), false);
  assert.equal(await conferirSenhaFicticia('qualquer', PEPPER), false);
});
