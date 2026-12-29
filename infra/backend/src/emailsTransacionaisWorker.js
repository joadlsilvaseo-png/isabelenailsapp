import { randomUUID } from "node:crypto";
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import {
  codigoSeguro, configuracaoEmails, chaveIdempotencia, hashMensagem, montarMensagem,
  planejarAgendamento, validarAgendamentoEmail, HORA,
} from "./emailsTransacionais.mjs";

const INTERVALO = 60_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function firebase() {
  if (!getApps().length) initializeApp({
    credential: applicationDefault(), projectId: "isabele-nails-app",
  });
  return { db: getFirestore(), auth: getAuth() };
}

function diaSaoPaulo(data) {
  const partes = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(data).map(({ type, value }) => [type, value]));
  return `${partes.year}-${partes.month}-${partes.day}`;
}

async function inserirEvento(db, evento) {
  await db.query(`
    INSERT INTO public.email_transacional_fila
      (chave_evento, tipo, referencia_id, cliente_uid, data_agendamento, horario, enviar_apos)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (chave_evento) DO NOTHING
  `, [evento.chave, evento.tipo, evento.referencia, evento.uid,
    evento.data || null, evento.horario || null, evento.enviarApos]);
}

export async function descobrirPix(conexao, ativadoEm) {
  // Só envia após a expiração registrada e conciliada pelo fluxo PIX.
  await conexao.query(`
    INSERT INTO public.email_transacional_fila
      (chave_evento, tipo, referencia_id, cliente_uid, enviar_apos)
    SELECT 'pix_pendente:' || r.id, 'pix_pendente', r.id::text, r.cliente_uid,
           r.vence_em - INTERVAL '10 minutes'
    FROM public.pix_reservas r
    JOIN public.pix_cobrancas c ON c.id = r.cobranca_id AND c.cliente_uid = r.cliente_uid
    WHERE c.mp_environment = 'production' AND c.mp_order_id IS NOT NULL
      AND c.estado = 'pendente' AND c.pago_em IS NULL AND c.agendamento_id IS NULL
      AND r.estado = 'reservada' AND r.vence_em > NOW()
      AND r.vence_em <= NOW() + INTERVAL '10 minutes'
      AND r.vence_em - INTERVAL '10 minutes' >= $1
    ON CONFLICT (chave_evento) DO NOTHING
  `, [ativadoEm]);
  await conexao.query(`
    INSERT INTO public.email_transacional_fila
      (chave_evento, tipo, referencia_id, cliente_uid, enviar_apos)
    SELECT 'reserva_expirada:' || r.id, 'reserva_expirada', r.id::text,
           r.cliente_uid, r.vence_em
    FROM public.pix_reservas r
    JOIN public.pix_cobrancas c ON c.id = r.cobranca_id AND c.cliente_uid = r.cliente_uid
    WHERE c.mp_environment = 'production' AND c.mp_order_id IS NOT NULL
      AND c.estado = 'expirada' AND r.estado = 'expirada'
      AND c.pago_em IS NULL AND c.agendamento_id IS NULL
      AND r.vence_em >= $1 AND r.vence_em > NOW() - INTERVAL '24 hours'
    ON CONFLICT (chave_evento) DO NOTHING
  `, [ativadoEm]);
}

