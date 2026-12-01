# Competição dos 5º e 6º anos (tema vermelho)

Terceira competição do JES, separada de Manhã (7º e 8º) e Tarde (9º ao 3º EM).
Internamente usa o código `fund` (`data-turno="fund"`), por isso não depende do horário em que as turmas estudam.

## Como usar
1. No painel (administrador), escolha **5º e 6º** na chave de turno do topo.
2. Cadastre as modalidades e equipes (séries: 5º ano e 6º ano). Cada competição tem seus próprios cadastros, jogos, classificação e Valores Olímpicos.
3. Para mesários só dessa competição: Cadastros > Usuários > Competição = "Só 5º e 6º anos".

## Para ajustar nomes/séries/cores
- `js/app.js` → objeto `TURNOS.fund` (nome, descrição, séries, cor da barra do navegador).
- `css/style.css` → bloco "5º E 6º ANOS: vermelho" (tokens do tema).

## Observações
- Dados antigos (sem `categoria`) continuam sendo da Manhã.
- Os regulamentos (coleção `modalidade_regulamentos`) são por NOME de modalidade, então
  "Futsal" tem o mesmo regulamento nas três competições (comportamento que já existia).

---

# Atualização: Valores Olímpicos públicos, horário de Brasília e contraste

## Valores Olímpicos na classificação
- Nova aba **Valores Olímpicos** (ao lado de Geral e das modalidades) com dois painéis:
  **Histórico** (saldo por equipe, acréscimos, penalidades e a lista de registros com filtros) e **Regulamento**
  (transcrito do documento "Regulamento_JES.docx": Excelência, Respeito e Amizade, Responsabilidade, Compromisso, desempate e registro).
- O histórico só aparece depois que o administrador **libera** os Valores no painel. A "observação" interna dos lançamentos **nunca é publicada**.
- Valores já liberados antes desta versão ganham o histórico automaticamente na próxima vez que um administrador abrir o painel.
- No painel, o campo "Critério" sugere os itens do regulamento (ex.: "Fair Play · Cartão amarelo") e já preenche tipo e pontos.
- Para alterar o texto do regulamento: `js/valores-regulamento.js` (dados em `VALORES_CRITERIOS`).

## Horário oficial de Brasília (`js/hora.js`)
- O site ignora relógio e fuso do aparelho: sincroniza com o cabeçalho HTTP `Date` do próprio servidor do site
  (ou, se falhar, com worldtimeapi.org / timeapi.io) e converte tudo para UTC−3.
- Vale para: contagem regressiva, "hoje", cronômetro das partidas, ordem dos registros e "Hoje/Amanhã".
- Se o relógio do aparelho do mesário estiver errado em 2 min ou mais, o painel avisa.
- Em `file://` (abrindo o HTML direto do disco) a sincronização não funciona; use o site hospedado.

## Transição de turno
- Duração de 4,2 s (antes 1,3 s). Ajuste em `--wipe-dur` (CSS) e nos dois `setTimeout` de `trocarTurno` (js/ui.js).

## Tema 5º e 6º
- Fundo mais escuro (branco sobre ele passa de ~6:1 para ~8:1), textos soltos em branco puro, aba ativa preta,
  hero mais escuro. Verificado por auditoria automática de contraste (WCAG AA 4,5:1) em todas as páginas e no painel.

---

# Correção: horário de Brasília (v2), cronômetro e jogo selecionado

## O que causava o relógio adiantado e o cronômetro "pulando"
A primeira versão do `js/hora.js` somava o cabeçalho HTTP `Age` ao `Date` do servidor. Em hospedagens com CDN o `Date`
já vem atual, então o `Age` era contado em dobro: a hora de Brasília ficava horas adiantada e mudava a cada sincronização,
e o cronômetro (que usa essa hora) "pulava" (ex.: 2 min -> 9 min) ou divergia entre aparelhos.

## Como ficou
- `js/hora.js` (v2) consulta 4 fontes ao mesmo tempo (Date do site, worldtimeapi.org, timeapi.io, cloudflare.com/cdn-cgi/trace),
  **compara-as** e só aceita um valor confirmado por 2 fontes (ou uma API isolada). O `Date` do site sozinho só vale para
  correções de até 5 min. Sem fontes confiáveis, usa o relógio do aparelho (nunca piora o que já havia). `Age` não é mais usado.
- Mudanças menores que 1,5 s no relógio são ignoradas, então o cronômetro não oscila quando o relógio ressincroniza.
- Iniciar/pausar/finalizar partida, trocar de período e registrar lances **esperam a 1ª sincronização** antes de gravar o horário.
- O cronômetro nunca fica negativo e é limitado a 6 h por carimbo (um jogo esquecido rodando não mostra um tempo absurdo).
- Offsets gravados pela versão antiga são descartados (chave nova no localStorage).
- No painel, passe o mouse na pílula "Sincronizado" para ver a hora de Brasília usada e a fonte.
- Depuração: abra o site com `?hora=debug` (mostra as fontes no console) ou `?hora=off` (usa só o relógio do aparelho).

## Partida que já estava rodando
Cronômetros iniciados com a versão com bug têm o carimbo de início errado. Para corrigir uma partida em andamento:
pause e retome o jogo (o tempo é recalculado a partir daí) ou use "Reabrir/zerar" se necessário.

## Jogo ao vivo selecionado
O chip do jogo exibido agora tem anel grosso e uma setinha apontando para o placar expandido (preto com halo branco no tema 5º e 6º).
