import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  construirDiasMes, lotesDeConsulta, analisarDiaAgenda, construirAnaliseMensal,
  resumirAgendaMensal, mesInicialDashboard, duracaoTexto, horaTexto,
} from "../dashboardAgendaCore.mjs";

const data = (dia, horario, duracao, status, extra = {}) => ({
  data: dia, horario, duracao, status, ...extra,
});
const semIntervalos = (dias) => Object.fromEntries(dias.filter(d => d.consultavel)
  .map(d => [d.data, []]));
const diaSimulado = ({ data = "2026-12-28", inicio = 540, fim = 840, agendamentos = [] } = {}) => ({
  data, dia: 28, semana: "seg.", janelas: [{ inicioMinuto: inicio, encerramentoMinuto: fim }],
  agendamentos, consultavel: true, fechadoCodigo: false, passado: false,
});

test("fim de novembro escolhe dezembro completo como referência, sem usar fuso local", () => {
  assert.equal(mesInicialDashboard(new Date("2026-11-30T14:00:00Z")), "2026-12");
  assert.equal(mesInicialDashboard(new Date("2026-11-12T14:00:00Z")), "2026-11");
});

test("31 datas aparecem, inclusive dias fechados, domingos/segundas especiais", () => {
  const dias = construirDiasMes("2026-12", "2026-11-30", "2026-12-31", [
    data("2026-12-25", "10:00", 45, "agendado"),
    data("2026-12-28", "09:00", 90, "confirmado"),
    data("2026-12-28", "10:30", 90, "cancelado_cliente"),
  ]);
  assert.equal(dias.length, 31);
  assert.equal(dias.find(x => x.data === "2026-12-25").fechadoCodigo, true);
  assert.equal(dias.find(x => x.data === "2026-12-25").agendamentos.length, 1);
  assert.equal(dias.find(x => x.data === "2026-12-14").consultavel, true);
  assert.equal(dias.find(x => x.data === "2026-12-20").consultavel, true);
  assert.deepEqual(dias.find(x => x.data === "2026-12-16").janelas,
    [{ inicioMinuto: 540, encerramentoMinuto: 720 },
     { inicioMinuto: 780, encerramentoMinuto: 1200 }]);
  assert.equal(dias.find(x => x.data === "2026-12-28").agendamentos.length, 1);
  assert.equal(dias.find(x => x.data === "2026-12-15").consultavel, false);
});

test("lotes da API têm no máximo 7 dias e vão de uma data à outra dentro de 6 dias", () => {
  const dias = construirDiasMes("2026-12", "2026-11-30", "2026-12-31", []);
  const lotes = lotesDeConsulta(dias);
  assert.equal(lotes.flat().length, 23);
  assert.equal(new Set(lotes.flat()).size, 23);
  for (const lote of lotes) {
    assert.ok(lote.length <= 7);
    assert.ok(Date.parse(lote.at(-1)) - Date.parse(lote[0]) <= 6 * 86400000);
  }
});

test("percentual considera duração real, desconta bloqueios e não duplica sobreposições", () => {
  const dia = diaSimulado({ agendamentos: [
    data("2026-12-28", "09:00", 60, "confirmado"),
    data("2026-12-28", "09:30", 60, "agendado"),
    data("2026-12-28", "12:30", 30, "realizado"),
    data("2026-12-28", "11:00", 100, "cancelado_cliente"), // Não é elegível: vem de construirDiasMes.
  ].slice(0, 3) });
  const resultado = analisarDiaAgenda(dia, [
    { inicioMinuto: 660, fimMinuto: 720, tipo: "bloqueio" },
    { inicioMinuto: 690, fimMinuto: 750, tipo: "bloqueio" },
    { inicioMinuto: 780, fimMinuto: 810, tipo: "reserva" },
  ]);
  assert.equal(resultado.capacidade, 210);  // 5h de expediente menos 1h30 de bloqueio.
  assert.equal(resultado.ocupado, 120);     // 09:00-10:30 mais 12:30-13:00.
  assert.equal(resultado.reservaPix, 30);
  assert.equal(resultado.livre, 60);
  assert.equal(resultado.percentual.toFixed(1), "57.1");
  assert.ok(resultado.slots.length > 0);
  assert.equal(resultado.slots[0].inicio, 540);
  assert.ok(resultado.slots.some(x => x.tipo === "bloqueado"));
  assert.ok(resultado.slots.some(x => x.tipo === "pix"));
  assert.ok(resultado.slots.some(x => x.tipo === "livre"));
});

