/* POST /api/login { email, senha } → 200 { token, trocarSenha, role, categoria, nome }
   401 { erro: 'credenciais' } genérico · 429 { erro: 'bloqueado', tentarEmSegundos } */
import { exigirMetodo, lerCorpoJson, obterIp, responderJson, responderErro, tratarErro } from '../http.js';
import { normalizarEmail, senhaInformadaValida } from '../validacao.js';
import { conferirSenha, conferirSenhaFicticia } from '../senhas.js';
import { chaveEmail, chaveIp, consultarBloqueio, registrarFalha, limparFalhas } from '../limites.js';
import { COLECAO_USUARIOS } from '../autenticacao.js';

function credenciais(res) {
  responderErro(res, 401, 'credenciais', 'E-mail ou senha incorretos.');
}

function bloqueado(res, segundos) {
  responderErro(res, 429, 'bloqueado', 'Muitas tentativas. Tente de novo em alguns minutos.', { tentarEmSegundos: segundos });
}

async function buscarPorEmail(db, email) {
  var snap = await db.collection(COLECAO_USUARIOS).where('email', '==', email).limit(2).get();
  if (snap.empty) return null;
  if (snap.size > 1) {
    console.error('[api/login] e-mail duplicado em usuarios; login recusado até a correção.');
    return null;
  }
  return snap.docs[0];
}

export function criarLogin(obterDeps) {
  return async function handler(req, res) {
    try {
      if (!exigirMetodo(req, res, ['POST'])) return;
      var corpo = await lerCorpoJson(req);
      var deps = obterDeps();
      var agora = deps.agora();
      var ip = obterIp(req);
      var email = normalizarEmail(corpo.email);
      var senha = corpo.senha;

      var chaves = [chaveIp(ip)];
      if (email) chaves.push(chaveEmail(email));
      var espera = await consultarBloqueio(deps.db, chaves, agora);
      if (espera > 0) { bloqueado(res, espera); return; }

      var doc = email && senhaInformadaValida(senha) ? await buscarPorEmail(deps.db, email) : null;
      var usuario = doc ? doc.data() : null;
      var ok = false;
      if (usuario && usuario.senha_hash && usuario.pepper_versao === deps.versaoPepper) {
        ok = await conferirSenha(usuario.senha_hash, senha, deps.pepper);
      } else {
        if (usuario && usuario.senha_hash) console.error('[api/login] pepper_versao do usuário difere da configurada.');
        await conferirSenhaFicticia(senhaInformadaValida(senha) ? senha : '', deps.pepper);
      }

      if (!ok) {
        await registrarFalha(deps.db, chaveIp(ip), agora);
        if (email) await registrarFalha(deps.db, chaveEmail(email), agora);
        credenciais(res);
        return;
      }

      await limparFalhas(deps.db, chaveEmail(email));
      var claims = { role: usuario.role, categoria: usuario.categoria || null };
      var token = await deps.auth.createCustomToken(doc.id, claims);
      responderJson(res, 200, {
        token: token,
        trocarSenha: usuario.trocar_senha === true,
        role: usuario.role,
        categoria: usuario.categoria || null,
        nome: usuario.nome || ''
      });
    } catch (err) {
      tratarErro(res, err);
    }
  };
}
