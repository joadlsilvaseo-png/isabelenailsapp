import test from "node:test";
import assert from "node:assert/strict";
import { criarPonteCalendarDireto, criacaoAindaValida, payloadIsentoPendente, processarReagendamentoIsentoCalendar } from "../src/googleCalendarDirectBridge.js";
import { autorizarCriacaoNovoCalendar } from "../src/googleCalendarNewBookingAuth.js";

const pool = { query: async () => { throw Error("Nao consultar producao"); } };
const ID="agend-teste-123";
const CAL="profissional@example.com";
const BASE={
 GOOGLE_CALENDAR_OAUTH_ENABLED:"true",
 GOOGLE_CALENDAR_DIRECT_WRITE_ENABLED:"true",
 GOOGLE_CALENDAR_CUTOVER_QUEUE_ENABLED:"true",
 GOOGLE_CALENDAR_CUTOVER_WORKER_ENABLED:"true",
 GOOGLE_CALENDAR_ID:CAL,
 GOOGLE_CALENDAR_CUTOVER_STARTED_AT:"2026-11-08T20:00:00-03:00",
};
const CORTE_COMPLETO = {
  ...BASE,
  GOOGLE_CALENDAR_DIRECT_CRIAR_PIX_ENABLED:"true",
  GOOGLE_CALENDAR_DIRECT_CANCELAR_ENABLED:"true",
  GOOGLE_CALENDAR_DIRECT_REAGENDAR_PAGO_ENABLED:"true",
  GOOGLE_CALENDAR_DIRECT_REAGENDAR_ISENTO_ENABLED:"true",
  GOOGLE_CALENDAR_DIRECT_ALTERAR_SERVICO_ENABLED:"true",
  GOOGLE_CALENDAR_FRONTEND_PWA_READY:"true",
};
const row={
  agendamento_id:ID, data_servico_iso:"2026-12-20",horario:"09:00:00",
  duracao_minutos:60,nome_cliente:"Cliente ficticia",servico:"Gel",
};

test("sem flags usa GAS: ponte nao instancia adapter nem consulta PG",async()=>{
  let initialized=0;
  const bridge=criarPonteCalendarDireto(pool,{
    env:{}, adapterFactory:()=>{ initialized++;throw Error("adapter chamado"); },
  });
  for(const flow of ["criar_pix","cancelar","reagendar_pago","alterar_servico"]){
    assert.equal(bridge.habilitado(flow),false);
  }
  await assert.rejects(bridge.criarPix(row),{codigo:"FLUXO_DESATIVADO"});
  assert.equal(initialized,0);
});

test("flag isolada sem todas as travas bloqueia o modo direto",()=>{
  const bridge=criarPonteCalendarDireto(pool,{
    env:{GOOGLE_CALENDAR_DIRECT_CANCELAR_ENABLED:"true",GOOGLE_CALENDAR_ID:CAL},
  });
  assert.throws(()=>bridge.habilitado("cancelar"),
    {codigo:"CUTOVER_FLAGS_INCOMPLETAS"});
});

test("criacao direta exige horario de corte explicito no inicio do processo",()=>{
  for(const value of ["", "2026-11-08","2031-01-01T00:00:00Z"]){
    const bridge=criarPonteCalendarDireto(pool,{
      env:{...CORTE_COMPLETO,
        GOOGLE_CALENDAR_CUTOVER_STARTED_AT:value},
    });
    assert.throws(()=>bridge.habilitado("criar_pix"),
      {codigo:"CUTOVER_START_INVALIDO"});
  }
});

test("criacao direta exige backend integral e PWA preparado para suprimir GAS",()=>{
  const incompletos=[
    {...CORTE_COMPLETO,GOOGLE_CALENDAR_DIRECT_REAGENDAR_ISENTO_ENABLED:"false"},
    {...CORTE_COMPLETO,GOOGLE_CALENDAR_DIRECT_CANCELAR_ENABLED:"false"},
    {...CORTE_COMPLETO,GOOGLE_CALENDAR_DIRECT_REAGENDAR_PAGO_ENABLED:"false"},
    {...CORTE_COMPLETO,GOOGLE_CALENDAR_DIRECT_ALTERAR_SERVICO_ENABLED:"false"},
    {...CORTE_COMPLETO,GOOGLE_CALENDAR_FRONTEND_PWA_READY:"false"},
  ];
  for(const env of incompletos){
    const b=criarPonteCalendarDireto(pool,{env});
    assert.throws(()=>b.habilitado("criar_pix"),
      {codigo:"CUTOVER_CRIACAO_EXIGE_FLUXOS_E_FRONTEND"});
  }
  assert.equal(criarPonteCalendarDireto(pool,{
    env:CORTE_COMPLETO,
  }).habilitado("criar_pix"),true);
});

test("cada fluxo pode ser selecionado independentemente",()=>{
  const b=criarPonteCalendarDireto(pool,{
    env:{...BASE,GOOGLE_CALENDAR_DIRECT_CANCELAR_ENABLED:"true"},
  });
  assert.equal(b.habilitado("criar_pix"),false);
  assert.equal(b.habilitado("cancelar"),true);
  assert.equal(b.habilitado("alterar_servico"),false);
  assert.equal(b.habilitado("reagendar_pago"),false);
});

