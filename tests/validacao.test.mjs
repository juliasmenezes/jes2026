import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizarEmail, validarEmail, validarNome, validarRole, validarCategoria, validarNovaSenha,
  validarUid, senhaInformadaValida, rejeitarCamposExtras
} from '../api/_lib/validacao.js';
import { lerCorpoJson, obterIp, obterQuery, HttpErro } from '../api/_lib/http.js';
import { lerPepper, lerVersaoPepper, lerContaServico } from '../api/_lib/config.js';
import { criarReq } from './_simulacoes.mjs';

function codigo(fn) {
  try { fn(); } catch (e) { return e instanceof HttpErro ? e.codigo : 'outro'; }
  return null;
}

test('e-mail é normalizado em minúsculas e sem espaços', () => {
  assert.equal(normalizarEmail('  Julia.Menezes@Escola.COM '), 'julia.menezes@escola.com');
  assert.equal(validarEmail('A@B.CO'), 'a@b.co');
});

test('e-mail inválido, não texto ou longo demais é recusado', () => {
  assert.equal(normalizarEmail(''), null);
  assert.equal(normalizarEmail('sem-arroba'), null);
  assert.equal(normalizarEmail('a@b'), null);
  assert.equal(normalizarEmail('a b@c.com'), null);
  assert.equal(normalizarEmail(42), null);
  assert.equal(normalizarEmail({ $ne: '' }), null);
  assert.equal(normalizarEmail('a'.repeat(250) + '@b.com'), null);
  assert.equal(codigo(() => validarEmail('x')), 'entrada_invalida');
});

test('nome: obrigatório, espaços colapsados, até 80 caracteres', () => {
  assert.equal(validarNome('  Maria   da  Silva '), 'Maria da Silva');
  assert.equal(codigo(() => validarNome('   ')), 'entrada_invalida');
  assert.equal(codigo(() => validarNome('x'.repeat(81))), 'entrada_invalida');
  assert.equal(codigo(() => validarNome(null)), 'entrada_invalida');
});

test('role e categoria só em lista fechada', () => {
  assert.equal(validarRole('master'), 'master');
  assert.equal(validarRole('mesario'), 'mesario');
  assert.equal(codigo(() => validarRole('admin')), 'entrada_invalida');
  for (const c of ['manha', 'tarde', 'fund', 'ambas']) assert.equal(validarCategoria(c), c);
  assert.equal(codigo(() => validarCategoria('noite')), 'entrada_invalida');
  assert.equal(codigo(() => validarCategoria(undefined)), 'entrada_invalida');
});

test('nova senha: mínimo 10, máximo 256 caracteres', () => {
  assert.equal(codigo(() => validarNovaSenha('123456789')), 'senha_fraca');
  assert.equal(validarNovaSenha('1234567890'), '1234567890');
  assert.equal(codigo(() => validarNovaSenha('x'.repeat(257))), 'senha_fraca');
  assert.equal(codigo(() => validarNovaSenha(1234567890)), 'senha_fraca');
});

test('senha informada para conferência: texto de 1 a 256', () => {
  assert.equal(senhaInformadaValida('a'), true);
  assert.equal(senhaInformadaValida(''), false);
  assert.equal(senhaInformadaValida('x'.repeat(257)), false);
  assert.equal(senhaInformadaValida(['a']), false);
});

test('uid: só caracteres seguros, até 128', () => {
  assert.equal(validarUid('AbC_12-x'), 'AbC_12-x');
  assert.equal(codigo(() => validarUid('../x')), 'entrada_invalida');
  assert.equal(codigo(() => validarUid('a/b')), 'entrada_invalida');
  assert.equal(codigo(() => validarUid('x'.repeat(129))), 'entrada_invalida');
  assert.equal(codigo(() => validarUid(null)), 'entrada_invalida');
});

test('campos extras no corpo são recusados', () => {
  assert.equal(codigo(() => rejeitarCamposExtras({ email: 1, role: 2 }, ['email', 'role'])), null);
  assert.equal(codigo(() => rejeitarCamposExtras({ senha_hash: 'x' }, ['email'])), 'entrada_invalida');
});

