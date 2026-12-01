/* Rotas /api/login, /api/senha e /api/usuarios com Firestore e Auth simulados */
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { criarLogin } from '../api/_lib/rotas/login.js';
import { criarSenha } from '../api/_lib/rotas/senha.js';
import { criarUsuarios } from '../api/_lib/rotas/usuarios.js';
import { gerarHash, conferirSenha } from '../api/_lib/senhas.js';
import { BancoSimulado, AuthSimulado, criarDeps, criarReq, criarRes, PEPPER_TESTE } from './_simulacoes.mjs';

let HASH_MASTER, HASH_MESARIO;
before(async () => {
  HASH_MASTER = await gerarHash('senha-master-123', PEPPER_TESTE);
  HASH_MESARIO = await gerarHash('senha-mesario-1', PEPPER_TESTE);
});

function cenario(extra) {
  const banco = new BancoSimulado({
    usuarios: Object.assign({
      m1: { email: 'master@escola.com', nome: 'Master', role: 'master', categoria: 'ambas', senha_hash: HASH_MASTER, pepper_versao: 1, trocar_senha: false },
      s1: { email: 'mesa@escola.com', nome: 'Mesa', role: 'mesario', categoria: 'tarde', senha_hash: HASH_MESARIO, pepper_versao: 1, trocar_senha: true }
    }, extra || {})
  });
  const auth = new AuthSimulado([
    { uid: 'm1', email: 'master@escola.com' },
    { uid: 's1', email: 'mesa@escola.com' }
  ]);
  const deps = criarDeps(banco, auth);
  return { banco, auth, deps };
}

async function chamar(handler, opcoes) {
  const res = criarRes();
  await handler(criarReq(opcoes), res);
  return res;
}

