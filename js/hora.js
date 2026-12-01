/* =====================================================
   JES 2026 — hora.js (v2)
   Horário OFICIAL de Brasília (UTC−3), independente do relógio e do fuso
   configurados no aparelho. É a base de: contagem regressiva, "hoje",
   cronômetro das partidas e horário dos registros.

   COMO FUNCIONA
   1. Consulta várias fontes ao mesmo tempo e mede, para cada uma, a diferença
      entre o relógio do aparelho e a hora dela (compensando a latência da rede):
        • "site"  — cabeçalho HTTP Date do próprio servidor do site (fonte principal:
                    duas leituras, sem cache, que precisam concordar);
        • "api"   — timeapi.io e cloudflare.com/cdn-cgi/trace, só como RESERVA.
   2. As fontes são COMPARADAS entre si. Só vale um resultado confirmado por
      2 amostras que concordam (até 3 s de diferença). O cabeçalho do site só vale
      sozinho para correções pequenas (≤ 5 min), porque hospedagens com cache/CDN
      podem devolver Date errado e isso já causou relógio adiantado; para correções
      maiores (ou se o site falhar) as APIs de reserva precisam confirmar.
   3. Sem fontes confiáveis, usa o relógio do aparelho (nunca piora o que já havia).
   4. Para não "pular" o cronômetro, um novo valor só substitui o atual se
      diferir mais de 1,5 s.

   Depuração: abra o site com ?hora=debug (mostra as fontes no console) ou
   ?hora=off (ignora a sincronização e usa o relógio do aparelho).
   ===================================================== */
