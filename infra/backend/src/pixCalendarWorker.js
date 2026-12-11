export const URL_APPS_SCRIPT = "https://script.google.com/macros/s/AKfycbzOxH8NT960XH0HSmuq5MPDzXkijMVVymGAWD_8_eFcNzfTKfadnnoy-plj_GCtPCnFcw/exec";

/**
 * Classificação segura: sem imprimir mensagem original, URLs, payload ou token.
 * As tentativas e a fila durável permanecem inalteradas.
 */
export function classificarFalhaPixCalendar(erro) {
  const codigo = String(erro?.codigo ?? erro?.code ?? "").trim();
  if (/^[A-Z][A-Z0-9_]{2,69}$/.test(codigo)) return codigo;
  if (["AbortError", "TimeoutError"].includes(erro?.name) ||
      /timeout|timed out|abort/i.test(String(erro?.message ?? ""))) return "CALENDAR_TIMEOUT";
  const mensagem = String(erro?.message ?? "");
  const http = /^Apps Script respondeu HTTP ([1-5][0-9]{2})$/.exec(mensagem);
  if (http) return "GAS_HTTP_" + http[1];
  if (mensagem === "Apps Script nao retornou confirmacao") return "GAS_SEM_CONFIRMACAO";
  if (mensagem === "Apps Script nao confirmou sucesso") return "GAS_RESPOSTA_INVALIDA";
  if (mensagem === "Apps Script informou falha na sincronizacao") return "GAS_RESPONDEU_FALHA";
  if (mensagem === "Data do evento Calendar invalida") return "CALENDAR_DATA_INVALIDA";
  return "CALENDAR_FALHA_SEM_CODIGO";
}

function obterDataIso(evento) {
  // Na fila real, o SELECT entrega um alias formatado pelo PostgreSQL.
  const data = evento.data_servico_iso ?? evento.data_servico;
  if (typeof data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data)) return data;
  if (data instanceof Date && Number.isFinite(data.getTime())) {
    // Fallback para chamadas/testes que recebam Date: usa componentes UTC,
    // nunca a representação textual local da data.
    return [
      String(data.getUTCFullYear()).padStart(4, "0"),
      String(data.getUTCMonth() + 1).padStart(2, "0"),
      String(data.getUTCDate()).padStart(2, "0")
    ].join("-");
  }
  throw new Error("Data do evento Calendar invalida");
}

export function montarPayloadCalendar(evento) {
  return {
    acao: "AGENDAR",
    nomeCliente: evento.nome_cliente,
    servico: evento.servico,
    dataInicio: `${obterDataIso(evento)}T${String(evento.horario).slice(0, 5)}:00`,
    duracaoMinutos: Number(evento.duracao_minutos),
    eventId: evento.event_id
  };
}

export function montarPayloadCancelamentoCalendar(evento) {
  return {
    acao: "CANCELAR",
    eventId: evento.calendar_event_id
  };
}

async function enviarAcaoCalendar(payload, fetcher = fetch) {
  const resposta = await fetcher(URL_APPS_SCRIPT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  });
  if (!resposta.ok) throw new Error(`Apps Script respondeu HTTP ${resposta.status}`);
  const texto = typeof resposta.text === "function" ? await resposta.text() : "";
  if (!texto.trim()) throw new Error("Apps Script nao retornou confirmacao");
  if (texto.trim()) {
    let corpo;
    try { corpo = JSON.parse(texto); } catch { corpo = null; }
    if (!corpo || typeof corpo !== "object" || corpo.ok !== true) {
      throw new Error("Apps Script nao confirmou sucesso");
    }
    if (corpo && typeof corpo === "object") {
      const status = String(corpo.status || "").toLowerCase();
      if (
        corpo.ok === false || corpo.success === false || corpo.sucesso === false ||
        corpo.error || corpo.erro || ["error", "erro", "falha", "failed"].includes(status)
      ) throw new Error("Apps Script informou falha na sincronizacao");
    } else if (/exception|script function .* not found/i.test(texto)) {
      throw new Error("Apps Script informou falha na sincronizacao");
    }
  }
  return payload;
}

export async function enviarEventoCalendar(evento, fetcher = fetch) {
  const payload = montarPayloadCalendar(evento);
  return enviarAcaoCalendar(payload, fetcher);
}