describe('POST /api/login', () => {
  test('senha certa devolve custom token com claims e dados do usuário', async () => {
    const { auth, deps } = cenario();
    const login = criarLogin(() => deps);
    const res = await chamar(login, { body: { email: ' MESA@escola.com ', senha: 'senha-mesario-1' } });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.corpo, { token: 'custom-s1', trocarSenha: true, role: 'mesario', categoria: 'tarde', nome: 'Mesa' });
    assert.deepEqual(auth.tokensCriados[0], { uid: 's1', claims: { role: 'mesario', categoria: 'tarde' } });
    assert.equal(res.cabecalhos['cache-control'], 'no-store');
  });

  test('senha errada e e-mail desconhecido dão o mesmo 401 genérico', async () => {
    const { deps } = cenario();
    const login = criarLogin(() => deps);
    const errada = await chamar(login, { body: { email: 'mesa@escola.com', senha: 'outra' } });
    const desconhecido = await chamar(login, { body: { email: 'ninguem@escola.com', senha: 'outra' } });
    assert.equal(errada.statusCode, 401);
    assert.equal(desconhecido.statusCode, 401);
    assert.equal(errada.corpo.erro, 'credenciais');
    assert.deepEqual(errada.corpo, desconhecido.corpo);
  });

  test('5 falhas no mesmo e-mail bloqueiam com 429 e tentarEmSegundos, até a senha certa', async () => {
    const { deps } = cenario();
    const login = criarLogin(() => deps);
    for (let i = 0; i < 5; i++) {
      const r = await chamar(login, { body: { email: 'mesa@escola.com', senha: 'errada' + i }, headers: { 'x-forwarded-for': '10.0.0.' + i } });
      assert.equal(r.statusCode, 401);
    }
    const bloqueado = await chamar(login, { body: { email: 'mesa@escola.com', senha: 'senha-mesario-1' }, headers: { 'x-forwarded-for': '10.0.1.1' } });
    assert.equal(bloqueado.statusCode, 429);
    assert.equal(bloqueado.corpo.erro, 'bloqueado');
    assert.equal(bloqueado.corpo.tentarEmSegundos, 15 * 60);

    deps.relogio.agora += 15 * 60 * 1000 + 1;
    const depois = await chamar(login, { body: { email: 'mesa@escola.com', senha: 'senha-mesario-1' } });
    assert.equal(depois.statusCode, 200);
  });

  test('20 falhas do mesmo IP bloqueiam qualquer e-mail desse IP', async () => {
    const { deps } = cenario();
    const login = criarLogin(() => deps);
    const ip = { 'x-forwarded-for': '203.0.113.9, 10.1.1.1' };
    for (let i = 0; i < 20; i++) {
      await chamar(login, { body: { email: 'alvo' + i + '@escola.com', senha: 'x' }, headers: ip });
    }
    const r = await chamar(login, { body: { email: 'master@escola.com', senha: 'senha-master-123' }, headers: ip });
    assert.equal(r.statusCode, 429);
    const outroIp = await chamar(login, { body: { email: 'master@escola.com', senha: 'senha-master-123' }, headers: { 'x-real-ip': '198.51.100.1' } });
    assert.equal(outroIp.statusCode, 200);
  });

  test('sucesso zera as falhas do e-mail', async () => {
    const { deps } = cenario();
    const login = criarLogin(() => deps);
    for (let i = 0; i < 4; i++) await chamar(login, { body: { email: 'mesa@escola.com', senha: 'errada' } });
    assert.equal((await chamar(login, { body: { email: 'mesa@escola.com', senha: 'senha-mesario-1' } })).statusCode, 200);
    for (let i = 0; i < 4; i++) await chamar(login, { body: { email: 'mesa@escola.com', senha: 'errada' } });
    assert.equal((await chamar(login, { body: { email: 'mesa@escola.com', senha: 'senha-mesario-1' } })).statusCode, 200);
  });

  test('doc ainda com senha em texto puro (não migrado) não entra', async () => {
    const { deps } = cenario({ v1: { email: 'velho@escola.com', role: 'mesario', senha: 'jes2026' } });
    const r = await chamar(criarLogin(() => deps), { body: { email: 'velho@escola.com', senha: 'jes2026' } });
    assert.equal(r.statusCode, 401);
  });

  test('pepper_versao diferente da configurada não entra', async () => {
    const { deps } = cenario();
    deps.versaoPepper = 2;
    const r = await chamar(criarLogin(() => deps), { body: { email: 'mesa@escola.com', senha: 'senha-mesario-1' } });
    assert.equal(r.statusCode, 401);
  });

  test('tipos estranhos no corpo não quebram (401) e GET dá 405', async () => {
    const { deps } = cenario();
    const login = criarLogin(() => deps);
    const r = await chamar(login, { body: { email: { $ne: '' }, senha: ['x'] } });
    assert.equal(r.statusCode, 401);
    const g = await chamar(login, { method: 'GET' });
    assert.equal(g.statusCode, 405);
    assert.equal(g.cabecalhos.allow, 'POST');
  });

  test('corpo acima de 10 KB dá 413', async () => {
    const { deps } = cenario();
    const r = await chamar(criarLogin(() => deps), { body: JSON.stringify({ email: 'a@b.com', senha: 'x'.repeat(11000) }) });
    assert.equal(r.statusCode, 413);
  });
});

