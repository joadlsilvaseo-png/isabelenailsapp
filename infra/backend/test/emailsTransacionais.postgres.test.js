// Executar somente em banco descartável criado para este teste.
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { descobrirPix, reservarFila, processarEmailTransacional } from "../src/emailsTransacionaisWorker.js";
import { atenderReservasPixCliente } from "../src/reservasPixCliente.js";
import { configuracaoEmails } from "../src/emailsTransacionais.mjs";

test("fila PIX, deduplicação e envio simulado no PostgreSQL", {
  skip: !process.env.EMAIL_TEST_DATABASE_URL,
}, async () => {
  const pool = new pg.Pool({ connectionString: process.env.EMAIL_TEST_DATABASE_URL });
  try {
    const { rows: [db] } = await pool.query("SELECT current_database() AS nome");
    assert.equal(db.nome, "isabele_email_ci", "Banco descartável obrigatório");
    await pool.query(`
      CREATE TABLE public.pix_cobrancas (
        id UUID PRIMARY KEY, cliente_uid TEXT, mp_environment TEXT, mp_order_id TEXT,
        estado TEXT, pago_em TIMESTAMPTZ, agendamento_id TEXT, reserva_dados JSONB,
        valor_sinal_centavos BIGINT DEFAULT 3000, valor_restante_centavos BIGINT DEFAULT 1000
      );
      CREATE TABLE public.pix_reservas (
        id UUID PRIMARY KEY, cobranca_id UUID, cliente_uid TEXT, estado TEXT,
        vence_em TIMESTAMPTZ, data_servico DATE, inicio_minuto INTEGER, criado_em TIMESTAMPTZ DEFAULT NOW()
      );
      INSERT INTO public.pix_cobrancas (id, cliente_uid, mp_environment, mp_order_id, estado, pago_em, agendamento_id, reserva_dados) VALUES
        ('10000000-0000-0000-0000-000000000001','a','production','mp1','pendente',NULL,NULL,'{"nomeServico":"Manicure"}'),
        ('10000000-0000-0000-0000-000000000002','b','test','mp2','pendente',NULL,NULL,'{}'),
        ('10000000-0000-0000-0000-000000000003','c','production','mp3','expirada',NULL,NULL,'{}');
      INSERT INTO public.pix_reservas (id, cobranca_id, cliente_uid, estado, vence_em, data_servico, inicio_minuto) VALUES
        ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','a','reservada',NOW()+INTERVAL '5 minutes','2027-01-15',600),
        ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','b','reservada',NOW()+INTERVAL '5 minutes','2027-01-15',600),
        ('20000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000003','c','expirada',NOW()-INTERVAL '1 minute','2027-01-15',600);
    `);
    let resposta;
    const res = { writeHead: () => {}, end: corpo => { resposta = JSON.parse(corpo); } };
    await atenderReservasPixCliente({ method: "GET", url: "/cliente/reservas-pix?tipo=pendentes&uid=b" },
      res, pool, { verificarUsuario: async () => "a" });
    assert.equal(resposta.reservas.length, 1);
    assert.equal(resposta.reservas[0].reservaId, "20000000-0000-0000-0000-000000000001");
    await atenderReservasPixCliente({ method: "GET", url: "/cliente/reservas-pix?tipo=historico" },
      res, pool, { verificarUsuario: async () => "c" });
    assert.equal(resposta.reservas[0].estado, "expirada");
    const ativado = new Date(Date.now() - 3600000);
    await descobrirPix(pool, ativado);
    await descobrirPix(pool, ativado);
    const { rows } = await pool.query("SELECT tipo FROM public.email_transacional_fila ORDER BY tipo");
    assert.deepEqual(rows.map(r => r.tipo), ["pix_pendente", "reserva_expirada"]);
    const config = configuracaoEmails({ RESEND_EMAIL_ENABLED: "true", RESEND_API_KEY: "fake",
      RESEND_FROM: "Studio <agenda@example.com>", RESEND_APP_URL: "https://example.com" });
    const envios = [];
    const servicos = { auth: { getUser: async uid => ({ email: uid + "@example.com" }) } };
    const enviar = async (_, opcoes) => {
      envios.push(opcoes);
      if (envios.length === 1) return { ok: false, status: 429, headers: { get: () => "60" } };
      return { ok: true, status: 200, json: async () => ({ id: "id-simulado" }) };
    };
    for (let i = 0; i < 2; i++) {
      const fila = await reservarFila(pool);
      assert.ok(fila);
      await processarEmailTransacional(pool, servicos, config, fila, enviar);
    }
    await pool.query("UPDATE public.email_transacional_fila SET enviar_apos=NOW() WHERE estado='pendente'");
    const retry = await reservarFila(pool);
    assert.ok(retry);
    await processarEmailTransacional(pool, servicos, config, retry, enviar);
    assert.equal(await reservarFila(pool), null);
    assert.equal(envios.length, 3);
    assert.notEqual(envios[0].headers["Idempotency-Key"], envios[1].headers["Idempotency-Key"]);
    assert.equal(envios[0].headers["Idempotency-Key"], envios[2].headers["Idempotency-Key"]);
    const aceitos = await pool.query("SELECT COUNT(*)::int AS n FROM public.email_transacional_fila WHERE estado='aceito'");
    assert.equal(aceitos.rows[0].n, 2);
    const cota = await pool.query("SELECT COUNT(*)::int AS n FROM public.email_transacional_cota");
    assert.equal(cota.rows[0].n, 3);
  } finally { await pool.end(); }
});
