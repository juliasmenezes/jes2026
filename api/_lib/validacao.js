/* Validação de entrada das rotas. Tudo em lista fechada e com tamanho máximo. */
import { HttpErro } from './http.js';

export const ROLES = ['master', 'mesario'];
export const CATEGORIAS_USUARIO = ['manha', 'tarde', 'fund', 'ambas'];
export const SENHA_MINIMA = 10;
export const SENHA_MAXIMA = 256;
export const EMAIL_MAXIMO = 254;
export const NOME_MAXIMO = 80;
export const UID_MAXIMO = 128;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UID_RE = /^[A-Za-z0-9_-]+$/;

export function entradaInvalida(mensagem) {
  return new HttpErro(400, 'entrada_invalida', mensagem || 'Dados inválidos.');
}

/* E-mail sempre minúsculo e sem espaços nas pontas. Retorna null se inválido. */
export function normalizarEmail(valor) {
  if (typeof valor !== 'string') return null;
  var email = valor.trim().toLowerCase();
  if (!email || email.length > EMAIL_MAXIMO || !EMAIL_RE.test(email)) return null;
  return email;
}

export function validarEmail(valor) {
  var email = normalizarEmail(valor);
  if (!email) throw entradaInvalida('Informe um e-mail válido.');
  return email;
}

export function validarNome(valor) {
  if (typeof valor !== 'string') throw entradaInvalida('Informe o nome.');
  var nome = valor.trim().replace(/\s+/g, ' ');
  if (!nome || nome.length > NOME_MAXIMO) throw entradaInvalida('O nome deve ter de 1 a ' + NOME_MAXIMO + ' caracteres.');
  return nome;
}

export function validarRole(valor) {
  if (ROLES.indexOf(valor) === -1) throw entradaInvalida('Papel inválido.');
  return valor;
}

export function validarCategoria(valor) {
  if (CATEGORIAS_USUARIO.indexOf(valor) === -1) throw entradaInvalida('Categoria inválida.');
  return valor;
}

/* Senha informada para conferência (login, senha atual): só tipo e tamanho */
export function senhaInformadaValida(valor) {
  return typeof valor === 'string' && valor.length > 0 && valor.length <= SENHA_MAXIMA;
}

/* Política de nova senha: mínimo 10 caracteres, máximo 256 */
export function validarNovaSenha(valor) {
  if (typeof valor !== 'string' || valor.length < SENHA_MINIMA) {
    throw new HttpErro(400, 'senha_fraca', 'A senha precisa ter pelo menos ' + SENHA_MINIMA + ' caracteres.');
  }
  if (valor.length > SENHA_MAXIMA) {
    throw new HttpErro(400, 'senha_fraca', 'A senha pode ter no máximo ' + SENHA_MAXIMA + ' caracteres.');
  }
  return valor;
}

export function validarUid(valor) {
  if (typeof valor !== 'string' || !valor || valor.length > UID_MAXIMO || !UID_RE.test(valor)) {
    throw entradaInvalida('Usuário inválido.');
  }
  return valor;
}

/* Campos desconhecidos no corpo são rejeitados, para não aceitar lixo calado */
export function rejeitarCamposExtras(corpo, permitidos) {
  var extras = Object.keys(corpo).filter(function (k) { return permitidos.indexOf(k) === -1; });
  if (extras.length) throw entradaInvalida('Campo não permitido: ' + extras[0].slice(0, 40) + '.');
}