test('corpo JSON: objeto, string, stream e vazio', async () => {
  assert.deepEqual(await lerCorpoJson(criarReq({ body: { a: 1 } })), { a: 1 });
  assert.deepEqual(await lerCorpoJson(criarReq({ body: '{"a":2}' })), { a: 2 });
  assert.deepEqual(await lerCorpoJson(criarReq({ stream: '{"a":3}' })), { a: 3 });
  assert.deepEqual(await lerCorpoJson(criarReq({ body: '' })), {});
});

test('corpo JSON inválido ou que não é objeto vira 400', async () => {
  await assert.rejects(lerCorpoJson(criarReq({ body: '{x' })), (e) => e.codigo === 'entrada_invalida');
  await assert.rejects(lerCorpoJson(criarReq({ body: '[1,2]' })), (e) => e.codigo === 'entrada_invalida');
  await assert.rejects(lerCorpoJson(criarReq({ body: '"texto"' })), (e) => e.codigo === 'entrada_invalida');
});

test('corpo acima de 10 KB vira 413', async () => {
  const grande = JSON.stringify({ a: 'x'.repeat(11 * 1024) });
  await assert.rejects(lerCorpoJson(criarReq({ body: grande })), (e) => e.status === 413);
  await assert.rejects(lerCorpoJson(criarReq({ body: JSON.parse(grande) })), (e) => e.status === 413);
  await assert.rejects(lerCorpoJson(criarReq({ stream: grande })), (e) => e.status === 413);
  await assert.rejects(lerCorpoJson(criarReq({ body: {}, headers: { 'content-length': '20000' } })), (e) => e.status === 413);
});

test('IP vem do primeiro valor de x-forwarded-for, depois x-real-ip', () => {
  assert.equal(obterIp(criarReq({ headers: { 'x-forwarded-for': '203.0.113.5, 10.0.0.1' } })), '203.0.113.5');
  assert.equal(obterIp(criarReq({ headers: { 'x-real-ip': '198.51.100.7' } })), '198.51.100.7');
  assert.equal(obterIp(criarReq({ headers: { 'x-forwarded-for': ' ', 'x-real-ip': '198.51.100.8' } })), '198.51.100.8');
  assert.equal(obterIp(criarReq({})), 'desconhecido');
});

test('query: usa req.query ou a URL', () => {
  assert.equal(obterQuery({ query: { uid: 'abc' } }, 'uid'), 'abc');
  assert.equal(obterQuery({ url: '/api/usuarios?uid=xyz' }, 'uid'), 'xyz');
  assert.equal(obterQuery({ url: '/api/usuarios' }, 'uid'), null);
});

test('pepper: base64 com 32+ bytes; versão padrão 1', () => {
  const bom = Buffer.alloc(32, 9).toString('base64');
  assert.equal(lerPepper({ PASSWORD_PEPPER: bom }).length, 32);
  assert.throws(() => lerPepper({}), (e) => e.codigo === 'configuracao');
  assert.throws(() => lerPepper({ PASSWORD_PEPPER: Buffer.alloc(16).toString('base64') }), (e) => e.codigo === 'configuracao');
  assert.throws(() => lerPepper({ PASSWORD_PEPPER: 'não é base64!' }), (e) => e.codigo === 'configuracao');
  assert.equal(lerVersaoPepper({}), 1);
  assert.equal(lerVersaoPepper({ PASSWORD_PEPPER_VERSAO: '2' }), 2);
  assert.throws(() => lerVersaoPepper({ PASSWORD_PEPPER_VERSAO: '0' }));
});

test('conta de serviço: JSON em base64 com os campos obrigatórios', () => {
  const conta = { project_id: 'p', client_email: 'c@p.iam.gserviceaccount.com', private_key: 'k' };
  const b64 = Buffer.from(JSON.stringify(conta)).toString('base64');
  assert.deepEqual(lerContaServico({ FIREBASE_SERVICE_ACCOUNT: b64 }), conta);
  assert.throws(() => lerContaServico({}));
  assert.throws(() => lerContaServico({ FIREBASE_SERVICE_ACCOUNT: Buffer.from('{}').toString('base64') }));
});
