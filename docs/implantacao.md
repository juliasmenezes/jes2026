# Implantação do login seguro — JES 2026

Este guia é para quem administra o projeto no Firebase e na Vercel. Ele leva de 30 a 60 minutos.
Faça tudo **fora do horário de jogos**: entre o começo e o fim, o site antigo para de funcionar.

> ## ⚠️ Antes de tudo: as senhas antigas vazaram
> Até agora as senhas ficavam em texto puro na coleção `usuarios`, e **qualquer pessoa** que abrisse o
> site conseguia ler todas elas. A senha que aparece em `db.json` também é pública, e o **histórico do
> git** guarda essas senhas para sempre (apagar o arquivo hoje não apaga o passado).
> Por isso: **todo mundo vai trocar de senha**, e ninguém deve reaproveitar a senha antiga em outro
> lugar (e-mail, banco, redes sociais). Se alguém usava a mesma senha em outro serviço, troque lá também.

## O que muda

- A senha agora é conferida pelo servidor (as funções em `api/`, que rodam na própria Vercel).
- No banco fica só um "hash" da senha (argon2id com um segredo extra, o *pepper*), nunca a senha.
- Ninguém lê mais a lista de usuários pelo navegador. O cadastro de usuários passa pelo servidor.
- As regras do Firestore passam a valer de verdade: o público só lê o placar; o mesário só mexe nos jogos
  da categoria dele; o administrador (master) mexe em tudo.
- Depois de 5 senhas erradas para um mesmo e-mail (ou 20 de um mesmo endereço de internet) em 15
  minutos, o login fica bloqueado por 15 minutos.
- As senhas antigas são **invalidadas** na migração: ninguém entra com elas. O administrador recebe uma
  senha nova pelo terminal e define senhas provisórias para os demais.
- Quem está com senha provisória (ainda não trocou) **não grava nada** no site até trocar a senha.

## Você vai precisar de

