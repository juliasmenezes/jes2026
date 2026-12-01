/* firebase-admin inicializado uma vez por instância da função, a partir de
   FIREBASE_SERVICE_ACCOUNT (base64). */
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { lerContaServico, lerPepper, lerVersaoPepper } from './config.js';

var _deps = null;

export function obterFirebase(env) {
  var apps = getApps();
  var app = apps.length ? apps[0] : null;
  if (!app) {
    var conta = lerContaServico(env);
    app = initializeApp({ credential: cert(conta), projectId: conta.project_id });
  }
  return { db: getFirestore(app), auth: getAuth(app) };
}

/* Dependências padrão das rotas. Os testes injetam simulações no lugar. */
export function dependenciasPadrao() {
  if (_deps) return _deps;
  var fb = obterFirebase(process.env);
  _deps = {
    db: fb.db,
    auth: fb.auth,
    pepper: lerPepper(process.env),
    versaoPepper: lerVersaoPepper(process.env),
    agora: function () { return Date.now(); },
    carimbo: function () { return FieldValue.serverTimestamp(); }
  };
  return _deps;
}
