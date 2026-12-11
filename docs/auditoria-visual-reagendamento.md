# Auditoria visual de reagendamento — 11/12/2026

## Comportamento mantido
- Estado `reagendado` já existia no Firestore e no modal da gestão;
  `confirmado` após um reagendamento com metadados é apresentado como
  **Reagendado apenas visualmente** (sem alterar o estado original).
- `concluido`, `realizado` e `cancelado_*` conservam seus estados visuais.
- Ficha administrativa agora exibe o **último reagendamento** conhecido.
  Sem PIX o Firestore grava `reagendamentoOrigemData/Horario`,
  `reagendadoEm` e `reagendadoPor`. PIX pago grava `reagendadoEm`,
  `reagendadoPor` e `reagendamentoPixOperacaoId`, mas não copia a
  data/hora de origem do PostgreSQL para a ficha.
- Se a origem não estiver na ficha, ela é marcada **não disponível**,
  sem inventar histórico ou sincronização do Google Calendar.
- O histórico exibido não é uma trilha de todas as alterações: o esquema
  atual substitui a origem do último reagendamento. Uma trilha completa
  exige persistência explícita e migração/rotina dedicada.

## Achado na sincronização (sem alteração do backend nesta PR)
- Sem PIX pago, `agendamentosIsencaoPix.reagendarComBloqueio` grava
  no Firestore antes de tentar Calendar direto. Falha de Calendar
  é retornada como `sincronizacaoCalendar: "pendente"`, podendo deixar
  o agendamento `reagendado` sem evento Google atualizado.
- Se API direta não estiver habilitada, `agendamento.js` usa Google Apps
  Script com `mode: "no-cors"`; a resposta não comprova que o evento
  foi atualizado, mesmo se o fetch não lançar exceção.
- PIX pago usa fila `public.pix_reagendamentos_pagos` e worker.
  Falhas são anotadas em `ultimo_erro` e tentadas novamente.
- Para diagnosticar faltas reais: comparar registros Firestore,
  `google_calendar_sync_operations`, `google_calendar_event_links`,
  `pix_reagendamentos_pagos` e `pix_calendar_outbox` somente em leitura.
  Inspecionar flags efetivas da VPS sem expor segredos.
- **Esta PR não altera Google, backend, status persistidos nem operações de pagamento.**
