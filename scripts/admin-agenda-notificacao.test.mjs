import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { destinoComAgendamento, lerIdNotificacao, resolverContextoNotificacao, pertenceAoContexto } from "../infra/backend/src/adminAgendaNotificacao.mjs";
const destino = "./admin-agendamentos.html";
test("link exato por ID para admin; clientes e outros destinos intocados", () => {
  assert.equal(destinoComAgendamento(destino,"pix_abc-123"),destino+"?agendamentoId=pix_abc-123");
  for (const id of ["",null,"../x","abc&status=todos","x".repeat(201)]) assert.equal(destinoComAgendamento(destino,id),destino);
  assert.equal(destinoComAgendamento("./meu-perfil.html","abc"),"./meu-perfil.html");
  assert.equal(destinoComAgendamento("./admin-calendario.html?data=2026-12-18","abc"),"./admin-calendario.html?data=2026-12-18");
  assert.equal(lerIdNotificacao("?agendamentoId=abc"),"abc");
  assert.equal(lerIdNotificacao("?agendamentoId=abc&agendamentoId=def"),null);
  assert.equal(lerIdNotificacao("?agendamentoId=abc%26status"),null);
});
test("cliente por UID, status atual e fallback seguro", () => {
  const registros=[{id:"a",clienteId:"1",status:"cancelado_cliente"},{id:"b",clienteId:"1",status:"confirmado"},{id:"c",clienteId:"2",status:"confirmado"},{id:"d",clienteId:"",status:"agendado"}];
  const grupo=s=>s.startsWith("cancelado")?"cancelados":s==="confirmado"?"confirmados":"agendados";
  const uid=r=>r.clienteId;
  let contexto=resolverContextoNotificacao(registros,"a",grupo,uid);
  assert.equal(contexto.status,"cancelados");
  assert.deepEqual(registros.filter(r=>pertenceAoContexto(r,contexto,uid)).map(r=>r.id),["a","b"]);
  assert.equal(resolverContextoNotificacao(registros,"ausente",grupo,uid),null);
  contexto=resolverContextoNotificacao(registros,"d",grupo,uid);
  assert.equal(contexto.status,"todos");
  assert.deepEqual(registros.filter(r=>pertenceAoContexto(r,contexto,uid)).map(r=>r.id),["d"]);
});
test("integração: central antiga, push e abertura após autorização administrativa",async()=>{
  const ler=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
  const [central,push,monitor,sw,admin]=await Promise.all(["infra/backend/src/centralNotificacoes.js","infra/backend/src/pushWorker.js","infra/backend/src/agendaMonitor.js","service-worker.js","admin-agendamentos.js"].map(ler));
  assert.match(central,/destinoComAgendamento\(item.destino, agendamento_id\)/);
  assert.match(push,/destinoComAgendamento\(entrega.destino, entrega.agendamento_id\)/);
  assert.match(monitor,/destinoComAgendamento\(evento.destino, atual.id\)/);
  assert.match(sw,/destinoAgendamento/);
  assert.match(admin,/if \(!abrirContextoNotificacao\(\)\) aplicarFiltros\(\)/);
  assert.match(admin,/aplicarFiltros\(\);\s*abrirModal\(id\)/);
  assert.match(admin,/liberarConteudoAdmin\(\);[\s\S]*await carregarAgendamentos\(\)/);
});
