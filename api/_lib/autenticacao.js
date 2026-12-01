/* Validação do Bearer token do Firebase: verifyIdToken(token, true) confere assinatura,
   validade e revogação; o papel vem do doc usuarios/{uid}, nunca das claims. */
import { HttpErro } from './http.js';

export const COLECAO_USUARIOS = 'usuarios';

function naoAutenticado() {
  return new HttpErro(401, 'nao_autenticado', 'Sessão expirada. Entre novamente.');
}

export function extrairBearer(req) {
  var h = req.headers && req.headers.authorization;
  if (Array.isArray(h)) h = h[0];
  if (typeof h !== 'string') return null;
  var m = /^Bearer\s+([A-Za-z0-9._-]{20,4096})\s*$/.exec(h);
  return m ? m[1] : null;
}

/* Retorna { uid, usuario } do usuário logado, ou lança 401 */
export async function autenticar(req, deps) {
  var token = extrairBearer(req);
  if (!token) throw naoAutenticado();
  var decodificado;
  try {
    decodificado = await deps.auth.verifyIdToken(token, true);
  } catch (e) {
    throw naoAutenticado();
  }
  var uid = decodificado && decodificado.uid;
  if (!uid) throw naoAutenticado();
  var snap = await deps.db.collection(COLECAO_USUARIOS).doc(uid).get();
  if (!snap.exists) throw naoAutenticado();
  return { uid: uid, usuario: snap.data() };
}

export async function exigirMaster(req, deps) {
  var sessao = await autenticar(req, deps);
  /* Quem ainda não trocou a senha provisória só pode usar /api/senha */
  if (sessao.usuario.trocar_senha === true) {
    throw new HttpErro(403, 'troca_pendente', 'Troque sua senha antes de continuar.');
  }
  if (sessao.usuario.role !== 'master') {
    throw new HttpErro(403, 'proibido', 'Só administradores podem fazer isso.');
  }
  return sessao;
}
