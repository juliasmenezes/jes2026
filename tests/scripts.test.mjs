import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planejarMigracao } from '../scripts/migrar-senhas.mjs';
import { lerArgumentos, decidirCriacaoMaster } from '../scripts/criar-master.mjs';

function porId(plano) {
  return Object.fromEntries(plano.map((p) => [p.id, p]));
}

const HASH = '$argon2id$v=19$m=19456,t=2,p=1$abc$def';

test('migração padrão INVALIDA: senha antiga vira "invalidar", com e-mail minúsculo e categoria padrão', () => {
  const plano = porId(planejarMigracao([
    { id: 'a1', dados: { email: 'Org@JES.com', senha: 'jes2026', role: 'master', nome: 'Org' } },
    { id: 'a2', dados: { email: 'mesa@jes.com', senha: 'x', role: 'mesario', categoria: 'tarde', nome: 'M' } }
  ]));
  assert.equal(plano.a1.acao, 'invalidar');
  assert.deepEqual(plano.a1.campos, { email: 'org@jes.com', categoria: 'ambas' });
  assert.equal(plano.a2.acao, 'invalidar');
  assert.deepEqual(plano.a2.campos, {});
});

test('migração sem opções e com reaproveitar false são iguais', () => {
  const docs = [{ id: 'a1', dados: { email: 'a@jes.com', senha: 'x', role: 'master' } }];
  assert.deepEqual(planejarMigracao(docs), planejarMigracao(docs, { reaproveitar: false }));
});

test('--reaproveitar-senhas-antigas: senha antiga vira "migrar" (hash)', () => {
  const plano = porId(planejarMigracao([
    { id: 'a1', dados: { email: 'Org@JES.com', senha: 'jes2026', role: 'master', nome: 'Org' } }
  ], { reaproveitar: true }));
  assert.equal(plano.a1.acao, 'migrar');
  assert.deepEqual(plano.a1.campos, { email: 'org@jes.com', categoria: 'ambas' });
});

test('migração idempotente: já invalidado, já migrado e senha que sobrou', () => {
  const plano = porId(planejarMigracao([
    { id: 'b1', dados: { email: 'a@jes.com', senha_hash: HASH, role: 'mesario', categoria: 'manha', nome: 'A' } },
    { id: 'b2', dados: { email: 'b@jes.com', senha_hash: HASH, senha: 'velha', role: 'mesario', categoria: 'manha', nome: 'B' } },
    { id: 'b3', dados: { email: 'c@jes.com', role: 'mesario', categoria: 'manha', nome: 'C', trocar_senha: true } },
    { id: 'b4', dados: { email: 'd@jes.com', role: 'mesario', categoria: 'manha', nome: 'D' } },
    { id: 'b5', dados: { email: 'e@jes.com', senha: '', role: 'mesario', categoria: 'manha', nome: 'E' } }
  ]));
  assert.equal(plano.b1.acao, 'ja_migrado');
  assert.equal(plano.b2.acao, 'limpar_senha');
  assert.equal(plano.b3.acao, 'ja_invalidado');
  assert.deepEqual(plano.b3.campos, {});
  assert.equal(plano.b4.acao, 'ja_invalidado');
  assert.deepEqual(plano.b4.campos, { trocar_senha: true });
  assert.equal(plano.b5.acao, 'invalidar');
});

test('rodar o plano duas vezes (simulando a gravação) não muda nada na segunda', () => {
  const antes = [{ id: 'a1', dados: { email: 'Org@JES.com', senha: 'jes2026', role: 'master' } }];
  const [p] = planejarMigracao(antes);
  const depois = Object.assign({}, antes[0].dados, p.campos, { trocar_senha: true });
  delete depois.senha;
  const [p2] = planejarMigracao([{ id: 'a1', dados: depois }]);
  assert.equal(p2.acao, 'ja_invalidado');
  assert.deepEqual(p2.campos, {});
});

