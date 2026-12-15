import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
const read = (nome) => readFile(new URL("../" + nome, import.meta.url), "utf8");

test("Assistente aparece abaixo do perfil e antes da gestão profissional", async () => {
  const h = await read("principal.html"), j = await read("principal.js");
  assert.ok(h.indexOf('id="ig-home"') > h.indexOf('class="profile-card"'));
  assert.ok(h.indexOf('id="ig-home"') < h.indexOf('id="admin-principal-content"'));
  assert.match(h, /data-role-section="admin" aria-labelledby="ig-home-titulo"/);
  assert.match(j, /accessProfile\.role === "admin"/);
  assert.match(j, /iniciarAssistenteGestao\(\{ user, contexto: "home" \}\)/);
});
test("Acesso administrativo, leitura e preservação do preventivo", async () => {
  const j = await read("assistenteGestaoUI.js"), h = await read("admin-assistente.html");
  assert.match(j, /auth\.currentUser\?\.uid === user\.uid/);
  assert.match(j, /document\.body\.dataset\.userRole === "admin"/);
  assert.match(j, /document\.body\.dataset\.accessState === "allowed"/);
  assert.match(j, /Promise\.all/);
  assert.match(j, /\/api\/pix\/disponibilidade/);
  for (const acao of ["addDoc(", "updateDoc(", "deleteDoc(", "setDoc(", "runTransaction("]) {
    assert.equal(j.includes(acao), false, acao);
  }
  assert.match(h, /data-ig-contexto="detalhe"/);
  assert.match(h, /id="ig-radar"/);
  assert.match(h, /id="ig-semana"/);
  assert.match(h, /id="assistente-form"/);
});
test("WhatsApp é manual, mensagens são renderizadas como texto", async () => {
  const j = await read("assistenteGestaoUI.js");
  assert.match(j, /Abrir WhatsApp/);
  assert.match(j, /Copiar mensagem/);
  assert.match(j, /noopener noreferrer/);
  assert.match(j, /navigator\.clipboard\.writeText/);
  assert.match(j, /textContent/);
});