test("reservas PIX sobrepostas a atendimento não duplicam ocupação nem disponibilidade", () => {
  const dia = diaSimulado({ agendamentos: [
    data("2026-12-28", "09:00", 120, "agendado"),
  ] });
  const r = analisarDiaAgenda(dia, [
    { inicioMinuto: 570, fimMinuto: 630, tipo: "reserva" },
    { inicioMinuto: 660, fimMinuto: 690, tipo: "reserva" },
  ]);
  assert.equal(r.capacidade, 300);
  assert.equal(r.ocupado, 120);
  assert.equal(r.reservaPix, 30);
  assert.equal(r.livre, 150);
  assert.equal(r.percentual, 40);
});

test("consulta faltante, ausência de duração e dias fechados não inventam percentual", () => {
  const dia = diaSimulado();
  assert.equal(analisarDiaAgenda(dia, undefined).confiavel, false);
  const incompleto = analisarDiaAgenda(diaSimulado({ agendamentos: [
    data("2026-12-28", "09:00", null, "confirmado"),
  ] }), []);
  assert.equal(incompleto.horariosInvalidos, true);
  assert.equal(incompleto.percentual, null);
  const fechado = analisarDiaAgenda({ ...dia, fechadoCodigo: true,
    consultavel: false, janelas: [] }, undefined);
  assert.equal(fechado.estado, "Fechado por regra");
  assert.equal(fechado.percentual, null);
  const bloqueado = analisarDiaAgenda(dia, [
    { inicioMinuto: 540, fimMinuto: 840, tipo: "bloqueio" },
  ]);
  assert.equal(bloqueado.capacidade, 0);
  assert.equal(bloqueado.percentual, null);
});

test("visão completa de dezembro só calcula quando todos os dias abertos têm consulta", () => {
  const dias = construirDiasMes("2026-12", "2026-11-30", "2026-12-31", [
    data("2026-12-28", "09:00", 120, "confirmado"),
    data("2026-12-28", "13:00", 60, "reagendado"),
    data("2026-12-25", "10:00", 30, "concluido"),
    data("2026-12-28", "11:00", 30, "cancelado_profissional"),
  ]);
  const analise = construirAnaliseMensal({ mes: "2026-12", hoje: "2026-11-30",
    fimJanela: "2026-12-31", agendamentos: dias.flatMap(d => d.agendamentos),
    intervalosPorData: semIntervalos(dias) });
  assert.equal(analise.resumo.cobertura, "completo");
  assert.equal(analise.resumo.totalReservas, 3);
  assert.equal(analise.dias.find(d => d.data === "2026-12-28").quantidade, 2);
  assert.ok(analise.resumo.capacidade > 0);
  assert.ok(analise.resumo.percentual > 0);
  assert.equal(analise.resumo.oportunidades.some(o =>
    o.data === "2026-12-25" && o.tipo === "atencao"), true);
  const parcial = construirAnaliseMensal({ mes: "2026-12", hoje: "2026-12-18",
    fimJanela: "2026-12-31", agendamentos: [],
    intervalosPorData: semIntervalos(
      construirDiasMes("2026-12", "2026-12-18", "2026-12-31", [])) });
  assert.equal(parcial.resumo.cobertura, "parcial");
  assert.ok(parcial.resumo.diasConsultados < parcial.resumo.diasExpediente);
});

test("sugestões distinguem revisão manual, expansão de código e divulgação", () => {
  const dados = [
    analisarDiaAgenda(diaSimulado({ data: "2026-12-28", agendamentos: [
      data("2026-12-28", "09:00", 215, "agendado"),
    ] }), [{ tipo: "bloqueio", inicioMinuto: 780, fimMinuto: 810 }]),
    analisarDiaAgenda(diaSimulado({ data: "2026-12-29", agendamentos: [
      data("2026-12-29", "09:00", 285, "confirmado"),
    ] }), []),
    analisarDiaAgenda(diaSimulado({ data: "2026-12-30" }), []),
  ];
  const resumo = resumirAgendaMensal(dados, "2026-11-30");
  assert.equal(resumo.oportunidades.find(o => o.data === "2026-12-28")?.tipo, "rever-bloqueio");
  assert.equal(resumo.oportunidades.find(o => o.data === "2026-12-29")?.tipo, "avaliar-expediente");
  assert.equal(resumo.oportunidades.find(o => o.data === "2026-12-30")?.tipo, "divulgar");
});

