# Dashboard Isabele | Análise diária de capacidade (novembro/2026)

## Objetivo e escopo
O Dashboard existente mantém receita, atendimentos concluídos, ticket médio,
taxa de cancelamento, gráficos, rankings e filtro próprio de períodos.
A nova seção **Análise da agenda por dia** tem filtro independente de mês/ano,
indicadores de capacidade, mapa de ocupação, tabela de todos os dias, detalhe
de intervalos de **15 minutos** e oportunidades de planejamento.

## Fontes e cálculo
- **Atendimentos**: Firestore `agendamentos`, somente status `agendado`,
  `confirmado`, `reagendado`, `realizado` ou `concluido`. Cancelados e
  pendentes PIX não entram no total de agendamentos ativos/concluídos.
- **Expediente**: `obterJanelasAtendimento(data)`, com exceções oficiais
  de dezembro de 2026, dias fechados e janelas divididas.
- **Bloqueios e reservas**: GET `/api/pix/disponibilidade?datas=...` em grupos
  de no máximo sete datas em até seis dias corridos. Somente datas futuras na
  janela efetivamente liberada. A resposta contém `tipo=bloqueio` e
  `tipo=reserva`. Reservas PIX não são tratadas como pagamentos confirmados.
- **Capacidade**: união dos intervalos de expediente menos a união dos
  bloqueios manuais; agendamentos ocupam minutos efetivos recortados para
  essa capacidade. Sobreposições não são duplicadas.
- **Livre**: capacidade menos os minutos ocupados por agendamentos menos
  reservas PIX adicionais não cobertas por atendimentos (não confundidas
  com a taxa de ocupação confirmada).
- **Ocupação %**: minutos ocupados / capacidade efetiva. Se expediente
  for totalmente bloqueado, não há denominador e a taxa aparece como —.

## Limitações informadas na própria interface
- A API de disponibilidade **não reconstitui bloqueios de dias passados**.
  Dias anteriores mantêm contagem de agendamentos e tempo registrado, mas
  ocupação e grade de 15 minutos aparecem como **não confirmadas**.
- No mês em curso, percentual/capacidade podem ser **parciais**, calculados
  apenas sobre os dias ainda consultáveis e confirmados. A tela identifica
  o recorte, em vez de chamar de ocupação do mês completo.
- Não existe histórico de snapshots de ocupação a cada dia. O mapa diário é
  uma fotografia dos compromissos correntes, **não** um gráfico falso de
  evolução histórica da ocupação. Esse recurso exige coleta de snapshots.
- Falha de consulta de um grupo não produz 0% falso nos dias sem resposta.
- Datas fechadas por regra de código não são reabertas pelo Gerenciar
  Calendário. O painel só sugere **revisar** códigos de expediente no frontend
  e backend. Bloqueios manuais podem ser examinados no calendário existente.
- As sugestões consideram ocupação e capacidade (divulgação, revisão de
  bloqueios manuais, ampliação de expediente e registros em dia fechado).
  Não alteram horários nem pagamentos.

## Segurança e validação
Acesso restrito ao administrador validado em `dashboard.js`; a seção
só é inicializada depois da autorização. Módulos da análise são somente
leitura e não adicionam endpoints nem migrations. Testes em
`scripts/dashboard-agenda.test.mjs` e workflow
`.github/workflows/validar-dashboard-agenda.yml` verificam dias fechados,
períodos especiais, API agrupada, sobreposições, contagens, datas
históricas e preservação do Dashboard anterior.

## UX de navegação no celular
A distribuição diária, a tabela de agendamentos, o detalhamento do dia e as
oportunidades são cards expansíveis nativos `<details>/<summary>`, todos
**recolhidos inicialmente**, com seta que muda de direção. O resumo de
indicadores continua visível. O toque ou teclado no cabeçalho abre/fecha cada
painel sem alterar os dados. Ao selecionar uma data no mapa, tabela ou por
"Ver dia", o detalhamento abre automaticamente e recebe rolagem até o card,
respeitando a preferência por movimento reduzido. Nenhuma ação grava no
calendário.
