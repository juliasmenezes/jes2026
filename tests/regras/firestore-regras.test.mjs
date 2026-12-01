/* Testes das regras do Firestore no emulador (opcional: exige Java).
   Pula sozinho quando o emulador ou a biblioteca de teste não estão disponíveis.

   Como rodar (na raiz do projeto, com Java 11+ instalado):
     npm install --no-save @firebase/rules-unit-testing firebase
     npx firebase-tools emulators:exec --only firestore --project demo-jes2026 "node --test tests/regras/firestore-regras.test.mjs"
*/
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let rut = null;
let fs = null;
try {
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    rut = await import('@firebase/rules-unit-testing');
    fs = await import('firebase/firestore');
  }
} catch (e) {
  rut = null;
}
const pular = !rut ? 'emulador do Firestore ou @firebase/rules-unit-testing indisponível' : false;

describe('regras do Firestore', { skip: pular }, () => {
  let env;

  before(async () => {
    const [host, porta] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
    env = await rut.initializeTestEnvironment({
      projectId: 'demo-jes2026',
      firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host, port: Number(porta) }
    });
  });

  after(async () => { if (env) await env.cleanup(); });

  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const set = (c, id, d) => fs.setDoc(fs.doc(db, c, id), d);
      await set('usuarios', 'master', { email: 'm@x.com', role: 'master', categoria: 'ambas', senha_hash: 'h' });
      await set('usuarios', 'mesaTarde', { email: 't@x.com', role: 'mesario', categoria: 'tarde', senha_hash: 'h' });
      await set('usuarios', 'mesaAmbas', { email: 'a@x.com', role: 'mesario', categoria: 'ambas', senha_hash: 'h', trocar_senha: false });
      await set('usuarios', 'masterPendente', { email: 'mp@x.com', role: 'master', categoria: 'ambas', senha_hash: 'h', trocar_senha: true });
      await set('usuarios', 'mesaPendente', { email: 'tp@x.com', role: 'mesario', categoria: 'ambas', senha_hash: 'h', trocar_senha: true });
      await set('jogos', 'jManha', { modalidade: 'Futsal', placar_a: 0, placar_b: 0, status: 'EM BREVE' });
      await set('jogos', 'jTarde', { modalidade: 'Futsal', placar_a: 0, placar_b: 0, status: 'EM BREVE', categoria: 'tarde' });
      await set('eventos', 'evManha', { jogo_id: 'jManha', tipo: 'gol', time: 'A', descricao: 'Gol' });
      await set('config', 'valores_olimpicos', { manha: { liberado: false } });
      await set('config', 'outro', { x: 1 });
      await set('valores_olimpicos', 'v1', { equipe_nome: 'A', pontos: 3, categoria: 'manha' });
    });
  });

  const anonimo = () => env.unauthenticatedContext().firestore();
  const como = (uid) => env.authenticatedContext(uid).firestore();
  const ref = (db, c, id) => fs.doc(db, c, id);

  test('ninguém lê nem grava `usuarios` e `_login_limites` pelo navegador', async () => {
    await rut.assertFails(fs.getDoc(ref(anonimo(), 'usuarios', 'master')));
    await rut.assertFails(fs.getDoc(ref(como('master'), 'usuarios', 'master')));
    await rut.assertFails(fs.setDoc(ref(como('master'), 'usuarios', 'novo'), { role: 'master' }));
    await rut.assertFails(fs.getDoc(ref(como('master'), '_login_limites', 'x')));
  });

  test('leitura pública das coleções do placar', async () => {
    for (const c of ['modalidades', 'equipes', 'jogos', 'eventos', 'pontos_jogos', 'modalidade_regulamentos']) {
      await rut.assertSucceeds(fs.getDocs(fs.collection(anonimo(), c)));
    }
    await rut.assertSucceeds(fs.getDoc(ref(anonimo(), 'config', 'valores_olimpicos')));
    await rut.assertFails(fs.getDoc(ref(anonimo(), 'config', 'outro')));
    await rut.assertFails(fs.getDocs(fs.collection(anonimo(), 'valores_olimpicos')));
    await rut.assertSucceeds(fs.getDocs(fs.collection(como('master'), 'valores_olimpicos')));
  });

  test('anônimo não grava nada', async () => {
    await rut.assertFails(fs.updateDoc(ref(anonimo(), 'jogos', 'jManha'), { placar_a: 1 }));
    await rut.assertFails(fs.addDoc(fs.collection(anonimo(), 'modalidades'), { nome: 'X', cor: '#000000' }));
  });

  test('mesário atualiza só campos da mesa e só na sua categoria (doc sem categoria = manhã)', async () => {
    await rut.assertSucceeds(fs.updateDoc(ref(como('mesaTarde'), 'jogos', 'jTarde'), { placar_a: 1, status: 'AO VIVO' }));
    await rut.assertFails(fs.updateDoc(ref(como('mesaTarde'), 'jogos', 'jManha'), { placar_a: 1 }));
    await rut.assertSucceeds(fs.updateDoc(ref(como('mesaAmbas'), 'jogos', 'jManha'), { placar_a: 1 }));
    await rut.assertFails(fs.updateDoc(ref(como('mesaTarde'), 'jogos', 'jTarde'), { time_a: 'Outro' }));
    await rut.assertFails(fs.updateDoc(ref(como('mesaTarde'), 'jogos', 'jTarde'), { categoria: 'manha' }));
    await rut.assertFails(fs.updateDoc(ref(como('mesaTarde'), 'jogos', 'jTarde'), { placar_a: -1 }));
    await rut.assertFails(fs.updateDoc(ref(como('mesaTarde'), 'jogos', 'jTarde'), { placar_a: 1.5 }));
    await rut.assertFails(fs.updateDoc(ref(como('mesaTarde'), 'jogos', 'jTarde'), { status: 'QUALQUER' }));
    await rut.assertFails(fs.deleteDoc(ref(como('mesaTarde'), 'jogos', 'jTarde')));
    await rut.assertFails(fs.addDoc(fs.collection(como('mesaTarde'), 'jogos'), { categoria: 'tarde' }));
  });

  test('mesário cria e apaga lances só de jogo da sua categoria (via get do jogo)', async () => {
    const dbT = como('mesaTarde');
    await rut.assertSucceeds(fs.addDoc(fs.collection(dbT, 'eventos'), { jogo_id: 'jTarde', tipo: 'gol', time: 'A', descricao: 'Gol', valor: 1, periodo: 1, timestamp: 1 }));
    await rut.assertSucceeds(fs.addDoc(fs.collection(dbT, 'eventos'), { jogo_id: 'jTarde', tipo: 'gol', categoria: 'tarde' }));
    await rut.assertFails(fs.addDoc(fs.collection(dbT, 'eventos'), { jogo_id: 'jManha', tipo: 'gol', categoria: 'tarde' }));
    await rut.assertFails(fs.addDoc(fs.collection(dbT, 'eventos'), { jogo_id: 'nao-existe', tipo: 'gol' }));
    await rut.assertFails(fs.addDoc(fs.collection(dbT, 'eventos'), { jogo_id: 'jTarde', tipo: 'gol', extra: 1 }));
    await rut.assertFails(fs.deleteDoc(ref(dbT, 'eventos', 'evManha')));
    await rut.assertSucceeds(fs.deleteDoc(ref(como('mesaAmbas'), 'eventos', 'evManha')));
  });

  test('mesário não mexe em cadastro', async () => {
    const dbT = como('mesaTarde');
    await rut.assertFails(fs.addDoc(fs.collection(dbT, 'modalidades'), { nome: 'X', cor: '#000000', categoria: 'tarde' }));
    await rut.assertFails(fs.addDoc(fs.collection(dbT, 'pontos_jogos'), { pontos: 1 }));
    await rut.assertFails(fs.setDoc(ref(dbT, 'config', 'valores_olimpicos'), { x: 1 }));
  });

  test('master grava cadastro com validação de cor, brasão e placar', async () => {
    const dbM = como('master');
    await rut.assertSucceeds(fs.addDoc(fs.collection(dbM, 'modalidades'), { nome: 'Futsal', genero: 'MISTO', cor: '#E30613', categoria: 'tarde' }));
    await rut.assertFails(fs.addDoc(fs.collection(dbM, 'modalidades'), { nome: 'Futsal', cor: 'red' }));
    await rut.assertFails(fs.addDoc(fs.collection(dbM, 'modalidades'), { nome: 'Futsal', cor: '#E30613', categoria: 'noite' }));
    await rut.assertSucceeds(fs.addDoc(fs.collection(dbM, 'equipes'), { nome: 'A', brasao: '' }));
    await rut.assertSucceeds(fs.addDoc(fs.collection(dbM, 'equipes'), { nome: 'A', brasao: 'data:image/png;base64,iVBORw0KGgo=' }));
    await rut.assertFails(fs.addDoc(fs.collection(dbM, 'equipes'), { nome: 'A', brasao: 'data:image/svg+xml;base64,PHN2Zz4=' }));
    await rut.assertFails(fs.addDoc(fs.collection(dbM, 'equipes'), { nome: 'A', brasao: 'data:image/png;base64,' + 'A'.repeat(300001) }));
    await rut.assertSucceeds(fs.addDoc(fs.collection(dbM, 'jogos'), { placar_a: 0, placar_b: 0, categoria: 'fund' }));
    await rut.assertFails(fs.addDoc(fs.collection(dbM, 'jogos'), { placar_a: -2 }));
    await rut.assertSucceeds(fs.setDoc(ref(dbM, 'config', 'valores_olimpicos'), { manha: { liberado: true } }, { merge: true }));
  });

  test('rebaixar no doc vale na hora (regras leem `usuarios`, não as claims)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await fs.updateDoc(fs.doc(ctx.firestore(), 'usuarios', 'master'), { role: 'mesario', categoria: 'tarde' });
    });
    const db = env.authenticatedContext('master', { role: 'master' }).firestore();
    await rut.assertFails(fs.addDoc(fs.collection(db, 'modalidades'), { nome: 'X', cor: '#000000' }));
  });

  test('com trocar_senha true ninguém grava (master nem mesário)', async () => {
    const dbM = como('masterPendente');
    await rut.assertFails(fs.addDoc(fs.collection(dbM, 'modalidades'), { nome: 'X', cor: '#000000' }));
    await rut.assertFails(fs.updateDoc(ref(dbM, 'jogos', 'jManha'), { placar_a: 1 }));
    await rut.assertFails(fs.setDoc(ref(dbM, 'config', 'valores_olimpicos'), { x: 1 }));
    await rut.assertFails(fs.getDocs(fs.collection(dbM, 'valores_olimpicos')));
    const dbS = como('mesaPendente');
    await rut.assertFails(fs.updateDoc(ref(dbS, 'jogos', 'jManha'), { placar_a: 1 }));
    await rut.assertFails(fs.addDoc(fs.collection(dbS, 'eventos'), { jogo_id: 'jManha', tipo: 'gol' }));
    /* leitura pública continua */
    await rut.assertSucceeds(fs.getDoc(ref(dbS, 'jogos', 'jManha')));
    /* depois de trocar (backend zera a flag), volta a gravar */
    await env.withSecurityRulesDisabled(async (ctx) => {
      await fs.updateDoc(fs.doc(ctx.firestore(), 'usuarios', 'mesaPendente'), { trocar_senha: false });
    });
    await rut.assertSucceeds(fs.updateDoc(ref(como('mesaPendente'), 'jogos', 'jManha'), { placar_a: 1 }));
  });

  test('coleção desconhecida é fechada', async () => {
    await rut.assertFails(fs.getDoc(ref(como('master'), 'qualquer', 'x')));
    await rut.assertFails(fs.setDoc(ref(como('master'), 'qualquer', 'x'), { a: 1 }));
  });
});
