/* Função serverless da Vercel: lógica em _lib/rotas/usuarios.js */
import { criarUsuarios } from './_lib/rotas/usuarios.js';
import { dependenciasPadrao } from './_lib/firebase.js';

export default criarUsuarios(dependenciasPadrao);
