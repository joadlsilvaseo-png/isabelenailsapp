# Auditoria de instabilidade / PIX Calendar — 11/12/2026

## Evidências de produção entregues na conversa
- API Docker: **0 reinicializações** desde 27/11/2026. Snapshot RAM:
  API 137,5 MiB; PostgreSQL 45,79 MiB. /health 200, conexão PG
  confirmada, resposta local em 0,005881 s.
- Logs: repetidos `[PIX Calendar] Sincronizacao falhou; nova tentativa agendada.`.
  Isso comprova tentativas sem confirmação; **não prova** se foram uma
  ou várias filas, nem qual o motivo.
- A fila `pix_calendar_outbox` processa **criações**; o reagendamento PIX
  pago está em `pix_reagendamentos_pagos`, com outro worker. Sem a
  consulta read-only das duas filas, não atribuir todas as falhas a reagendamentos.

## Correções limitadas
- Logs do worker PIX Calendar passam a informar **fase**, **transporte**
  (`oauth-direto` ou `apps-script`), ID técnico numérico da outbox
  (criações), número de tentativas e **código classificado**, sem nomes,
  e-mails, eventId, payload, URLs ou tokens. As filas/retentativas não
  mudaram, e nenhuma ação Google é disparada pelo diagnóstico.
- `pg.Pool` agora trata falhas em conexões ociosas e limita a espera
  por uma conexão a 10 segundos. Nenhuma alteração de esquema.
- Consultas **GET** do Assistente e Dashboard usam timeout de 12
  segundos e no máximo duas chamadas concorrentes por painel; preservam
  estado parcial ou indisponível em vez de inventar percentuais.
- OAuth, método de criação/cancelamento/reagendamento, idempotência e
  tempos da fila **não foram modificados**.

## Diagnóstico seguro na VPS — SOMENTE LEITURA

Nunca imprimir `docker inspect .Config.Env`, `.env`, segredos OAuth,
IDs de evento nem nomes de clientes no chat.

### 1) Identificar flags efetivas sem revelar credenciais

```bash
API=$(docker ps -q --filter "label=com.docker.compose.service=api" | head -1)
DB=$(docker ps -q --filter "label=com.docker.compose.service=postgres" | head -1)

docker exec "$API" node -e '
const flags = [
 "PIX_CALENDAR_WORKER_ENABLED",
 "PIX_REAGENDAMENTO_PAGO_ENABLED",
 "GOOGLE_CALENDAR_OAUTH_ENABLED",
 "GOOGLE_CALENDAR_DIRECT_WRITE_ENABLED",
 "GOOGLE_CALENDAR_CUTOVER_QUEUE_ENABLED",
 "GOOGLE_CALENDAR_CUTOVER_WORKER_ENABLED",
 "GOOGLE_CALENDAR_DIRECT_CRIAR_PIX_ENABLED",
 "GOOGLE_CALENDAR_DIRECT_CANCELAR_ENABLED",
 "GOOGLE_CALENDAR_DIRECT_REAGENDAR_PAGO_ENABLED",
 "GOOGLE_CALENDAR_DIRECT_REAGENDAR_ISENTO_ENABLED",
 "GOOGLE_CALENDAR_FRONTEND_PWA_READY"
];
for (const f of flags) console.log(f + ": " +
 (process.env[f] === "true" ? "true" : "false/ausente"));
'
```

### 2) Situação das filas sem dados pessoais

```bash
docker exec -i "$DB" sh -c 'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT 'pix_calendar_outbox' AS fila, status AS estado, COUNT(*) AS qtd,
       MAX(tentativas) AS max_tentativas
FROM public.pix_calendar_outbox GROUP BY status ORDER BY status;

SELECT 'pix_reagendamentos_pagos' AS fila, estado, COUNT(*) AS qtd,
       MAX(tentativas) AS max_tentativas
FROM public.pix_reagendamentos_pagos GROUP BY estado ORDER BY estado;

SELECT 'google_calendar_sync_operations' AS fila, estado, COUNT(*) AS qtd,
       MAX(tentativas) AS max_tentativas
FROM public.google_calendar_sync_operations GROUP BY estado ORDER BY estado;

SELECT origem, situacao, COUNT(*) AS total
FROM public.google_calendar_event_links GROUP BY origem, situacao
ORDER BY origem, situacao;
SQL
```

### 3) Identificar classe de falha armazenada sem copiar mensagens

```bash
docker exec -i "$DB" sh -c 'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT status, CASE
  WHEN ultimo_erro ILIKE '%HTTP 401%' THEN 'HTTP_401'
  WHEN ultimo_erro ILIKE '%HTTP 403%' THEN 'HTTP_403'
  WHEN ultimo_erro ILIKE '%HTTP 404%' THEN 'HTTP_404'
  WHEN ultimo_erro ILIKE '%HTTP 429%' THEN 'HTTP_429'
  WHEN ultimo_erro ILIKE '%timeout%' THEN 'TIMEOUT'
  WHEN ultimo_erro ILIKE '%nao confirmou sucesso%' THEN 'RESPOSTA_NAO_CONFIRMADA'
  WHEN ultimo_erro ILIKE '%nao retornou confirmacao%' THEN 'SEM_CONFIRMACAO'
  ELSE 'OUTRO/NAO_INFORMADO'
  END AS classe_erro, COUNT(*) AS ocorrencias, MAX(tentativas) AS max_tentativas
FROM public.pix_calendar_outbox
WHERE status IN ('pendente','enviando') GROUP BY status, classe_erro
ORDER BY ocorrencias DESC, status;
SQL
```

## Publicação: duas camadas independentes
Frontend: Vercel após merge em `main` (versão PWA v44).
**Backend: a VPS NÃO é implantada pelo merge.** Verificar arquivos Compose
efetivos/overlays pela label `com.docker.compose.project.config_files`;
o corte OAuth está em overlays privados, não somente `infra/compose.yaml`.
Usar processo de deploy com preservação integral de flags, backup da imagem,
rollback e sem recriar PostgreSQL. Não utilizar `docker compose up` isolado
nem um checkout novo que substitua as flags do Calendar.

## Como interpretar
- `pix_calendar_outbox` com erros: problema em **criações** PIX; não
  prova falha do reagendamento pago.
- `pix_reagendamentos_pagos` pendente: investigar `estado`,
  `ultimo_erro` privadamente e correspondência no Firestore/Google.
- `google_calendar_sync_operations` em `aguardando_confirmacao`:
  **não reenviar automaticamente** sem conciliação read-only.
- Nenhuma linha deve ser deletada, reapresentada, reativada ou alterada
  apenas a partir desses relatórios. Não mudar flags nem recriar eventos.
