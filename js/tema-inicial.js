/* JES 2026 — tema-inicial.js
   Aplica o tema do turno antes da primeira pintura (sem piscar a cor errada).
   Síncrono no <head>, logo depois da <meta name="theme-color">. */
(function () {
  var t;
  try { t = localStorage.getItem('jes2026_categoria'); } catch (e) { /* sem storage */ }
  if (t !== 'manha' && t !== 'tarde' && t !== 'fund') {
    t = new Date(Date.now() - 10800000).getUTCHours() < 12 ? 'manha' : 'tarde';
  }
  document.documentElement.setAttribute('data-turno', t);
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', ({ manha: '#FFFFFF', tarde: '#0B0C0F', fund: '#B8040F' })[t]);
})();
