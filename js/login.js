/* =====================================================
   JES 2026 — login.js
   Entrada no painel: a senha é conferida no backend (POST /api/login),
   que devolve um custom token do Firebase; o navegador entra com ele.
   Senha provisória (trocarSenha) → troca obrigatória antes do painel.
   ===================================================== */

document.addEventListener('DOMContentLoaded', function () {
  initTurnoSwitch();

  var form = document.getElementById('login-form');
  if (!form) return;
  var erro = document.getElementById('login-erro');
  var submitBtn = form.querySelector('.btn-submit');
  var senhaInput = document.getElementById('senha');
  var entrando = false;

  var SENHA_MINIMA = 10;
  var PAINEL = 'admin-master.html';

  /* Já logado? Vai direto para o painel (espera o Firebase Auth restaurar a sessão) */
  (window.authPronto || Promise.resolve(null)).then(function (sessao) {
    if (sessao && !entrando) window.location.href = PAINEL;
  });

  document.getElementById('mostrar-senha').addEventListener('click', function () {
    var mostrando = senhaInput.type === 'text';
    senhaInput.type = mostrando ? 'password' : 'text';
    this.textContent = mostrando ? 'Mostrar' : 'Ocultar';
    this.setAttribute('aria-pressed', String(!mostrando));
  });

  function mostrarErroEm(el, texto) {
    el.hidden = false;
    el.textContent = texto;
    /* Reinicia a animação de "tremida" a cada erro */
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  }
  function mostrarErro(texto) { mostrarErroEm(erro, texto); }

  function carregando(ativo) {
    submitBtn.disabled = ativo;
    submitBtn.innerHTML = ativo ? '<span class="spinner"></span>Entrando…' : 'Entrar no painel';
  }

  function emMinutos(segundos) {
    var s = Math.max(1, Math.ceil(Number(segundos) || 0));
    if (s < 60) return s + (s === 1 ? ' segundo' : ' segundos');
    var min = Math.ceil(s / 60);
    return min + (min === 1 ? ' minuto' : ' minutos');
  }

  /* POST /api/login → { token, trocarSenha, role, categoria, nome } */
  function pedirLogin(email, senha) {
    return fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ email: email, senha: senha })
    }).catch(function () {
      var e = new Error('rede'); e.codigo = 'rede'; throw e;
    }).then(function (resp) {
      return resp.json().catch(function () { return null; }).then(function (dados) {
        if (resp.ok && dados && dados.token) return dados;
        var e = new Error('login');
        e.status = resp.status;
        e.codigo = resp.status === 429 ? 'bloqueado' : resp.status === 401 ? 'credenciais' : ((dados && dados.erro) || 'erro');
        e.tentarEmSegundos = dados && dados.tentarEmSegundos;
        throw e;
      });
    });
  }

  function mensagemDeErro(err) {
    var codigo = err && err.codigo;
    if (codigo === 'credenciais') return 'E-mail ou senha incorretos.';
    if (codigo === 'bloqueado') {
      return err.tentarEmSegundos
        ? 'Muitas tentativas seguidas. Tente de novo em ' + emMinutos(err.tentarEmSegundos) + '.'
        : 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.';
    }
    if (codigo === 'rede') return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
    return 'Não foi possível entrar agora. Tente de novo em instantes.';
  }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (entrando) return;
    erro.hidden = true;

    var email = document.getElementById('email').value.trim().toLowerCase();
    var senha = senhaInput.value;

    if (!email || !senha) {
      mostrarErro('Preencha o e-mail e a senha.');
      return;
    }

    entrando = true;
    carregando(true);

    var fb;
    try {
      fb = window.__firebase && window.__firebase.carregarAuth ? await window.__firebase.carregarAuth() : null;
    } catch (err) {
      fb = null;
    }
    if (!fb) {
      mostrarErro('Não foi possível carregar o acesso. Verifique a conexão e tente de novo.');
      entrando = false;
      carregando(false);
      return;
    }

    var dados;
    try {
      dados = await pedirLogin(email, senha);
    } catch (err) {
      mostrarErro(mensagemDeErro(err));
      entrando = false;
      carregando(false);
      return;
    }

    try {
      /* Com senha provisória, a sessão fica só na memória até a troca: fechar a página no meio
         não deixa ninguém logado com a senha antiga. */
      await fb.setPersistencia(dados.trocarSenha ? 'memoria' : 'local');
      await fb.signInWithCustomToken(dados.token);
    } catch (err) {
      console.warn('Falha ao abrir a sessão:', err && err.code);
      mostrarErro('Não foi possível entrar agora. Tente de novo em instantes.');
      entrando = false;
      carregando(false);
      return;
    }

    if (dados.categoria && dados.categoria !== 'ambas') setCategoria(dados.categoria);

    if (dados.trocarSenha) {
      var trocou = await trocarSenhaObrigatoria(fb, senha);
      if (!trocou) {
        await fb.signOut().catch(function () { /* já saiu */ });
        fb.gravarDicaPainel(false);
        senhaInput.value = '';
        entrando = false;
        carregando(false);
        mostrarErro('Troque a senha para acessar o painel.');
        return;
      }
      await fb.setPersistencia('local').catch(function (err) { console.warn('Persistência não alterada:', err && err.code); });
    }

    fb.gravarDicaPainel(true);
    window.location.href = PAINEL;
  });

  /* ---- Troca obrigatória de senha (POST /api/senha com o ID token) ---- */
  function trocarSenhaObrigatoria(fb, senhaAtual) {
    var overlay = document.getElementById('modal-troca-senha');
    var formTroca = document.getElementById('form-troca-senha');
    var nova = document.getElementById('nova-senha');
    var confirma = document.getElementById('confirma-senha');
    var erroTroca = document.getElementById('troca-erro');
    var btnSalvar = document.getElementById('btn-troca-salvar');
    var btnCancelar = document.getElementById('btn-troca-cancelar');

    return new Promise(function (resolve) {
      formTroca.reset();
      document.getElementById('troca-usuario').value = document.getElementById('email').value.trim().toLowerCase();
      erroTroca.hidden = true;
      overlay.classList.add('active');
      overlay.setAttribute('aria-hidden', 'false');
      setTimeout(function () { nova.focus(); }, 50);

      function fechar(resultado) {
        overlay.classList.remove('active');
        overlay.setAttribute('aria-hidden', 'true');
        formTroca.removeEventListener('submit', enviar);
        btnCancelar.removeEventListener('click', cancelar);
        document.removeEventListener('keydown', teclado, true);
        resolve(resultado);
      }
      function cancelar() { fechar(false); }
      function teclado(ev) { if (ev.key === 'Escape') { ev.preventDefault(); fechar(false); } }

      function salvando(ativo) {
        btnSalvar.disabled = ativo;
        btnCancelar.disabled = ativo;
        btnSalvar.innerHTML = ativo ? '<span class="spinner"></span>Salvando…' : 'Salvar e entrar';
      }

      async function enviar(ev) {
        ev.preventDefault();
        erroTroca.hidden = true;
        var novaSenha = nova.value;
        if (novaSenha.length < SENHA_MINIMA) { mostrarErroEm(erroTroca, 'A nova senha precisa ter pelo menos ' + SENHA_MINIMA + ' caracteres.'); return; }
        if (novaSenha !== confirma.value) { mostrarErroEm(erroTroca, 'As duas senhas não são iguais.'); return; }
        if (novaSenha === senhaAtual) { mostrarErroEm(erroTroca, 'Escolha uma senha diferente da provisória.'); return; }
        salvando(true);
        try {
          var token = await fb.getIdToken(false);
          var resp = await fetch('/api/senha', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            cache: 'no-store',
            body: JSON.stringify({ senhaAtual: senhaAtual, novaSenha: novaSenha })
          });
          if (resp.status === 204 || resp.ok) { salvando(false); fechar(true); return; }
          var dados = await resp.json().catch(function () { return null; });
          var codigo = dados && dados.erro;
          salvando(false);
          if (codigo === 'senha_fraca') mostrarErroEm(erroTroca, 'Senha fraca. Use pelo menos ' + SENHA_MINIMA + ' caracteres, misturando letras e números.');
          else if (resp.status === 401) mostrarErroEm(erroTroca, 'Sua sessão terminou. Feche esta janela e entre de novo.');
          else mostrarErroEm(erroTroca, 'Não foi possível trocar a senha agora. Tente de novo.');
        } catch (err) {
          salvando(false);
          mostrarErroEm(erroTroca, 'Sem conexão com o servidor. Verifique a internet e tente de novo.');
        }
      }

      formTroca.addEventListener('submit', enviar);
      btnCancelar.addEventListener('click', cancelar);
      document.addEventListener('keydown', teclado, true);
    });
  }
});
