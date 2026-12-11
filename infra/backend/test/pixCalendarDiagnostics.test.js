import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  classificarFalhaPixCalendar, processarProximaSincronizacaoCalendar,
  processarProximoCancelamentoCalendar,
} from "../src/pixCalendarWorker.js";

test("categorias de erro GAS/OAuth/tempo sem vazar mensagens sensíveis", () => {
  assert.equal(classificarFalhaPixCalendar(new Error("Apps Script nao confirmou sucesso")), "GAS_RESPOSTA_INVALIDA");
  assert.equal(classificarFalhaPixCalendar(new Error("Apps Script nao retornou confirmacao")), "GAS_SEM_CONFIRMACAO");
  assert.equal(classificarFalhaPixCalendar(new Error("Apps Script respondeu HTTP 403")), "GAS_HTTP_403");
  assert.equal(classificarFalhaPixCalendar({codigo:"CALENDAR_SEM_CONEXAO", message:"senha ultra privada"}), "CALENDAR_SEM_CONEXAO");
  assert.equal(classificarFalhaPixCalendar(new Error("senha ultra privada")), "CALENDAR_FALHA_SEM_CODIGO");
  assert.equal(classificarFalhaPixCalendar({name:"TimeoutError"}), "CALENDAR_TIMEOUT");
});
test("retentativa durável segue igual e observador técnico não recebe PII", async () => {
  const evento={id:14,event_id:"evt_teste",nome_cliente:"Cliente ficticia",
    servico:"Gel",data_servico:"2099-01-01",horario:"11:00:00",duracao_minutos:60,tentativas:2};
  const updates=[],diagnosticos=[];
  const pool={
    async connect(){return{async query(sql){
      if(/^(BEGIN|COMMIT|ROLLBACK)/i.test(sql.trim()))return{rows:[]};
      return{rows:[evento]};
    },release(){}}},
    async query(sql,params){updates.push({sql,params});return{rowCount:1};},
  };
  const resultado=await processarProximaSincronizacaoCalendar(pool,async()=>{
    throw Object.assign(new Error("senha ultra privada"),{codigo:"CALENDAR_GOOGLE_REJEITOU"});
  },dados=>diagnosticos.push(dados));
  assert.deepEqual(resultado,{processado:true,enviado:false,eventId:"evt_teste"});
  assert.deepEqual(diagnosticos,[{filaId:14,tentativa:2,codigo:"CALENDAR_GOOGLE_REJEITOU",proximaTentativaSegundos:60}]);
  assert.equal(JSON.stringify(diagnosticos).includes("privada"),false);
  assert.equal(JSON.stringify(diagnosticos).includes("Cliente"),false);
  assert.match(updates[0].sql,/status = 'pendente'/);
  assert.equal(updates[0].params[1],60);
});
test("falha de cancelamento também informa código sem reenviar evento por fora",async()=>{
  const evento={agendamento_id:"ag_1",calendar_event_id:"evt_1",calendar_tentativas:1};
  const observer=[],updates=[];
  const pool={
    async connect(){return{async query(sql){
      if(/^(BEGIN|COMMIT|ROLLBACK)/i.test(sql.trim()))return{rows:[]};
      return{rows:[evento]};
    },release(){}}},
    async query(sql,params){updates.push({sql,params});return{rowCount:1};},
  };
  const r=await processarProximoCancelamentoCalendar(pool,async()=>{
    throw new Error("Apps Script nao retornou confirmacao");
  },x=>observer.push(x));
  assert.deepEqual(r,{processado:true,enviado:false,eventId:"evt_1"});
  assert.deepEqual(observer,[{tentativa:1,codigo:"GAS_SEM_CONFIRMACAO",proximaTentativaSegundos:30}]);
  assert.match(updates[0].sql,/calendar_estado = 'pendente'/);
});
test("Pool tem tratamento explícito e espera finita sem alterar lógica de eventos",async()=>{
  const server=await readFile(new URL("../src/server.js",import.meta.url),"utf8");
  const worker=await readFile(new URL("../src/pixCalendarWorker.js",import.meta.url),"utf8");
  assert.match(server,/new Pool\(\{ connectionTimeoutMillis: 10000 \}\)/);
  assert.match(server,/pool\.on\("error"/);
  assert.match(worker,/transporteCriacao/);
  assert.match(worker,/logTecnico\("criacao"/);
  assert.match(worker,/logTecnico\("cancelamento"/);
  assert.match(worker,/nova_tentativa_s=/);
});


test("fila OAuth interrompe novas tentativas sem inventar sucesso",async()=>{
  for (const cancelar of [false,true]) {
    const updates=[],diagnosticos=[];
    const evento={id:14,agendamento_id:"ag_1",event_id:"evt_teste",calendar_event_id:"evt_teste",
      tentativas:195,calendar_tentativas:195};
    const pool={
      async connect(){return{async query(sql){
        return{rows:/^(BEGIN|COMMIT|ROLLBACK)/i.test(sql.trim())?[]:[evento]};
      },release(){}}},
      async query(sql,args){updates.push({sql,args});return{rowCount:1};},
    };
    const processar=cancelar?processarProximoCancelamentoCalendar:processarProximaSincronizacaoCalendar;
    const resultado=await processar(pool,async()=>{throw Object.assign(Error("falha"),{codigo:"OPERACAO_PENDENTE_REVISAO"});},
      x=>diagnosticos.push(x),{limitar:true});
    assert.equal(resultado.enviado,false);
    assert.match(updates[0].sql,/'infinity'::timestamptz/);
    assert.equal(updates[0].args[1],null);
    assert.equal(updates[0].args[2],"CALENDAR_REVISAO_NECESSARIA:OPERACAO_PENDENTE_REVISAO");
    assert.equal(diagnosticos[0].proximaTentativaSegundos,null);
  }
});
