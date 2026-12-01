/* Função serverless da Vercel: lógica em _lib/rotas/login.js */
import { criarLogin } from './_lib/rotas/login.js';
import { dependenciasPadrao } from './_lib/firebase.js';

export default criarLogin(dependenciasPadrao);