async function obterDetalhesAgendamento(agendamentoId) {
  const { getApps, initializeApp, applicationDefault } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  if (!getApps().length) initializeApp({ credential: applicationDefault(), projectId: "isabele-nails-app" });
  const documento = await getFirestore().collection("agendamentos").doc(agendamentoId).get();
  if (!documento.exists) {
    throw Object.assign(new Error("Agendamento ausente no Firestore"), {
      code: "CALENDAR_AGENDAMENTO_AUSENTE"
    });
  }
  const dados = documento.data();
  const data = String(dados.data || "");
  const horario = String(dados.horario || "").slice(0, 5);
  const nomeCliente = String(dados.nomeCliente || "");
  const servico = String(dados.servico || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(horario) || !nomeCliente || !servico) {
    throw new Error("Dados insuficientes para localizar evento na agenda");
  }
  return { dataInicio: data + "T" + horario + ":00", nomeCliente, servico };
}

export async function enviarCancelamentoCalendar(evento, fetcher = fetch, obterDados = obterDetalhesAgendamento) {
  const payload = montarPayloadCancelamentoCalendar(evento);
  if (!payload.eventId) throw new Error("Identificador do evento Calendar ausente");
  if (evento.agendamento_id) {
    try {
      // Mantem os dados atuais do Firestore como primeira fonte.
      Object.assign(payload, await obterDados(evento.agendamento_id));
    } catch (erro) {
      if (erro?.code !== "CALENDAR_AGENDAMENTO_AUSENTE") throw erro;

      // Cancelamentos historicos podem nao ter mais o documento no Firestore.
      // A outbox possui o snapshot original, inclusive depois de dispensada.
      const data = String(evento.origem_data_servico_iso || "");
      const horario = String(evento.origem_horario || "").slice(0, 5);
      const nomeCliente = String(evento.origem_nome_cliente || "").trim();
      const servico = String(evento.origem_servico || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data) ||
          !/^\d{2}:\d{2}$/.test(horario) || !nomeCliente || !servico) {
        throw new Error("Agendamento ausente no Firestore e sem dados historicos no Calendar");
      }
      Object.assign(payload, {
        nomeCliente, servico, dataInicio: data + "T" + horario + ":00"
      });
    }
  }
  return enviarAcaoCalendar(payload, fetcher);
}

async function obterEventoPendente(pool) {
  const conexao = await pool.connect();
  try {
    await conexao.query("BEGIN");
    const resultado = await conexao.query(`
      WITH proximo AS (
        SELECT id
        FROM public.pix_calendar_outbox
        WHERE (
          (status = 'pendente' AND proxima_tentativa_em <= NOW())
          OR (status = 'enviando' AND bloqueado_ate <= NOW())
        )
          AND data_servico >= CURRENT_DATE
          AND NOT EXISTS (
            SELECT 1 FROM public.agendamento_cancelamentos AS cancelamento
            WHERE cancelamento.agendamento_id = pix_calendar_outbox.agendamento_id
              AND cancelamento.estado IN ('concluida', 'solicitada')
          )
        ORDER BY criado_em
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE public.pix_calendar_outbox AS fila
      SET status = 'enviando',
          tentativas = tentativas + 1,
          bloqueado_ate = NOW() + INTERVAL '1 minute',
          atualizado_em = NOW()
      FROM proximo
      WHERE fila.id = proximo.id
      RETURNING fila.*,
                TO_CHAR(fila.data_servico, 'YYYY-MM-DD') AS data_servico_iso
    `);
    await conexao.query("COMMIT");
    return resultado.rows[0] || null;
  } catch (erro) {
    // A entrega é at least once: timeout após uma gravação pode gerar retry
    // com o mesmo eventId. Evitar duplicidade externa depende do Apps Script
    // reutilizar esse ID; o código do script não está neste repositório.
    await conexao.query("ROLLBACK").catch(() => {});
    throw erro;
  } finally {
    conexao.release();
  }
}