describe('POST /api/senha', () => {
  test('troca a senha, zera trocar_senha e o novo hash confere', async () => {
    const { banco, auth, deps } = cenario();
    const token = auth.emitirIdToken('s1');
    const r = await chamar(criarSenha(() => deps), { token, body: { senhaAtual: 'senha-mesario-1', novaSenha: 'nova-senha-forte' } });
    assert.equal(r.statusCode, 204);
    const doc = banco.dados('usuarios', 's1');
    assert.equal(doc.trocar_senha, false);
    assert.equal(doc.pepper_versao, 1);
    assert.equal(await conferirSenha(doc.senha_hash, 'nova-senha-forte', PEPPER_TESTE), true);
  });

  test('senha atual errada dá 401 credenciais', async () => {
    const { auth, deps } = cenario();
    const r = await chamar(criarSenha(() => deps), { token: auth.emitirIdToken('s1'), body: { senhaAtual: 'errada', novaSenha: 'nova-senha-forte' } });
    assert.equal(r.statusCode, 401);
    assert.equal(r.corpo.erro, 'credenciais');
  });

  test('nova senha curta ou igual à atual dá 400 senha_fraca', async () => {
    const { auth, deps } = cenario();
    const rota = criarSenha(() => deps);
    const curta = await chamar(rota, { token: auth.emitirIdToken('s1'), body: { senhaAtual: 'senha-mesario-1', novaSenha: 'curta' } });
    assert.equal(curta.statusCode, 400);
    assert.equal(curta.corpo.erro, 'senha_fraca');
    const igual = await chamar(rota, { token: auth.emitirIdToken('s1'), body: { senhaAtual: 'senha-mesario-1', novaSenha: 'senha-mesario-1' } });
    assert.equal(igual.corpo.erro, 'senha_fraca');
  });

  test('sem token ou com token inválido dá 401 nao_autenticado', async () => {
    const { deps } = cenario();
    const rota = criarSenha(() => deps);
    const semToken = await chamar(rota, { body: { senhaAtual: 'a', novaSenha: 'bbbbbbbbbbbb' } });
    assert.equal(semToken.statusCode, 401);
    assert.equal(semToken.corpo.erro, 'nao_autenticado');
    const falso = await chamar(rota, { token: 'token-inventado-xxxxxxxxxxxxxxxx', body: { senhaAtual: 'a', novaSenha: 'bbbbbbbbbbbb' } });
    assert.equal(falso.corpo.erro, 'nao_autenticado');
  });

  test('token válido de usuário apagado de `usuarios` dá 401', async () => {
    const { auth, deps } = cenario();
    const r = await chamar(criarSenha(() => deps), { token: auth.emitirIdToken('fantasma'), body: { senhaAtual: 'a', novaSenha: 'bbbbbbbbbbbb' } });
    assert.equal(r.statusCode, 401);
  });
});

