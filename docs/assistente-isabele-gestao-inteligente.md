# Assistente Isabele: Gestão Inteligente (Fase 1)

Escopo: resumo do dia, radar de clientes, mensagens revisadas para WhatsApp e análise semanal, com destaque dinâmico na tela de Gestão.

- Somente frontend. Nenhuma rota ou migração nova, nenhuma mudança em PIX, Calendar, bloqueios ou motor de agendamento.
- Dados: uma leitura da coleção agendamentos e uma leitura da coleção clientes, disponíveis exclusivamente à administradora autorizada.
- Tempo livre: consulta adicional à API já existente /api/pix/disponibilidade, para considerar reservas PIX e bloqueios. Se a consulta falhar, exibir traço e orientação para conferir a agenda.
- Retornos em gel: 21 dias após aplicação concluída, seguindo o mesmo padrão do perfil. Demais serviços: periodicidade derivada de duas visitas concluídas com intervalo entre 14 e 90 dias. Sem agendamento futuro ativo e sem sugerir retornos remotos.
- Mensagens: templates locais, exibidos para revisão e abertura manual do WhatsApp. Nenhuma automação de envio ou IA.
- Ocupação mensal (somente home): calcula minutos reservados de atendimentos agendados, confirmados, reagendados ou concluídos, divididos pela capacidade real das janelas de expediente no período MENOS bloqueios manuais, usando a consulta agrupada existente da API PIX (apenas registros tipo bloqueio; pendências PIX não entram no numerador). Segue as exceções de dezembro de 2026, dias fechados e as janelas segmentadas, sem contar intervalos sobrepostos duas vezes. A partir do dia 25, destaca o mês seguinte SOMENTE quando o último dia estiver totalmente liberado na janela de agendamento (ex.: dezembro em 30/11); no mês vigente usa o período de hoje até o fim do mês para não inventar bloqueios de datas passadas. Falha fechada se API não responder ou houver horários/duração indisponíveis, exibindo "—". Consulta mensal independente da renderização dos indicadores diários/semanais; não altera agenda, pagamentos nem dashboard.
- Meta semanal: comparar atendimentos concluídos na semana atual de terça a sábado (até hoje) com a semana anterior completa de terça a sábado; domingo e segunda preservam o último balanço de terça a sábado. A variação compara o resultado acumulado com a referência completa, não é uma queda definitiva. Sem porcentagem quando a semana anterior teve zero concluídos. O valor dos serviços concluídos é estimado a partir do registro do agendamento, não representa dinheiro efetivamente recebido.
- Sem cache persistente de dados pessoais. Sempre conferir a role de admin em usuarios e autenticação da sessão.
- Se falhar a leitura do Firestore, não exibir números fictícios.

Testes: node --test scripts/assistente-gestao-core.test.mjs scripts/assistente-gestao-ui.test.mjs
Validação manual: admin pode ver os cards; cliente não vê; rota PIX indisponível gera campo de tempo livre sem valor; versão mobile e desktop; links de mensagens somente sob clique.