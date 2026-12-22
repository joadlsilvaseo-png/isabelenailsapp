import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { obterIdentidadeAgendamento, gravarContatoAgendamento,
  normalizarTelefoneAgendamento, nomeParaCalendar } from "../src/identidadeAgendamento.js";
import { criarAdaptadorGoogleCalendar, gerarIdEventoGoogle } from "../src/googleCalendarEvents.js";

test("identidade consulta apenas cadastro vinculado ao UID autenticado", async () => {
  const db = {collection(nome) { assert.equal(nome,"clientes"); return {
    doc(uid) { assert.equal(uid,"cliente-teste"); return {get:async()=>({
      exists:true, data:()=>({ nome:"  Cliente   Teste ", telefone:"+55 (11) 90000-1234" }),
    })}; }
  }; }};
  assert.deepEqual(await obterIdentidadeAgendamento(db,"cliente-teste"),
    {nomeCliente:"Cliente Teste",telefoneCliente:"(11) 90000-1234"});
  const ausente = {collection:()=>({doc:()=>({get:async()=>({exists:false,data:()=>undefined})})})};
  assert.equal(await obterIdentidadeAgendamento(ausente,"cliente-teste"),null);
});

test("contato usa coleção privada e nunca o documento público", async () => {
  const db={collection:nome=>({doc:id=>nome+"/"+id})};
  const gravacoes=[];
  gravarContatoAgendamento({create:(...args)=>gravacoes.push(args)},db,"agendamento-teste","cliente-teste","11900001234");
  assert.deepEqual(gravacoes,[["agendamentos_contatos/agendamento-teste",{
    clienteId:"cliente-teste",telefoneCliente:"(11) 90000-1234",
  }]]);
  const regras=await readFile(new URL("../../../firestore.rules",import.meta.url),"utf8");
  assert.match(regras,/match \/agendamentos_contatos\/\{agendamentoId\} \{\s*allow read, write: if false;/);
});

test("telefone válido, legados e telefones ausentes", () => {
  assert.equal(normalizarTelefoneAgendamento("5511900001234"),"(11) 90000-1234");
  assert.equal(normalizarTelefoneAgendamento("1130001234"),"(11) 3000-1234");
  assert.equal(normalizarTelefoneAgendamento("123"),"");
  assert.equal(nomeParaCalendar("Cliente Teste",""),"Cliente Teste");
  assert.equal(nomeParaCalendar("Cliente Teste","11900001234"),"Cliente Teste - (11) 90000-1234");
});

test("Calendar recebe título completo sem alterar ID ou horário do evento", async () => {
  const agendamentoId="agenda-teste";
  let body;
  const adapter=criarAdaptadorGoogleCalendar({
    calendarId:"teste@example.com",
    env:{GOOGLE_CALENDAR_OAUTH_ENABLED:"true",GOOGLE_CALENDAR_DIRECT_WRITE_ENABLED:"true"},
    obterAccessToken:async()=>"token-teste",
    fetcher:async(_url,opcoes)=>{
      body=JSON.parse(opcoes.body);
      return {status:201,ok:true,json:async()=>({...body,status:"confirmed",etag:'"v1"'})};
    },
  });
  await adapter.criarEvento({agendamentoId,nomeCliente:nomeParaCalendar("Cliente Teste","11900001234"),servico:"Manicure",
    inicio:"2027-01-19T09:00:00-03:00",fim:"2027-01-19T10:00:00-03:00"});
  assert.equal(body.id,gerarIdEventoGoogle(agendamentoId));
  assert.equal(body.summary,"Manicure - Cliente Teste - (11) 90000-1234");
  assert.equal(body.start.dateTime,"2027-01-19T09:00:00-03:00");
});

test("formulário somente leitura e backend não confia no nome enviado",async()=>{
  const html=await readFile(new URL("../../../agendamento.html",import.meta.url),"utf8");
  const js=await readFile(new URL("../../../agendamento.js",import.meta.url),"utf8");
  const reservas=await readFile(new URL("../src/pixReservas.js",import.meta.url),"utf8");
  const confirmacao=await readFile(new URL("../src/pixConfirmacaoFirestore.js",import.meta.url),"utf8");
  assert.match(html,/<input[^>]+id="nomeCliente"[^>]+readonly/);
  assert.match(js,/getDoc\(doc\(db, "clientes", user.uid\)\)/);
  assert.doesNotMatch(js,/localStorage\.getItem\("nomeUsuario"\)/);
  assert.match(reservas,/obterIdentidadeAgendamento\(firestore\(\), uid\)/);
  assert.doesNotMatch(reservas,/dados\.nomeCliente/);
  assert.match(confirmacao,/gravarContatoAgendamento\(transacao, banco, agendamentoId, cobranca.cliente_uid/);
});
