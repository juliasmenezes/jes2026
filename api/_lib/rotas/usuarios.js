/* /api/usuarios — gestão de usuários, só master.
   GET → 200 [{ uid, email, nome, role, categoria, trocarSenha }]
   POST { email, nome, role, categoria, senha } → 201 { uid } · 409 email_em_uso
   PATCH ?uid= { email?, nome?, role?, categoria?, senha? } → 204
   DELETE ?uid= → 204 · 409 ultimo_master / proprio_usuario */
import {
  exigirMetodo, lerCorpoJson, obterQuery, responderJson, responderVazio, tratarErro, HttpErro
} from '../http.js';
import {
  validarEmail, validarNome, validarRole, validarCategoria, validarNovaSenha, validarUid,
  rejeitarCamposExtras, entradaInvalida
} from '../validacao.js';
import { gerarHash } from '../senhas.js';
import { exigirMaster, COLECAO_USUARIOS } from '../autenticacao.js';

const CAMPOS = ['email', 'nome', 'role', 'categoria', 'senha'];

function emailEmUso() {
  return new HttpErro(409, 'email_em_uso', 'Já existe um usuário com este e-mail.');
}

function naoEncontrado() {
  return new HttpErro(404, 'nao_encontrado', 'Usuário não encontrado.');
}

function codigoAuth(err) {
  return (err && (err.code || (err.errorInfo && err.errorInfo.code))) || '';
}

function usuarios(db) { return db.collection(COLECAO_USUARIOS); }

/* E-mail em uso por outro uid, no Firestore ou no Auth */
async function emailOcupado(deps, email, uidIgnorado) {
  var snap = await usuarios(deps.db).where('email', '==', email).limit(2).get();
  if (snap.docs.some(function (d) { return d.id !== uidIgnorado; })) return true;
  try {
    var registro = await deps.auth.getUserByEmail(email);
    return registro.uid !== uidIgnorado;
  } catch (err) {
    if (codigoAuth(err) === 'auth/user-not-found') return false;
    throw err;
  }
}

async function contarMasters(db) {
  var snap = await usuarios(db).where('role', '==', 'master').get();
  return snap.size;
}

function paraSaida(doc) {
  var u = doc.data();
  return {
    uid: doc.id,
    email: u.email || '',
    nome: u.nome || '',
    role: u.role || '',
    categoria: u.categoria || null,
    trocarSenha: u.trocar_senha === true
  };
}

async function listar(deps, res) {
  var snap = await usuarios(deps.db).get();
  var lista = snap.docs.map(paraSaida).sort(function (a, b) {
    return (a.role === 'master' ? 0 : 1) - (b.role === 'master' ? 0 : 1) ||
      String(a.nome || a.email).localeCompare(String(b.nome || b.email), 'pt-BR');
  });
  responderJson(res, 200, lista);
}

async function criar(deps, req, res) {
  var corpo = await lerCorpoJson(req);
  rejeitarCamposExtras(corpo, CAMPOS);
  var email = validarEmail(corpo.email);
  var nome = validarNome(corpo.nome);
  var role = validarRole(corpo.role);
  var categoria = validarCategoria(corpo.categoria);
  var senha = validarNovaSenha(corpo.senha);

  if (await emailOcupado(deps, email, null)) throw emailEmUso();
  var senhaHash = await gerarHash(senha, deps.pepper);

  var registro;
  try {
    registro = await deps.auth.createUser({ email: email, displayName: nome, disabled: false });
  } catch (err) {
    if (codigoAuth(err) === 'auth/email-already-exists') throw emailEmUso();
    throw err;
  }

  try {
    await usuarios(deps.db).doc(registro.uid).set({
      email: email,
      nome: nome,
      role: role,
      categoria: categoria,
      senha_hash: senhaHash,
      pepper_versao: deps.versaoPepper,
      /* Senha definida pelo master: a pessoa troca no primeiro login */
      trocar_senha: true,
      criado_em: deps.carimbo(),
      atualizado_em: deps.carimbo()
    });
  } catch (err) {
    /* Desfaz o usuário do Auth para não deixar conta órfã */
    try { await deps.auth.deleteUser(registro.uid); } catch (e) { console.error('[api/usuarios] rollback falhou:', e); }
    throw err;
  }
  responderJson(res, 201, { uid: registro.uid });
}

