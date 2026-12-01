/* =====================================================
   JES 2026 — firebase-setup.js
   Inicializa o Firebase (Firestore + Auth) via CDN modular
   Cache persistente: recarregamentos abrem instantaneamente
   e o mesário continua operando se a rede oscilar

   Auth: o painel e o login sempre carregam o SDK de autenticação
   (<html data-auth="sempre">). As páginas públicas só o carregam se
   este navegador já entrou no painel (dica em localStorage), para
   mostrar a barra "conectado como organizador" sem pesar para o público.
   A dica não dá acesso a nada: o papel vem do token do Firebase Auth.
   ===================================================== */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const firebaseConfig = {
  apiKey: "AIzaSyBny-GK_-KIdB8s-olEFUIjVYuU3joHB-U",
  authDomain: "jes-2026-906cf.firebaseapp.com",
  projectId: "jes-2026-906cf",
  storageBucket: "jes-2026-906cf.firebasestorage.app",
  messagingSenderId: "686701500681",
  appId: "1:686701500681:web:9734146c32e0ada1a09bd8",
  measurementId: "G-J2KVLYX4E2"
};

const AUTH_URL = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
const DICA_PAINEL = 'jes2026_painel';

const app = initializeApp(firebaseConfig);

let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
} catch (err) {
  /* Navegadores sem IndexedDB (ex.: aba anônima restrita) usam o cache em memória */
  console.warn('Cache persistente indisponível, usando memória:', err);
  db = getFirestore(app);
}

function lerDica() { try { return localStorage.getItem(DICA_PAINEL) === '1'; } catch (e) { return false; } }
function gravarDica(ativa) {
  try {
    if (ativa) localStorage.setItem(DICA_PAINEL, '1');
    else localStorage.removeItem(DICA_PAINEL);
  } catch (e) { /* sem persistência */ }
}

let carregandoAuth = null;

/* Carrega o SDK de autenticação sob demanda e expõe as funções já ligadas a esta instância */
function carregarAuth() {
  if (carregandoAuth) return carregandoAuth;
  carregandoAuth = import(AUTH_URL).then(function (m) {
    /* initializeAuth sem popupRedirectResolver: o login é só por custom token, então não precisa
       carregar o iframe/gapi de popup e redirecionamento (que a CSP do site não permite) */
    let auth;
    try {
      auth = m.initializeAuth(app, { persistence: [m.indexedDBLocalPersistence, m.browserLocalPersistence] });
    } catch (err) {
      auth = m.getAuth(app);
    }
    Object.assign(window.__firebase, {
      auth: auth,
      signInWithCustomToken: function (token) { return m.signInWithCustomToken(auth, token); },
      signOut: function () { return m.signOut(auth); },
      onAuthStateChanged: function (cb, erro) { return m.onAuthStateChanged(auth, cb, erro); },
      getIdToken: function (forcar) {
        return auth.currentUser ? m.getIdToken(auth.currentUser, Boolean(forcar)) : Promise.resolve(null);
      },
      getIdTokenResult: function (forcar) {
        return auth.currentUser ? m.getIdTokenResult(auth.currentUser, Boolean(forcar)) : Promise.resolve(null);
      },
      /* 'memoria' (troca obrigatória de senha ainda pendente) ou 'local' (sessão normal) */
      setPersistencia: function (tipo) {
        return m.setPersistence(auth, tipo === 'memoria' ? m.inMemoryPersistence : m.indexedDBLocalPersistence);
      }
    });
    return window.__firebase;
  }).catch(function (err) {
    carregandoAuth = null;   /* permite tentar de novo (ex.: rede voltou) */
    throw err;
  });
  return carregandoAuth;
}

window.__firebase = {
  app: app,
  db: db,
  auth: null,
  carregarAuth: carregarAuth,
  precisaAuth: document.documentElement.getAttribute('data-auth') === 'sempre' || lerDica(),
  gravarDicaPainel: gravarDica
};

/* Defer to next microtask so app.js (also a module) has a chance to register its listener */
setTimeout(function () {
  window.dispatchEvent(new Event('firebase-ready'));
}, 0);