test('migração: pula e-mail inválido, repetido e papel inválido', () => {
  const plano = porId(planejarMigracao([
    { id: 'c1', dados: { email: 'invalido', senha: 'x', role: 'mesario' } },
    { id: 'c2', dados: { email: 'dup@jes.com', senha: 'x', role: 'mesario' } },
    { id: 'c3', dados: { email: 'DUP@jes.com', senha: 'y', role: 'mesario' } },
    { id: 'c4', dados: { email: 'r@jes.com', senha: 'x', role: 'admin' } }
  ]));
  for (const id of ['c1', 'c2', 'c3', 'c4']) assert.equal(plano[id].acao, 'pular', id);
});

test('migração: o plano nunca carrega a senha, em nenhum modo', () => {
  const docs = [{ id: 'd1', dados: { email: 'a@jes.com', senha: 'segredo-que-vazou', role: 'master' } }];
  assert.ok(!JSON.stringify(planejarMigracao(docs)).includes('segredo-que-vazou'));
  assert.ok(!JSON.stringify(planejarMigracao(docs, { reaproveitar: true })).includes('segredo-que-vazou'));
});

test('criar-master: lê --email e --nome e recusa senha por argumento', () => {
  assert.deepEqual(lerArgumentos(['--email', 'a@b.com', '--nome=Fulana de Tal']), { email: 'a@b.com', nome: 'Fulana de Tal' });
  assert.deepEqual(lerArgumentos(['--nome', 'Pascoal']), { nome: 'Pascoal' });
  assert.throws(() => lerArgumentos(['--email', 'a@b.com', '--senha', 'x']), /argumento/);
  assert.throws(() => lerArgumentos(['--password=x']), /argumento/);
  assert.throws(() => lerArgumentos(['--outro']), /desconhecido/);
  assert.throws(() => lerArgumentos(['--email']), /Falta/);
});

test('criar-master: e-mail novo cria; usuário invalidado é reativado com o mesmo uid', () => {
  assert.deepEqual(decidirCriacaoMaster([], null), { acao: 'criar' });
  const invalidado = { id: 'u1', dados: { email: 'org@jes.com', role: 'master', trocar_senha: true } };
  assert.deepEqual(decidirCriacaoMaster([invalidado], 'u1'), { acao: 'reativar', uid: 'u1' });
  assert.deepEqual(decidirCriacaoMaster([invalidado], null), { acao: 'reativar', uid: 'u1' });
});

test('criar-master: recusa quem já tem senha, quem não foi migrado e conflitos', () => {
  assert.throws(() => decidirCriacaoMaster([{ id: 'u1', dados: { senha_hash: HASH } }], 'u1'), /já tem senha/);
  assert.throws(() => decidirCriacaoMaster([{ id: 'u1', dados: { senha: 'velha' } }], null), /migrar-senhas/);
  assert.throws(() => decidirCriacaoMaster([{ id: 'u1', dados: {} }], 'outro'), /outro usuário/);
  assert.throws(() => decidirCriacaoMaster([], 'orfao'), /Authentication/);
  assert.throws(() => decidirCriacaoMaster([{ id: 'a', dados: {} }, { id: 'b', dados: {} }], null), /mais de um/);
});

test('--invalidar=<email> invalida só aquela conta, mesmo reaproveitando as outras', () => {
  const plano = porId(planejarMigracao([
    { id: 'c1', dados: { email: 'organizador@jes2026.com', senha: 'publica', role: 'master', categoria: 'ambas', nome: 'Org' } },
    { id: 'c2', dados: { email: 'mesa@jes2026.com', senha: 'outra', role: 'mesario', categoria: 'manha', nome: 'Mesa' } }
  ], { reaproveitar: true, invalidar: ['Organizador@JES2026.com'] }));
  assert.equal(plano.c1.acao, 'invalidar');
  assert.equal(plano.c2.acao, 'migrar');
});
