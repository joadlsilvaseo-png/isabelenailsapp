import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
const ler = nome => readFile(new URL("../" + nome, import.meta.url), "utf8");

test("dashboard mantém indicadores originais sem módulo ou consultas de capacidade", async () => {
  const [html, js, sw] = await Promise.all(["dashboard.html", "dashboard.js", "service-worker.js"].map(ler));
  for (const id of ["dashboard-revenue", "dashboard-completed", "dashboard-evolution-chart", "dashboard-top-clients", "dashboard-data-sections"]) {
    assert.ok(html.includes('id="' + id + '"'), id);
  }
  for (const arquivo of [html, js, sw]) {
    assert.doesNotMatch(arquivo, /dashboardAgenda(?:Core|UI)|dashboard-agenda\.css|\/api\/pix\/disponibilidade|id="da-/);
  }
  for (const nome of ["dashboard-agenda.css", "dashboardAgendaCore.mjs", "dashboardAgendaUI.mjs"]) {
    await assert.rejects(access(new URL("../" + nome, import.meta.url)), { code: "ENOENT" });
  }
  assert.match(html, /src="dashboard\.js\?v=2\.0\.4"/);
  assert.ok(Number(sw.match(/const CACHE_VERSION = "v(\d+)"/)?.[1]) >= 45);
});

test("ocupação mensal continua na principal", async () => {
  const [html, ui, sw] = await Promise.all(["principal.html", "assistenteGestaoUI.js", "service-worker.js"].map(ler));
  assert.match(html, /data-ig-ocupacao-percentual/);
  assert.match(ui, /atualizarOcupacaoMensal/);
  assert.match(sw, /assistenteOcupacaoMensal\.mjs/);
});
