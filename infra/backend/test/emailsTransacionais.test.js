import test from "node:test";
import assert from "node:assert/strict";
import {
  configuracaoEmails, chaveIdempotencia, hashMensagem, montarMensagem,
  planejarAgendamento, validarAgendamentoEmail, HORA, MINUTO,
} from "../src/emailsTransacionais.mjs";
import { atenderReservasPixCliente, mapearReservaCliente } from "../src/reservasPixCliente.js";

const env = {
  RESEND_EMAIL_ENABLED: "true", RESEND_API_KEY: "re_teste",
  RESEND_FROM: "Studio <agenda@example.com>", RESEND_APP_URL: "https://example.com/app",
};
const agora = new Date("2027-01-15T12:00:00Z");
const ativado = new Date("2027-01-14T12:00:00Z");
const dados = {
  clienteId: "cliente-a", status: "confirmado", servico: "Manicure",
  data: "2027-01-15", horario: "11:00", dataCriacao: new Date("2027-01-15T11:00:00Z"),
};

test("envio exige configuração explícita e URL HTTPS", () => {
  assert.equal(configuracaoEmails({}), null);
  assert.equal(configuracaoEmails({ ...env, RESEND_EMAIL_ENABLED: "false" }), null);
  assert.equal(configuracaoEmails({ ...env, RESEND_APP_URL: "http://example.com" }), null);
  assert.equal(configuracaoEmails({ ...env, RESEND_LIMITE_DIARIO: "-1" }), null);
  assert.equal(configuracaoEmails(env).appUrl, "https://example.com/app/");
  assert.equal(configuracaoEmails(env).diario, 100);
});

test("confirmação sem histórico anterior à ativação e lembrete no fuso de São Paulo", () => {
  const eventos = planejarAgendamento(dados, "ag-1", agora, ativado);
  assert.deepEqual(eventos.map(e => e.tipo), ["confirmacao", "lembrete_1h"]);
  assert.equal(eventos[1].enviarApos.toISOString(), "2027-01-15T13:00:00.000Z");
  assert.equal(planejarAgendamento({ ...dados, dataCriacao: new Date("2027-01-01") },
    "ag-1", agora, ativado).some(e => e.tipo === "confirmacao"), false);
  assert.deepEqual(planejarAgendamento({ ...dados, status: "cancelado" }, "ag-1", agora, ativado), []);
});

test("revalida cliente, status, horário e janela antes do lembrete", () => {
  const evento = { tipo: "lembrete_1h", referencia_id: "ag-1", cliente_uid: "cliente-a",
    data_agendamento: "2027-01-15", horario: "11:00" };
  const hora = new Date("2027-01-15T13:00:00Z");
  assert.equal(validarAgendamentoEmail(dados, evento, hora), true);
  assert.equal(validarAgendamentoEmail({ ...dados, clienteId: "outra" }, evento, hora), false);
  assert.equal(validarAgendamentoEmail({ ...dados, status: "cancelado" }, evento, hora), false);
  assert.equal(validarAgendamentoEmail({ ...dados, horario: "12:00" }, evento, hora), false);
  assert.equal(validarAgendamentoEmail(dados, evento, new Date(hora.getTime() + 11 * MINUTO)), false);
  assert.equal(validarAgendamentoEmail(dados, { ...evento, tipo: "confirmacao" },
    new Date(hora.getTime() + HORA)), false);
});

test("mensagens escapam HTML e chaves são estáveis por evento", () => {
  const config = configuracaoEmails(env);
  for (const tipo of ["pix_pendente", "reserva_expirada", "confirmacao", "lembrete_1h"]) {
    const mensagem = montarMensagem(tipo, { ...dados, servico: '<img src=x onerror="x">', venceLocal: "17:30" },
      "cliente@example.com", config);
    assert.ok(!mensagem.html.includes("<img"));
    assert.ok(mensagem.text.includes("https://example.com/app/" + (tipo === "pix_pendente" ? "principal.html" : "meus-agendamentos.html")));
    assert.equal(hashMensagem(mensagem), hashMensagem(mensagem));
    assert.deepEqual(mensagem.to, ["cliente@example.com"]);
  }
  assert.equal(chaveIdempotencia("a"), chaveIdempotencia("a"));
  assert.notEqual(chaveIdempotencia("a"), chaveIdempotencia("b"));
});

test("consulta exige autenticação e usa exclusivamente o UID autenticado", async () => {
  const respostas = [];
  const res = { writeHead: (status) => respostas.push(status), end: (body) => respostas.push(JSON.parse(body)) };
  await atenderReservasPixCliente({ method: "GET", url: "/cliente/reservas-pix?uid=outra" },
    res, {}, { verificarUsuario: async () => { throw new Error("token"); } });
  assert.equal(respostas[0], 401);
  respostas.length = 0;
  let parametros;
  const linha = { id: "reserva", reserva_dados: { nomeServico: "Manicure", emailPagador: "segredo" },
    data_servico: "2027-01-15", horario: "11:00", estado: "pendente", vence_em: agora,
    valor_sinal_centavos: "3000", valor_restante_centavos: "1500" };
  await atenderReservasPixCliente({ method: "GET", url: "/cliente/reservas-pix?uid=outra&tipo=pendentes" },
    res, { query: async (_, p) => { parametros = p; return { rows: [linha] }; } },
    { verificarUsuario: async () => "cliente-a" });
  assert.deepEqual(parametros, ["cliente-a", "pendentes", 0]);
  assert.equal(respostas[0], 200);
  assert.equal(respostas[1].reservas[0].valorSinalCentavos, 3000);
  assert.ok(!JSON.stringify(respostas).includes("segredo"));
  assert.equal(mapearReservaCliente(linha, "historico").podeContinuar, false);
});
