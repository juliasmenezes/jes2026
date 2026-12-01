/* Hash de senha: argon2id com pepper (secret) e salt aleatório de 16 bytes por senha.
   Parâmetros fixados em docs/decisoes.md. */
import { hash, verify } from '@node-rs/argon2';
import { randomBytes } from 'node:crypto';

/* Algorithm.Argon2id = 2. O enum do pacote é "const enum" do TypeScript e não existe
   em tempo de execução (o objeto exportado vem vazio), por isso o valor numérico. */
export const ARGON2ID = 2;

export const PARAMETROS_ARGON2 = Object.freeze({
  algorithm: ARGON2ID,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32
});

function exigirPepper(pepper) {
  if (!Buffer.isBuffer(pepper) || pepper.length === 0) throw new Error('Pepper ausente.');
  return pepper;
}

export async function gerarHash(senha, pepper) {
  return hash(senha, Object.assign({ secret: exigirPepper(pepper), salt: randomBytes(16) }, PARAMETROS_ARGON2));
}

/* true/false; hash corrompido ou de formato desconhecido conta como senha errada */
export async function conferirSenha(senhaHash, senha, pepper) {
  if (typeof senhaHash !== 'string' || !senhaHash.startsWith('$argon2id$')) return false;
  try {
    return await verify(senhaHash, senha, { secret: exigirPepper(pepper) });
  } catch (e) {
    return false;
  }
}

/* Hash fictício para e-mail desconhecido: o tempo de resposta fica igual ao de senha errada */
var _ficticio = new Map();
export async function conferirSenhaFicticia(senha, pepper) {
  var chave = exigirPepper(pepper).toString('base64');
  if (!_ficticio.has(chave)) _ficticio.set(chave, gerarHash(randomBytes(24).toString('base64'), pepper));
  var h = await _ficticio.get(chave);
  await conferirSenha(h, typeof senha === 'string' ? senha : '', pepper);
  return false;
}
