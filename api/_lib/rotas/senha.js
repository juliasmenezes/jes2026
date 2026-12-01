/* POST /api/senha { senhaAtual, novaSenha } (logado) → 204
   400 { erro: 'senha_fraca' } · 401 { erro: 'credenciais' } · 429 { erro: 'bloqueado' } */
import { exigirMetodo, lerCorpoJson, obterIp, responderVazio, responderErro, tratarErro, HttpErro } from '../http.js';
import { senhaInformadaValida, validarNovaSenha, rejeitarCamposExtras } from '../validacao.js';
import { gerarHash, conferirSenha } from '../senhas.js';
import { chaveEmail, chaveIp, consultarBloqueio, registrarFalha, limparFalhas } from '../limites.js';
import { autenticar, COLECAO_USUARIOS } from '../autenticacao.js';

export function criarSenha(obterDeps) {
  return async function handler(req, res) {
    try {
      if (!exigirMetodo(req, res, ['POST'])) return;
      var corpo = await lerCorpoJson(req);
      rejeitarCamposExtras(corpo, ['senhaAtual', 'novaSenha']);
      var deps = obterDeps();
      var sessao = await autenticar(req, deps);
      var usuario = sessao.usuario;
      var agora = deps.agora();
      var ip = obterIp(req);
      var chaves = [chaveIp(ip), chaveEmail(String(usuario.email || ''))];

      var espera = await consultarBloqueio(deps.db, chaves, agora);
      if (espera > 0) {
        responderErro(res, 429, 'bloqueado', 'Muitas tentativas. Tente de novo em alguns minutos.', { tentarEmSegundos: espera });
        return;
      }

      var ok = senhaInformadaValida(corpo.senhaAtual) && usuario.pepper_versao === deps.versaoPepper &&
        await conferirSenha(usuario.senha_hash, corpo.senhaAtual, deps.pepper);
      if (!ok) {
        for (var i = 0; i < chaves.length; i++) await registrarFalha(deps.db, chaves[i], agora);
        responderErro(res, 401, 'credenciais', 'Senha atual incorreta.');
        return;
      }

      var nova = validarNovaSenha(corpo.novaSenha);
      if (nova === corpo.senhaAtual) {
        throw new HttpErro(400, 'senha_fraca', 'A nova senha precisa ser diferente da atual.');
      }

      await deps.db.collection(COLECAO_USUARIOS).doc(sessao.uid).update({
        senha_hash: await gerarHash(nova, deps.pepper),
        pepper_versao: deps.versaoPepper,
        trocar_senha: false,
        atualizado_em: deps.carimbo()
      });
      await limparFalhas(deps.db, chaves[1]);
      responderVazio(res, 204);
    } catch (err) {
      tratarErro(res, err);
    }
  };
}
