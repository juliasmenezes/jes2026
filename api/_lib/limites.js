/* Limite de tentativas de senha (força bruta), guardado em _login_limites/{sha256(chave)}.
   Chave "email:<email>": 5 falhas em 15 min bloqueiam por 15 min.
   Chave "ip:<ip>": 20 falhas em 15 min bloqueiam por 15 min. */
import { createHash } from 'node:crypto';

export const COLECAO_LIMITES = '_login_limites';
const QUINZE_MIN = 15 * 60 * 1000;

export const REGRAS_LIMITE = Object.freeze({
  email: Object.freeze({ maxFalhas: 5, janelaMs: QUINZE_MIN, bloqueioMs: QUINZE_MIN }),
  ip: Object.freeze({ maxFalhas: 20, janelaMs: QUINZE_MIN, bloqueioMs: QUINZE_MIN })
});

export function chaveEmail(email) { return 'email:' + email; }
export function chaveIp(ip) { return 'ip:' + ip; }

export function idDocLimite(chave) {
  return createHash('sha256').update(chave, 'utf8').digest('hex');
}

function regraDaChave(chave) {
  return chave.indexOf('ip:') === 0 ? REGRAS_LIMITE.ip : REGRAS_LIMITE.email;
}

/* Segundos que ainda faltam de bloqueio (0 = liberado). Função pura. */
export function segundosBloqueado(estado, agora) {
  if (!estado || typeof estado.bloqueado_ate !== 'number') return 0;
  var resta = estado.bloqueado_ate - agora;
  return resta > 0 ? Math.ceil(resta / 1000) : 0;
}

/* Novo estado após uma falha. Janela fixa de 15 min a partir da primeira falha;
   ao atingir o máximo, bloqueia por 15 min e zera a contagem. Função pura. */
export function estadoAposFalha(estado, agora, regra) {
  var atual = estado || {};
  var inicio = typeof atual.janela_inicio === 'number' ? atual.janela_inicio : 0;
  var falhas = typeof atual.falhas === 'number' ? atual.falhas : 0;
  var bloqueadoAte = typeof atual.bloqueado_ate === 'number' ? atual.bloqueado_ate : 0;

  if (!inicio || agora - inicio >= regra.janelaMs) {
    inicio = agora;
    falhas = 0;
  }
  falhas += 1;
  if (falhas >= regra.maxFalhas) {
    bloqueadoAte = agora + regra.bloqueioMs;
    falhas = 0;
    inicio = 0;
  }
  var fimRelevante = Math.max(bloqueadoAte, inicio ? inicio + regra.janelaMs : 0, agora);
  return {
    falhas: falhas,
    janela_inicio: inicio,
    bloqueado_ate: bloqueadoAte > agora ? bloqueadoAte : 0,
    /* Campo para política de TTL do Firestore (opcional): o doc pode ser apagado depois disso */
    expira_em: new Date(fimRelevante + 60 * 1000)
  };
}

function refLimite(db, chave) {
  return db.collection(COLECAO_LIMITES).doc(idDocLimite(chave));
}

/* Maior bloqueio entre as chaves informadas, em segundos */
export async function consultarBloqueio(db, chaves, agora) {
  var maior = 0;
  for (var i = 0; i < chaves.length; i++) {
    var snap = await refLimite(db, chaves[i]).get();
    if (!snap.exists) continue;
    maior = Math.max(maior, segundosBloqueado(snap.data(), agora));
  }
  return maior;
}

export async function registrarFalha(db, chave, agora) {
  var ref = refLimite(db, chave);
  var regra = regraDaChave(chave);
  await db.runTransaction(async function (tx) {
    var snap = await tx.get(ref);
    tx.set(ref, estadoAposFalha(snap.exists ? snap.data() : null, agora, regra));
  });
}

export async function limparFalhas(db, chave) {
  await refLimite(db, chave).delete();
}