test("Card compacto mostra indicadores e recomendação sem precisar expandir", async () => {
  const h = await read("principal.html"), css = await read("assistenteGestao.css");
  const inicio = h.indexOf('id="ig-home"');
  const fim = h.indexOf('<!-- ==================================================', inicio);
  const trecho = h.slice(inicio, fim);
  const expansivel = trecho.indexOf('id="ig-home-expansivel"');
  assert.ok(expansivel > 0);
  for (const dado of ["data-ig-ocupacao-percentual", "data-ig-ocupacao-mes",
    "data-ig-ocupacao-trilha", "data-ig-ocupacao-barra", "data-ig-ocupacao-leitura"]) {
    assert.ok(trecho.indexOf(dado) < expansivel, dado + " disponível sem expandir");
  }
  for (const dado of ["data-ig-atendimentos", "data-ig-livre", "data-ig-resumo-atual",
    "data-ig-resumo-anterior", "data-ig-resumo-variacao", "data-ig-resumo-meta",
    "data-ig-resumo-barra", "data-ig-resumo-trilha", "data-ig-resumo-leitura"]) {
    assert.ok(trecho.indexOf(dado) < expansivel, dado + " visível sem expandir");
  }
  for (const dado of ["data-ig-recomendacao-titulo", "data-ig-recomendacao-texto",
    "data-ig-recomendacao-link", "data-ig-proxima", "data-ig-proximo"]) {
    assert.ok(trecho.indexOf(dado) > expansivel, dado + " somente expandido");
  }
  assert.doesNotMatch(trecho, /Recomendação do momento/);
  assert.match(trecho, /Resumo inteligente/);
  assert.match(trecho, /Terça a sábado/);
  assert.match(trecho, /Semana passada/);
  assert.match(trecho, /role="progressbar"/);
  assert.match(trecho, /aria-controls="ig-home-expansivel" aria-expanded="false"/);
  assert.match(trecho, /data-ig-expansivel hidden/);
  assert.match(css, /\.ig-superficie--home \.ig-cartao\s*\{/);
  assert.match(css, /\.ig-superficie--detalhe \+ \.assistente-intro\s*\{ margin-top: 14px; \}/);
});

test("Expandir/Recolher preserva acessibilidade e não altera os dados", async () => {
  const js = await read("assistenteGestaoUI.js");
  assert.match(js, /function prepararExpansaoHome\(root\)/);
  assert.match(js, /painel\.hidden = !aberto/);
  assert.match(js, /botao\.setAttribute\("aria-expanded", String\(aberto\)\)/);
  assert.match(js, /label\.textContent = aberto \? "Recolher" : "Expandir"/);
  assert.match(js, /if \(contexto === "home"\) \{\s*prepararExpansaoHome\(root\);/);
});

test("Card da Gestão usa identidade visual clara, mantendo os indicadores e a expansão", async () => {
  const h = await read("principal.html");
  const css = await read("assistenteGestao.css");
  assert.match(h, /assistenteGestao\.css\?v=7/);
  assert.match(css, /\.ig-superficie--home \.ig-cartao\s*\{[^}]*background: #fffafb;/s);
  assert.match(css, /\.ig-superficie--home \.ig-metrica\s*\{[^}]*background: #fff;/s);
  assert.match(css, /\.ig-superficie--home \.ig-metrica strong\s*\{[^}]*color: #591c31;/s);
  assert.match(css, /\.ig-previa\s*\{[^}]*background: #fbeaf1;/s);
  assert.match(css, /\.ig-resumo-dado strong\s*\{[^}]*color:#591c31;/s);
  assert.match(css, /\.ig-acao-sugerida\s*\{/);
  assert.match(css, /\.ig-resumo-dado--variacao\[data-ig-tendencia="queda"\]/);
  assert.match(css, /\.ig-resumo-trilha\s*\{/);
  assert.match(css, /\.ig-resumo-barra\s*\{/);
  assert.match(css, /\.ig-expandir\s*\{[^}]*color: #591c31;/s);
  assert.match(h, /data-ig-toggle/);
  assert.match(h, /data-ig-atendimentos/);
  assert.match(h, /data-ig-recomendacao-titulo/);
});

test("Resumo semanal usa dados reais e evita divisão por zero", async () => {
  const js = await read("assistenteGestaoUI.js");
  const inicio = js.indexOf("function criarResumoSemanalVisual(");
  const fim = js.indexOf("function mostrarResumoSemanalHome(", inicio);
  assert.ok(inicio >= 0 && fim > inicio);
  const calcular = runInNewContext(js.slice(inicio, fim) + "\ncriarResumoSemanalVisual", { Intl });
  const dados = (atual, anterior) =>
    calcular({ atual: { concluidos: atual }, anterior: { concluidos: anterior } });
  const queda = dados(11, 13);
  assert.equal(queda.variacao, "−15,4%");
  assert.equal(queda.tendencia, "queda");
  assert.equal(queda.leitura, "Faltam 2 atendimentos para igualar a semana passada.");
  assert.equal(dados(15, 10).variacao, "+50,0%");
  assert.equal(dados(15, 10).tendencia, "alta");
  assert.equal(dados(5, 5).variacao, "0%");
  assert.match(dados(5, 5).leitura, /Mais 1 atendimento para superar/);
  assert.equal(dados(15, 10).percentualBarra, 100);
  assert.equal(dados(7, 15).progressoTexto, "46,7% da referência");
  assert.equal(dados(7, 15).percentualBarra.toFixed(1), "46.7");
  assert.equal(dados(7, 15).variacao, "−53,3%");
  assert.equal(dados(3, 0).variacao, "—");
  assert.equal(dados(3, 0).tendencia, "sem-base");
  assert.equal(dados(3, 0).percentualBarra, 0);
  assert.equal(dados(3, 0).progressoTexto, "Sem referência anterior");
  assert.equal(dados(0, 0).variacao, "—");
  assert.equal(dados(0, 0).variacao, "—");
  assert.match(js, /mostrarResumoSemanalHome\(root, visao\.semana\)/);
  assert.match(js, /contexto === "home" && item\.tipo === "semanal"/);
});

test("Ocupação mensal não bloqueia indicadores e usa consulta PIX agrupada sem contar pendências como atendimento", async () => {
  const js = await read("assistenteGestaoUI.js");
  const html = await read("principal.html");
  const css = await read("assistenteGestao.css");
  assert.match(js, /async function consultarBloqueiosMes\(/);
  assert.match(js, /\/api\/pix\/disponibilidade/);
  assert.match(js, /url\.searchParams\.set\("datas", datas\.join\(","\)\)/);
  assert.match(js, /intervalos\.filter\(\(p\) => p\.tipo === "bloqueio"\)/);
  assert.match(js, /void atualizarOcupacaoMensal\(root, user, hoje, agora, registrosAgendamentos, autorizado\)/);
  assert.match(js, /if \(contexto === "home"\)/);
  assert.match(js, /Ocupação mensal indisponível/);
  assert.match(html, /id="ig-ocupacao-titulo">Ocupação mensal/);
  assert.match(css, /\.ig-ocupacao\s*\{/);
  assert.match(html, /role="progressbar"[^>]*aria-label="Ocupação da agenda no período"/);
});

test("Assistente limita concorrência e tempo de consultas PIX", async () => {
  const js = await read("assistenteGestaoUI.js");
  assert.match(js, /consultasLimitadas\(grupos, async \(datas\) => \{/);
  assert.match(js, /signal: AbortSignal\.timeout\(12000\)/);
  assert.match(js, /\}, 2\);/);
});

test("nota de atendimentos extraordinários fica visível apenas quando há extras", async () => {
  const js = await read("assistenteGestaoUI.js");
  const html = await read("principal.html");
  const detalhe = await read("admin-assistente.html");
  assert.match(html, /data-ig-resumo-extra hidden/);
  assert.match(detalhe, /data-ig-semana-extra hidden/);
  const inicio = js.indexOf("function mostrarExtraordinariosSemana(");
  const fim = js.indexOf("function semanaDados(", inicio);
  assert.ok(inicio >= 0 && fim > inicio);
  const nota = { textContent: "", hidden: true };
  const mostrar = runInNewContext(js.slice(inicio, fim) + "\nmostrarExtraordinariosSemana", { $: () => nota });
  mostrar({}, "", { atual: { extraordinarios: 5 }, anterior: { extraordinarios: 1 } });
  assert.equal(nota.hidden, false);
  assert.equal(nota.textContent, "+5 atendimentos extraordinários nesta semana · +1 atendimento extraordinário na semana passada");
  mostrar({}, "", { atual: { extraordinarios: 0 }, anterior: { extraordinarios: 0 } });
  assert.equal(nota.hidden, true);
  assert.equal(nota.textContent, "");
  assert.match(js, /mostrarExtraordinariosSemana\(root, "\[data-ig-resumo-extra\]", semana\)/);
  assert.match(js, /mostrarExtraordinariosSemana\(root, "\[data-ig-semana-extra\]", semana\)/);
});