export async function processarProximaSincronizacaoCalendar(pool, enviar = enviarEventoCalendar, diagnosticar = null, { limitar = false } = {}) {
  const evento = await obterEventoPendente(pool);
  if (!evento) return { processado: false };
  try {
    await enviar(evento);
    await pool.query(`
      UPDATE public.pix_calendar_outbox
      SET status = 'enviado', enviado_em = NOW(), bloqueado_ate = NULL,
          ultimo_erro = NULL, atualizado_em = NOW()
      WHERE id = $1 AND status = 'enviando'
    `, [evento.id]);
    return { processado: true, enviado: true, eventId: evento.event_id };
  } catch (erro) {
    const revisar = limitar && Number(evento.tentativas) >= 8;
    const atrasoSegundos = revisar ? null : Math.min(3600, 30 * (2 ** Math.min(evento.tentativas - 1, 7)));
    await pool.query(`
      UPDATE public.pix_calendar_outbox
      SET status = 'pendente', bloqueado_ate = NULL,
          proxima_tentativa_em = CASE WHEN $2::integer IS NULL THEN 'infinity'::timestamptz
            ELSE NOW() + ($2::integer * INTERVAL '1 second') END,
          ultimo_erro = $3, atualizado_em = NOW()
      WHERE id = $1 AND status = 'enviando'
    `, [evento.id, atrasoSegundos, revisar ? "CALENDAR_REVISAO_NECESSARIA:" + classificarFalhaPixCalendar(erro) : String(erro?.message || "Falha de sincronizacao").slice(0, 300)]);
    if (typeof diagnosticar === "function") {
      diagnosticar({ filaId: Number(evento.id), tentativa: Number(evento.tentativas),
        codigo: classificarFalhaPixCalendar(erro), proximaTentativaSegundos: atrasoSegundos });
    }
    return { processado: true, enviado: false, eventId: evento.event_id };
  }
}

async function obterCancelamentoCalendarPendente(pool) {
  const conexao = await pool.connect();
  try {
    await conexao.query("BEGIN");
    const resultado = await conexao.query(`
      WITH proximo AS (
        SELECT cancelamento.agendamento_id,
               origem.nome_cliente AS origem_nome_cliente,
               origem.servico AS origem_servico,
               TO_CHAR(origem.data_servico, 'YYYY-MM-DD') AS origem_data_servico_iso,
               TO_CHAR(origem.horario, 'HH24:MI') AS origem_horario
        FROM public.agendamento_cancelamentos AS cancelamento
        LEFT JOIN public.pix_calendar_outbox AS origem
          ON origem.agendamento_id = cancelamento.agendamento_id
        WHERE cancelamento.estado = 'concluida'
          AND cancelamento.calendar_event_id IS NOT NULL
          AND (
            (cancelamento.calendar_estado = 'pendente'
              AND cancelamento.calendar_proxima_tentativa_em <= NOW())
            OR (cancelamento.calendar_estado = 'enviando'
              AND cancelamento.calendar_bloqueado_ate <= NOW())
          )
          -- Apenas criacao em andamento com lease valido impede CANCELAR.
          -- Uma criacao ainda pendente nao precisa ser enviada primeiro.
          AND NOT EXISTS (
            SELECT 1
            FROM public.pix_calendar_outbox AS criacao
            WHERE criacao.agendamento_id = cancelamento.agendamento_id
              AND criacao.status = 'enviando'
              AND criacao.bloqueado_ate > NOW()
          )
        ORDER BY cancelamento.criado_em
        FOR UPDATE OF cancelamento SKIP LOCKED
        LIMIT 1
      ),
      dispensadas AS (
        -- Na mesma transacao, impede criacao atrasada de evento cancelado.
        UPDATE public.pix_calendar_outbox AS criacao
        SET status = 'dispensado', bloqueado_ate = NULL,
            ultimo_erro = NULL, atualizado_em = NOW()
        FROM proximo
        WHERE criacao.agendamento_id = proximo.agendamento_id
          AND (
            criacao.status = 'pendente'
            OR (criacao.status = 'enviando'
                AND (criacao.bloqueado_ate IS NULL OR criacao.bloqueado_ate <= NOW()))
          )
        RETURNING criacao.id
      )
      UPDATE public.agendamento_cancelamentos AS fila
      SET calendar_estado = 'enviando',
          calendar_tentativas = calendar_tentativas + 1,
          calendar_bloqueado_ate = NOW() + INTERVAL '1 minute',
          atualizado_em = NOW()
      FROM proximo
      WHERE fila.agendamento_id = proximo.agendamento_id
      RETURNING fila.*,
                proximo.origem_nome_cliente,
                proximo.origem_servico,
                proximo.origem_data_servico_iso,
                proximo.origem_horario
    `);
    await conexao.query("COMMIT");
    return resultado.rows[0] || null;
  } catch (erro) {
    await conexao.query("ROLLBACK").catch(() => {});
    throw erro;
  } finally {
    conexao.release();
  }
}

