# Decisões — JES 2026

## 01/12/2026: segurança e performance (auditoria)

Ponto de partida: `main` de `juliasmenezes/jes2026` (commit `5d79260`). Trabalho em fork `PPiai/jes2026`, PR para a Julia. Firebase e Vercel são configurados depois pela dona do projeto (ver `docs/implantacao.md`).

### Arquitetura
- **Front**: continua estático (HTML/CSS/JS vanilla) na Vercel. Visual não muda.
- **Backend**: funções serverless da Vercel em `api/` (Node 20+, ESM, `package.json` na raiz com `"type": "module"`), usando `firebase-admin` e `@node-rs/argon2`. Escolhido em vez de Cloud Functions porque Cloud Functions exige plano Blaze e o site já está na Vercel.
- **Tempo real**: continua `onSnapshot` do Firestore (canal persistente, não é polling). Não haverá servidor WebSocket próprio: perderia o cache offline do mesário e exigiria servidor sempre ligado.
- **Login**: senha conferida no backend; o backend emite um *custom token* do Firebase e o navegador entra com `signInWithCustomToken`. Sessão = Firebase Auth (persistência local do SDK). `localStorage['jes2026_session']` deixa de existir.

### Senhas
- **argon2id** (`@node-rs/argon2`): `memoryCost: 19456` (KiB), `timeCost: 2`, `parallelism: 1`, `outputLen: 32`. Salt aleatório de 16 bytes por senha, gerado pela biblioteca e guardado na string PHC.
- **Pepper**: variável de ambiente `PASSWORD_PEPPER` (32+ bytes aleatórios em base64), passada como `secret` do argon2. Nunca fica no banco nem no repositório. Campo `pepper_versao` (inteiro, hoje `1`) no doc permite rotação futura.
- Política mínima de nova senha: 10 caracteres.
- E-mail desconhecido também roda um `verify` contra um hash fictício, para não vazar por tempo de resposta.

### Variáveis de ambiente (Vercel)
- `FIREBASE_SERVICE_ACCOUNT`: JSON da conta de serviço em base64.
- `PASSWORD_PEPPER`: pepper em base64.
- `PASSWORD_PEPPER_VERSAO`: opcional, padrão `1`.

### Firestore
- `usuarios/{uid}` (o id do doc é o uid do Firebase Auth): `{ email (minúsculo), nome, role: 'master'|'mesario', categoria: 'manha'|'tarde'|'fund'|'ambas', senha_hash, pepper_versao, trocar_senha: bool, criado_em, atualizado_em }`. **Sem nenhum acesso do navegador** (regra `allow read, write: if false`). O campo `senha` em texto puro deixa de existir.
- `_login_limites/{sha256(chave)}`: controle de força bruta, só backend. Chave `email:<email>` (5 falhas em 15 min → bloqueio de 15 min) e `ip:<ip>` (20 falhas em 15 min → bloqueio de 15 min).
- **Autorização nas regras** lê o doc do usuário com `get(/databases/$(database)/documents/usuarios/$(request.auth.uid))`, não as claims: revogar ou rebaixar alguém vale na hora. As claims `role`/`categoria` do token servem só para a interface.
- Leitura pública: `modalidades`, `equipes`, `jogos`, `eventos`, `pontos_jogos`, `modalidade_regulamentos`, `config/valores_olimpicos`. `valores_olimpicos`: leitura e escrita só master.
- Escrita master: tudo que é cadastro (`modalidades`, `equipes`, `pontos_jogos`, `config`, `valores_olimpicos`, `modalidade_regulamentos`, create/delete de `jogos`).
- Mesário (categoria do doc igual à sua, ou sua categoria `ambas`; doc sem `categoria` conta como `manha`): `update` em `jogos` só nos campos da mesa (`placar_a`, `placar_b`, `status`, `tempo_decorrido`, `timer_state`, `timer_started_at`, `periodo`, `pausa`, `set_a`, `set_b`, `parciais`, `finalizado_em`), e `create`/`delete` em `eventos`.

### API (`api/`)
Respostas JSON; erro = `{ "erro": "<codigo>", "mensagem": "<texto pt-BR>" }`. Rotas autenticadas recebem `Authorization: Bearer <idToken do Firebase>`; o backend valida com `verifyIdToken(token, true)` e lê o papel do doc `usuarios/{uid}`.

| Rota | Quem | Corpo | Resposta |
|---|---|---|---|
| `POST /api/login` | público | `{ email, senha }` | `200 { token, trocarSenha, role, categoria, nome }` · `401 { erro: 'credenciais' }` (genérico) · `429 { erro: 'bloqueado', tentarEmSegundos }` |
| `POST /api/senha` | logado | `{ senhaAtual, novaSenha }` | `204` · `400 { erro: 'senha_fraca' }` · `401 { erro: 'credenciais' }` |
| `GET /api/usuarios` | master | — | `200 [{ uid, email, nome, role, categoria, trocarSenha }]` |
| `POST /api/usuarios` | master | `{ email, nome, role, categoria, senha }` | `201 { uid }` · `409 { erro: 'email_em_uso' }` |
| `PATCH /api/usuarios?uid=<uid>` | master | qualquer de `{ email, nome, role, categoria, senha }` | `204`. Senha definida pelo master marca `trocar_senha: true`. Mudança de papel, categoria ou senha chama `revokeRefreshTokens(uid)`. |
| `DELETE /api/usuarios?uid=<uid>` | master | — | `204`. Não pode apagar a si mesmo nem o último master (`409 { erro: 'ultimo_master' }`). Apaga doc e usuário do Auth. |

### Migração
`scripts/migrar-senhas.mjs` (roda local com a conta de serviço; `--dry-run` por padrão, `--aplicar` para gravar): para cada doc de `usuarios` com campo `senha`, grava `senha_hash` argon2id com pepper, `trocar_senha: true`, e-mail minúsculo e apaga `senha`. Todas as senhas atuais vazaram, por isso todo mundo troca no primeiro login. Nunca imprime senhas.

### Ajustes feitos na implementação (01/12/2026)
- Enquanto `trocar_senha` for `true`, as regras negam qualquer gravação e `/api/usuarios` responde `403 troca_pendente`; só `/api/senha` fica liberado.
- A migração **invalida** as senhas antigas por padrão (todas vazaram): apaga `senha`, não gera hash. O novo master é criado com `scripts/criar-master.mjs` e define senhas provisórias para os demais pelo painel. `--reaproveitar-senhas-antigas` existe só como exceção.
- Usuários migrados mantêm o id do doc como uid do Firebase Auth.
- O site escuta só o doc `config/valores_olimpicos` (a coleção `config` inteira é negada ao público).
- Erros extras da API: `entrada_invalida`, `corpo_grande`, `nao_autenticado`, `proibido`, `nao_encontrado`, `metodo_nao_permitido`, `proprio_usuario`, `troca_pendente`, `configuracao`, `interno`.