- Acesso de dono ao projeto `jes-2026-906cf` no [console do Firebase](https://console.firebase.google.com/).
- Acesso ao projeto na [Vercel](https://vercel.com/).
- [Node.js 20 ou mais novo](https://nodejs.org/) instalado no seu computador.
- Esta versão do código (com a pasta `api/`) baixada no seu computador.

---

## Passo 1 — Ligar o Authentication

1. No console do Firebase, abra o projeto **jes-2026-906cf**.
2. No menu da esquerda: **Criação** (Build) → **Authentication** → **Vamos começar** (Get started).
3. Pronto. **Não precisa ligar nenhum provedor** (nem e-mail/senha, nem Google): o servidor cria a
   sessão sozinho, com um "token personalizado".

## Passo 2 — Gerar a conta de serviço

A conta de serviço é a "chave mestra" que o servidor usa para falar com o Firebase. Trate como senha.

1. No console do Firebase: engrenagem ⚙️ → **Configurações do projeto** → aba **Contas de serviço**.
2. Clique em **Gerar nova chave privada** → **Gerar chave**. Um arquivo `.json` será baixado.
3. Guarde esse arquivo **fora da pasta do projeto** (por exemplo `C:\chaves\jes2026-conta.json`).
   Nunca coloque no git, no Drive compartilhado nem mande por chat.
4. Transforme o arquivo em base64 (texto numa linha só), que é o formato que a Vercel vai receber:
   - **Windows (PowerShell):**
     ```powershell
     [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\chaves\jes2026-conta.json")) | Set-Clipboard
     ```
     (o resultado vai direto para a área de transferência)
   - **Mac:** `base64 -i ~/chaves/jes2026-conta.json | pbcopy`
   - **Linux:** `base64 -w0 ~/chaves/jes2026-conta.json`

## Passo 3 — Gerar o pepper

O pepper é um segredo que entra no cálculo de todos os hashes de senha. Sem ele, quem roubar o banco
não consegue testar senhas.

1. No terminal, rode:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
2. Copie o texto que aparecer e **guarde num gerenciador de senhas** (Bitwarden, 1Password etc.).
   - Se o pepper for perdido, **ninguém consegue mais entrar**: seria preciso criar senhas novas para todos.
   - Se o pepper vazar, gere outro e siga a seção "Se o pepper vazar" no fim deste guia.
3. Gere o pepper **uma vez só** e use o mesmo valor na Vercel e no seu computador (passo 5).

## Passo 4 — Cadastrar as variáveis na Vercel

Na Vercel: seu projeto → **Settings** → **Environment Variables**. Crie, marcando o ambiente
**Production** e a opção **Sensitive**:

| Nome | Valor |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | o texto base64 do passo 2 |
| `PASSWORD_PEPPER` | o texto do passo 3 |
| `PASSWORD_PEPPER_VERSAO` | `1` |

> Não cadastre essas variáveis em **Preview** a menos que saiba o que está fazendo: as prévias usariam o
> mesmo banco de produção.

## Passo 5 — A ordem certa da troca (no mesmo momento, sem pausa)

As regras novas fecham o banco. Se elas forem publicadas antes do código novo, o site antigo quebra.
Se a migração rodar antes do código novo, ninguém consegue entrar no site antigo. Por isso faça os
passos abaixo **em sequência, na mesma sessão**:

**Fluxo recomendado, em resumo:**
1. Publicar o código novo (5.1).
2. Migrar **invalidando** as senhas antigas (5.2).
3. Criar ou reativar o seu administrador com `criar-master.mjs` (5.2).
4. Publicar as regras (5.3).
5. Entrar como administrador e definir uma **senha provisória** para cada pessoa pelo painel (passo 6).

### 5.1 — Publicar o código novo (front + `api/`) com as variáveis

1. Faça o merge do código novo na branch que a Vercel publica.
2. Na Vercel, espere o deploy terminar (fica **Ready**). Se você cadastrou as variáveis depois do
   último deploy, clique em **Redeploy** para que elas sejam lidas.
3. Teste rápido: abra `https://SEU-SITE/api/login` no navegador. Deve aparecer
   `{"erro":"metodo_nao_permitido",...}`. Isso mostra que a função está no ar.

### 5.2 — Migrar (invalidar as senhas antigas) e criar o administrador

No seu computador, na pasta do projeto:

1. Instale as dependências (só na primeira vez):
   ```bash
   npm install
   ```
2. Informe onde está a conta de serviço e o pepper **só nesta janela do terminal**:
   - **Windows (PowerShell):**
     ```powershell
     $env:FIREBASE_SERVICE_ACCOUNT_FILE = "C:\chaves\jes2026-conta.json"
     $env:PASSWORD_PEPPER = "COLE-AQUI-O-PEPPER"
     ```
   - **Mac/Linux:**
     ```bash
     export FIREBASE_SERVICE_ACCOUNT_FILE=~/chaves/jes2026-conta.json
     read -s PASSWORD_PEPPER && export PASSWORD_PEPPER   # cole o pepper e tecle Enter (não aparece)
     ```
   (A migração em si não usa o pepper; o `criar-master.mjs` do item 5 usa.)
3. **Simule** primeiro (não grava nada):
   ```bash
   node scripts/migrar-senhas.mjs
   ```
   Confira a lista: cada usuário aparece com o que vai acontecer. Usuários **PULADOS** (e-mail
   inválido, e-mail repetido, papel inválido) precisam ser corrigidos no console do Firestore antes, ou
   recriados depois pelo painel. O script nunca mostra senhas.
4. Se estiver tudo certo, **aplique**:
   ```bash
   node scripts/migrar-senhas.mjs --aplicar
   ```
   Para cada usuário, o script:
   - cria a pessoa no Authentication (com o mesmo id do documento);
   - deixa o e-mail em minúsculas e põe a categoria `ambas` em quem não tinha;
   - **apaga o campo `senha` sem guardar nada no lugar** e marca `trocar_senha`.

   A partir daí **ninguém entra com a senha antiga**: sem senha cadastrada, o login é recusado até o
   administrador definir uma provisória. Pode rodar de novo sem problema, porque quem já foi migrado
   não é refeito.
5. **Crie (ou reative) o seu administrador** com uma senha nova:
   ```bash
   node scripts/criar-master.mjs --email seu-email@escola.com --nome "Seu Nome"
   ```
   - Se o e-mail já existia em `usuarios` (a migração acabou de invalidar a senha dele), o script
     **reativa esse mesmo usuário** como administrador, com a senha nova. Se o e-mail não existia, cria
     um administrador novo.
   - O script pede a senha no terminal sem mostrar o que você digita (mínimo 10 caracteres). **Nunca**
     coloque a senha na linha de comando.
   - Essa senha já é definitiva (não pede troca), porque só você a conhece.

### 5.2 (alternativa) — Manter as senhas que cada um já usa

Para um uso curto (o evento termina em poucos dias), dá para **manter as senhas atuais** e só tirá-las
do texto puro: cada senha vira um hash argon2id com pepper e ninguém precisa trocar nada.

No lugar dos itens 3 a 5 acima:

```bash
node scripts/migrar-senhas.mjs --manter-senhas --invalidar=organizador@jes2026.com
node scripts/migrar-senhas.mjs --manter-senhas --invalidar=organizador@jes2026.com --aplicar
```

- O primeiro simula; o segundo grava. Aqui o pepper **é obrigatório** e tem que ser o mesmo da Vercel.
- `--invalidar=organizador@jes2026.com`: a senha dessa conta estava no `db.json`, que é público no
  GitHub; ela é invalidada mesmo assim (repita a opção para outras contas, se quiser).
- Não precisa do `criar-master.mjs` nem do Passo 6, **desde que** o administrador continue com uma
  conta válida (o script avisa no fim se nenhum administrador consegue entrar).
- **Risco aceito:** quem já tiver copiado as senhas enquanto a coleção estava aberta continua
  conseguindo entrar. Se desconfiar de alguém, troque a senha da conta pelo painel.

> `--reaproveitar-senhas-antigas` faz o mesmo, mas obriga a troca no primeiro login.

### 5.3 — Publicar as regras do Firestore

Ainda na pasta do projeto:

```bash
npx firebase-tools login
npx firebase-tools deploy --only firestore:rules --project jes-2026-906cf
```

O primeiro comando abre o navegador para você entrar com a conta Google dona do projeto. O segundo
publica o arquivo `firestore.rules`. Deve terminar com **Deploy complete!**.

## Passo 6 — Senhas provisórias e primeiro login de cada pessoa

1. Entre no site com o administrador do passo 5.2.
2. No painel, em **cadastro de usuários**, defina uma **senha provisória** (mínimo 10 caracteres) para
   cada pessoa. Isso marca automaticamente que ela precisa trocar a senha.
3. Entregue cada senha provisória **pessoalmente** (ou por um canal privado), nunca num grupo.
4. No primeiro login com a provisória, o site pede uma **senha nova** antes de liberar o painel.
   Enquanto a pessoa não troca, ela **não consegue gravar nada** (nem placar, nem cadastro), e as
   funções de administrador respondem `troca_pendente`.
5. Quem errar a senha 5 vezes espera 15 minutos.

## Passo 7 — Como testar

Troque `SEU-SITE` pelo endereço do site.

- **Login com senha errada** (deve responder 401 `credenciais`):
  ```bash
  curl -i -X POST https://SEU-SITE/api/login -H "Content-Type: application/json" -d "{\"email\":\"teste@x.com\",\"senha\":\"errada\"}"
  ```
- **Bloqueio**: repita o comando acima 5 vezes com o mesmo e-mail; a 6ª responde 429 `bloqueado` com
  `tentarEmSegundos`.
- **Usuários fechados**: no console do Firebase → Firestore → **Regras** → **Playground**, simule uma
  leitura (`get`) em `/usuarios/qualquer-id` sem autenticação, e depois autenticado com o uid de um
  administrador. Nos dois casos deve aparecer **negado**.
- **Placar público**: abra o site sem login. Jogos, classificação e modalidades devem aparecer normalmente.
- **Mesário**: entre como mesário de uma categoria e confirme que só consegue marcar pontos nos jogos
  dessa categoria.
- **Administrador**: crie um usuário de teste, entre com ele, troque a senha, depois apague o usuário.
- **Senha provisória**: entre com um usuário que acabou de receber senha provisória e tente marcar um
  ponto antes de trocar a senha. Deve ser recusado. Depois de trocar, deve funcionar.

### Testes automáticos (no seu computador, sem tocar no banco de produção)

- **Testes do servidor** (rápidos, não precisam de nada além do Node):
  ```bash
  npm install
  npm test
  ```
  Deve terminar com `fail 0`. A parte "regras do Firestore" aparece como pulada (`﹣`): ela só roda
  com o emulador, como explicado abaixo.

- **Teste das regras do Firestore no emulador** (recomendado **antes** de publicar as regras no 5.3).
  O emulador é um Firestore falso que roda no seu computador; nada é enviado ao projeto real.
  1. Instale o **Java 11 ou mais novo** (por exemplo o [Temurin](https://adoptium.net/)). Confira com
     `java -version`.
  2. Na pasta do projeto, instale as bibliotecas de teste sem alterar o `package.json`:
     ```bash
     npm install --no-save @firebase/rules-unit-testing firebase
     ```
  3. Rode o teste dentro do emulador (na primeira vez ele baixa o emulador, o que leva alguns minutos):
     ```bash
     npx firebase-tools emulators:exec --only firestore --project demo-jes2026 "node --test tests/regras/firestore-regras.test.mjs"
     ```
     O projeto `demo-jes2026` é fictício (o prefixo `demo-` garante que nada fala com a nuvem) e não
     precisa de login.
  4. O resultado esperado é `fail 0`. Se aparecer `skipped`, o emulador não subiu ou as bibliotecas
     do item 2 não foram instaladas. Se algum teste falhar, **não publique as regras**: a mensagem
     mostra qual permissão ficou diferente do esperado.

## Opcional — limpeza automática das tentativas de login

A coleção `_login_limites` guarda as contagens de tentativas erradas. Cada documento tem o campo
`expira_em`. Para o Firestore apagar sozinho os antigos: console → Firestore → **TTL** (Time-to-live) →
**Criar política** → grupo de coleções `_login_limites`, campo `expira_em`. Sem isso tudo funciona; só
sobram documentos pequenos antigos.

## Se o pepper vazar

1. Gere um pepper novo (passo 3).
2. Na Vercel, troque `PASSWORD_PEPPER` pelo novo e `PASSWORD_PEPPER_VERSAO` para `2`; faça Redeploy.
3. Quem tinha hash com o pepper antigo não consegue mais entrar: o administrador define senha
   provisória nova para cada um pelo painel (isso grava com o pepper novo) e entrega pessoalmente.
   Para o próprio administrador, use `scripts/criar-master.mjs` com outro e-mail, ou peça ajuda técnica.

## Problemas comuns

| Sintoma | Causa provável |
|---|---|
| `/api/login` responde 500 `configuracao` | Variável faltando ou com valor errado na Vercel; confira os logs da função na Vercel (aba **Logs**). Depois de mudar variável, faça Redeploy. |
| Todo mundo recebe `credenciais` depois da troca | Esperado para quem ainda não recebeu senha provisória (a migração invalidou as antigas). Se acontece com o administrador criado no 5.2: o pepper do computador é diferente do da Vercel, ou `PASSWORD_PEPPER_VERSAO` mudou. |
| Painel responde `troca_pendente` ou o site não grava | A pessoa ainda está com senha provisória: ela precisa trocar a senha primeiro. |
| `criar-master.mjs` diz "ainda tem a senha antiga" | A migração não foi aplicada: rode `node scripts/migrar-senhas.mjs --aplicar` antes. |
| Site mostra "permissão negada" | Regras novas publicadas com o site antigo ainda no ar: publique o código novo (5.1). |
| Script de migração diz "e-mail já pertence a outro usuário do Auth" | Já existe uma conta com esse e-mail no Authentication com outro id: apague-a em Authentication → Usuários e rode a migração de novo. |

## Segredos: resumo

- Conta de serviço (`.json`) e pepper: **nunca** no git, no chat ou em print. O `.gitignore` já ignora
  arquivos `.env*` e `*service-account*.json`, mas o mais seguro é guardar fora da pasta do projeto.
- Se a conta de serviço vazar: console do Google Cloud → IAM → Contas de serviço → apague a chave e gere
  outra (passo 2 e 4).
