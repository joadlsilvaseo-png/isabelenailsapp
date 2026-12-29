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

test("card de conclusão usa a hierarquia visual dos lembretes e abre a revisão acessível", async () => {
  const [home, detalhe, css, ui] = await Promise.all([
    ler("principal.html"), ler("admin-assistente.html"),
    ler("assistenteGestao.css"), ler("assistentePendenciasConclusaoUI.js"),
  ]);
  for (const html of [home, detalhe]) {
    assert.match(html, /data-conclusao-abrir[\s\S]*?aria-haspopup|aria-haspopup="dialog" aria-controls="ig-conclusao-dialog"/);
    assert.match(html, /<dialog id="ig-conclusao-dialog"[^>]*aria-labelledby=/);
    assert.match(html, /data-conclusao-fechar[^>]*aria-label="Fechar pendências"/);
    assert.match(html, /class="ig-conclusao-sinal" data-conclusao-sinal/);
  }
  assert.match(css, /\.ig-lembretes-titulos, \.ig-conclusao-titulos/);
  assert.match(css, /\.ig-lembretes-sinal, \.ig-conclusao-sinal/);
  assert.match(css, /font-size:14px; line-height:1\.4/);
  assert.match(css, /font-size:12px; color:#785463/);
  assert.match(css, /@media\(max-width:440px\)[\s\S]*?grid-template-columns:35px minmax\(0,1fr\)/);
  assert.match(ui, /dialog\.showModal\(\)/);
  assert.match(ui, /abrir\.focus\(\)/);
});