async function descobrirAgendamentos(conexao, db, controle) {
  const agora = new Date();
  // Pequena sobreposição protege contra documentos ainda em propagação.
  const inicio = new Date(Math.max(new Date(controle.ativado_em).getTime(),
    new Date(controle.cursor_agendamentos_em).getTime() - 120_000));
  const fim = new Date(agora.getTime() - 30_000);
  if (fim >= inicio) {
    let consulta = db.collection("agendamentos")
      .where("dataCriacao", ">=", Timestamp.fromDate(inicio))
      .where("dataCriacao", "<=", Timestamp.fromDate(fim))
      .orderBy("dataCriacao").limit(100);
    for (;;) {
      const pagina = await consulta.get();
      for (const doc of pagina.docs) {
        for (const evento of planejarAgendamento(doc.data(), doc.id, agora, controle.ativado_em)) {
          if (evento.tipo === "confirmacao") await inserirEvento(conexao, evento);
        }
      }
      if (pagina.size < 100) break;
      consulta = consulta.startAfter(pagina.docs[pagina.docs.length - 1]);
    }
    await conexao.query(`
      UPDATE public.email_transacional_controle
      SET cursor_agendamentos_em = GREATEST(cursor_agendamentos_em, $1) WHERE id = 1
    `, [fim]);
  }
  // Recalcula a partir da agenda atual, inclusive após reagendamentos.
  const proximos = await db.collection("agendamentos")
    .where("data", ">=", diaSaoPaulo(agora))
    .where("data", "<=", diaSaoPaulo(new Date(agora.getTime() + 48 * HORA)))
    .orderBy("data").get();
  for (const doc of proximos.docs) {
    for (const evento of planejarAgendamento(doc.data(), doc.id, agora, controle.ativado_em)) {
      if (evento.tipo === "lembrete_1h") await inserirEvento(conexao, evento);
    }
  }
}

async function descobrir(pool, db) {
  const conexao = await pool.connect();
  let bloqueou = false;
  try {
    const trava = await conexao.query("SELECT pg_try_advisory_lock(28912610) AS ok");
    bloqueou = trava.rows[0].ok;
    if (!bloqueou) return;
    await conexao.query(`
      INSERT INTO public.email_transacional_controle (id) VALUES (1)
      ON CONFLICT (id) DO NOTHING
    `);
    const { rows: [controle] } = await conexao.query(
      "SELECT * FROM public.email_transacional_controle WHERE id = 1");
    await descobrirPix(conexao, controle.ativado_em);
    await descobrirAgendamentos(conexao, db, controle);
  } finally {
    if (bloqueou) {
      try { await conexao.query("SELECT pg_advisory_unlock(28912610)"); }
      catch { conexao.release(true); return; }
    }
    conexao.release();
  }
}

export async function reservarFila(pool) {
  const token = randomUUID();
  const { rows } = await pool.query(`
    WITH proximo AS (
      SELECT id FROM public.email_transacional_fila
      WHERE enviar_apos <= NOW()
        AND (estado = 'pendente' OR (estado = 'processando' AND lease_ate <= NOW()))
      ORDER BY enviar_apos, id FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE public.email_transacional_fila f
    SET estado = 'processando', lease_token = $1, lease_ate = NOW() + INTERVAL '2 minutes',
        tentativas = tentativas + 1, atualizado_em = NOW()
    FROM proximo WHERE f.id = proximo.id RETURNING f.*
  `, [token]);
  return rows[0] || null;
}

async function finalizar(pool, fila, estado, codigo, provedorId = null, espera = 60) {
  await pool.query(`
    UPDATE public.email_transacional_fila
    SET estado = $3, ultimo_codigo = $4, provedor_id = COALESCE($5, provedor_id),
        aceito_em = CASE WHEN $3 = 'aceito' THEN NOW() ELSE aceito_em END,
        enviar_apos = CASE WHEN $3 = 'pendente' THEN NOW() + ($6 * INTERVAL '1 second') ELSE enviar_apos END,
        lease_token = NULL, lease_ate = NULL, atualizado_em = NOW()
    WHERE id = $1 AND lease_token = $2 AND estado = 'processando'
  `, [fila.id, fila.lease_token, estado, codigo, provedorId, espera]);
}