test("formatação é legível e intervalo tem precisão de 15 minutos", () => {
  assert.equal(horaTexto(555), "09:15");
  assert.equal(duracaoTexto(135), "2h15");
});

test("Dashboard mantém indicadores financeiros e só oferece ações de leitura", async () => {
  const html = await readFile(new URL("../dashboard.html", import.meta.url), "utf8");
  const js = await readFile(new URL("../dashboard.js", import.meta.url), "utf8");
  const ui = await readFile(new URL("../dashboardAgendaUI.mjs", import.meta.url), "utf8");
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../dashboard-agenda.css", import.meta.url), "utf8");
  for (const id of ["dashboard-revenue", "dashboard-completed", "dashboard-evolution-chart",
      "dashboard-top-clients", "dashboard-data-sections"]) assert.ok(html.includes('id="' + id + '"'));
  for (const id of ["dashboard-agenda", "da-ocupacao", "da-agendamentos", "da-dias", "da-mapa",
      "da-detalhe", "da-detalhe-grade", "da-oportunidades", "da-mes"]) assert.ok(html.includes('id="' + id + '"'));
  assert.match(js, /import\("\.\/dashboardAgendaUI\.mjs\?v=3"\)/);
  assert.match(ui, /\/api\/pix\/disponibilidade/);
  assert.match(ui, /url\.searchParams\.set\("datas", datas\.join\(","\)\)/);
  assert.doesNotMatch(ui, /fetch\([^\n]*method:\s*["']POST["']/);
  assert.doesNotMatch(ui, /updateDoc\(|setDoc\(|deleteDoc\(/);
  assert.match(html, /src="dashboard\.js\?v=2\.0\.3"/);
  assert.match(html, /dashboard-agenda\.css\?v=2/);
  assert.match(css, /\.da-tabela-linha/);
  assert.match(worker, /"\.\/dashboardAgendaCore\.mjs"/);
  assert.match(worker, /"\.\/dashboardAgendaUI\.mjs"/);
});

test("UX mobile: cards de análise começam recolhidos, com setas nativas e teclado", async () => {
  const html = await readFile(new URL("../dashboard.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../dashboard-agenda.css", import.meta.url), "utf8");
  const ui = await readFile(new URL("../dashboardAgendaUI.mjs", import.meta.url), "utf8");
  const blocos = ["da-secao-distribuicao", "da-secao-agendamentos", "da-detalhe", "da-secao-oportunidades"];
  for (const id of blocos) {
    const tag = html.match(new RegExp('<details[^>]+id="' + id + '"[^>]*>'))?.[0];
    assert.ok(tag, id + " presente como card expansível");
    assert.ok(tag.includes("da-acordeao"), id + " possui classe expansível");
    assert.equal(tag.includes(" open"), false, id + " inicia fechado");
  }
  assert.equal(html.split('<summary class="da-bloco-cabecalho">').length - 1, 4);
  assert.equal(html.split("</details>").length - 1, 4);
  assert.ok(css.includes(".da-acordeao > summary::after"));
  assert.ok(css.includes(".da-acordeao[open] > summary::after"));
  assert.ok(css.includes(".da-acordeao:not([open]) > .da-bloco-conteudo"));
  assert.ok(css.includes("display:none;"));
  assert.ok(css.includes("summary:focus-visible"));
  assert.ok(css.includes("prefers-reduced-motion"));
  assert.ok(ui.includes("detalhes.open = true"));
  assert.ok(ui.includes("detalhes.scrollIntoView"));
  assert.ok(ui.includes('["da-dias", "da-mapa", "da-oportunidades"]'));
  assert.ok(html.includes('id="da-ocupacao"'), "indicadores da visão geral continuam visíveis");
  assert.ok(html.includes('id="da-agendamentos"'));
});

test("Dashboard limita concorrência e tempo de requisições de disponibilidade", async () => {
  const ui = await readFile(new URL("../dashboardAgendaUI.mjs", import.meta.url), "utf8");
  assert.match(ui, /consultasLimitadas\(lotes, async \(datas\) => \{/);
  assert.match(ui, /signal: AbortSignal\.timeout\(12000\)/);
  assert.match(ui, /\}, 2\);/);
});