export async function processarProximoCancelamentoCalendar(pool, enviar = enviarCancelamentoCalendar, diagnosticar = null, { limitar = false } = {}) {
  const evento = await obterCancelamentoCalendarPendente(pool);
  if (!evento) return { processado: false };
  try {
    await enviar(evento);
    await pool.query(`
      UPDATE public.agendamento_cancelamentos
      SET calendar_estado = 'enviado', calendar_enviado_em = NOW(),
          calendar_bloqueado_ate = NULL, calendar_ultimo_erro = NULL,
          atualizado_em = NOW()
      WHERE agendamento_id = $1 AND calendar_estado = 'enviando'
    `, [evento.agendamento_id]);
    return { processado: true, enviado: true, eventId: evento.calendar_event_id };
  } catch (erro) {
    const revisar = limitar && Number(evento.calendar_tentativas) >= 8;
    const atraso = revisar ? null : Math.min(3600, 30 * (2 ** Math.min(evento.calendar_tentativas - 1, 7)));
    await pool.query(`
      UPDATE public.agendamento_cancelamentos
      SET calendar_estado = 'pendente', calendar_bloqueado_ate = NULL,
          calendar_proxima_tentativa_em = CASE WHEN $2::integer IS NULL THEN 'infinity'::timestamptz
            ELSE NOW() + ($2::integer * INTERVAL '1 second') END,
          calendar_ultimo_erro = $3, atualizado_em = NOW()
      WHERE agendamento_id = $1 AND calendar_estado = 'enviando'
    `, [evento.agendamento_id, atraso, revisar ? "CALENDAR_REVISAO_NECESSARIA:" + classificarFalhaPixCalendar(erro) : String(erro?.message || "Falha ao cancelar evento").slice(0, 300)]);
    if (typeof diagnosticar === "function") {
      diagnosticar({ tentativa: Number(evento.calendar_tentativas),
        codigo: classificarFalhaPixCalendar(erro), proximaTentativaSegundos: atraso });
    }
    return { processado: true, enviado: false, eventId: evento.calendar_event_id };
  }
}

export function iniciarWorkerPixCalendar(pool, dependencies = {}) {
  // Injeção é feita apenas pelo backend, nunca pelo request do cliente.
  const enviarCriacao = dependencies.enviarCriacao || enviarEventoCalendar;
  const enviarCancelamento = dependencies.enviarCancelamento || enviarCancelamentoCalendar;
  const transporteCriacao = dependencies.enviarCriacao ? "oauth-direto" : "apps-script";
  const transporteCancelamento = dependencies.enviarCancelamento ? "oauth-direto" : "apps-script";
  const logTecnico = (fase, transporte) => (evento) => {
    // Sem IDs de cliente, evento Google ou textos brutos de exceção.
    const fila = Number.isSafeInteger(evento.filaId) ? " fila=" + evento.filaId : "";
    const tentativa = Number.isSafeInteger(evento.tentativa) ? evento.tentativa : 0;
    console.warn("[PIX Calendar] falha fase=" + fase + " transporte=" + transporte +
      fila + " tentativa=" + tentativa + " codigo=" + evento.codigo +
      (evento.proximaTentativaSegundos === null ? " revisao_necessaria=true" : " nova_tentativa_s=" + evento.proximaTentativaSegundos));
  };
  let ocupado = false;
  const executar = async () => {
    if (ocupado) return;
    ocupado = true;
    try {
      await processarProximaSincronizacaoCalendar(
        pool, enviarCriacao, logTecnico("criacao", transporteCriacao), { limitar: !!dependencies.enviarCriacao },
      );
      await processarProximoCancelamentoCalendar(
        pool, enviarCancelamento, logTecnico("cancelamento", transporteCancelamento), { limitar: !!dependencies.enviarCancelamento },
      );
    } catch (erro) {
      console.error("[PIX Calendar] Worker indisponivel:", erro.message);
    } finally {
      ocupado = false;
    }
  };
  const timer = setInterval(executar, 5000);
  timer.unref?.();
  executar();
  return () => clearInterval(timer);
}

