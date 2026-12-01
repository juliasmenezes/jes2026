/* JES 2026 — moldura.js
   Página aberta fora da moldura (index.html)? Recarrega dentro dela, para o som
   continuar entre as telas. Síncrono no <head>: roda antes de qualquer pintura. */
(function () {
  if (window.top === window.self) {
    var a = location.pathname.split('/').pop() || 'home.html';
    location.replace('index.html?p=' + encodeURIComponent(a + location.search + location.hash));
  }
})();
