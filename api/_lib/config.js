/* Leitura das variáveis de ambiente do backend (ver docs/decisoes.md).
   Nenhum valor real fica no repositório. */
import { HttpErro } from './http.js';

export const PEPPER_MINIMO_BYTES = 32;

function erroConfig(detalhe) {
  console.error('[api] configuração inválida: ' + detalhe);
  return new HttpErro(500, 'configuracao', 'Servidor sem configuração. Avise a organização.');
}

/* PASSWORD_PEPPER: base64 de 32+ bytes aleatórios */
export function lerPepper(env) {
  env = env || process.env;
  var bruto = (env.PASSWORD_PEPPER || '').trim();
  if (!bruto) throw erroConfig('PASSWORD_PEPPER ausente');
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(bruto)) throw erroConfig('PASSWORD_PEPPER não é base64');
  var pepper = Buffer.from(bruto, 'base64');
  if (pepper.length < PEPPER_MINIMO_BYTES) throw erroConfig('PASSWORD_PEPPER com menos de 32 bytes');
  return pepper;
}

/* PASSWORD_PEPPER_VERSAO: inteiro positivo, padrão 1 */
export function lerVersaoPepper(env) {
  env = env || process.env;
  var bruto = (env.PASSWORD_PEPPER_VERSAO || '').trim();
  if (!bruto) return 1;
  var n = Number(bruto);
  if (!Number.isInteger(n) || n < 1) throw erroConfig('PASSWORD_PEPPER_VERSAO inválida');
  return n;
}

/* FIREBASE_SERVICE_ACCOUNT: JSON da conta de serviço em base64 */
export function lerContaServico(env) {
  env = env || process.env;
  var bruto = (env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!bruto) throw erroConfig('FIREBASE_SERVICE_ACCOUNT ausente');
  var conta;
  try {
    conta = JSON.parse(Buffer.from(bruto, 'base64').toString('utf8'));
  } catch (e) {
    throw erroConfig('FIREBASE_SERVICE_ACCOUNT não é JSON em base64');
  }
  if (!conta || !conta.project_id || !conta.client_email || !conta.private_key) {
    throw erroConfig('FIREBASE_SERVICE_ACCOUNT sem project_id, client_email ou private_key');
  }
  return conta;
}
