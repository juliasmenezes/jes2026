import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  REGRAS_LIMITE, estadoAposFalha, segundosBloqueado, idDocLimite, chaveEmail, chaveIp,
  consultarBloqueio, registrarFalha, limparFalhas, COLECAO_LIMITES
} from '../api/_lib/limites.js';
import { BancoSimulado } from './_simulacoes.mjs';

const T0 = 1_700_000_000_000;
const MIN = 60 * 1000;

function falhas(n, regra, inicio, passo) {
  let estado = null;
  for (let i = 0; i < n; i++) estado = estadoAposFalha(estado, inicio + i * (passo || 0), regra);
  return estado;
}

test('e-mail: 4 falhas não bloqueiam, a 5ª bloqueia por 15 min', () => {
  const quatro = falhas(4, REGRAS_LIMITE.email, T0, 1000);
  assert.equal(segundosBloqueado(quatro, T0 + 4000), 0);
  assert.equal(quatro.falhas, 4);
  const cinco = estadoAposFalha(quatro, T0 + 5000, REGRAS_LIMITE.email);
  assert.equal(segundosBloqueado(cinco, T0 + 5000), 15 * 60);
  assert.equal(segundosBloqueado(cinco, T0 + 5000 + 15 * MIN), 0);
});

test('IP: 19 falhas não bloqueiam, a 20ª bloqueia', () => {
  const dezenove = falhas(19, REGRAS_LIMITE.ip, T0, 100);
  assert.equal(segundosBloqueado(dezenove, T0 + 2000), 0);
  const vinte = estadoAposFalha(dezenove, T0 + 2000, REGRAS_LIMITE.ip);
  assert.ok(segundosBloqueado(vinte, T0 + 2000) > 0);
});

test('falhas espalhadas além da janela de 15 min não acumulam', () => {
  let estado = null;
  for (let i = 0; i < 10; i++) estado = estadoAposFalha(estado, T0 + i * 16 * MIN, REGRAS_LIMITE.email);
  assert.equal(segundosBloqueado(estado, T0 + 10 * 16 * MIN), 0);
  assert.equal(estado.falhas, 1);
});

test('segundos de bloqueio arredondam para cima', () => {
  assert.equal(segundosBloqueado({ bloqueado_ate: T0 + 1500 }, T0), 2);
  assert.equal(segundosBloqueado({ bloqueado_ate: T0 - 1 }, T0), 0);
  assert.equal(segundosBloqueado(null, T0), 0);
});

test('estado tem expira_em para TTL', () => {
  const e = estadoAposFalha(null, T0, REGRAS_LIMITE.email);
  assert.ok(e.expira_em instanceof Date);
  assert.ok(e.expira_em.getTime() > T0 + 15 * MIN);
});

test('id do doc é o sha256 da chave (não guarda e-mail nem IP em claro)', () => {
  const chave = chaveEmail('a@b.com');
  assert.equal(chave, 'email:a@b.com');
  assert.equal(chaveIp('1.2.3.4'), 'ip:1.2.3.4');
  assert.equal(idDocLimite(chave), createHash('sha256').update(chave).digest('hex'));
});

test('registrar, consultar e limpar no banco', async () => {
  const banco = new BancoSimulado();
  const chave = chaveEmail('x@y.com');
  for (let i = 0; i < 5; i++) await registrarFalha(banco, chave, T0 + i);
  assert.equal(banco.ids(COLECAO_LIMITES).length, 1);
  assert.ok(await consultarBloqueio(banco, [chaveIp('9.9.9.9'), chave], T0 + 10) > 0);
  await limparFalhas(banco, chave);
  assert.equal(await consultarBloqueio(banco, [chave], T0 + 10), 0);
});
