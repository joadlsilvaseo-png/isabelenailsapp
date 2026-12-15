# Bloqueio visual da agenda de 2027 — Isabele Mariana Nails

Solicitação de 09/12/2026: ocultar **janeiro a dezembro de 2027** no frontend
do agendamento até autorização, **sem alterar backend, VPS ou janela móvel**.

- `agendaAno2027Front.mjs` contém a lista `MESES_2027_ABERTOS_FRONT = []`.
- `agendamento.js` deixa de listar os dias de 2027; a mesma tela é usada para
  agendamentos novos e reagendamentos.
- `validarAgendamento` também impede avançar na confirmação do novo frontend
  com uma data bloqueada trazida de storage ou de outro estado de tela.
- `renderizarHorarios` evita buscar horários de uma data bloqueada a partir
  do novo frontend e apresenta um aviso.
- `obterJanelaAgendamento`, as regras semanais e as exceções de dezembro de
  2026 **não foram modificadas**. O Gerenciar Calendário administrativo segue
  igual. Os registros de agendamentos já existentes não são apagados.
- Para abrir um mês futuramente, adicionar `"2027-01"` à lista após
  autorização e publicar uma nova versão de frontend.

## Limitação conhecida, aceita neste escopo
Este bloqueio **é apenas visual**. Uma versão antiga do PWA ainda em cache ou
uma chamada direta à API pode continuar usando a janela móvel e criar reservas
de 2027. O backend permanece deliberadamente sem validação adicional.
Não descrever esta mudança como bloqueio de segurança ou como garantia de
indisponibilidade de 2027 para todas as versões.

## Validação
`node --test scripts/agenda-regras.test.mjs`. Verificar visualmente a
ausência de datas de 2027 nas telas de AGENDAR e REAGENDAR, dezembro/2026 e a
navegação de mês inalterados. Nenhuma reserva real nem cobrança é necessária.

## Atualização autorizada em 15/12/2026
A regra anterior é substituída pela abertura especial compartilhada com a API: 18 a 31/01/2027, inclusive, sem datas de 1 a 17 ou fevereiro em diante. Janela termina em 31/01 durante a abertura; datas passadas, expediente semanal, ocupação, PIX e bloqueios continuam validados. Segunda 18 e domingo 31 não são dias de expediente habitual, portanto os primeiros/últimos dias elegíveis são 19 e 30, salvo exceção explicitamente autorizada. Calendário administrativo permanece independente. Implantar a API antes de promover o frontend; não alterar agendamentos existentes.