async function dadosAtuais(pool, db, fila) {
  if (fila.tipo === "pix_pendente" || fila.tipo === "reserva_expirada") {
    if (!UUID.test(fila.referencia_id)) return null;
    const { rows: [r] } = await pool.query(`
      SELECT r.estado AS reserva_estado, r.vence_em, r.data_servico::text AS data,
        r.inicio_minuto, c.estado, c.pago_em, c.agendamento_id, c.mp_order_id,
        c.reserva_dados, c.mp_environment,
        r.vence_em > NOW() AS vigente,
        r.vence_em <= NOW() + INTERVAL '10 minutes' AS perto,
        r.vence_em > NOW() - INTERVAL '24 hours' AS recente
      FROM public.pix_reservas r
      JOIN public.pix_cobrancas c ON c.id = r.cobranca_id AND c.cliente_uid = r.cliente_uid
      WHERE r.id = $1 AND r.cliente_uid = $2
    `, [fila.referencia_id, fila.cliente_uid]);
    if (!r || r.mp_environment !== "production" || !r.mp_order_id ||
        r.pago_em || r.agendamento_id) return null;
    if (fila.tipo === "pix_pendente" &&
      !(r.reserva_estado === "reservada" && r.estado === "pendente" && r.vigente && r.perto)) return null;
    if (fila.tipo === "reserva_expirada" &&
      !(r.reserva_estado === "expirada" && r.estado === "expirada" && r.recente)) return null;
    const minuto = Number(r.inicio_minuto);
    return {
      servico: r.reserva_dados?.nomeServico, data: r.data,
      horario: `${String(Math.floor(minuto / 60)).padStart(2, "0")}:${String(minuto % 60).padStart(2, "0")}`,
      venceLocal: new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
      }).format(new Date(r.vence_em)),
    };
  }
  const doc = await db.collection("agendamentos").doc(fila.referencia_id).get();
  const dados = doc.exists ? doc.data() : null;
  if (!validarAgendamentoEmail(dados, fila)) return null;
  if (dados.origemPagamento === "mercado_pago_pix") {
    if (!UUID.test(String(dados.pixCobrancaId || ""))) return null;
    const { rows: [c] } = await pool.query(`
      SELECT mp_environment, estado, agendamento_id FROM public.pix_cobrancas
      WHERE id = $1 AND cliente_uid = $2
    `, [dados.pixCobrancaId, fila.cliente_uid]);
    // A confirmação Firestore pode preceder alguns instantes o vínculo no PostgreSQL.
    if (c && c.mp_environment === "production" && c.estado === "paga" && !c.agendamento_id) {
      throw Object.assign(new Error("VINCULO_PENDENTE"), { code: "VINCULO_PENDENTE" });
    }
    if (!c || c.mp_environment !== "production" || c.estado !== "paga" ||
        c.agendamento_id !== fila.referencia_id) return null;
  }
  return { servico: dados.servico, data: dados.data, horario: dados.horario };
}

async function reservarCota(pool, fila, mensagemHash, config) {
  const conexao = await pool.connect();
  try {
    await conexao.query("BEGIN");
    await conexao.query("SELECT pg_advisory_xact_lock(28912611)");
    const { rows: [atual] } = await conexao.query(`
      SELECT payload_hash, primeira_tentativa_em,
        primeira_tentativa_em < NOW() - INTERVAL '23 hours' AS antiga
      FROM public.email_transacional_fila
      WHERE id = $1 AND lease_token = $2 AND estado = 'processando' AND lease_ate > NOW()
      FOR UPDATE
    `, [fila.id, fila.lease_token]);
    if (!atual) { await conexao.query("ROLLBACK"); return "lease"; }
    if (atual.antiga || (atual.payload_hash && atual.payload_hash !== mensagemHash)) {
      await conexao.query("ROLLBACK"); return "revisao";
    }
    const { rows: [cota] } = await conexao.query(`
      SELECT COUNT(*) FILTER (WHERE criado_em >=
          (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'))::integer AS dia,
        COUNT(*)::integer AS mes
      FROM public.email_transacional_cota
      WHERE criado_em >= (date_trunc('month', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
    `);
    if (cota.dia >= config.diario || cota.mes >= config.mensal) {
      await conexao.query("ROLLBACK"); return "limite";
    }
    await conexao.query(`
      UPDATE public.email_transacional_fila SET payload_hash = $3,
        primeira_tentativa_em = COALESCE(primeira_tentativa_em, NOW())
      WHERE id = $1 AND lease_token = $2
    `, [fila.id, fila.lease_token, mensagemHash]);
    await conexao.query("INSERT INTO public.email_transacional_cota (fila_id) VALUES ($1)", [fila.id]);
    await conexao.query("COMMIT");
    return "ok";
  } catch (erro) {
    await conexao.query("ROLLBACK").catch(() => {});
    throw erro;
  } finally { conexao.release(); }
}