describe('/api/usuarios', () => {
  test('sem token 401; mesário 403 proibido', async () => {
    const { banco, auth, deps } = cenario();
    const rota = criarUsuarios(() => deps);
    assert.equal((await chamar(rota, { method: 'GET' })).statusCode, 401);
    await banco.collection('usuarios').doc('s1').update({ trocar_senha: false });
    const mesario = await chamar(rota, { method: 'GET', token: auth.emitirIdToken('s1') });
    assert.equal(mesario.statusCode, 403);
    assert.equal(mesario.corpo.erro, 'proibido');
  });

  test('quem ainda não trocou a senha recebe 403 troca_pendente em todos os métodos', async () => {
    const { banco, auth, deps } = cenario();
    const rota = criarUsuarios(() => deps);
    await banco.collection('usuarios').doc('m1').update({ trocar_senha: true });
    const token = auth.emitirIdToken('m1');
    const chamadas = [
      { method: 'GET' },
      { method: 'POST', body: { email: 'n@escola.com', nome: 'N', role: 'mesario', categoria: 'manha', senha: 'senha-inicial-1' } },
      { method: 'PATCH', query: { uid: 's1' }, body: { nome: 'X' } },
      { method: 'DELETE', query: { uid: 's1' } }
    ];
    for (const c of chamadas) {
      const r = await chamar(rota, Object.assign({ token }, c));
      assert.equal(r.statusCode, 403, c.method);
      assert.equal(r.corpo.erro, 'troca_pendente', c.method);
    }
    assert.equal(banco.dados('usuarios', 's1').nome, 'Mesa');
    /* mesário com troca pendente também recebe troca_pendente */
    const mesa = await chamar(rota, { method: 'GET', token: auth.emitirIdToken('s1') });
    assert.equal(mesa.corpo.erro, 'troca_pendente');
  });

  test('/api/senha continua liberado com troca pendente e destrava /api/usuarios', async () => {
    const { banco, auth, deps } = cenario();
    await banco.collection('usuarios').doc('m1').update({ trocar_senha: true });
    const token = auth.emitirIdToken('m1');
    const troca = await chamar(criarSenha(() => deps), { token, body: { senhaAtual: 'senha-master-123', novaSenha: 'senha-master-nova' } });
    assert.equal(troca.statusCode, 204);
    const lista = await chamar(criarUsuarios(() => deps), { method: 'GET', token });
    assert.equal(lista.statusCode, 200);
  });

  test('papel vem do doc, não da claim: master rebaixado perde acesso na hora', async () => {
    const { banco, auth, deps } = cenario();
    const token = auth.emitirIdToken('m1');
    await banco.collection('usuarios').doc('m1').update({ role: 'mesario' });
    const r = await chamar(criarUsuarios(() => deps), { method: 'GET', token });
    assert.equal(r.statusCode, 403);
  });

  test('GET lista sem nenhum dado de senha', async () => {
    const { auth, deps } = cenario();
    const r = await chamar(criarUsuarios(() => deps), { method: 'GET', token: auth.emitirIdToken('m1') });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.corpo, [
      { uid: 'm1', email: 'master@escola.com', nome: 'Master', role: 'master', categoria: 'ambas', trocarSenha: false },
      { uid: 's1', email: 'mesa@escola.com', nome: 'Mesa', role: 'mesario', categoria: 'tarde', trocarSenha: true }
    ]);
    assert.ok(!JSON.stringify(r.corpo).includes('argon2'));
  });

  test('POST cria no Auth e em usuarios com hash e trocar_senha', async () => {
    const { banco, auth, deps } = cenario();
    const r = await chamar(criarUsuarios(() => deps), {
      method: 'POST', token: auth.emitirIdToken('m1'),
      body: { email: 'Nova@Escola.com', nome: 'Nova', role: 'mesario', categoria: 'fund', senha: 'senha-inicial-1' }
    });
    assert.equal(r.statusCode, 201);
    const doc = banco.dados('usuarios', r.corpo.uid);
    assert.equal(doc.email, 'nova@escola.com');
    assert.equal(doc.trocar_senha, true);
    assert.equal(doc.senha, undefined);
    assert.equal(await conferirSenha(doc.senha_hash, 'senha-inicial-1', PEPPER_TESTE), true);
    assert.equal((await auth.getUser(r.corpo.uid)).email, 'nova@escola.com');
  });

  test('POST com e-mail em uso dá 409; com campo inválido 400', async () => {
    const { auth, deps } = cenario();
    const rota = criarUsuarios(() => deps);
    const token = auth.emitirIdToken('m1');
    const dup = await chamar(rota, { method: 'POST', token, body: { email: 'MESA@escola.com', nome: 'X', role: 'mesario', categoria: 'manha', senha: 'senha-inicial-1' } });
    assert.equal(dup.statusCode, 409);
    assert.equal(dup.corpo.erro, 'email_em_uso');
    const ruim = await chamar(rota, { method: 'POST', token, body: { email: 'x@escola.com', nome: 'X', role: 'admin', categoria: 'manha', senha: 'senha-inicial-1' } });
    assert.equal(ruim.statusCode, 400);
    const fraca = await chamar(rota, { method: 'POST', token, body: { email: 'y@escola.com', nome: 'Y', role: 'mesario', categoria: 'manha', senha: 'curta' } });
    assert.equal(fraca.corpo.erro, 'senha_fraca');
    const extra = await chamar(rota, { method: 'POST', token, body: { email: 'z@escola.com', nome: 'Z', role: 'mesario', categoria: 'manha', senha: 'senha-inicial-1', senha_hash: 'x' } });
    assert.equal(extra.statusCode, 400);
  });

  test('PATCH de papel, categoria ou senha revoga sessões; só nome não revoga', async () => {
    const { banco, auth, deps } = cenario();
    const rota = criarUsuarios(() => deps);
    const token = auth.emitirIdToken('m1');

    const nome = await chamar(rota, { method: 'PATCH', token, query: { uid: 's1' }, body: { nome: 'Mesa Nova' } });
    assert.equal(nome.statusCode, 204);
    assert.deepEqual(auth.revogados, []);
    assert.equal(banco.dados('usuarios', 's1').nome, 'Mesa Nova');

    await chamar(rota, { method: 'PATCH', token, query: { uid: 's1' }, body: { categoria: 'manha' } });
    assert.deepEqual(auth.revogados, ['s1']);

    const senha = await chamar(rota, { method: 'PATCH', token, query: { uid: 's1' }, body: { senha: 'definida-pelo-master' } });
    assert.equal(senha.statusCode, 204);
    const doc = banco.dados('usuarios', 's1');
    assert.equal(doc.trocar_senha, true);
    assert.equal(await conferirSenha(doc.senha_hash, 'definida-pelo-master', PEPPER_TESTE), true);
    assert.deepEqual(auth.revogados, ['s1', 's1']);

    await chamar(rota, { method: 'PATCH', token, query: { uid: 's1' }, body: { role: 'master' } });
    assert.equal(banco.dados('usuarios', 's1').role, 'master');
    assert.equal(auth.revogados.length, 3);
  });

  test('PATCH de e-mail atualiza Auth e recusa e-mail de outro', async () => {
    const { banco, auth, deps } = cenario();
    const rota = criarUsuarios(() => deps);
    const token = auth.emitirIdToken('m1');
    const ok = await chamar(rota, { method: 'PATCH', token, query: { uid: 's1' }, body: { email: 'Mesa2@Escola.com' } });
    assert.equal(ok.statusCode, 204);
    assert.equal(banco.dados('usuarios', 's1').email, 'mesa2@escola.com');
    assert.equal((await auth.getUser('s1')).email, 'mesa2@escola.com');
    const dup = await chamar(rota, { method: 'PATCH', token, query: { uid: 's1' }, body: { email: 'master@escola.com' } });
    assert.equal(dup.statusCode, 409);
  });

  test('PATCH: uid inexistente 404, sem campos 400, rebaixar o último master 409', async () => {
    const { auth, deps } = cenario();
    const rota = criarUsuarios(() => deps);
    const token = auth.emitirIdToken('m1');
    assert.equal((await chamar(rota, { method: 'PATCH', token, query: { uid: 'nao-existe' }, body: { nome: 'x' } })).statusCode, 404);
    assert.equal((await chamar(rota, { method: 'PATCH', token, query: { uid: 's1' }, body: {} })).statusCode, 400);
    assert.equal((await chamar(rota, { method: 'PATCH', token, query: { uid: '../x' }, body: { nome: 'x' } })).statusCode, 400);
    const ultimo = await chamar(rota, { method: 'PATCH', token, query: { uid: 'm1' }, body: { role: 'mesario' } });
    assert.equal(ultimo.statusCode, 409);
    assert.equal(ultimo.corpo.erro, 'ultimo_master');
  });

  test('DELETE apaga doc e Auth; não apaga a si mesmo', async () => {
    const { banco, auth, deps } = cenario();
    const rota = criarUsuarios(() => deps);
    const token = auth.emitirIdToken('m1');
    const proprio = await chamar(rota, { method: 'DELETE', token, query: { uid: 'm1' } });
    assert.equal(proprio.statusCode, 409);
    const r = await chamar(rota, { method: 'DELETE', token, query: { uid: 's1' } });
    assert.equal(r.statusCode, 204);
    assert.equal(banco.dados('usuarios', 's1'), undefined);
    await assert.rejects(auth.getUser('s1'));
  });

  test('master apaga outro master; o único que sobra não pode se apagar', async () => {
    const { auth, deps } = cenario({ m2: { email: 'm2@escola.com', nome: 'M2', role: 'master', categoria: 'ambas' } });
    const rota = criarUsuarios(() => deps);
    const token = auth.emitirIdToken('m2');
    const apagaM1 = await chamar(rota, { method: 'DELETE', token, query: { uid: 'm1' } });
    assert.equal(apagaM1.statusCode, 204);
    /* m2 agora é o único master e não pode se apagar nem ser apagado */
    const proprio = await chamar(rota, { method: 'DELETE', token, query: { uid: 'm2' } });
    assert.equal(proprio.statusCode, 409);
  });

  test('método não suportado dá 405', async () => {
    const { deps } = cenario();
    const r = await chamar(criarUsuarios(() => deps), { method: 'PUT' });
    assert.equal(r.statusCode, 405);
  });
});
