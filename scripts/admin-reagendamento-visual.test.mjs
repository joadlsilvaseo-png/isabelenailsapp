import test from "node:test";
import assert from "node:assert/strict";
import { ultimoReagendamentoVisual, statusVisualReagendamento } from "../adminReagendamentoVisual.mjs";

test("não mostra histórico em agendamento comum", () => {
  assert.equal(ultimoReagendamentoVisual({ status: "confirmado", data: "2026-12-11" }), null);
  assert.equal(statusVisualReagendamento({ status: "confirmado" }), null);
});

test("reagendamento sem PIX mostra a última origem, destino e instante em São Paulo", () => {
  const doc = {
    status: "reagendado", data: "2026-12-11", horario: "14:15",
    reagendamentoOrigemData: "2026-12-09", reagendamentoOrigemHorario: "10:30",
    reagendadoEm: { toDate: () => new Date("2026-12-10T15:00:00Z") },
  };
  assert.deepEqual(ultimoReagendamentoVisual(doc), {
    origem: "09/12/2026 às 10:30",
    destino: "11/12/2026 às 14:15",
    registradoEm: "10/12/2026, 12:00",
    pixPago: false, registroParcial: false,
  });
  assert.deepEqual(statusVisualReagendamento(doc), { rotulo:"Reagendado", classe:"reagendado" });
});

test("PIX pago é marcado como reagendado sem inventar data anterior", () => {
  const doc = {
    status: "reagendado", data:"2026-12-28", horario:"15:00",
    pixCobrancaId:"pix_x", reagendamentoPixOperacaoId:"op_x",
    reagendadoEm: { seconds: 1796907600 },
  };
  const historico=ultimoReagendamentoVisual(doc);
  assert.equal(historico.origem, null);
  assert.equal(historico.destino, "28/12/2026 às 15:00");
  assert.equal(historico.registroParcial,true);
  assert.equal(historico.pixPago,true);
});

test("atendimento confirmado após reagendamento mantém o status real, mas mostra rótulo visual", () => {
  const doc={status:"confirmado",reagendadoEm:new Date("2026-12-10T15:00:00Z"),
    data:"2026-12-11",horario:"14:15"};
  assert.deepEqual(statusVisualReagendamento(doc), {rotulo:"Reagendado",classe:"reagendado"});
  assert.ok(ultimoReagendamentoVisual(doc));
});

test("concluído e cancelado mantêm seus próprios rótulos, ainda que tenham sido reagendados", () => {
  for (const status of ["concluido","cancelado_cliente","realizado"]) {
    const doc={status,reagendadoEm:{seconds:1796907600}, data:"2026-12-11"};
    assert.equal(statusVisualReagendamento(doc), null);
    assert.ok(ultimoReagendamentoVisual(doc));
  }
});

test("status reagendado sem metadados históricos continua identificável", () => {
  const doc={status:"reagendado",data:"2026-12-11",horario:"14:15"};
  assert.equal(ultimoReagendamentoVisual(doc).registroParcial,true);
  assert.equal(ultimoReagendamentoVisual(doc).registradoEm,"");
});

test("dados malformados não criam horários anteriores fictícios", () => {
  const doc={status:"reagendado", data:"2026-12-11", horario:"99:99",
    reagendamentoOrigemData:"2026-02-31", reagendamentoOrigemHorario:"22:22",
    reagendadoEm: "not-a-date"};
  const item=ultimoReagendamentoVisual(doc);
  assert.equal(item.origem, null);
  assert.equal(item.destino,"11/12/2026");
  assert.equal(item.registradoEm,"");
});