test("autorizacao nova nao faz SQL quando modo GAS esta ativo",async()=>{
  const r=await autorizarCriacaoNovoCalendar(pool,{
    outboxId:123,agendamentoId:ID,env:{},
  });
  assert.deepEqual(r,{autorizada:false,desativada:true});
});

test("autorizacao rejeita data de corte ausente e IDs invalidos",async()=>{
  await assert.rejects(autorizarCriacaoNovoCalendar(pool,{
    outboxId:123,agendamentoId:ID,env:{
      ...BASE,GOOGLE_CALENDAR_DIRECT_CRIAR_PIX_ENABLED:"true",
      GOOGLE_CALENDAR_CUTOVER_STARTED_AT:"",
    },
  }),{codigo:"INICIO_CUTOVER_INVALIDO"});
  await assert.rejects(autorizarCriacaoNovoCalendar(pool,{
    outboxId:123,agendamentoId:"../../invalido",env:{
      ...BASE,GOOGLE_CALENDAR_DIRECT_CRIAR_PIX_ENABLED:"true",
    },
  }),{codigo:"REGISTRO_INVALIDO"});
});

test("autorizacao usa somente INSERT SELECT condicional e hash de evidencia",async()=>{
  const chamadas=[];
  const db={query:async(sql,args)=>{chamadas.push({sql,args});return{rows:[{agendamento_id:ID}]};}};
  const result=await autorizarCriacaoNovoCalendar(db,{
    outboxId:123,agendamentoId:ID,env:{
      ...BASE,GOOGLE_CALENDAR_DIRECT_CRIAR_PIX_ENABLED:"true",
    },
  });
  assert.deepEqual(result,{autorizada:true});
  assert.equal(chamadas.length,1);
  assert.match(chamadas[0].sql,/WHERE fila.id=\$1 AND fila.agendamento_id=\$2/);
  assert.match(chamadas[0].sql,/fila.tentativas=0/);
  assert.match(chamadas[0].sql,/fila.criado_em >= \$5::timestamptz/);
  assert.match(chamadas[0].sql,/ON CONFLICT \(agendamento_id\) DO NOTHING/);
  assert.match(chamadas[0].args[3],/^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(chamadas).includes("Cliente ficticia"));
});

test("autorizacao repetida ou fora da janela nunca gera liberacao",async()=>{
  const db={query:async()=>({rows:[]})};
  const result=await autorizarCriacaoNovoCalendar(db,{
    outboxId:123,agendamentoId:ID,
    env:{...BASE,GOOGLE_CALENDAR_DIRECT_CRIAR_PIX_ENABLED:"true"},
  });
  assert.equal(result.autorizada,false);
});


test("recuperacao de criacao exige snapshot ativo, integral e futuro",()=>{
  const pedido={data_servico_iso:"2099-01-01",horario:"10:00:00",duracao_minutos:60,
    nome_cliente:" Cliente CI ",servico:"Gel"};
  const atual={status:"confirmado",data:"2099-01-01",horario:"10:00",duracao:60,
    nomeCliente:"Cliente CI",servico:"Gel"};
  assert.equal(criacaoAindaValida(atual,pedido,0),true);
  for(const mudanca of [{status:"cancelado"},{horario:"10:15"},{duracao:45},{servico:"Outro"}])
    assert.equal(criacaoAindaValida({...atual,...mudanca},pedido,0),false);
  assert.equal(criacaoAindaValida(atual,pedido,Date.parse("2100-01-01")),false);
});

const UUID_ISENTO="11111111-2222-4333-8444-555555555555";
const opIsento={operation_id:UUID_ISENTO,agendamento_id:"isento-ci",
  chave_idempotencia:"imn-reagendar-isento-"+UUID_ISENTO,data_iso:"2099-01-02",
  hora_iso:"10:00",duracao:60,expirado:false};
const docIsento={status:"reagendado",data:"2099-01-02",horario:"10:00",duracao:60,
  nomeCliente:"Cliente CI",servico:"Gel",reagendamentoOperacao:UUID_ISENTO,
  reagendamentoOrigemData:"2099-01-01",reagendamentoOrigemHorario:"09:00"};

test("worker isento reusa UUID, compara reserva e retoma sem PWA",async()=>{
  assert.equal(payloadIsentoPendente(opIsento,{...docIsento,status:"cancelado"}),null);
  assert.equal(payloadIsentoPendente(opIsento,{...docIsento,horario:"11:00"}),null);
  const chamadas=[];
  const db={query:async()=>({rows:[opIsento]})};
  const ponte={reagendarIsento:async p=>chamadas.push(p)};
  const result=await processarReagendamentoIsentoCalendar(db,ponte,{ler:async()=>docIsento});
  assert.equal(result.confirmado,true);
  assert.equal(chamadas[0].operationId,UUID_ISENTO);
  assert.equal(chamadas[0].origemHorario,"09:00");
});

test("worker isento pausa divergencia e reagenda falha temporaria",async()=>{
  for(const expirado of [false,true]){
    const writes=[];
    const db={query:async(sql,args)=>{if(args){writes.push(args);return{rows:[]};}return{rows:[{...opIsento,expirado}]};}};
    const ponte={reagendarIsento:async()=>{throw Error("falha temporaria");}};
    const r=await processarReagendamentoIsentoCalendar(db,ponte,{ler:async()=>docIsento});
    assert.equal(r.confirmado,false);
    assert.equal(writes[0][1],expirado);
  }
});
