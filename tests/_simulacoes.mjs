/* Simulações mínimas do Firestore e do Auth do firebase-admin, para testar as rotas
   sem rede. Cobrem só o que as rotas usam. */
import { Readable } from 'node:stream';

function copiar(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

const APAGAR = Symbol('apagar');

class SnapshotDoc {
  constructor(id, dados, ref) { this.id = id; this._dados = dados; this.exists = dados !== undefined; this.ref = ref; }
  data() { return copiar(this._dados); }
}

class RefDoc {
  constructor(banco, colecao, id) { this.banco = banco; this.colecao = colecao; this.id = id; }
  _mapa() { return this.banco._colecao(this.colecao); }
  async get() { return new SnapshotDoc(this.id, this._mapa().get(this.id), this); }
  async set(dados) { this._mapa().set(this.id, limpar(copiar(dados))); }
  async update(dados) {
    var atual = this._mapa().get(this.id);
    if (atual === undefined) throw Object.assign(new Error('NOT_FOUND'), { code: 5 });
    var novo = Object.assign({}, atual);
    Object.keys(dados).forEach(function (k) {
      if (dados[k] === APAGAR) delete novo[k]; else novo[k] = copiar(dados[k]);
    });
    this._mapa().set(this.id, novo);
  }
  async delete() { this._mapa().delete(this.id); }
}

function limpar(d) { return d; }

class Consulta {
  constructor(banco, colecao, filtros, limite) { this.banco = banco; this.colecao = colecao; this.filtros = filtros || []; this.limite = limite; }
  where(campo, op, valor) {
    if (op !== '==') throw new Error('simulação só suporta ==');
    return new Consulta(this.banco, this.colecao, this.filtros.concat([[campo, valor]]), this.limite);
  }
  limit(n) { return new Consulta(this.banco, this.colecao, this.filtros, n); }
  async get() {
    var self = this;
    var docs = [];
    this.banco._colecao(this.colecao).forEach(function (dados, id) {
      if (self.filtros.every(function (f) { return dados[f[0]] === f[1]; })) {
        docs.push(new SnapshotDoc(id, dados, new RefDoc(self.banco, self.colecao, id)));
      }
    });
    if (this.limite) docs = docs.slice(0, this.limite);
    return { docs: docs, size: docs.length, empty: docs.length === 0 };
  }
}

class RefColecao extends Consulta {
  constructor(banco, nome) { super(banco, nome); }
  doc(id) { return new RefDoc(this.banco, this.colecao, id); }
}

export class BancoSimulado {
  constructor(inicial) {
    this.colecoes = new Map();
    var self = this;
    Object.keys(inicial || {}).forEach(function (c) {
      Object.keys(inicial[c]).forEach(function (id) { self._colecao(c).set(id, copiar(inicial[c][id])); });
    });
  }
  _colecao(nome) {
    if (!this.colecoes.has(nome)) this.colecoes.set(nome, new Map());
    return this.colecoes.get(nome);
  }
  collection(nome) { return new RefColecao(this, nome); }
  async runTransaction(fn) {
    var gravacoes = [];
    var tx = {
      get: function (ref) { return ref.get(); },
      set: function (ref, dados) { gravacoes.push(function () { return ref.set(dados); }); }
    };
    var r = await fn(tx);
    for (var g of gravacoes) await g();
    return r;
  }
  dados(colecao, id) { return copiar(this._colecao(colecao).get(id)); }
  ids(colecao) { return Array.from(this._colecao(colecao).keys()); }
}

export class AuthSimulado {
  constructor(usuarios) {
    this.usuarios = new Map();
    this.tokensValidos = new Map();
    this.revogados = [];
    this.tokensCriados = [];
    this.proximo = 1;
    var self = this;
    (usuarios || []).forEach(function (u) { self.usuarios.set(u.uid, Object.assign({}, u)); });
  }
  /* Cadastra um idToken aceito por verifyIdToken */
  emitirIdToken(uid) {
    var token = 'idtoken-' + uid + '-' + 'x'.repeat(24);
    this.tokensValidos.set(token, uid);
    return token;
  }
  async verifyIdToken(token, checarRevogado) {
    if (checarRevogado !== true) throw new Error('verifyIdToken deve checar revogação');
    if (!this.tokensValidos.has(token)) throw Object.assign(new Error('token inválido'), { code: 'auth/argument-error' });
    return { uid: this.tokensValidos.get(token) };
  }
  async createCustomToken(uid, claims) {
    this.tokensCriados.push({ uid: uid, claims: claims });
    return 'custom-' + uid;
  }
  async getUserByEmail(email) {
    for (var u of this.usuarios.values()) if (u.email === email) return Object.assign({}, u);
    throw Object.assign(new Error('não achou'), { code: 'auth/user-not-found' });
  }
  async getUser(uid) {
    if (!this.usuarios.has(uid)) throw Object.assign(new Error('não achou'), { code: 'auth/user-not-found' });
    return Object.assign({}, this.usuarios.get(uid));
  }
  async createUser(dados) {
    for (var u of this.usuarios.values()) {
      if (u.email === dados.email) throw Object.assign(new Error('existe'), { code: 'auth/email-already-exists' });
    }
    var uid = dados.uid || 'uid' + (this.proximo++);
    this.usuarios.set(uid, Object.assign({ uid: uid }, dados));
    return { uid: uid };
  }
  async updateUser(uid, dados) {
    if (!this.usuarios.has(uid)) throw Object.assign(new Error('não achou'), { code: 'auth/user-not-found' });
    Object.assign(this.usuarios.get(uid), dados);
  }
  async deleteUser(uid) {
    if (!this.usuarios.has(uid)) throw Object.assign(new Error('não achou'), { code: 'auth/user-not-found' });
    this.usuarios.delete(uid);
  }
  async revokeRefreshTokens(uid) { this.revogados.push(uid); }
}

export const PEPPER_TESTE = Buffer.alloc(32, 7);

export function criarDeps(banco, auth, opcoes) {
  var relogio = { agora: (opcoes && opcoes.agora) || 1_700_000_000_000 };
  var deps = {
    db: banco,
    auth: auth,
    pepper: (opcoes && opcoes.pepper) || PEPPER_TESTE,
    versaoPepper: (opcoes && opcoes.versaoPepper) || 1,
    agora: function () { return relogio.agora; },
    carimbo: function () { return 'CARIMBO'; },
    relogio: relogio
  };
  return deps;
}

/* Requisição simulada: corpo como objeto (igual à Vercel) ou string/stream */
export function criarReq(opcoes) {
  var o = opcoes || {};
  var req;
  if (o.stream !== undefined) {
    req = Readable.from([Buffer.from(o.stream)]);
  } else {
    req = {};
    req.body = o.body;
  }
  req.method = o.method || 'POST';
  req.headers = Object.assign({}, o.headers || {});
  if (o.token) req.headers.authorization = 'Bearer ' + o.token;
  req.url = o.url || '/';
  req.query = o.query || {};
  return req;
}

export function criarRes() {
  var res = {
    statusCode: 200,
    cabecalhos: {},
    corpo: undefined,
    setHeader: function (k, v) { this.cabecalhos[k.toLowerCase()] = v; },
    end: function (texto) {
      this.terminou = true;
      this.corpo = texto ? JSON.parse(texto) : undefined;
    }
  };
  return res;
}

export { APAGAR };
