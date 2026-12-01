/* Função serverless da Vercel: lógica em _lib/rotas/senha.js */
import { criarSenha } from './_lib/rotas/senha.js';
import { dependenciasPadrao } from './_lib/firebase.js';

export default criarSenha(dependenciasPadrao);
