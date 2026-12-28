import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const ler = (caminho) => readFile(new URL("../" + caminho, import.meta.url), "utf8");

test("pendências ficam ocultas até a consulta e permitem revisar o atendimento", async () => {
  const [home, detalhe, ui, fluxo] = await Promise.all([
    ler("principal.html"), ler("admin-assistente.html"),
    ler("assistentePendenciasConclusaoUI.js"), ler("assistenteGestaoUI.js"),
  ]);
  for (const html of [home, detalhe]) {
    assert.match(html, /data-conclusao-cartao hidden/);
    assert.match(html, /data-conclusao-lista/);
  }
  assert.match(ui, /cartao\.hidden = pendencias\.length === 0/);
  assert.match(ui, /onSnapshot\(/);
  assert.match(ui, /admin-agendamentos\.html\?agendamentoId=/);
  assert.match(ui, /revisaoConclusao/);
  assert.match(fluxo, /if \(!autorizado\(\)\) return;/);
});
