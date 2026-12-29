import { verificarUsuario, responderFalhaAutenticacao } from "./firebaseAuthDiagnostics.js";

function responder(res, status, dados) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(dados));
}

export function mapearReservaCliente(linha, tipo) {
  const dados = linha.reserva_dados || {};
  return {
    reservaId: linha.id,
    servico: String(dados.nomeServico || "Serviço").slice(0, 120),
    data: linha.data_servico,
    horario: linha.horario,
    estado: linha.estado,
    venceEm: linha.vence_em,
    valorSinalCentavos: Number(linha.valor_sinal_centavos),
    valorRestanteCentavos: Number(linha.valor_restante_centavos),
    podeContinuar: tipo === "pendentes",
  };
}

export async function atenderReservasPixCliente(req, res, pool, dependencias = {}) {
  let uid;
  try {
    uid = await (dependencias.verificarUsuario || verificarUsuario)(req);
  } catch (erro) {
    return responderFalhaAutenticacao(responder, res, erro, "Usuário não autenticado.");
  }

  const url = new URL(req.url, "http://localhost");
  const tipo = url.searchParams.get("tipo") || "pendentes";
  const offsetTexto = url.searchParams.get("offset") || "0";
  if (req.method !== "GET" || !["pendentes", "historico"].includes(tipo) ||
      !/^\d{1,6}$/.test(offsetTexto)) {
    return responder(res, 400, { erro: "Consulta inválida." });
  }
  const offset = Number(offsetTexto);
  try {
    const { rows } = await pool.query(`
      SELECT r.id, r.data_servico::text AS data_servico,
             LPAD((r.inicio_minuto / 60)::text, 2, '0') || ':' ||
               LPAD((r.inicio_minuto % 60)::text, 2, '0') AS horario,
             c.reserva_dados, c.valor_sinal_centavos, c.valor_restante_centavos,
             r.vence_em, c.estado
      FROM public.pix_reservas r
      JOIN public.pix_cobrancas c ON c.id = r.cobranca_id
      WHERE r.cliente_uid = $1 AND c.cliente_uid = $1
        AND c.mp_environment = 'production'
        AND c.pago_em IS NULL AND c.agendamento_id IS NULL
        AND (
          ($2 = 'pendentes' AND r.estado = 'reservada' AND c.estado = 'pendente'
            AND c.mp_order_id IS NOT NULL AND r.vence_em > NOW())
          OR
          ($2 = 'historico' AND r.estado IN ('expirada', 'cancelada')
            AND c.estado IN ('expirada', 'cancelada', 'falha'))
        )
      ORDER BY r.criado_em DESC, r.id DESC
      LIMIT 21 OFFSET $3
    `, [uid, tipo, offset]);
    return responder(res, 200, {
      reservas: rows.slice(0, 20).map((linha) => mapearReservaCliente(linha, tipo)),
      proximoOffset: rows.length > 20 ? offset + 20 : null,
    });
  } catch {
    return responder(res, 503, { erro: "Não foi possível consultar suas reservas agora." });
  }
}