export async function processarEmailTransacional(pool, servicos, config, fila, enviar = fetch) {
  try {
    // Evita mensagens atrasadas após indisponibilidade ou uma alteração na agenda.
    if (Date.now() - new Date(fila.enviar_apos).getTime() > (fila.tipo === "lembrete_1h" ? 10 * 60_000 : 24 * HORA)) {
      return await finalizar(pool, fila, "cancelado", "PRAZO_ENCERRADO");
    }
    const dados = await dadosAtuais(pool, servicos.db, fila);
    if (!dados) return await finalizar(pool, fila, "cancelado", "EVENTO_INVALIDO");
    let usuario;
    try { usuario = await servicos.auth.getUser(fila.cliente_uid); }
    catch (erro) {
      if (erro.code === "auth/user-not-found") return await finalizar(pool, fila, "cancelado", "USUARIO_AUSENTE");
      throw erro;
    }
    if (usuario.disabled || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(usuario.email || "")) {
      return await finalizar(pool, fila, "cancelado", "EMAIL_INDISPONIVEL");
    }
    const mensagem = montarMensagem(fila.tipo, dados, usuario.email, config);
    const cota = await reservarCota(pool, fila, hashMensagem(mensagem), config);
    if (cota === "lease") return;
    if (cota === "revisao") return await finalizar(pool, fila, "revisao", "REPETICAO_INSEGURA");
    if (cota === "limite") return await finalizar(pool, fila, "pendente", "LIMITE_COTA", null, 3600);
    const resposta = await enviar("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json",
        "Idempotency-Key": chaveIdempotencia(fila.chave_evento) },
      body: JSON.stringify(mensagem),
      signal: AbortSignal.timeout(10_000),
    });
    if (resposta.status === 429 || resposta.status >= 500) {
      const espera = Number(resposta.headers.get("retry-after"));
      return await finalizar(pool, fila, "pendente", "RESEND_TEMPORARIO", null,
        Number.isFinite(espera) && espera > 0 ? Math.min(3600, Math.max(60, espera)) : 300);
    }
    if (!resposta.ok) return await finalizar(pool, fila, "revisao", `RESEND_HTTP_${resposta.status}`);
    const corpo = await resposta.json();
    if (typeof corpo.id !== "string" || !corpo.id) throw Object.assign(new Error(), { code: "RESPOSTA_INCERTA" });
    return await finalizar(pool, fila, "aceito", null, corpo.id);
  } catch (erro) {
    // A chave do provedor é reutilizada em toda tentativa do mesmo evento.
    return await finalizar(pool, fila, "pendente", codigoSeguro(erro), null, 300);
  }
}

export function iniciarWorkerEmailsTransacionais(pool, env = process.env) {
  const config = configuracaoEmails(env);
  if (!config) {
    if (env.RESEND_EMAIL_ENABLED === "true") console.warn("[E-mails] Configuração incompleta; envios desativados.");
    return;
  }
  const servicos = firebase();
  let executando = false;
  const ciclo = async () => {
    if (executando) return;
    executando = true;
    try {
      await descobrir(pool, servicos.db);
      for (let i = 0; i < 20; i++) {
        const fila = await reservarFila(pool);
        if (!fila) break;
        await processarEmailTransacional(pool, servicos, config, fila);
      }
    } catch (erro) {
      console.warn("[E-mails] Ciclo indisponível:", codigoSeguro(erro));
    } finally { executando = false; }
  };
  console.log("[E-mails] Worker transacional ativo.");
  void ciclo();
  setInterval(() => void ciclo(), INTERVALO).unref();
}