async function atualizar(deps, req, res) {
  var uid = validarUid(obterQuery(req, 'uid'));
  var corpo = await lerCorpoJson(req);
  rejeitarCamposExtras(corpo, CAMPOS);
  var presentes = CAMPOS.filter(function (k) { return corpo[k] !== undefined; });
  if (!presentes.length) throw entradaInvalida('Nada para alterar.');

  var ref = usuarios(deps.db).doc(uid);
  var snap = await ref.get();
  if (!snap.exists) throw naoEncontrado();
  var atual = snap.data();

  var mudancas = {};
  var revogar = false;
  if (corpo.email !== undefined) {
    var email = validarEmail(corpo.email);
    if (email !== atual.email) {
      if (await emailOcupado(deps, email, uid)) throw emailEmUso();
      mudancas.email = email;
    }
  }
  if (corpo.nome !== undefined) mudancas.nome = validarNome(corpo.nome);
  if (corpo.role !== undefined) {
    var role = validarRole(corpo.role);
    if (role !== atual.role) {
      if (atual.role === 'master' && role !== 'master' && await contarMasters(deps.db) <= 1) {
        throw new HttpErro(409, 'ultimo_master', 'É preciso manter pelo menos um administrador.');
      }
      mudancas.role = role;
      revogar = true;
    }
  }
  if (corpo.categoria !== undefined) {
    var categoria = validarCategoria(corpo.categoria);
    if (categoria !== atual.categoria) { mudancas.categoria = categoria; revogar = true; }
  }
  if (corpo.senha !== undefined) {
    var senha = validarNovaSenha(corpo.senha);
    mudancas.senha_hash = await gerarHash(senha, deps.pepper);
    mudancas.pepper_versao = deps.versaoPepper;
    mudancas.trocar_senha = true;
    revogar = true;
  }

  if (mudancas.email || mudancas.nome) {
    var dadosAuth = {};
    if (mudancas.email) dadosAuth.email = mudancas.email;
    if (mudancas.nome) dadosAuth.displayName = mudancas.nome;
    try {
      await deps.auth.updateUser(uid, dadosAuth);
    } catch (err) {
      if (codigoAuth(err) === 'auth/email-already-exists') throw emailEmUso();
      if (codigoAuth(err) !== 'auth/user-not-found') throw err;
    }
  }

  if (Object.keys(mudancas).length) {
    mudancas.atualizado_em = deps.carimbo();
    await ref.update(mudancas);
  }
  if (revogar) await deps.auth.revokeRefreshTokens(uid);
  responderVazio(res, 204);
}

async function apagar(deps, req, res, sessao) {
  var uid = validarUid(obterQuery(req, 'uid'));
  if (uid === sessao.uid) {
    throw new HttpErro(409, 'proprio_usuario', 'Você não pode apagar o próprio usuário.');
  }
  var ref = usuarios(deps.db).doc(uid);
  var snap = await ref.get();
  if (!snap.exists) throw naoEncontrado();
  if (snap.data().role === 'master' && await contarMasters(deps.db) <= 1) {
    throw new HttpErro(409, 'ultimo_master', 'É preciso manter pelo menos um administrador.');
  }
  await ref.delete();
  try {
    await deps.auth.deleteUser(uid);
  } catch (err) {
    if (codigoAuth(err) !== 'auth/user-not-found') throw err;
  }
  responderVazio(res, 204);
}

export function criarUsuarios(obterDeps) {
  return async function handler(req, res) {
    try {
      if (!exigirMetodo(req, res, ['GET', 'POST', 'PATCH', 'DELETE'])) return;
      var deps = obterDeps();
      var sessao = await exigirMaster(req, deps);
      if (req.method === 'GET') return await listar(deps, res);
      if (req.method === 'POST') return await criar(deps, req, res);
      if (req.method === 'PATCH') return await atualizar(deps, req, res);
      return await apagar(deps, req, res, sessao);
    } catch (err) {
      tratarErro(res, err);
    }
  };
}
