import test from "node:test";
import assert from "node:assert/strict";
import { prepararPeriodoOcupacaoMensal, agruparDatasOcupacao, calcularOcupacaoMensal } from "../assistenteOcupacaoMensal.mjs";

const a = (data, horario, duracao, status, extra = {}) => ({ data, horario, duracao, status, ...extra });
const semBloqueios = (periodo) =>
  Object.fromEntries(periodo.dias.map(({ data }) => [data, []]));

test("30 de novembro destaca dezembro inteiro, respeitando dias especiais", () => {
  const periodo = prepararPeriodoOcupacaoMensal("2026-11-30", "2026-12-31");
  assert.equal(periodo.titulo, "Dezembro de 2026");
  assert.equal(periodo.inicio, "2026-12-01");
  assert.equal(periodo.fim, "2026-12-31");
  assert.equal(periodo.parcial, false);
  assert.equal(periodo.dias.some((d) => d.data === "2026-12-15"), false);
  assert.equal(periodo.dias.some((d) => d.data === "2026-12-25"), false);
  assert.equal(periodo.dias.some((d) => d.data === "2026-12-14"), true);
  assert.equal(periodo.dias.some((d) => d.data === "2026-12-20"), true);
  assert.deepEqual(periodo.dias.find((d) => d.data === "2026-12-16")?.janelas,
    [{ inicioMinuto: 540, encerramentoMinuto: 720 },
     { inicioMinuto: 780, encerramentoMinuto: 1200 }]);
  assert.deepEqual(periodo.dias.find((d) => d.data === "2026-12-24")?.janelas,
    [{ inicioMinuto: 420, encerramentoMinuto: 960 }]);
  const grupos = agruparDatasOcupacao(periodo);
  assert.ok(grupos.length >= 4 && grupos.length <= 5);
  assert.equal(grupos.flat().length, periodo.dias.length);
  for (const grupo of grupos) {
    assert.ok(grupo.length <= 7);
    assert.ok(Date.parse(grupo.at(-1)) - Date.parse(grupo[0]) <= 6 * 86400000);
  }
});

test("dentro do mês considera apenas período futuro, sem presumir bloqueios passados", () => {
  const periodo = prepararPeriodoOcupacaoMensal("2026-12-19", "2027-01-19");
  assert.equal(periodo.titulo, "Dezembro de 2026");
  assert.equal(periodo.parcial, true);
  assert.equal(periodo.inicio, "2026-12-19");
  assert.equal(periodo.dias.some((d) => d.data === "2026-12-18"), false);
  assert.equal(prepararPeriodoOcupacaoMensal("2026-12-29", "2027-01-29").titulo,
    "Dezembro de 2026");
  assert.equal(prepararPeriodoOcupacaoMensal("2027-01-02", "2027-02-02").titulo,
    "Janeiro de 2027");
});

test("calcula pela duração real, subtrai bloqueios e ignora PIX e cancelamentos", () => {
  const periodo = {
    inicio: "2026-12-14", fim: "2026-12-14",
    dias: [{ data: "2026-12-14", janelas: [{ inicioMinuto: 540, encerramentoMinuto: 840 }] }],
  };
  const resultado = calcularOcupacaoMensal({
    periodo,
    agendamentos: [
      a("2026-12-14", "09:00", 60, "confirmado"),
      a("2026-12-14", "10:00", 60, "agendado"),
      a("2026-12-14", "09:30", 30, "realizado"),
      a("2026-12-14", "11:00", 90, "cancelado_cliente"),
      a("2026-12-14", "12:00", 60, "aguardando_pix"),
    ],
    bloqueiosPorData: { "2026-12-14": [
      { inicioMinuto: 660, fimMinuto: 720 },
      { inicioMinuto: 690, fimMinuto: 750 },
    ] },
  });
  assert.equal(resultado.disponivel, true);
  assert.equal(resultado.capacidadeMinutos, 210); // 5h - 1h30, sem dupla contagem
  assert.equal(resultado.reservadosMinutos, 120); // dois atendimentos, terceiro sobreposto
  assert.equal(resultado.percentual.toFixed(1), "57.1");
  assert.equal(resultado.livresMinutos, 90);
});

test("agenda de dezembro calcula capacidade oficial e ocupa 40 por cento com minutos", () => {
  const periodo = {
    inicio:"2026-12-03",fim:"2026-12-03",
    dias:[{data:"2026-12-03",janelas:[{inicioMinuto:600,encerramentoMinuto:900}]}],
  };
  const resultado = calcularOcupacaoMensal({
    periodo, agendamentos:[
      a("2026-12-03","10:00",120,"confirmado"),
      a("2026-12-03","11:00",60,"cancelado_profissional"),
    ], bloqueiosPorData:{"2026-12-03":[]},
  });
  assert.equal(resultado.percentual,40);
});

test("não exibe percentual inventado com bloqueios ou duração desconhecidos", () => {
  const periodo = {
    inicio:"2026-12-03",fim:"2026-12-03",
    dias:[{data:"2026-12-03",janelas:[{inicioMinuto:600,encerramentoMinuto:900}]}],
  };
  assert.equal(calcularOcupacaoMensal({periodo,agendamentos:[],bloqueiosPorData:{}}).disponivel,false);
  assert.equal(calcularOcupacaoMensal({periodo,agendamentos:[
    a("2026-12-03","10:00",null,"confirmado"),
  ],bloqueiosPorData:{"2026-12-03":[]}}).disponivel,false);
  assert.equal(calcularOcupacaoMensal({periodo,agendamentos:[],bloqueiosPorData:{
    "2026-12-03":[{inicioMinuto:600,fimMinuto:900}],
  }}).disponivel,false);
});
