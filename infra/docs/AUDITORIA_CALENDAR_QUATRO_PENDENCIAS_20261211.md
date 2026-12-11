# Diagnóstico Calendar — quatro criações PIX pendentes em 11/12/2026

## Evidências observadas em produção (somente leitura)

- Outbox `pix_calendar_outbox`: filas **194 (656 tentativas)**, **243 (237)**,
  **249 (195)** e **258 (101)**, 1.189 tentativas no total.
- As quatro possuem operação Google do tipo `criar`, em
  `aguardando_confirmacao`, com `GOOGLE_CALENDAR_SEM_CONFIRMACAO`;
  a outbox retorna `OPERACAO_PENDENTE_REVISAO`.
- **243**: evento remoto encontrado, ativo, com início/fim e marcadores de
  agendamento corretos, lease disponível. Título literal diverge, mas o
  título normalizado com espaços corresponde ao original.
- **194, 249, 258**: evento não encontrado *pelo ID determinístico
  esperado*. Isso não prova ausência em outros IDs ou no legado.
- A fila de reagendamentos PIX pagos tem 12 operações concluídas;
  as quatro operações acima são de **criação de evento PIX**, e não
  prova de reagendamento não sincronizado.

## Correção no código (sem alterar eventos)

O adaptador `googleCalendarEvents.js` monta o título normalizando espaços
em serviço e nome (`trim().replace(/\s+/g, " ")`). A ponte
`googleCalendarDirectBridge.js` comparava contra os textos sem
normalização. A correção aplica **apenas ao título esperado** a mesma
formatação do adaptador e mantém comparação estrita do título remoto,
horários, estado e marcadores privados.

Testes PG17: criação remota simulada seguida de timeout, recuperação
**somente por GET**, sem segunda criação, vínculo e operação concluídos.
Título/horário/marcador realmente divergentes seguem bloqueados.

## Efeito esperado após deploy seguro do backend na VPS

Se o evento 243 permanecer igual ao observado, na próxima tentativa a
ponte poderá confirmá-lo no PG sem novo POST ao Google. As filas 194,
249 e 258 **não** recebem retry de criação, link fictício, alteração de
status nem liberação automática. Confirmação não é garantida até
inspecionar o estado de produção após o deploy.

O merge no GitHub **não atualiza a VPS**. A imagem precisa ser publicada
com overlays/flags OAuth privados, rollback e sem recriar PostgreSQL.

## Comando de validação posterior — somente leitura

```bash
DB=$(docker ps -q --filter "label=com.docker.compose.service=postgres" | head -1)
docker exec -i "$DB" sh -c 'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT o.id AS fila, o.status AS outbox, o.tentativas,
       COALESCE(g.estado,'-') AS operacao_google,
       COUNT(l.agendamento_id) AS vinculos_ativos
FROM public.pix_calendar_outbox o
LEFT JOIN public.google_calendar_sync_operations g
  ON g.agendamento_id=o.agendamento_id AND g.tipo='criar'
LEFT JOIN public.google_calendar_event_links l
  ON l.agendamento_id=o.agendamento_id AND l.situacao='ativo'
WHERE o.id IN (194,243,249,258)
GROUP BY o.id,o.status,o.tentativas,g.estado ORDER BY o.id;
SQL
```

Para as três ausências, é indispensável verificar a situação atual de
cada agendamento no Firestore e pesquisar eventos equivalentes no Google
por data/horário e marcador, em auditoria READ-ONLY, antes de decidir
qualquer recuperação manual. Não apagar, reiniciar tentativas,
recriar eventos, trocar transporte nem remover a trava de idempotência.
