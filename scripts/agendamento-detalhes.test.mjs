import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  acoesClienteDetalhes, acoesProfissionalDetalhes, camposBasicosDetalhes,
  camposFinanceirosDetalhes, formatarDataDetalhes, rotuloStatusDetalhes,
} from "../agendamentoDetalhes.mjs";

const acoes = (itens) => itens.map((item) => item.action);

test("cliente só cancela um agendamento ativo e futuro; reagendamento permanece controlado", () => {
  assert.deepEqual(acoes(acoesClienteDetalhes({ status: "confirmado", futuro: true })), ["whatsapp", "cancelar"]);
  assert.deepEqual(acoes(acoesClienteDetalhes({ status: "confirmado", futuro: false })), ["whatsapp"]);
  assert.deepEqual(acoes(acoesClienteDetalhes({ status: "reagendado", futuro: true, permitirReagendar: true })),
    ["whatsapp", "reagendar", "cancelar"]);
  for (const status of ["concluido", "realizado", "cancelado_cliente", "cancelado_profissional", "desconhecido"]) {
    assert.deepEqual(acoes(acoesClienteDetalhes({ status, futuro: true, permitirReagendar: true })), []);
  }
});

test("profissional recebe somente ações disponíveis para o estado e recursos do atendimento", () => {
  const completo = { temTelefone: true, temServico: true, alterarServicoDisponivel: true };
  assert.deepEqual(acoes(acoesProfissionalDetalhes({ ...completo, status: "confirmado" })),
    ["whatsapp", "alterar-servico", "reagendar", "concluir", "cancelar"]);
  assert.deepEqual(acoes(acoesProfissionalDetalhes({ ...completo, status: "concluido" })), ["whatsapp"]);
  assert.deepEqual(acoes(acoesProfissionalDetalhes({ ...completo, status: "cancelado_profissional" })), ["whatsapp"]);
  assert.deepEqual(acoes(acoesProfissionalDetalhes({ status: "agendado", possuiPix: true })), ["cancelar"]);
  assert.deepEqual(acoes(acoesProfissionalDetalhes({ status: "confirmado", operacaoPixPendente: true })), ["cancelar"]);
  assert.deepEqual(acoes(acoesProfissionalDetalhes({ status: "desconhecido" })), []);
});

test("datas, status e valores mantêm o formato da agenda", () => {
  assert.equal(formatarDataDetalhes("2026-12-29"), "29/12/2026");
  assert.equal(rotuloStatusDetalhes("concluido"), "Concluído");
  assert.deepEqual(camposBasicosDetalhes({ servico: "Manicure", status: "confirmado", data: "2026-12-29", horario: "13:00:00" }),
    [["Serviço", "Manicure"], ["Status", "Confirmado"], ["Data", "29/12/2026"], ["Horário", "13:00"]]);
  const valores = camposFinanceirosDetalhes({ precoSnapshot: 45, pixCobrancaId: "pix", valorSinalCentavos: 2000, valorRestanteCentavos: 2500 });
  assert.deepEqual(valores.map(([nome]) => nome), ["Valor total", "Sinal PIX", "Restante no atendimento"]);
  assert.match(valores[2][1], /25,00/);
  assert.deepEqual(camposFinanceirosDetalhes({}), []);
});

test("as três entradas usam a mesma ficha e o perfil administrativo verifica o vínculo", async () => {
  const ler = (arquivo) => readFile(new URL("../" + arquivo, import.meta.url), "utf8");
  const [cliente, agenda, perfil, pagina, conta, modal] = await Promise.all([
    ler("meu-perfil.js"), ler("admin-agendamentos.js"), ler("admin-clientes.js"),
    ler("meus-agendamentos.html"), ler("meu-perfil.html"), ler("agendamentoDetalhes.mjs"),
  ]);
  assert.match(cliente, /criarModalDetalhesAgendamento\(/);
  assert.match(agenda, /criarModalDetalhesAgendamento\(/);
  assert.match(perfil, /abrirDetalhesProfissionalIncorporado\(/);
  assert.match(agenda, /await verificarAcessoAdmin\(usuario\)/);
  assert.match(agenda, /obterClienteId\(snapshot\.data\(\)\) !== cliente\.id/);
  assert.match(modal, /setAttribute\("role", "dialog"\)/);
  assert.match(modal, /evento\.key === "Escape"/);
  assert.match(pagina, /<title>Meus Agendamentos/);
  assert.doesNotMatch(conta, /id="container-atendimentos"/);
});
