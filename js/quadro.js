/* JES 2026 — quadro.js
   Moldura (index.html): abre a página pedida no quadro o quanto antes, sem esperar
   o motor de som (audio.js) e o shell.js, que chegam depois com "defer". */
(function () {
  'use strict';
  var PAGINAS = ['home.html', 'tabela-jogos.html', 'classificacao.html', 'modalidades.html', 'login.html', 'admin-master.html'];
  var quadro = document.getElementById('app');
  if (!quadro || quadro.getAttribute('src')) return;
  var p = '';
  try { p = new URLSearchParams(window.location.search).get('p') || ''; } catch (e) { p = ''; }
  var arquivo = p.split(/[?#]/)[0];
  quadro.src = PAGINAS.indexOf(arquivo) !== -1 ? p : 'home.html';
})();
