/* =====================================================
   JES 2026 — app.js
   Camada de dados via Firebase Firestore (banco de dados real)
   Cache em memória alimentado por listeners em tempo real
   + motor de regras esportivas (gols, basquete, sets)
   ===================================================== */

import {
  collection, doc, onSnapshot, addDoc, updateDoc, deleteDoc, setDoc,
  writeBatch, increment, query, where
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const CATEGORIA_KEY = 'jes2026_categoria';

var CATEGORIAS = ['manha', 'tarde', 'fund'];

/* ---- Competições: cada uma tem suas séries, seu tema visual e sua própria classificação ----
   "manha" e "tarde" são turnos; "fund" é a competição dos 5º e 6º anos (estudam de manhã, mas
   disputam separado dos 7º e 8º). Textos prontos para frases:
     titulo   → "Turno da Manhã" / "Categoria 5º e 6º anos"
     deTurno  → "do turno da manhã" / "da categoria dos 5º e 6º anos"
     noTurno  → "no turno da manhã" / "na categoria dos 5º e 6º anos" */
var TURNOS = {
  manha: { id: 'manha', nome: 'Manhã', curto: 'Manhã', titulo: 'Turno da Manhã', deTurno: 'do turno da manhã', noTurno: 'no turno da manhã',
    descricao: '7º e 8º anos', series: ['7º ano', '8º ano'], corTema: '#FFFFFF' },
  tarde: { id: 'tarde', nome: 'Tarde', curto: 'Tarde', titulo: 'Turno da Tarde', deTurno: 'do turno da tarde', noTurno: 'no turno da tarde',
    descricao: '9º ano ao 3º ano EM', series: ['9º ano', '1º ano EM', '2º ano EM', '3º ano EM'], corTema: '#0B0C0F' },
  fund: { id: 'fund', nome: '5º e 6º anos', curto: '5º e 6º', titulo: 'Categoria 5º e 6º anos', deTurno: 'da categoria dos 5º e 6º anos', noTurno: 'na categoria dos 5º e 6º anos',
    descricao: 'estudam de manhã', series: ['5º ano', '6º ano'], corTema: '#B8040F' }
};

/* ---- localStorage pode falhar (aba anônima, bloqueio de cookies) ---- */
function _lerStorage(chave) { try { return localStorage.getItem(chave); } catch (e) { return null; } }
function _gravarStorage(chave, valor) { try { localStorage.setItem(chave, valor); } catch (e) { /* sem persistência */ } }

/* Horário oficial de Brasília (js/hora.js corrige o relógio/fuso errado do aparelho).
   As escritas usam o melhor ajuste disponível no momento, sem esperar a sincronização. */
function _agora() { return window.JESHora ? window.JESHora.agora() : Date.now(); }

/* ---- Categoria ativa (manha, tarde ou fund) ---- */
/* Primeira visita: o turno segue o relógio (antes do meio-dia = manhã) */
function _categoriaInicial() {
  var salva = _lerStorage(CATEGORIA_KEY);
  if (CATEGORIAS.indexOf(salva) !== -1) return salva;
  var hora = window.JESHora ? window.JESHora.partes().hora : new Date(Date.now() - 10800000).getUTCHours();
  return hora < 12 ? 'manha' : 'tarde';
}

var _categoriaAtual = _categoriaInicial();
_aplicarTurnoNoDocumento(_categoriaAtual);

function _aplicarTurnoNoDocumento(cat) {
  if (!TURNOS[cat]) return;
  document.documentElement.setAttribute('data-turno', cat);
  if (document.body) document.body.setAttribute('data-turno', cat);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', TURNOS[cat].corTema);
}

function getCategoria() { return _categoriaAtual; }
function getTurno(cat) { return TURNOS[cat || _categoriaAtual]; }
function setCategoria(cat) {
  if (CATEGORIAS.indexOf(cat) === -1) return;
  _categoriaAtual = cat;
  _gravarStorage(CATEGORIA_KEY, cat);
  _aplicarTurnoNoDocumento(cat);
  window.dispatchEvent(new Event('jes2026-categoria-changed'));
}

/* ---- Cache em memória ---- */
var _db = {
  modalidades: [],
  equipes: [],
  jogos: [],
  pontosJogos: [],
  valoresOlimpicos: [],   /* lançamentos de Valores Olímpicos: só o painel do organizador baixa */
  valoresConfig: {},      /* { manha: { liberado, totais }, tarde: {...}, fund: {...} }: público, só traz totais depois de liberado */
  regulamentos: {},
  _loaded: false,
  _servidor: false
};

var _jogosDocs = [];
var _eventosPorJogo = {};

/* ---- Cliente Firebase ---- */
function getFirebase() {
  return window.__firebase || null;
}
function getDb() {
  var fb = getFirebase();
  return fb ? fb.db : null;
}

/* ---- Inicialização assíncrona ---- */
var _onReadyCallbacks = [];
var _readyFired = false;

function onReady(cb) {
  if (_readyFired) { cb(); return; }
  _onReadyCallbacks.push(cb);
}

function _fireReady() {
  if (_readyFired) return;
  _readyFired = true;
  _onReadyCallbacks.forEach(function (cb) { try { cb(); } catch (e) { console.error(e); } });
  _onReadyCallbacks = [];
}

/* ---- Realtime: um listener por coleção alimenta todo o cache ----
   Cada listener entrega os dados completos no primeiro disparo, então
   não há leitura inicial separada nem consultas extras por jogo. */
var _PROCESSADORES = {
  modalidades: function (snap) { _db.modalidades = snap.docs.map(_mapModalidade); },
  equipes: function (snap) { _db.equipes = snap.docs.map(_mapEquipe); },
  jogos: function (snap) {
    _jogosDocs = snap.docs.filter(function (d) { return _idValido(d.id); })
      .map(function (d) { return { id: d.id, dados: d.data() }; });
    _montarJogos();
  },
  eventos: function (snap) {
    var porJogo = {};
    snap.docs.forEach(function (d) {
      var r = d.data();
      if (!porJogo[r.jogo_id]) porJogo[r.jogo_id] = [];
      porJogo[r.jogo_id].push(_mapEvento(d.id, r));
    });
    Object.keys(porJogo).forEach(function (id) {
      porJogo[id].sort(function (a, b) { return a.timestamp - b.timestamp; });
    });
    _eventosPorJogo = porJogo;
    _montarJogos();
  },
  pontos_jogos: function (snap) { _db.pontosJogos = snap.docs.map(_mapPonto); },
  modalidade_regulamentos: function (snap) {
    _db.regulamentos = {};
    snap.docs.forEach(function (d) {
      var row = d.data();
      _db.regulamentos[row.modalidade] = {
        visaoGeral: row.visao_geral || '',
        regras: row.regras || []
      };
    });
  },
  config: function (snap) {
    /* Escuta só o doc config/valores_olimpicos: a coleção inteira é negada ao público pelas regras */
    _db.valoresConfig = snap.exists() ? _mapValoresConfig(snap.data()) : {};
    _valoresCarregados.config = true;
    _garantirHistoricoPublico();
  },
  valores_olimpicos: function (snap) {
    _db.valoresOlimpicos = snap.docs.map(_mapValor);
    _valoresCarregados.lancamentos = true;
    _garantirHistoricoPublico();
  }
};

/* Valores já liberados antes do histórico público existir: o painel do administrador
   publica o histórico uma única vez, assim o público passa a ver os registros. */
var _valoresCarregados = { config: false, lancamentos: false };
var _historicoPublicado = {};
function _garantirHistoricoPublico() {
  if (!_valoresCarregados.config || !_valoresCarregados.lancamentos) return;
  if (!_ehPainel() || !isMaster()) return;
  CATEGORIAS.forEach(function (cat) {
    var c = _db.valoresConfig[cat];
    if (!c || !c.liberado || c.temHistorico || _historicoPublicado[cat]) return;
    _historicoPublicado[cat] = true;
    _gravarBlocoValores(getDb(), cat, _blocoValores(true, c.totais, c.liberadoEm, _historicoValores(cat)))
      .catch(function (e) { _historicoPublicado[cat] = false; console.warn('Histórico de valores não publicado:', e); });
  });
}

/* Coleções escutadas pela página: <html data-colecoes="modalidades equipes jogos ...">.
   Sem o atributo (painel), escuta todas as públicas. "eventos:recentes" escuta só os lances
   criados depois que a página abriu: bastam para os avisos de pontuação fora da aba Ao vivo,
   sem baixar o histórico inteiro de lances (que cresce sem limite). "equipes:depois" escuta a
   coleção inteira, mas sem segurar a abertura (ex.: brasões só usados nos avisos de lance).
   Coleções com sufixo não seguram a abertura da interface.
   Os lançamentos de Valores Olímpicos só são escutados no painel, por um administrador
   (viram dado público apenas quando ele libera os totais). */
var _COLECOES_PADRAO = ['modalidades', 'equipes', 'jogos', 'eventos', 'pontos_jogos', 'modalidade_regulamentos', 'config'];

function _ehPainel() {
  return document.documentElement.getAttribute('data-area') === 'admin';
}

function _colecoesDaPagina() {
  var attr = document.documentElement.getAttribute('data-colecoes');
  var lista = attr === null ? _COLECOES_PADRAO.slice() : attr.split(/[\s,]+/).filter(Boolean);
  return lista.map(function (item) {
    var partes = item.split(':');
    return { nome: partes[0], recentes: partes[1] === 'recentes', segura: !partes[1] };
  }).filter(function (c) { return _PROCESSADORES[c.nome] && c.nome !== 'valores_olimpicos'; });
}

var _listenersIniciados = false;
var _pendentes = [];

function _marcarCarregada(nome) {
  var i = _pendentes.indexOf(nome);
  if (i === -1) return;
  _pendentes.splice(i, 1);
  if (_pendentes.length === 0) {
    _db._loaded = true;
    _fireReady();
    _emitirSync();
  }
}

function _escutar(db, nome, recentes) {
  var alvo = nome === 'config'
    ? doc(db, 'config', 'valores_olimpicos')
    : recentes
      ? query(collection(db, nome), where('timestamp', '>=', _agora()))
      : collection(db, nome);
  /* Só "jogos" acompanha metadados: é ele que diz se estamos em sincronia com o servidor */
  var opcoes = { includeMetadataChanges: nome === 'jogos' };
  onSnapshot(alvo, opcoes, function (snap) {
    if (nome === 'jogos') {
      var doServidor = !snap.metadata.fromCache;
      var mudouConexao = doServidor !== _db._servidor;
      _db._servidor = doServidor;
      if (mudouConexao) _emitirSync();
      if (_pendentes.indexOf(nome) === -1 && snap.docChanges().length === 0) {
        if (mudouConexao && _readyFired) _notifySync();
        return;
      }
    }
    if (_erroLeitura && _erroLeitura.colecao === nome) { _erroLeitura = null; _emitirSync(); }
    _PROCESSADORES[nome](snap);
    _marcarCarregada(nome);
    if (_readyFired) _notifySync();
  }, function (err) {
    /* Erro de LEITURA (rede, permissão): fica separado da falha ao salvar */
    console.error('Erro ao sincronizar "' + nome + '":', err);
    _erroLeitura = { colecao: nome, code: (err && err.code) || '' };
    _emitirSync();
    _marcarCarregada(nome);
  });
}

function _iniciarListeners() {
  if (_listenersIniciados) return;
  _listenersIniciados = true;
  var db = getDb();
  if (!db) { _fireReady(); return; }

  var colecoes = _colecoesDaPagina();
  _pendentes = colecoes.filter(function (c) { return c.segura; }).map(function (c) { return c.nome; });
  /* Lançamentos de Valores Olímpicos: só o administrador, no painel, com o login confirmado */
  var comValores = _ehPainel() && isMaster();
  if (comValores) _pendentes.push('valores_olimpicos');
  if (_pendentes.length === 0) {
    _db._loaded = true;
    _fireReady();
    _emitirSync();
  }
  colecoes.forEach(function (c) { _escutar(db, c.nome, c.recentes); });
  if (comValores) _escutar(db, 'valores_olimpicos', false);

  /* Segurança: libera a interface mesmo que a rede esteja muito lenta */
  setTimeout(function () {
    if (_readyFired) return;
    _db._loaded = true;
    _fireReady();
    _emitirSync();
  }, 10000);
}

function _montarJogos() {
  _db.jogos = _jogosDocs.map(function (d) {
    var jogo = _mapJogo(d.id, d.dados);
    jogo.eventos = (_eventosPorJogo[d.id] || []).slice();
    return jogo;
  });
}

/* ---- Validação do que vem do banco (vai parar em atributos e estilos da página) ---- */
var COR_PADRAO = '#E30613';
var BRASAO_MAX_CHARS = 300000;
/* Id de documento do Firestore usado em data-* e no id do jogo: só caracteres seguros */
function _idValido(id) { return /^[A-Za-z0-9_-]{1,128}$/.test(String(id || '')); }
function _corValida(cor) { return /^#[0-9a-fA-F]{6}$/.test(String(cor || '')); }
/* Brasão: só imagem embutida PNG/JPEG/WebP em base64 e de tamanho limitado; o resto vira "sem brasão" */
function brasaoValido(brasao) {
  var b = String(brasao || '');
  return b.length > 0 && b.length <= BRASAO_MAX_CHARS && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b);
}

/* ---- Mapeadores (Firestore -> JS camelCase) ---- */
function _mapModalidade(d) {
  var r = d.data();
  return { id: d.id, nome: r.nome, genero: r.genero, cor: _corValida(r.cor) ? r.cor : COR_PADRAO, categoria: r.categoria || 'manha' };
}
function _mapEquipe(d) {
  var r = d.data();
  return { id: d.id, nome: r.nome, turma: r.turma || '', brasao: brasaoValido(r.brasao) ? r.brasao : '', categoria: r.categoria || 'manha' };
}
function _mapJogo(docId, r) {
  return {
    id: 'jogo-' + docId,
    _dbId: docId,
    modalidadeId: r.modalidade_id || null,
    modalidade: r.modalidade || '',
    genero: r.genero || '',
    data: r.data || '',
    horario: r.horario || '',
    local: r.local || '',
    timeA: r.time_a || '',
    timeB: r.time_b || '',
    placarA: Math.max(0, Number(r.placar_a) || 0),
    placarB: Math.max(0, Number(r.placar_b) || 0),
    status: r.status || 'EM BREVE',
    categoria: r.categoria || 'manha',
    tempoDecorrido: Number(r.tempo_decorrido) || 0,
    timerState: r.timer_state || 'paused',
    timerStartedAt: r.timer_started_at || null,
    periodo: Number(r.periodo) || 1,
    pausa: r.pausa || '',
    setA: Math.max(0, Number(r.set_a) || 0),
    setB: Math.max(0, Number(r.set_b) || 0),
    parciais: Array.isArray(r.parciais) ? r.parciais.map(function (p) {
      return { a: Number(p && p.a) || 0, b: Number(p && p.b) || 0 };
    }) : [],
    regras: r.regras && typeof r.regras === 'object' ? r.regras : {},
    finalizadoEm: Number(r.finalizado_em) || null,
    eventos: []
  };
}
function _mapEvento(id, r) {
  var tipo = r.tipo || 'info';
  return {
    id: 'ev-' + id,
    _dbId: id,
    tipo: tipo,
    marco: r.marco || '',
    time: r.time || '',
    descricao: r.descricao || '',
    minuto: r.minuto || '',
    periodo: Number(r.periodo) || 0,
    valor: Number(r.valor) || (tipo === 'gol' || tipo === 'ponto' ? 1 : 0),
    timestamp: Number(r.timestamp) || 0
  };
}
function _mapValor(d) {
  var r = d.data();
  return {
    id: d.id,
    equipeNome: r.equipe_nome,
    pontos: Number(r.pontos) || 0,
    criterio: r.criterio || '',
    descricao: r.descricao || '',
    categoria: r.categoria || 'manha',
    criadoEm: Number(r.criado_em) || 0
  };
}
function _mapValoresConfig(r) {
  var saida = {};
  CATEGORIAS.forEach(function (cat) {
    var bloco = r && r[cat] && typeof r[cat] === 'object' ? r[cat] : {};
    var totais = {};
    if (bloco.liberado && bloco.totais && typeof bloco.totais === 'object') {
      Object.keys(bloco.totais).forEach(function (nome) { totais[nome] = Number(bloco.totais[nome]) || 0; });
    }
    /* Histórico público: só equipe, pontos, critério e data (a observação interna nunca é publicada) */
    var temHistorico = Array.isArray(bloco.historico);
    var historico = [];
    if (bloco.liberado && temHistorico) {
      historico = bloco.historico.map(function (h) {
        return { id: String(h.id || ''), equipeNome: String(h.equipe || ''), pontos: Number(h.pontos) || 0, criterio: String(h.criterio || ''), criadoEm: Number(h.em) || 0 };
      }).filter(function (h) { return h.equipeNome && h.pontos; })
        .sort(function (a, b) { return b.criadoEm - a.criadoEm; });
    }
    saida[cat] = { liberado: Boolean(bloco.liberado), totais: totais, liberadoEm: Number(bloco.liberado_em) || 0, historico: historico, temHistorico: temHistorico };
  });
  return saida;
}
function _mapPonto(d) {
  var r = d.data();
  return {
    id: d.id,
    equipeNome: r.equipe_nome,
    jogoId: r.jogo_id || '',
    pontos: r.pontos,
    descricao: r.descricao || '',
    categoria: r.categoria || 'manha'
  };
}

/* ---- Sync: dispara quando dados mudam (agrupado por quadro de animação) ---- */
var _syncAgendado = false;
function onSync(callback) {
  window.addEventListener('jes2026-data-changed', function () { callback(); });
}
function _notifySync() {
  if (_syncAgendado) return;
  _syncAgendado = true;
  /* Aba em segundo plano não recebe animation frames: um timer garante que a atualização (e o som
     dos lances) aconteça mesmo assim. Quem chegar primeiro dispara, uma única vez. */
  var feito = false;
  function disparar() {
    if (feito) return;
    feito = true;
    _syncAgendado = false;
    window.dispatchEvent(new Event('jes2026-data-changed'));
  }
  if (window.requestAnimationFrame && !document.hidden) window.requestAnimationFrame(disparar);
  setTimeout(disparar, document.hidden ? 16 : 100);
}

/* ---- Estado de sincronização (indicador "ao vivo / salvando / offline") ---- */
var _escritasPendentes = 0;
var _ultimoErro = null;      /* falha de ESCRITA (salvar) */
var _erroLeitura = null;     /* falha de LEITURA de um listener: { colecao, code } */

function getEstadoSync() {
  return {
    online: navigator.onLine !== false,
    pendentes: _escritasPendentes,
    carregado: _db._loaded,
    servidor: _db._servidor,
    erro: _ultimoErro,
    erroLeitura: _erroLeitura
  };
}
function _emitirSync() {
  window.dispatchEvent(new CustomEvent('jes2026-sync', { detail: getEstadoSync() }));
}
window.addEventListener('online', _emitirSync);
window.addEventListener('offline', _emitirSync);

/* Toda escrita passa por aqui: conta pendências e registra falhas.
   A interface não espera a promessa — o listener local já reflete a mudança. */
function _rastrear(promessa) {
  _escritasPendentes++;
  _ultimoErro = null;
  _emitirSync();
  return promessa.then(function (resultado) {
    _escritasPendentes = Math.max(0, _escritasPendentes - 1);
    _emitirSync();
    return resultado;
  }, function (err) {
    _escritasPendentes = Math.max(0, _escritasPendentes - 1);
    _ultimoErro = err;
    _emitirSync();
    console.error('Erro ao salvar no Firestore:', err);
    throw err;
  });
}

/* =====================================================
   SESSÃO — Firebase Auth
   O login (POST /api/login) devolve um custom token; o navegador entra com
   signInWithCustomToken e a sessão passa a ser a do Firebase Auth. O papel e a
   categoria vêm das claims do token (servem só para a interface: quem autoriza
   de verdade são as regras do Firestore e a API, lendo o doc do usuário).
   ===================================================== */
var PAPEIS = ['master', 'mesario'];
var CATEGORIAS_USUARIO = ['manha', 'tarde', 'fund', 'ambas'];

var _sessao = null;          /* { uid, id, email, nome, role, categoria } ou null */
var _authResolvido = false;
var _resolverAuth;
var authPronto = new Promise(function (ok) { _resolverAuth = ok; });

function _sessaoDoToken(user, resultado) {
  if (!user || !resultado) return null;
  var c = resultado.claims || {};
  /* Sem papel válido = sem acesso ao painel */
  if (PAPEIS.indexOf(c.role) === -1) return null;
  var email = String(c.email || user.email || '').toLowerCase();
  var categoria = CATEGORIAS_USUARIO.indexOf(c.categoria) !== -1 ? c.categoria : (c.role === 'master' ? 'ambas' : 'manha');
  return {
    uid: user.uid,
    id: user.uid,
    email: email,
    nome: String(c.nome || user.displayName || email.split('@')[0] || ''),
    role: c.role,
    categoria: categoria
  };
}

function _definirSessao(sessao) {
  var antes = _sessao;
  _sessao = sessao;
  if (!_authResolvido) {
    _authResolvido = true;
    _resolverAuth(sessao);
    return;
  }
  var mudou = !antes !== !sessao || (antes && sessao && (antes.uid !== sessao.uid || antes.role !== sessao.role || antes.categoria !== sessao.categoria));
  if (mudou) window.dispatchEvent(new Event('jes2026-sessao-mudou'));
}

function _iniciarAuth() {
  var fb = getFirebase();
  if (!fb || !fb.precisaAuth || !fb.carregarAuth) { _definirSessao(null); return; }
  fb.carregarAuth().then(function (fbAuth) {
    fbAuth.onAuthStateChanged(function (user) {
      if (!user) {
        fbAuth.gravarDicaPainel(false);
        _definirSessao(null);
        return;
      }
      user.getIdTokenResult().then(function (resultado) {
        var sessao = _sessaoDoToken(user, resultado);
        fbAuth.gravarDicaPainel(Boolean(sessao));
        _definirSessao(sessao);
      }, function (err) {
        console.warn('Sessão não confirmada:', err && err.code);
        _definirSessao(null);
      });
    }, function (err) {
      console.warn('Falha no Firebase Auth:', err && err.code);
      _definirSessao(null);
    });
  }).catch(function (err) {
    console.warn('Firebase Auth indisponível:', err);
    _definirSessao(null);
  });
}

/* Cópia da sessão atual (síncrona; null antes de authPronto ou sem login válido) */
function getSession() { return _sessao ? Object.assign({}, _sessao) : null; }

/* Relê as claims do token (ex.: depois de o administrador mudar o próprio cadastro) */
function atualizarSessao() {
  var fb = getFirebase();
  if (!fb || !fb.auth || !fb.auth.currentUser) return Promise.resolve(getSession());
  var user = fb.auth.currentUser;
  return user.getIdTokenResult(true).then(function (resultado) {
    _definirSessao(_sessaoDoToken(user, resultado));
    return getSession();
  });
}

/* Sair: encerra a sessão do Firebase Auth neste navegador */
function clearSession() {
  var fb = getFirebase();
  _sessao = null;
  if (fb && fb.gravarDicaPainel) fb.gravarDicaPainel(false);
  if (!fb || !fb.carregarAuth) return Promise.resolve();
  return fb.carregarAuth().then(function (fbAuth) { return fbAuth.signOut(); }).catch(function (err) {
    console.warn('Falha ao sair:', err && err.code);
  });
}

function getUsuarioAtual() { return getSession(); }
function isMaster() { return Boolean(_sessao && _sessao.role === 'master'); }

/* =====================================================
   API do backend (/api/*) — autenticada com o ID token do Firebase
   Erro = Error com .status, .codigo ('credenciais', 'email_em_uso', 'rede'...) e .mensagem
   ===================================================== */
function _erroApi(status, codigo, mensagem) {
  var err = new Error(mensagem || codigo || 'erro');
  err.status = status;
  err.codigo = codigo || 'erro';
  err.mensagem = mensagem || '';
  return err;
}

function chamarApi(metodo, caminho, corpo) {
  var fb = getFirebase();
  var obterToken = fb && fb.getIdToken ? fb.getIdToken(false) : Promise.resolve(null);
  return obterToken.then(function (token) {
    if (!token) throw _erroApi(401, 'sem_sessao', 'Sua sessão terminou. Entre de novo.');
    var init = { method: metodo, headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' };
    if (corpo !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(corpo);
    }
    return fetch(caminho, init).catch(function () {
      throw _erroApi(0, 'rede', 'Sem conexão com o servidor.');
    });
  }).then(function (resp) {
    if (resp.status === 204) return null;
    return resp.json().catch(function () { return null; }).then(function (dados) {
      if (!resp.ok) throw _erroApi(resp.status, dados && dados.erro, dados && dados.mensagem);
      return dados;
    });
  });
}

/* ---- Usuários do painel (só administrador; nunca lidos direto do Firestore) ---- */
var _usuarios = [];
var _usuariosEstado = 'nao_carregado';   /* 'nao_carregado' | 'carregando' | 'ok' | 'erro' */
var _usuariosPromessa = null;

function _mapUsuarioApi(u) {
  return {
    id: String(u.uid || ''),
    uid: String(u.uid || ''),
    email: String(u.email || '').toLowerCase(),
    nome: String(u.nome || ''),
    role: PAPEIS.indexOf(u.role) !== -1 ? u.role : '',
    categoria: CATEGORIAS_USUARIO.indexOf(u.categoria) !== -1 ? u.categoria : 'ambas',
    trocarSenha: Boolean(u.trocarSenha)
  };
}

function getUsuarios() { return _usuarios.slice(); }
function getEstadoUsuarios() { return _usuariosEstado; }

function carregarUsuarios() {
  if (!isMaster()) return Promise.resolve([]);
  if (_usuariosPromessa) return _usuariosPromessa;
  if (_usuariosEstado !== 'ok') _usuariosEstado = 'carregando';
  _usuariosPromessa = chamarApi('GET', '/api/usuarios').then(function (lista) {
    _usuarios = (Array.isArray(lista) ? lista : []).map(_mapUsuarioApi).filter(function (u) { return u.uid; });
    _usuariosEstado = 'ok';
    return getUsuarios();
  }, function (err) {
    _usuariosEstado = 'erro';
    throw err;
  }).finally(function () {
    _usuariosPromessa = null;
    _notifySync();
  });
  return _usuariosPromessa;
}

/* =====================================================
   MOTOR DE REGRAS ESPORTIVAS
   Cada modalidade cai em um perfil: gols, basquete (1/2/3),
   sets (vôlei, mesa) ou pontos genéricos
   ===================================================== */
var PERFIS = {
  gol: {
    tipo: 'gol', nome: 'Gols', periodos: 2, cronometro: true,
    pontuacoes: [{ valor: 1, rotulo: 'Gol', curto: '+1', titulo: 'GOOOL!' }]
  },
  basquete: {
    tipo: 'basquete', nome: 'Basquete — 1, 2 e 3 pontos', periodos: 2, cronometro: true,
    pontuacoes: [
      { valor: 1, rotulo: 'Lance livre', curto: '+1', titulo: 'LANCE LIVRE' },
      { valor: 2, rotulo: 'Cesta de 2', curto: '+2', titulo: 'CESTA!' },
      { valor: 3, rotulo: 'Cesta de 3', curto: '+3', titulo: 'CESTA DE 3!' }
    ]
  },
  volei: {
    tipo: 'sets', nome: 'Sets — vôlei', cronometro: false,
    setsParaVencer: 2, pontosSet: 15, pontosTiebreak: 15,
    pontuacoes: [{ valor: 1, rotulo: 'Ponto', curto: '+1', titulo: 'PONTO!' }]
  },
  mesa: {
    tipo: 'sets', nome: 'Sets — mesa', cronometro: false,
    setsParaVencer: 2, pontosSet: 11, pontosTiebreak: 11,
    pontuacoes: [{ valor: 1, rotulo: 'Ponto', curto: '+1', titulo: 'PONTO!' }]
  },
  pontos: {
    tipo: 'pontos', nome: 'Pontos', periodos: 1, cronometro: true,
    pontuacoes: [{ valor: 1, rotulo: 'Ponto', curto: '+1', titulo: 'PONTO!' }]
  }
};

/* Lances rápidos (sem pontuação) disponíveis na mesa de controle */
var LANCES = {
  cartao_amarelo: { rotulo: 'Cartão amarelo', curto: 'Amarelo' },
  cartao_vermelho: { rotulo: 'Cartão vermelho', curto: 'Vermelho' },
  exclusao: { rotulo: 'Exclusão de 2 minutos', curto: "2 min" },
  falta: { rotulo: 'Falta', curto: 'Falta' },
  /* Não aparece mais nos botões da mesa; fica só para exibir lances antigos já gravados */
  substituicao: { rotulo: 'Substituição', curto: 'Troca' }
};

function _normalizar(txt) {
  return String(txt || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function _perfilPorNome(n) {
  if (n.indexOf('basquet') !== -1 || n.indexOf('basket') !== -1) return 'basquete';
  if (n.indexOf('volei') !== -1 || n.indexOf('voley') !== -1) return 'volei';
  if (n.indexOf('ping') !== -1 || n.indexOf('tenis de mesa') !== -1 || n.indexOf('badminton') !== -1) return 'mesa';
  if (n.indexOf('futsal') !== -1 || n.indexOf('futebol') !== -1 || n.indexOf('society') !== -1 ||
      n.indexOf('handebol') !== -1 || n.indexOf('handball') !== -1 || n.indexOf('pebolim') !== -1) return 'gol';
  return 'pontos';
}

function _lancesDoPerfil(perfil, n) {
  if (perfil === 'basquete') return ['falta'];
  if (perfil === 'volei') return [];
  if (perfil === 'mesa' || perfil === 'pontos' || n.indexOf('pebolim') !== -1) return [];
  if (n.indexOf('handebol') !== -1 || n.indexOf('handball') !== -1) return ['cartao_amarelo', 'exclusao', 'cartao_vermelho'];
  return ['cartao_amarelo', 'cartao_vermelho'];
}

function getRegraModalidade(nome) {
  var n = _normalizar(nome);
  var perfil = _perfilPorNome(n);
  var regra = Object.assign({
    perfil: perfil,
    lances: _lancesDoPerfil(perfil, n),
    pedidoTempo: perfil !== 'mesa' && perfil !== 'pontos' && n.indexOf('pebolim') === -1
  }, PERFIS[perfil]);
  if (regra.tipo === 'sets') regra.maxSets = regra.setsParaVencer * 2 - 1;
  return regra;
}

function _inteiroEntre(valor, min, max, padrao) {
  var n = parseInt(valor, 10);
  if (isNaN(n)) return padrao;
  return Math.min(max, Math.max(min, n));
}

/* Regras efetivas de um jogo: padrões da modalidade + ajustes salvos no próprio jogo */
function getRegraJogo(jogo) {
  var base = getRegraModalidade(jogo && jogo.modalidade);
  var ajustes = (jogo && jogo.regras) || {};
  var regra = Object.assign({}, base);
  if (regra.tipo === 'sets') {
    regra.setsParaVencer = _inteiroEntre(ajustes.sets_para_vencer, 1, 5, base.setsParaVencer);
    regra.pontosSet = _inteiroEntre(ajustes.pontos_set, 5, 99, base.pontosSet);
    regra.pontosTiebreak = _inteiroEntre(ajustes.pontos_tiebreak, 5, 99, base.pontosTiebreak);
    regra.maxSets = regra.setsParaVencer * 2 - 1;
  } else {
    regra.periodos = _inteiroEntre(ajustes.periodos, 1, 8, base.periodos);
  }
  return regra;
}

function ehPontuacao(evento) {
  return Boolean(evento) && (evento.tipo === 'gol' || evento.tipo === 'ponto');
}

/* "do 1º Tempo" / "da Prorrogação" */
function _comArtigo(nomePeriodo) {
  var feminino = /^Prorroga|ª/.test(nomePeriodo);
  return (feminino ? 'da ' : 'do ') + nomePeriodo;
}

/* Nome do período: "2º Tempo", "3º Quarto", "1º Set", "Prorrogação" ('' em jogo de tempo único) */
function getNomePeriodo(jogo, numero) {
  var regra = getRegraJogo(jogo);
  var n = numero || (jogo && jogo.periodo) || 1;
  if (regra.tipo === 'sets') return n + 'º Set';
  if (n > regra.periodos) return n - regra.periodos === 1 ? 'Prorrogação' : (n - regra.periodos) + 'ª Prorrogação';
  if (regra.periodos === 1) return '';
  if (regra.periodos === 4) return n + 'º Quarto';
  return n + 'º Tempo';
}

/* Sigla curta para o lance a lance: "1ºT", "3ºQ", "2ºS", "PR" */
function getSiglaPeriodo(jogo, numero) {
  var regra = getRegraJogo(jogo);
  var n = numero || 1;
  if (regra.tipo === 'sets') return n + 'ºS';
  if (n > regra.periodos) return 'PR' + (n - regra.periodos > 1 ? String(n - regra.periodos) : '');
  if (regra.periodos === 1) return '';
  return n + (regra.periodos === 4 ? 'ºQ' : 'ºT');
}

/* Rótulo do estado pausado: "Intervalo", "Fim do 1º Quarto", "Fim do 2º Set"... */
function getRotuloPausa(jogo) {
  if (!jogo || jogo.status !== 'PAUSADO') return null;
  var regra = getRegraJogo(jogo);
  var n = jogo.periodo || 1;
  if (jogo.pausa === 'tempo_tecnico') {
    return { tipo: 'tempo', titulo: 'Tempo técnico', detalhe: getNomePeriodo(jogo, n) || 'Partida parada' };
  }
  if (jogo.pausa === 'fim_periodo') {
    if (regra.tipo === 'sets') {
      var numero = jogo.parciais.length;
      var ultimo = jogo.parciais[numero - 1];
      return { tipo: 'set', titulo: 'Fim do ' + numero + 'º Set', detalhe: ultimo ? 'Parcial ' + ultimo.a + ' × ' + ultimo.b : '' };
    }
    if (n > regra.periodos) return { tipo: 'periodo', titulo: 'Fim ' + _comArtigo(getNomePeriodo(jogo, n)), detalhe: 'Aguardando a mesa' };
    if (n === regra.periodos) return { tipo: 'periodo', titulo: 'Fim do tempo normal', detalhe: 'Aguardando a mesa' };
    if (regra.periodos === 4) {
      if (n === 2) return { tipo: 'intervalo', titulo: 'Intervalo', detalhe: 'Fim do 2º Quarto' };
      return { tipo: 'quarto', titulo: 'Fim do ' + n + 'º Quarto', detalhe: 'A seguir: ' + (n + 1) + 'º Quarto' };
    }
    if (regra.periodos === 2 && n === 1) return { tipo: 'intervalo', titulo: 'Intervalo', detalhe: 'Fim do 1º Tempo' };
    return { tipo: 'periodo', titulo: 'Fim ' + _comArtigo(getNomePeriodo(jogo, n)), detalhe: 'A seguir: ' + getNomePeriodo(jogo, n + 1) };
  }
  return { tipo: 'pausa', titulo: 'Jogo pausado', detalhe: 'Aguardando reinício' };
}

function _placarPorParciais(parciais) {
  var placar = { a: 0, b: 0 };
  parciais.forEach(function (p) {
    if (p.a > p.b) placar.a++;
    else if (p.b > p.a) placar.b++;
  });
  return placar;
}

function partidaDecidida(jogo) {
  var regra = getRegraJogo(jogo);
  if (regra.tipo !== 'sets') return false;
  return jogo.placarA >= regra.setsParaVencer || jogo.placarB >= regra.setsParaVencer;
}

/* Estado do set em andamento: alvo de pontos, set point, set concluído */
function getEstadoSet(jogo) {
  var regra = getRegraJogo(jogo);
  if (regra.tipo !== 'sets') return null;
  var numero = jogo.parciais.length + 1;
  var decisivo = regra.maxSets > 1 && numero === regra.maxSets;
  var alvo = decisivo ? regra.pontosTiebreak : regra.pontosSet;
  var a = jogo.setA;
  var b = jogo.setB;
  var vencedor = null;
  var setPoint = null;
  if ((a >= alvo || b >= alvo) && Math.abs(a - b) >= 2) vencedor = a > b ? 'A' : 'B';
  else if (a >= alvo - 1 && a > b) setPoint = 'A';
  else if (b >= alvo - 1 && b > a) setPoint = 'B';
  var matchPoint = Boolean(setPoint) && (setPoint === 'A' ? jogo.placarA : jogo.placarB) + 1 >= regra.setsParaVencer;
  return {
    numero: numero,
    decisivo: decisivo,
    alvo: alvo,
    vencedor: vencedor,
    setPoint: setPoint,
    matchPoint: matchPoint,
    decidido: partidaDecidida(jogo)
  };
}

function getVencedor(jogo) {
  if (!jogo || jogo.placarA === jogo.placarB) return null;
  return jogo.placarA > jogo.placarB ? 'A' : 'B';
}

/* Contagem por time: { A: { pontos: {1:n,2:n,3:n}, cartao_amarelo: n, ... }, B: {...} } */
function getResumoLances(jogo) {
  var resumo = { A: { pontos: { 1: 0, 2: 0, 3: 0 } }, B: { pontos: { 1: 0, 2: 0, 3: 0 } } };
  (jogo && jogo.eventos || []).forEach(function (ev) {
    var lado = resumo[ev.time];
    if (!lado) return;
    if (ehPontuacao(ev)) lado.pontos[ev.valor] = (lado.pontos[ev.valor] || 0) + 1;
    else lado[ev.tipo] = (lado[ev.tipo] || 0) + 1;
  });
  return resumo;
}

/* ---- Helpers de dados (síncronos, lêem do cache) ---- */
/* Todos filtrados pela categoria ativa, exceto quando indicado */
function _filterCat(items) {
  return items.filter(function (item) {
    var cat = item.categoria || 'manha';
    return cat === _categoriaAtual || cat === 'ambas';
  });
}

/* "Hoje" em horário de Brasília (nunca o relógio/fuso do aparelho) */
function hojeISO() {
  if (window.JESHora) return window.JESHora.hojeISO();
  var d = new Date(Date.now() - 10800000);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}

function getJogos() { return _filterCat(_db.jogos); }
function getEquipes() { return _filterCat(_db.equipes); }
function getModalidades() { return _filterCat(_db.modalidades); }
function getRegulamentos() { return _db.regulamentos; }

function getJogosAll() { return _db.jogos; }

function getJogoById(id) {
  return _db.jogos.find(function (j) { return j.id === id; }) || null;
}
/* Nomes de equipe e de modalidade se repetem entre competições: a categoria desempata */
function _mesmaCategoria(item, cat) {
  var c = item.categoria || 'manha';
  return c === cat || c === 'ambas';
}
function getEquipeByNome(nome, categoria) {
  var cat = categoria || _categoriaAtual;
  return _db.equipes.find(function (e) { return e.nome === nome && _mesmaCategoria(e, cat); }) || null;
}
function _modalidadePorNome(nome, genero, categoria) {
  return _db.modalidades.find(function (m) {
    return m.nome === nome && m.genero === genero && _mesmaCategoria(m, categoria || _categoriaAtual);
  }) || null;
}
function getModalidadeDoJogo(jogo) {
  if (!jogo) return null;
  if (jogo.modalidadeId) {
    var porId = _db.modalidades.find(function (m) { return m.id === jogo.modalidadeId; });
    if (porId) return porId;
  }
  return _modalidadePorNome(jogo.modalidade, jogo.genero, jogo.categoria || 'manha');
}

function getJogosHoje() {
  var hoje = hojeISO();
  return _filterCat(_db.jogos).filter(function (j) { return j.data === hoje; });
}

/* Jogos que terminaram há pouco (para a comemoração ficar visível na home) */
function getJogosRecemFinalizados(minutos) {
  var limite = _agora() - (minutos || 20) * 60000;
  return getJogosHoje().filter(function (j) {
    return j.status === 'FINALIZADO' && j.finalizadoEm && j.finalizadoEm >= limite;
  });
}

/* Partidas de outros dias que ficaram abertas (a mesa precisa encerrar) */
function getJogosAbertosAntigos() {
  var hoje = hojeISO();
  return _filterCat(_db.jogos).filter(function (j) {
    return (j.status === 'AO VIVO' || j.status === 'PAUSADO') && j.data !== hoje;
  });
}

/* Classificação: com modalidade, soma só os pontos ligados a jogos daquele esporte.
   Na classificação geral entram também os Valores Olímpicos, mas só depois que o
   administrador libera (antes disso o público não recebe esses números). */
function getClassificacao(modalidadeNome) {
  var equipes = _filterCat(_db.equipes);
  var pontosJogos = _filterCat(_db.pontosJogos);
  var geral = !modalidadeNome || modalidadeNome === 'all';
  if (!geral) {
    pontosJogos = pontosJogos.filter(function (p) {
      var jogo = p.jogoId ? getJogoById(p.jogoId) : null;
      return Boolean(jogo) && jogo.modalidade === modalidadeNome;
    });
  }
  var publicados = geral ? getValoresPublicados() : { liberado: false, totais: {} };
  var classificacao = equipes.map(function (eq) {
    var doJogos = pontosJogos.filter(function (p) { return p.equipeNome === eq.nome; })
      .reduce(function (sum, p) { return sum + (parseInt(p.pontos, 10) || 0); }, 0);
    var valores = publicados.liberado ? (Number(publicados.totais[eq.nome]) || 0) : 0;
    return { id: eq.id, unidade: eq.nome, pontosJogos: doJogos, valores: valores, pontos: doJogos + valores };
  });
  classificacao.sort(function (a, b) { return b.pontos - a.pontos || a.unidade.localeCompare(b.unidade); });
  classificacao.forEach(function (row, i) { row.posicao = i + 1; });
  return classificacao;
}

function getHistorico() {
  return _filterCat(_db.jogos).filter(function (jogo) { return jogo.status === 'FINALIZADO'; })
    .sort(function (a, b) { return (b.data + b.horario).localeCompare(a.data + a.horario); });
}

function getPontosPorEquipe(equipeNome) {
  return _filterCat(_db.pontosJogos).filter(function (p) { return p.equipeNome === equipeNome; });
}

/* ---- Temporizador ---- */
function getTempoJogo(jogo, agora) {
  var tempo = Number(jogo && jogo.tempoDecorrido) || 0;
  if (!jogo || jogo.timerState !== 'running' || !jogo.timerStartedAt) return tempo;
  /* Carimbo no futuro (relógios divergentes) conta 0; carimbo absurdamente antigo (jogo esquecido
     rodando) é limitado a 6 h para não exibir um cronômetro sem sentido. */
  var decorrido = Math.floor(((agora || _agora()) - jogo.timerStartedAt) / 1000);
  return tempo + Math.min(Math.max(0, decorrido), 6 * 3600);
}

function formatarTempoJogo(segundos) {
  var total = Math.max(0, Number(segundos) || 0);
  var minutos = Math.floor(total / 60);
  var segundosRestantes = total % 60;
  return String(minutos).padStart(2, '0') + ':' + String(segundosRestantes).padStart(2, '0');
}

function atualizarTempoJogo(jogo) {
  if (!jogo) return;
  jogo.tempoDecorrido = getTempoJogo(jogo);
  jogo.timerStartedAt = null;
}

function sincronizarTemporizadorComStatus(jogo, status) {
  if (!jogo) return;
  if (status === 'AO VIVO') {
    if (jogo.timerState !== 'running') {
      jogo.timerState = 'running';
      jogo.timerStartedAt = _agora();
    }
  } else if (status === 'FINALIZADO') {
    atualizarTempoJogo(jogo);
    jogo.timerState = 'stopped';
  } else if (jogo.timerState === 'running') {
    atualizarTempoJogo(jogo);
    jogo.timerState = 'paused';
  }
}

/* Campos de cronômetro que acompanham uma troca de status */
function _camposTimerParaStatus(jogo, status) {
  var copia = Object.assign({}, jogo);
  sincronizarTemporizadorComStatus(copia, status);
  return {
    tempo_decorrido: copia.tempoDecorrido,
    timer_state: copia.timerState,
    timer_started_at: copia.timerStartedAt || null
  };
}

/* Congela o cronômetro e mescla campos extras */
function _camposPausa(jogo, extra) {
  return Object.assign({
    tempo_decorrido: getTempoJogo(jogo),
    timer_state: 'paused',
    timer_started_at: null
  }, extra || {});
}

/* =====================================================
   OPERAÇÕES DA PARTIDA (mesa de controle)
   Placar usa increment() e lote atômico (writeBatch):
   dois mesários marcando ao mesmo tempo não perdem pontos
   ===================================================== */
function _jogo(id) { return getJogoById(id); }
function _refJogo(jogo) { return doc(getDb(), 'jogos', jogo._dbId); }
function _novoRefEvento() { return doc(collection(getDb(), 'eventos')); }
function _nomeTime(jogo, time) { return time === 'A' ? jogo.timeA : time === 'B' ? jogo.timeB : ''; }

function _dadosEvento(jogo, dados) {
  return {
    jogo_id: jogo._dbId,
    tipo: dados.tipo || 'info',
    marco: dados.marco || '',
    time: dados.time || '',
    descricao: dados.descricao || '',
    minuto: dados.minuto != null ? dados.minuto : formatarTempoJogo(getTempoJogo(jogo)),
    periodo: dados.periodo || jogo.periodo || 1,
    valor: dados.valor || 0,
    categoria: jogo.categoria || 'manha',
    timestamp: _agora()
  };
}

function _ultimoMarco(jogo, marco, periodo) {
  return jogo.eventos.slice().reverse().find(function (ev) {
    return ev.marco === marco && (periodo == null || ev.periodo === periodo);
  }) || null;
}

async function iniciarPartida(jogoId) {
  var jogo = _jogo(jogoId);
  if (!jogo || jogo.status === 'FINALIZADO') return false;
  var batch = writeBatch(getDb());
  batch.update(_refJogo(jogo), {
    status: 'AO VIVO', pausa: '', periodo: 1, tempo_decorrido: 0,
    timer_state: 'running', timer_started_at: _agora(), finalizado_em: null
  });
  batch.set(_novoRefEvento(), _dadosEvento(jogo, { tipo: 'inicio', marco: 'inicio', descricao: 'Início da partida', minuto: '00:00', periodo: 1 }));
  return _rastrear(batch.commit());
}

async function retomarPartida(jogoId) {
  var jogo = _jogo(jogoId);
  if (!jogo || jogo.status !== 'PAUSADO') return false;
  return _rastrear(updateDoc(_refJogo(jogo), {
    status: 'AO VIVO', pausa: '', timer_state: 'running', timer_started_at: _agora()
  }));
}

/* motivo: 'pausa' | 'tempo_tecnico' | 'fim_periodo' */
async function pausarPartida(jogoId, motivo, time) {
  motivo = motivo || 'pausa';
  if (motivo === 'fim_periodo') return encerrarPeriodo(jogoId);
  var jogo = _jogo(jogoId);
  if (!jogo || jogo.status !== 'AO VIVO') return false;
  var batch = writeBatch(getDb());
  batch.update(_refJogo(jogo), _camposPausa(jogo, { status: 'PAUSADO', pausa: motivo }));
  if (motivo === 'tempo_tecnico') {
    var nome = _nomeTime(jogo, time);
    batch.set(_novoRefEvento(), _dadosEvento(jogo, {
      tipo: 'tempo', marco: 'tempo_tecnico', time: time || '',
      descricao: 'Pedido de tempo' + (nome ? ' — ' + nome : '')
    }));
  }
  return _rastrear(batch.commit());
}

async function encerrarPeriodo(jogoId) {
  var jogo = _jogo(jogoId);
  if (!jogo) return false;
  if (getRegraJogo(jogo).tipo === 'sets') return encerrarSet(jogoId);
  var podeEncerrar = jogo.status === 'AO VIVO' || (jogo.status === 'PAUSADO' && jogo.pausa !== 'fim_periodo');
  if (!podeEncerrar) return false;
  var nomePeriodo = getNomePeriodo(jogo);
  var batch = writeBatch(getDb());
  batch.update(_refJogo(jogo), _camposPausa(jogo, { status: 'PAUSADO', pausa: 'fim_periodo' }));
  batch.set(_novoRefEvento(), _dadosEvento(jogo, {
    tipo: 'tempo', marco: 'fim_periodo',
    descricao: nomePeriodo ? 'Fim ' + _comArtigo(nomePeriodo) : 'Fim do tempo'
  }));
  return _rastrear(batch.commit());
}

/* Começa o próximo tempo/quarto/set (cronômetro do período recomeça do zero) */
async function iniciarProximoPeriodo(jogoId) {
  var jogo = _jogo(jogoId);
  if (!jogo || jogo.status === 'FINALIZADO') return false;
  var regra = getRegraJogo(jogo);
  var proximo = regra.tipo === 'sets' ? jogo.parciais.length + 1 : (jogo.periodo || 1) + 1;
  var campos = { status: 'AO VIVO', pausa: '', periodo: proximo, timer_state: 'running', timer_started_at: _agora() };
  if (regra.tipo !== 'sets') campos.tempo_decorrido = 0;
  var batch = writeBatch(getDb());
  batch.update(_refJogo(jogo), campos);
  batch.set(_novoRefEvento(), _dadosEvento(jogo, {
    tipo: 'tempo', marco: 'inicio_periodo', periodo: proximo,
    minuto: regra.tipo === 'sets' ? null : '00:00',
    descricao: 'Início ' + _comArtigo(getNomePeriodo(jogo, proximo))
  }));
  return _rastrear(batch.commit());
}

/* Corrige um "fim de período" marcado sem querer */
async function desfazerFimPeriodo(jogoId) {
  var jogo = _jogo(jogoId);
  if (!jogo || jogo.status !== 'PAUSADO' || jogo.pausa !== 'fim_periodo') return false;
  if (getRegraJogo(jogo).tipo === 'sets') return reabrirSet(jogoId);
  var batch = writeBatch(getDb());
  batch.update(_refJogo(jogo), { status: 'AO VIVO', pausa: '', timer_state: 'running', timer_started_at: _agora() });
  var marco = _ultimoMarco(jogo, 'fim_periodo', jogo.periodo);
  if (marco) batch.delete(doc(getDb(), 'eventos', marco._dbId));
  return _rastrear(batch.commit());
}

async function finalizarPartida(jogoId) {
  var jogo = _jogo(jogoId);
  if (!jogo || jogo.status === 'FINALIZADO') return false;
  var regra = getRegraJogo(jogo);
  var campos = _camposPausa(jogo, { status: 'FINALIZADO', pausa: '', timer_state: 'stopped', finalizado_em: _agora() });
  var placarA = jogo.placarA;
  var placarB = jogo.placarB;
  if (regra.tipo === 'sets' && (jogo.setA > 0 || jogo.setB > 0)) {
    /* Set em andamento com vencedor entra na súmula; empatado é descartado */
    if (jogo.setA !== jogo.setB) {
      var parciais = jogo.parciais.concat([{ a: jogo.setA, b: jogo.setB }]);
      var placar = _placarPorParciais(parciais);
      campos.parciais = parciais;
      campos.placar_a = placarA = placar.a;
      campos.placar_b = placarB = placar.b;
    }
    campos.set_a = 0;
    campos.set_b = 0;
  }
  var batch = writeBatch(getDb());
  batch.update(_refJogo(jogo), campos);
  batch.set(_novoRefEvento(), _dadosEvento(jogo, {
    tipo: 'fim', marco: 'fim',
    descricao: 'Fim de jogo: ' + jogo.timeA + ' ' + placarA + ' × ' + placarB + ' ' + jogo.timeB
  }));
  return _rastrear(batch.commit());
}

async function reabrirPartida(jogoId) {
  var jogo = _jogo(jogoId);
  if (!jogo || jogo.status !== 'FINALIZADO') return false;
  var batch = writeBatch(getDb());
  batch.update(_refJogo(jogo), { status: 'PAUSADO', pausa: 'pausa', timer_state: 'paused', timer_started_at: null, finalizado_em: null });
  var marco = _ultimoMarco(jogo, 'fim');
  if (marco) batch.delete(doc(getDb(), 'eventos', marco._dbId));
  return _rastrear(batch.commit());
}

/* Ponto/gol/cesta. Em sets, conta o ponto do set atual (sem poluir o lance a lance) */
async function registrarPonto(jogoId, time, valor) {
  var jogo = _jogo(jogoId);
  if (!jogo || (time !== 'A' && time !== 'B')) return false;
  if (jogo.status === 'EM BREVE' || jogo.status === 'FINALIZADO') return false;
  var regra = getRegraJogo(jogo);
  var upd = {};
  if (regra.tipo === 'sets') {
    if (jogo.status === 'PAUSADO' && jogo.pausa === 'fim_periodo') return false;
    upd[time === 'A' ? 'set_a' : 'set_b'] = increment(1);
    return _rastrear(updateDoc(_refJogo(jogo), upd));
  }
  var pontuacao = regra.pontuacoes.find(function (p) { return p.valor === Number(valor); }) || regra.pontuacoes[0];
  var batch = writeBatch(getDb());
  batch.set(_novoRefEvento(), _dadosEvento(jogo, {
    tipo: regra.tipo === 'gol' ? 'gol' : 'ponto',
    time: time,
    valor: pontuacao.valor,
    descricao: pontuacao.rotulo + ' — ' + _nomeTime(jogo, time)
  }));
  upd[time === 'A' ? 'placar_a' : 'placar_b'] = increment(pontuacao.valor);
  batch.update(_refJogo(jogo), upd);
  return _rastrear(batch.commit());
}

/* Desfaz o último ponto do time (remove o lance e devolve o valor dele) */
async function desfazerPonto(jogoId, time) {
  var jogo = _jogo(jogoId);
  if (!jogo || (time !== 'A' && time !== 'B')) return false;
  var regra = getRegraJogo(jogo);
  var upd = {};
  if (regra.tipo === 'sets') {
    if ((time === 'A' ? jogo.setA : jogo.setB) <= 0) return false;
    upd[time === 'A' ? 'set_a' : 'set_b'] = increment(-1);
    return _rastrear(updateDoc(_refJogo(jogo), upd));
  }
  var placar = time === 'A' ? jogo.placarA : jogo.placarB;
  if (placar <= 0) return false;
  var ultimo = jogo.eventos.slice().reverse().find(function (ev) { return ehPontuacao(ev) && ev.time === time; });
  var batch = writeBatch(getDb());
  if (ultimo) batch.delete(doc(getDb(), 'eventos', ultimo._dbId));
  upd[time === 'A' ? 'placar_a' : 'placar_b'] = increment(-Math.min(ultimo ? ultimo.valor : 1, placar));
  batch.update(_refJogo(jogo), upd);
  return _rastrear(batch.commit());
}

/* Lance sem pontuação: cartões, faltas, anotações */
async function registrarLance(jogoId, tipo, time, descricao) {
  var jogo = _jogo(jogoId);
  if (!jogo) return false;
  var info = LANCES[tipo];
  var nome = _nomeTime(jogo, time);
  var texto = descricao || ((info ? info.rotulo : 'Lance') + (nome ? ' — ' + nome : ''));
  return _rastrear(addDoc(collection(getDb(), 'eventos'), _dadosEvento(jogo, { tipo: tipo || 'info', time: time || '', descricao: texto })));
}

/* Fecha o set atual: grava a parcial e recalcula o placar de sets */
async function encerrarSet(jogoId) {
  var jogo = _jogo(jogoId);
  if (!jogo || jogo.status === 'FINALIZADO' || jogo.status === 'EM BREVE') return false;
  if (getRegraJogo(jogo).tipo !== 'sets') return false;
  var a = jogo.setA;
  var b = jogo.setB;
  if (a === b) return false;
  var vencedor = a > b ? 'A' : 'B';
  var parciais = jogo.parciais.concat([{ a: a, b: b }]);
  var placar = _placarPorParciais(parciais);
  var batch = writeBatch(getDb());
  batch.update(_refJogo(jogo), _camposPausa(jogo, {
    parciais: parciais, placar_a: placar.a, placar_b: placar.b,
    set_a: 0, set_b: 0, periodo: parciais.length, status: 'PAUSADO', pausa: 'fim_periodo'
  }));
  batch.set(_novoRefEvento(), _dadosEvento(jogo, {
    tipo: 'set', marco: 'fim_set', time: vencedor, periodo: parciais.length,
    descricao: parciais.length + 'º set: ' + a + ' × ' + b + ' — ' + _nomeTime(jogo, vencedor)
  }));
  return _rastrear(batch.commit());
}

/* Desfaz o último set encerrado: devolve a parcial para o placar do set */
async function reabrirSet(jogoId) {
  var jogo = _jogo(jogoId);
  if (!jogo || jogo.parciais.length === 0 || jogo.status === 'FINALIZADO') return false;
  var ultimo = jogo.parciais[jogo.parciais.length - 1];
  var parciais = jogo.parciais.slice(0, -1);
  var placar = _placarPorParciais(parciais);
  var batch = writeBatch(getDb());
  batch.update(_refJogo(jogo), {
    parciais: parciais, placar_a: placar.a, placar_b: placar.b,
    set_a: ultimo.a, set_b: ultimo.b, periodo: parciais.length + 1,
    status: 'AO VIVO', pausa: '', timer_state: 'running', timer_started_at: _agora()
  });
  var marco = _ultimoMarco(jogo, 'fim_set');
  if (marco) batch.delete(doc(getDb(), 'eventos', marco._dbId));
  return _rastrear(batch.commit());
}

/* Volta a partida ao estado inicial (apaga lances, placar, sets e cronômetro) */
async function zerarPartida(jogoId) {
  var jogo = _jogo(jogoId);
  if (!jogo) return false;
  var db = getDb();
  var refs = jogo.eventos.map(function (ev) { return doc(db, 'eventos', ev._dbId); });
  var lotes = [];
  for (var i = 0; i < refs.length; i += 450) lotes.push(refs.slice(i, i + 450));
  if (lotes.length === 0) lotes.push([]);
  return _rastrear(Promise.all(lotes.map(function (lote, indice) {
    var batch = writeBatch(db);
    lote.forEach(function (ref) { batch.delete(ref); });
    if (indice === lotes.length - 1) {
      batch.update(_refJogo(jogo), {
        placar_a: 0, placar_b: 0, set_a: 0, set_b: 0, parciais: [], periodo: 1, pausa: '',
        status: 'EM BREVE', tempo_decorrido: 0, timer_state: 'paused', timer_started_at: null, finalizado_em: null
      });
    }
    return batch.commit();
  })));
}

async function removerEvento(jogoId, eventoId) {
  var jogo = _jogo(jogoId);
  if (!jogo) return false;
  var evento = jogo.eventos.find(function (ev) { return ev.id === eventoId; });
  if (!evento) return false;
  var db = getDb();
  var placar = evento.time === 'A' ? jogo.placarA : evento.time === 'B' ? jogo.placarB : 0;
  if (ehPontuacao(evento) && placar > 0) {
    var batch = writeBatch(db);
    var upd = {};
    batch.delete(doc(db, 'eventos', evento._dbId));
    upd[evento.time === 'A' ? 'placar_a' : 'placar_b'] = increment(-Math.min(evento.valor || 1, placar));
    batch.update(_refJogo(jogo), upd);
    return _rastrear(batch.commit());
  }
  return _rastrear(deleteDoc(doc(db, 'eventos', evento._dbId)));
}

/* ---- CRUD Modalidades ---- */
async function criarModalidade(dados) {
  var row = { nome: dados.nome.trim(), genero: dados.genero, cor: _corValida(dados.cor) ? dados.cor : COR_PADRAO, categoria: dados.categoria || _categoriaAtual };
  return _rastrear(addDoc(collection(getDb(), 'modalidades'), row));
}

/* Renomear a modalidade também atualiza os jogos já cadastrados com ela */
async function atualizarModalidade(id, dados) {
  var db = getDb();
  var row = { nome: dados.nome.trim(), genero: dados.genero, cor: _corValida(dados.cor) ? dados.cor : COR_PADRAO };
  var operacoes = [function (b) { b.update(doc(db, 'modalidades', id), row); }];
  _db.jogos.forEach(function (jogo) {
    if (jogo.modalidadeId === id && (jogo.modalidade !== row.nome || jogo.genero !== row.genero)) {
      operacoes.push(function (b) { b.update(_refJogo(jogo), { modalidade: row.nome, genero: row.genero }); });
    }
  });
  return _rastrear(_gravarEmLotes(db, operacoes));
}

function modalidadeEmUso(id) {
  var mod = _db.modalidades.find(function (m) { return m.id === id; });
  return _db.jogos.some(function (jogo) {
    return jogo.modalidadeId === id || (mod && jogo.modalidade === mod.nome && jogo.genero === mod.genero && jogo.categoria === mod.categoria);
  });
}

async function apagarModalidade(id) {
  if (modalidadeEmUso(id)) return false;
  await _rastrear(deleteDoc(doc(getDb(), 'modalidades', id)));
  return true;
}

/* Um lote do Firestore aceita até 500 operações: divide em lotes de 450.
   Cada operação é uma função que recebe o lote (batch) e grava nele. */
var LOTE_MAX = 450;
function _gravarEmLotes(db, operacoes) {
  var lotes = [];
  for (var i = 0; i < operacoes.length; i += LOTE_MAX) lotes.push(operacoes.slice(i, i + LOTE_MAX));
  if (lotes.length === 0) return Promise.resolve();
  return Promise.all(lotes.map(function (lote) {
    var batch = writeBatch(db);
    lote.forEach(function (op) { op(batch); });
    return batch.commit();
  }));
}

/* ---- CRUD Equipes ---- */
async function criarEquipe(nome, turma, brasao, categoria) {
  var row = { nome: nome.trim(), turma: (turma || '').trim(), brasao: brasaoValido(brasao) ? brasao : '', categoria: categoria || _categoriaAtual };
  return _rastrear(addDoc(collection(getDb(), 'equipes'), row));
}

/* Jogos e pontos guardam o nome da equipe: um novo nome é propagado para eles */
async function atualizarEquipe(id, dados) {
  var db = getDb();
  var equipe = _db.equipes.find(function (e) { return e.id === id; });
  var row = {};
  if (dados.nome !== undefined) row.nome = dados.nome.trim();
  if (dados.turma !== undefined) row.turma = dados.turma.trim();
  if (dados.brasao !== undefined) row.brasao = brasaoValido(dados.brasao) ? dados.brasao : '';
  if (dados.categoria !== undefined) row.categoria = dados.categoria;
  var operacoes = [function (b) { b.update(doc(db, 'equipes', id), row); }];
  if (equipe && row.nome && row.nome !== equipe.nome) {
    var antigo = equipe.nome;
    _db.jogos.forEach(function (jogo) {
      if (jogo.categoria !== equipe.categoria) return;
      var upd = {};
      if (jogo.timeA === antigo) upd.time_a = row.nome;
      if (jogo.timeB === antigo) upd.time_b = row.nome;
      if (Object.keys(upd).length) operacoes.push(function (b) { b.update(_refJogo(jogo), upd); });
    });
    _db.pontosJogos.forEach(function (p) {
      if (p.equipeNome === antigo && p.categoria === equipe.categoria) operacoes.push(function (b) { b.update(doc(db, 'pontos_jogos', p.id), { equipe_nome: row.nome }); });
    });
    _db.valoresOlimpicos.forEach(function (v) {
      if (v.equipeNome === antigo && v.categoria === equipe.categoria) operacoes.push(function (b) { b.update(doc(db, 'valores_olimpicos', v.id), { equipe_nome: row.nome }); });
    });
    var publicado = getValoresPublicados(equipe.categoria);
    if (publicado.liberado) {
      var totais = Object.assign({}, publicado.totais);
      if (Object.prototype.hasOwnProperty.call(totais, antigo)) { totais[row.nome] = totais[antigo]; delete totais[antigo]; }
      var bloco = _blocoValores(true, totais, publicado.liberadoEm, _historicoValores(equipe.categoria, { renomear: { antigo: antigo, novo: row.nome } }));
      operacoes.push(function (b) { _gravarBlocoValores(b, equipe.categoria, bloco); });
    }
  }
  return _rastrear(_gravarEmLotes(db, operacoes));
}

/* O que ainda aponta para a equipe (para avisar antes de apagar) */
function getVinculosEquipe(id) {
  var equipe = _db.equipes.find(function (e) { return e.id === id; });
  if (!equipe) return { pontos: 0, valores: 0 };
  return {
    pontos: _db.pontosJogos.filter(function (p) { return p.equipeNome === equipe.nome && p.categoria === equipe.categoria; }).length,
    valores: _db.valoresOlimpicos.filter(function (v) { return v.equipeNome === equipe.nome && v.categoria === equipe.categoria; }).length
  };
}

/* Apaga a equipe e o que só existe por causa dela: pontos de classificação e Valores Olímpicos.
   Jogos continuam na agenda com o nome (fazem parte da súmula). */
async function apagarEquipe(id) {
  var db = getDb();
  var equipe = _db.equipes.find(function (e) { return e.id === id; });
  var operacoes = [];
  if (equipe) {
    var removidos = {};
    _db.pontosJogos.forEach(function (p) {
      if (p.equipeNome === equipe.nome && p.categoria === equipe.categoria) operacoes.push(function (b) { b.delete(doc(db, 'pontos_jogos', p.id)); });
    });
    _db.valoresOlimpicos.forEach(function (v) {
      if (v.equipeNome !== equipe.nome || v.categoria !== equipe.categoria) return;
      removidos[v.id] = true;
      operacoes.push(function (b) { b.delete(doc(db, 'valores_olimpicos', v.id)); });
    });
    var publicado = getValoresPublicados(equipe.categoria);
    if (publicado.liberado) {
      var totais = Object.assign({}, publicado.totais);
      delete totais[equipe.nome];
      var historico = _historicoValores(equipe.categoria).filter(function (h) { return !removidos[h.id] && h.equipe !== equipe.nome; });
      var bloco = _blocoValores(true, totais, publicado.liberadoEm, historico);
      operacoes.push(function (b) { _gravarBlocoValores(b, equipe.categoria, bloco); });
    }
  }
  operacoes.push(function (b) { b.delete(doc(db, 'equipes', id)); });
  return _rastrear(_gravarEmLotes(db, operacoes));
}

/* ---- CRUD Jogos ---- */
function _validarParciais(parciais) {
  if (!Array.isArray(parciais)) return null;
  return parciais.map(function (p) { return { a: Math.max(0, parseInt(p.a, 10) || 0), b: Math.max(0, parseInt(p.b, 10) || 0) }; });
}

async function criarJogo(dados) {
  var categoria = dados.categoria || _categoriaAtual;
  var mod = _modalidadePorNome(dados.modalidade, dados.genero, categoria);
  var status = dados.status || 'EM BREVE';
  var row = {
    modalidade_id: mod ? mod.id : null,
    modalidade: dados.modalidade,
    genero: dados.genero,
    data: dados.data,
    horario: dados.horario,
    local: dados.local || '',
    time_a: dados.timeA,
    time_b: dados.timeB,
    placar_a: Math.max(0, parseInt(dados.placarA, 10) || 0),
    placar_b: Math.max(0, parseInt(dados.placarB, 10) || 0),
    status: status,
    categoria: categoria,
    tempo_decorrido: 0,
    timer_state: status === 'AO VIVO' ? 'running' : status === 'FINALIZADO' ? 'stopped' : 'paused',
    timer_started_at: status === 'AO VIVO' ? _agora() : null,
    periodo: 1,
    pausa: '',
    set_a: 0,
    set_b: 0,
    parciais: [],
    regras: dados.regras || {},
    finalizado_em: status === 'FINALIZADO' ? _agora() : null
  };
  var parciais = _validarParciais(dados.parciais);
  if (parciais && parciais.length) {
    var placar = _placarPorParciais(parciais);
    row.parciais = parciais;
    row.placar_a = placar.a;
    row.placar_b = placar.b;
  }
  return _rastrear(addDoc(collection(getDb(), 'jogos'), row));
}

async function atualizarJogo(id, dados) {
  var jogo = _jogo(id);
  if (!jogo) return false;
  var status = dados.status || jogo.status;
  var mod = _modalidadePorNome(dados.modalidade, dados.genero, jogo.categoria || 'manha');
  var row = Object.assign({
    modalidade: dados.modalidade,
    genero: dados.genero,
    modalidade_id: mod ? mod.id : (dados.modalidadeId || jogo.modalidadeId || null),
    data: dados.data,
    horario: dados.horario,
    local: dados.local || '',
    time_a: dados.timeA,
    time_b: dados.timeB,
    placar_a: Math.max(0, parseInt(dados.placarA, 10) || 0),
    placar_b: Math.max(0, parseInt(dados.placarB, 10) || 0),
    status: status
  }, _camposTimerParaStatus(jogo, status));
  if (dados.regras) row.regras = dados.regras;
  var parciais = _validarParciais(dados.parciais);
  if (parciais) {
    var placar = _placarPorParciais(parciais);
    row.parciais = parciais;
    if (parciais.length) {
      row.placar_a = placar.a;
      row.placar_b = placar.b;
    }
  }
  if (status === 'FINALIZADO' && jogo.status !== 'FINALIZADO') row.finalizado_em = _agora();
  if (status !== 'FINALIZADO') row.finalizado_em = null;
  if (status !== 'PAUSADO') row.pausa = '';
  return _rastrear(updateDoc(_refJogo(jogo), row));
}

/* Apaga o jogo e TODOS os lances dele (em lotes; o jogo sai no último) */
async function apagarJogo(id) {
  var jogo = _jogo(id);
  if (!jogo) return false;
  var db = getDb();
  var operacoes = jogo.eventos.map(function (ev) {
    return function (b) { b.delete(doc(db, 'eventos', ev._dbId)); };
  });
  operacoes.push(function (b) { b.delete(_refJogo(jogo)); });
  return _rastrear(_gravarEmLotes(db, operacoes));
}

/* ---- CRUD Usuários (pela API: senha nunca passa pelo Firestore) ---- */
function _dadosUsuarioApi(dados, parcial) {
  var corpo = {};
  if (dados.email) corpo.email = String(dados.email).trim().toLowerCase();
  if (dados.nome) corpo.nome = String(dados.nome).trim();
  if (dados.role) corpo.role = dados.role;
  if (dados.categoria) corpo.categoria = dados.categoria;
  if (dados.senha) corpo.senha = dados.senha;
  if (!parcial && !corpo.nome && corpo.email) corpo.nome = corpo.email.split('@')[0];
  return corpo;
}

async function criarUsuario(dados) {
  var resp = await chamarApi('POST', '/api/usuarios', _dadosUsuarioApi(dados, false));
  carregarUsuarios().catch(function () { /* a lista mostra o erro */ });
  return resp;
}

async function atualizarUsuario(id, dados) {
  await chamarApi('PATCH', '/api/usuarios?uid=' + encodeURIComponent(id), _dadosUsuarioApi(dados, true));
  carregarUsuarios().catch(function () { /* a lista mostra o erro */ });
  return true;
}

async function apagarUsuario(id) {
  await chamarApi('DELETE', '/api/usuarios?uid=' + encodeURIComponent(id));
  carregarUsuarios().catch(function () { /* a lista mostra o erro */ });
  return true;
}

/* ---- Pontos (classificação) ---- */
async function adicionarPonto(equipeNome, jogoId, pontos, descricao) {
  var row = {
    equipe_nome: equipeNome,
    jogo_id: jogoId || '',
    pontos: Math.max(0, parseInt(pontos, 10) || 0),
    descricao: descricao || '',
    categoria: _categoriaAtual
  };
  return _rastrear(addDoc(collection(getDb(), 'pontos_jogos'), row));
}

async function removerPonto(pontoId) {
  return _rastrear(deleteDoc(doc(getDb(), 'pontos_jogos', String(pontoId))));
}

/* ---- Valores Olímpicos ----
   Pontos de conduta (trabalho em equipe, respeito...) que independem do placar. Podem ser
   positivos (bônus) ou negativos (penalidade). Ficam escondidos até o administrador liberar:
   os lançamentos vivem numa coleção que as páginas públicas nem baixam, e só os TOTAIS são
   publicados (em config/valores_olimpicos) quando ele libera o turno. */
function getValoresPublicados(cat) {
  var c = _db.valoresConfig[cat || _categoriaAtual];
  return c && c.liberado ? c : { liberado: false, totais: {}, liberadoEm: 0, historico: [], temHistorico: false };
}
function valoresLiberados(cat) { return getValoresPublicados(cat).liberado; }

/* Visão do painel (administrador): lançamentos reais, mesmo antes de liberar */
function getValoresPorEquipe(equipeNome) {
  return _db.valoresOlimpicos.filter(function (v) {
    return v.equipeNome === equipeNome && v.categoria === _categoriaAtual;
  }).sort(function (a, b) { return b.criadoEm - a.criadoEm; });
}
function getTotalValoresEquipe(equipeNome) {
  return getValoresPorEquipe(equipeNome).reduce(function (soma, v) { return soma + v.pontos; }, 0);
}

function _refConfigValores() { return doc(getDb(), 'config', 'valores_olimpicos'); }

/* Soma por equipe do turno; ajuste simula um lançamento a mais ou a menos antes de gravar */
function _totaisValores(cat, ajuste) {
  var totais = {};
  _db.equipes.forEach(function (e) { if (e.categoria === cat) totais[e.nome] = 0; });
  _db.valoresOlimpicos.forEach(function (v) {
    if (v.categoria !== cat || (ajuste && ajuste.removerId === v.id)) return;
    totais[v.equipeNome] = (totais[v.equipeNome] || 0) + v.pontos;
  });
  if (ajuste && ajuste.adicionar) {
    totais[ajuste.adicionar.equipeNome] = (totais[ajuste.adicionar.equipeNome] || 0) + ajuste.adicionar.pontos;
  }
  return totais;
}

/* Histórico que vai para o público (por critério e data; sem a observação interna) */
function _historicoValores(cat, ajuste) {
  ajuste = ajuste || {};
  var lista = [];
  _db.valoresOlimpicos.forEach(function (v) {
    if (v.categoria !== cat || ajuste.removerId === v.id) return;
    var nome = ajuste.renomear && v.equipeNome === ajuste.renomear.antigo ? ajuste.renomear.novo : v.equipeNome;
    lista.push({ id: v.id, equipe: nome, pontos: v.pontos, criterio: v.criterio || '', em: v.criadoEm || 0 });
  });
  if (ajuste.adicionar) lista.push(ajuste.adicionar);
  return lista.sort(function (a, b) { return b.em - a.em; });
}

function _blocoValores(liberado, totais, liberadoEm, historico) {
  return {
    liberado: liberado,
    totais: liberado ? totais : {},
    historico: liberado ? (historico || []) : [],
    liberado_em: liberado ? (liberadoEm || _agora()) : 0
  };
}
function _gravarBlocoValores(escritor, cat, bloco) {
  var dados = {};
  dados[cat] = bloco;
  /* mergeFields troca o bloco do turno inteiro (sem sobrar total de equipe apagada) e preserva o outro turno */
  var opcoes = { mergeFields: [cat] };
  if (typeof escritor.commit === 'function') return escritor.set(_refConfigValores(), dados, opcoes);
  return setDoc(_refConfigValores(), dados, opcoes);
}

async function adicionarValor(equipeNome, pontos, criterio, descricao) {
  var valorPontos = parseInt(pontos, 10) || 0;
  if (!equipeNome || !valorPontos) return false;
  var cat = _categoriaAtual;
  var db = getDb();
  var batch = writeBatch(db);
  var ref = doc(collection(db, 'valores_olimpicos'));
  var criterioTxt = String(criterio || '').trim();
  var quando = _agora();
  batch.set(ref, {
    equipe_nome: equipeNome,
    pontos: valorPontos,
    criterio: criterioTxt,
    descricao: String(descricao || '').trim(),
    categoria: cat,
    criado_em: quando
  });
  /* Já liberado: totais e histórico públicos acompanham o lançamento na mesma gravação */
  var publicado = getValoresPublicados(cat);
  if (publicado.liberado) {
    var novo = { id: ref.id, equipe: equipeNome, pontos: valorPontos, criterio: criterioTxt, em: quando };
    _gravarBlocoValores(batch, cat, _blocoValores(true, _totaisValores(cat, { adicionar: { equipeNome: equipeNome, pontos: valorPontos } }), publicado.liberadoEm, _historicoValores(cat, { adicionar: novo })));
  }
  return _rastrear(batch.commit());
}

async function removerValor(valorId) {
  var valor = _db.valoresOlimpicos.find(function (v) { return v.id === valorId; });
  if (!valor) return false;
  var db = getDb();
  var batch = writeBatch(db);
  batch.delete(doc(db, 'valores_olimpicos', valorId));
  var publicado = getValoresPublicados(valor.categoria);
  if (publicado.liberado) {
    _gravarBlocoValores(batch, valor.categoria, _blocoValores(true, _totaisValores(valor.categoria, { removerId: valorId }), publicado.liberadoEm, _historicoValores(valor.categoria, { removerId: valorId })));
  }
  return _rastrear(batch.commit());
}

/* Libera (ou volta a esconder) os Valores Olímpicos do turno ativo */
async function liberarValores() {
  var cat = _categoriaAtual;
  return _rastrear(_gravarBlocoValores(getDb(), cat, _blocoValores(true, _totaisValores(cat), 0, _historicoValores(cat))));
}
async function ocultarValores() {
  return _rastrear(_gravarBlocoValores(getDb(), _categoriaAtual, _blocoValores(false, {})));
}

/* ---- Expor funções globalmente (app.js é module, outros scripts não são) ---- */
Object.assign(window, {
  TURNOS: TURNOS,
  LANCES: LANCES,
  onReady: onReady,
  onSync: onSync,
  getEstadoSync: getEstadoSync,
  getSession: getSession,
  clearSession: clearSession,
  atualizarSessao: atualizarSessao,
  authPronto: authPronto,
  chamarApi: chamarApi,
  getUsuarios: getUsuarios,
  getEstadoUsuarios: getEstadoUsuarios,
  carregarUsuarios: carregarUsuarios,
  brasaoValido: brasaoValido,
  getVinculosEquipe: getVinculosEquipe,
  getUsuarioAtual: getUsuarioAtual,
  isMaster: isMaster,
  hojeISO: hojeISO,
  getJogos: getJogos,
  getEquipes: getEquipes,
  getModalidades: getModalidades,
  getRegulamentos: getRegulamentos,
  getJogoById: getJogoById,
  getEquipeByNome: getEquipeByNome,
  getModalidadeDoJogo: getModalidadeDoJogo,
  getJogosHoje: getJogosHoje,
  getJogosRecemFinalizados: getJogosRecemFinalizados,
  getJogosAbertosAntigos: getJogosAbertosAntigos,
  getClassificacao: getClassificacao,
  getHistorico: getHistorico,
  getPontosPorEquipe: getPontosPorEquipe,
  getJogosAll: getJogosAll,
  getCategoria: getCategoria,
  setCategoria: setCategoria,
  getTurno: getTurno,
  getRegraModalidade: getRegraModalidade,
  getRegraJogo: getRegraJogo,
  getNomePeriodo: getNomePeriodo,
  getSiglaPeriodo: getSiglaPeriodo,
  getRotuloPausa: getRotuloPausa,
  getEstadoSet: getEstadoSet,
  partidaDecidida: partidaDecidida,
  getVencedor: getVencedor,
  getResumoLances: getResumoLances,
  ehPontuacao: ehPontuacao,
  getTempoJogo: getTempoJogo,
  formatarTempoJogo: formatarTempoJogo,
  atualizarTempoJogo: atualizarTempoJogo,
  sincronizarTemporizadorComStatus: sincronizarTemporizadorComStatus,
  iniciarPartida: iniciarPartida,
  retomarPartida: retomarPartida,
  pausarPartida: pausarPartida,
  encerrarPeriodo: encerrarPeriodo,
  iniciarProximoPeriodo: iniciarProximoPeriodo,
  desfazerFimPeriodo: desfazerFimPeriodo,
  finalizarPartida: finalizarPartida,
  reabrirPartida: reabrirPartida,
  registrarPonto: registrarPonto,
  desfazerPonto: desfazerPonto,
  registrarLance: registrarLance,
  encerrarSet: encerrarSet,
  reabrirSet: reabrirSet,
  zerarPartida: zerarPartida,
  criarModalidade: criarModalidade,
  atualizarModalidade: atualizarModalidade,
  apagarModalidade: apagarModalidade,
  modalidadeEmUso: modalidadeEmUso,
  criarEquipe: criarEquipe,
  atualizarEquipe: atualizarEquipe,
  apagarEquipe: apagarEquipe,
  criarJogo: criarJogo,
  atualizarJogo: atualizarJogo,
  apagarJogo: apagarJogo,
  removerEvento: removerEvento,
  criarUsuario: criarUsuario,
  atualizarUsuario: atualizarUsuario,
  apagarUsuario: apagarUsuario,
  adicionarPonto: adicionarPonto,
  removerPonto: removerPonto,
  getValoresPublicados: getValoresPublicados,
  valoresLiberados: valoresLiberados,
  getValoresPorEquipe: getValoresPorEquipe,
  getTotalValoresEquipe: getTotalValoresEquipe,
  adicionarValor: adicionarValor,
  removerValor: removerValor,
  liberarValores: liberarValores,
  ocultarValores: ocultarValores
});

/* Iniciada quando o firebase-setup carrega — mas como ambos são modules,
   o evento pode disparar antes deste script registrar o listener.
   Por isso checamos se o Firebase já está pronto.
   (Fica no fim do módulo: tudo acima já está definido quando os listeners sobem)
   Páginas públicas escutam os dados na hora (leitura pública, sem esperar o login);
   o painel espera a sessão do Firebase Auth para saber o papel antes de escutar. */
function _iniciar() {
  _iniciarAuth();
  if (_ehPainel()) authPronto.then(_iniciarListeners);
  else _iniciarListeners();
}
if (window.__firebase) {
  _iniciar();
} else {
  window.addEventListener('firebase-ready', _iniciar, { once: true });
}
