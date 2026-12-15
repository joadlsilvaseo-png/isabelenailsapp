# Bloqueio visual da agenda de 2027 — Isabele Mariana Nails

Solicitação de 09/12/2026: ocultar **janeiro a dezembro de 2027** no frontend
do agendamento até autorização, **sem alterar backend, VPS ou janela móvel**.

- Em 15/12/2026, janeiro foi autorizado: `MESES_2027_ABERTOS_FRONT = ["2027-01"]`. Fevereiro a dezembro continuam ocultos.
- `agendamento.js` deixa de listar os dias dos meses não autorizados de 2027; a mesma tela é usada para
  agendamentos novos e reagendamentos.
- `validarAgendamento` também impede avançar na confirmação do novo frontend
  com uma data bloqueada trazida de storage ou de outro estado de tela.
- `renderizarHorarios` evita buscar horários de uma data bloqueada a partir
  do novo frontend e apresenta um aviso.
- `obterJanelaAgendamento`, as regras semanais e as exceções de dezembro de
  2026 **não foram modificadas**. O Gerenciar Calendário administrativo segue
  igual. Os registros de agendamentos já existentes não são apagados.
- Para abrir outro mês futuramente, adicionar sua chave YYYY-MM à lista após autorização e publicar nova versão de frontend. A janela móvel de um mês permanece em vigor; em 15/12/2026, a data-limite é 15/01/2027, respeitando expediente, bloqueios e disponibilidade.

## Limitação conhecida, aceita neste escopo
Este bloqueio **é apenas visual**. Uma versão antiga do PWA ainda em cache ou
uma chamada direta à API pode continuar usando a janela móvel e criar reservas
de 2027. O backend permanece deliberadamente sem validação adicional.
Não descrever esta mudança como bloqueio de segurança ou como garantia de
indisponibilidade de 2027 para todas as versões.

## Validação
`node --test scripts/agenda-regras.test.mjs`. Verificar visualmente a
presença de datas elegíveis de janeiro e ausência de datas dos demais meses de 2027 nas telas de AGENDAR e REAGENDAR, dezembro/2026 e a
navegação de mês inalterados. Nenhuma reserva real nem cobrança é necessária.
