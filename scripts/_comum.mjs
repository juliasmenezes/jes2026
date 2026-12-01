/* Código comum aos scripts locais (migração e criação do master).
   Credenciais vêm só de variáveis de ambiente; nada é impresso além do necessário. */
import { readFileSync } from 'node:fs';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { lerContaServico, lerPepper, lerVersaoPepper } from '../api/_lib/config.js';

/* Conta de serviço: FIREBASE_SERVICE_ACCOUNT (base64, igual à Vercel) ou
   FIREBASE_SERVICE_ACCOUNT_FILE (caminho do .json baixado do console). */
export function lerContaServicoLocal(env) {
  if ((env.FIREBASE_SERVICE_ACCOUNT || '').trim()) return lerContaServico(env);
  var arquivo = (env.FIREBASE_SERVICE_ACCOUNT_FILE || '').trim();
  if (!arquivo) {
    throw new Error('Defina FIREBASE_SERVICE_ACCOUNT_FILE (caminho do .json da conta de serviço) ou FIREBASE_SERVICE_ACCOUNT (base64).');
  }
  var conta = JSON.parse(readFileSync(arquivo, 'utf8'));
  return lerContaServico({ FIREBASE_SERVICE_ACCOUNT: Buffer.from(JSON.stringify(conta)).toString('base64') });
}

export function conectar(env) {
  var conta = lerContaServicoLocal(env);
  var app = getApps().length ? getApps()[0] : initializeApp({ credential: cert(conta), projectId: conta.project_id });
  return {
    projeto: conta.project_id,
    db: getFirestore(app),
    auth: getAuth(app),
    FieldValue: FieldValue
  };
}

export function lerSegredosSenha(env) {
  return { pepper: lerPepper(env), versaoPepper: lerVersaoPepper(env) };
}

export function codigoAuth(err) {
  return (err && (err.code || (err.errorInfo && err.errorInfo.code))) || '';
}