(function () {
  'use strict';

  var CHAVE = 'jes2026_hora_v2';          /* v2: descarta offsets gravados pela versão antiga (que tinha bug) */
  var BRASILIA_MS = -3 * 3600000;         /* UTC−3 (o Brasil não tem horário de verão desde 2019) */
  var JANELA_CONSENSO_MS = 3000;          /* duas fontes "concordam" se diferirem até isso */
  var LIMITE_SITE_ISOLADO_MS = 5 * 60000; /* Date do site sozinho: só correções pequenas */
  var HISTERESE_MS = 1500;                /* mudanças menores que isso são ignoradas (evita pulos) */
  var TIMEOUT_COLETA_MS = 6000;
  var REVALIDAR_MS = 5 * 60000;
  var CACHE_FRESCO_MS = 90000;            /* se sincronizou há menos que isso, não consulta de novo */
  var CACHE_VALIDO_MS = 6 * 3600000;

  var parametros = location.search || '';
  var desativado = /[?&]hora=off\b/.test(parametros);
  var depurar = /[?&]hora=debug\b/.test(parametros);

  var offset = 0;                         /* hora oficial − relógio do aparelho (ms) */
  var fonte = 'dispositivo';              /* 'confirmada' | 'api' | 'servidor' | 'cache' | 'dispositivo' */
  var sincronizadoEm = 0;                 /* relógio do aparelho na última sincronização */
  var ultimasAmostras = [];
  var emAndamento = null;
  var primeiraConcluida = false;
  var resolverPrimeira;
  var primeira = new Promise(function (ok) { resolverPrimeira = ok; });

  /* Offset da visita anterior (só se foi confirmado por 2 fontes): corrige a 1ª renderização */
  var cacheFresco = false;
  try {
    var salvo = JSON.parse(localStorage.getItem(CHAVE) || 'null');
    if (!desativado && salvo && typeof salvo.offset === 'number' && isFinite(salvo.offset)) {
      var idade = Date.now() - salvo.em;
      if (idade >= 0 && idade < CACHE_VALIDO_MS) {
        offset = salvo.offset;
        fonte = 'cache';
        sincronizadoEm = salvo.em;
        cacheFresco = idade < CACHE_FRESCO_MS;
      }
    }
  } catch (e) { /* sem storage */ }

  function agora() { return Date.now() + offset; }

  /* Partes da data/hora de Brasília (aritmética fixa UTC−3) */
  function partes(ms) {
    var d = new Date((ms === undefined ? agora() : ms) + BRASILIA_MS);
    return {
      ano: d.getUTCFullYear(), mes: d.getUTCMonth() + 1, dia: d.getUTCDate(),
      hora: d.getUTCHours(), min: d.getUTCMinutes(), seg: d.getUTCSeconds(), diaSemana: d.getUTCDay()
    };
  }
  function dois(n) { return String(n).padStart(2, '0'); }

  function hojeISO(ms) {
    var p = partes(ms);
    return p.ano + '-' + dois(p.mes) + '-' + dois(p.dia);
  }

  /* Instante absoluto (ms) de uma data+hora digitadas em horário de Brasília */
  function alvoMs(dataISO, horario) {
    var d = String(dataISO || '').split('-').map(Number);
    var h = String(horario || '00:00').split(':').map(Number);
    if (d.length < 3 || isNaN(d[0])) return NaN;
    return Date.UTC(d[0], d[1] - 1, d[2], h[0] || 0, h[1] || 0) - BRASILIA_MS;
  }

  function formatar(ms, opcoes) {
    opcoes = opcoes || {};
    var p = partes(ms);
    var hora = dois(p.hora) + ':' + dois(p.min) + (opcoes.comSegundos ? ':' + dois(p.seg) : '');
    if (opcoes.soHora) return hora;
    var data = dois(p.dia) + '/' + dois(p.mes) + (opcoes.comAno ? '/' + p.ano : '');
    return opcoes.soData ? data : data + ' ' + hora;
  }

  function defasagemMs() { return -offset; }   /* positivo = aparelho adiantado */

  function estado() {
    return {
      fonte: fonte, sincronizadoEm: sincronizadoEm, defasagemMs: defasagemMs(),
      confiavel: fonte === 'confirmada' || fonte === 'api' || fonte === 'servidor',
      amostras: ultimasAmostras.slice()
    };
  }

  /* ---------- fontes de hora ---------- */
  function comTempo(url, opcoes, limite) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, limite || 5000);
    var init = Object.assign({ cache: 'no-store' }, opcoes || {});
    if (ctrl) init.signal = ctrl.signal;
    return fetch(url, init).then(
      function (r) { clearTimeout(timer); return r; },
      function (e) { clearTimeout(timer); throw e; }
    );
  }

  /* offset = (hora da fonte) − (meio do intervalo da requisição no relógio do aparelho) */
  function amostra(nome, tipo, horaFonteMs, t0, t1) {
    var rtt = t1 - t0;
    if (isNaN(horaFonteMs) || rtt < 0 || rtt > 4500) throw new Error(nome + ': amostra inválida');
    return { nome: nome, tipo: tipo, offset: Math.round(horaFonteMs - (t0 + rtt / 2)), rtt: rtt };
  }

  /* Date do próprio site. NÃO soma "Age": CDNs como Cloudflare/Netlify já mandam Date atual,
     e somar Age adiantava o relógio em horas (bug da versão anterior). */
  function amostraSite() {
    var t0 = Date.now();
    var url = location.href.split('#')[0].split('?')[0] + '?jes_hora=' + t0 + Math.floor(Math.random() * 1000);
    return comTempo(url, { method: 'HEAD' }, 4000).then(function (resp) {
      var t1 = Date.now();
      var cab = resp.headers.get('date');
      if (!cab) throw new Error('site: sem Date');
      return amostra('site', 'site', Date.parse(cab) + 500, t0, t1);   /* +500: o Date trunca os milissegundos */
    });
  }

  function amostraTimeApi() {
    var t0 = Date.now();
    return comTempo('https://timeapi.io/api/Time/current/zone?timeZone=America/Sao_Paulo', null, 5000)
      .then(function (r) { return r.json().then(function (j) { return [j, Date.now()]; }); })
      .then(function (x) {
        var j = x[0];
        /* Campos separados (mais seguro que Date.parse em todos os navegadores); hora local de Brasília */
        var ms = Date.UTC(j.year, j.month - 1, j.day, j.hour, j.minute, j.seconds, j.milliSeconds || 0) - BRASILIA_MS;
        return amostra('timeapi.io', 'api', ms, t0, x[1]);
      });
  }

  function amostraCloudflare() {
    var t0 = Date.now();
    return comTempo('https://www.cloudflare.com/cdn-cgi/trace', null, 5000)
      .then(function (r) { return r.text().then(function (t) { return [t, Date.now()]; }); })
      .then(function (x) {
        var m = /(?:^|\n)ts=([0-9.]+)/.exec(x[0]);
        if (!m) throw new Error('cloudflare: sem ts');
        return amostra('cloudflare', 'api', parseFloat(m[1]) * 1000, t0, x[1]);
      });
  }

  /* ---------- decisão por consenso ---------- */
  function decidir(am) {
    var melhor = null;
    am.forEach(function (a) {
      var grupo = am.filter(function (b) { return Math.abs(b.offset - a.offset) <= JANELA_CONSENSO_MS; });
      var temApi = function (g) { return g.some(function (x) { return x.tipo === 'api'; }); };
      if (!melhor || grupo.length > melhor.length || (grupo.length === melhor.length && temApi(grupo) && !temApi(melhor))) melhor = grupo;
    });
    if (!melhor) return { ok: false };
    var ordenados = melhor.map(function (g) { return g.offset; }).sort(function (x, y) { return x - y; });
    var mediana = ordenados[Math.floor(ordenados.length / 2)];
    var confirmada = melhor.length >= 2;
    var soSite = !melhor.some(function (x) { return x.tipo === 'api'; });
    if (confirmada && soSite && Math.abs(mediana) > LIMITE_SITE_ISOLADO_MS) return { ok: false, motivo: 'Date do site distante do aparelho: precisa da confirmação de uma API' };
    if (!confirmada) {
      var unica = melhor[0];
      if (unica.tipo === 'site' && Math.abs(unica.offset) > LIMITE_SITE_ISOLADO_MS) return { ok: false, motivo: 'Date do site isolado e distante do aparelho: ignorado' };
    }
    return {
      ok: true, confirmada: confirmada, offset: mediana, n: melhor.length,
      fonte: confirmada ? (soSite ? 'servidor' : 'confirmada') : (melhor[0].tipo === 'api' ? 'api' : 'servidor')
    };
  }

  /* Junta amostras em paralelo; encerra assim que 2 fontes concordam (ou no limite de tempo) */
  function juntar(fontes) {
    return new Promise(function (resolve) {
      var amostras = [];
      var pendentes = fontes.length;
      var fechado = false;
      var limite = setTimeout(fechar, TIMEOUT_COLETA_MS);
      function fechar() { if (fechado) return; fechado = true; clearTimeout(limite); resolve(amostras); }
      function chegou(a) {
        if (a) { amostras.push(a); var d = decidir(amostras); if (d.ok && d.confirmada) fechar(); }
        if (--pendentes === 0) fechar();
      }
      fontes.forEach(function (f) {
        var p; try { p = f(); } catch (e) { chegou(null); return; }
        p.then(chegou, function () { chegou(null); });
      });
    });
  }

  /* 1º o próprio site (duas leituras do cabeçalho Date, que precisam concordar). Só se elas
     falharem, discordarem ou pedirem uma correção grande (> 5 min) entram as APIs de reserva. */
  function coletar() {
    return juntar([amostraSite, amostraSite]).then(function (doSite) {
      var d = decidir(doSite);
      if (d.ok && d.confirmada && Math.abs(d.offset) <= LIMITE_SITE_ISOLADO_MS) return doSite;
      return juntar([amostraTimeApi, amostraCloudflare]).then(function (reserva) { return doSite.concat(reserva); });
    });
  }

  function aplicar(d) {
    var agoraAparelho = Date.now();
    /* Histerese: não mexe no relógio por diferenças pequenas (evita o cronômetro "pular") */
    if ((fonte !== 'dispositivo') && Math.abs(d.offset - offset) < HISTERESE_MS) {
      sincronizadoEm = agoraAparelho;
    } else {
      offset = d.offset;
      sincronizadoEm = agoraAparelho;
    }
    fonte = d.fonte;
    if (d.confirmada) {
      try { localStorage.setItem(CHAVE, JSON.stringify({ offset: offset, em: agoraAparelho })); } catch (e) { /* sem storage */ }
    }
    try { window.dispatchEvent(new CustomEvent('jes2026-hora', { detail: estado() })); } catch (e) { /* navegador antigo */ }
  }

  function sincronizar() {
    if (desativado) { fonte = 'dispositivo'; return Promise.resolve(estado()); }
    if (emAndamento) return emAndamento;
    emAndamento = coletar().then(function (amostras) {
      ultimasAmostras = amostras;
      var d = decidir(amostras);
      if (depurar) console.info('[JESHora]', { amostras: amostras, decisao: d, aparelho: new Date().toString() });
      if (d.ok) aplicar(d);
      else if (fonte !== 'cache') fonte = 'dispositivo';
    }).catch(function (e) {
      if (depurar) console.warn('[JESHora] falhou', e);
    }).then(function () {
      emAndamento = null;
      if (!primeiraConcluida) { primeiraConcluida = true; resolverPrimeira(); }
      return estado();
    });
    return emAndamento;
  }

  /* Resolve quando a 1ª sincronização termina (ou após o limite): ações que gravam horário
     (iniciar/pausar partida, registrar lance) esperam isso para não carimbar com hora errada. */
  function garantir(limiteMs) {
    if (primeiraConcluida || desativado || cacheFresco) return Promise.resolve(estado());
    return Promise.race([primeira, new Promise(function (ok) { setTimeout(ok, limiteMs || 3500); })]).then(estado);
  }

  if (cacheFresco && !desativado) { primeiraConcluida = true; resolverPrimeira(); }
  else sincronizar();
  if (!desativado) {
    setInterval(sincronizar, REVALIDAR_MS);
    window.addEventListener('online', sincronizar);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && Date.now() - sincronizadoEm > 2 * 60000) sincronizar();
    });
  }

  window.JESHora = {
    agora: agora, partes: partes, hojeISO: hojeISO, alvoMs: alvoMs, formatar: formatar,
    defasagemMs: defasagemMs, estado: estado, sincronizar: sincronizar, garantir: garantir
  };
})();
