import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { criarPonteCalendarDireto } from "../src/googleCalendarDirectBridge.js";
import { gerarIdEventoGoogle } from "../src/googleCalendarEvents.js";
import { autorizarCriacaoNovoCalendar } from "../src/googleCalendarNewBookingAuth.js";

const { Pool }=pg;
const CAL="ponte-teste@example.com";
const ENV={
 GOOGLE_CALENDAR_OAUTH_ENABLED:"true",GOOGLE_CALENDAR_DIRECT_WRITE_ENABLED:"true",
 GOOGLE_CALENDAR_CUTOVER_QUEUE_ENABLED:"true",GOOGLE_CALENDAR_CUTOVER_WORKER_ENABLED:"true",
 GOOGLE_CALENDAR_ID:CAL,GOOGLE_CALENDAR_CUTOVER_STARTED_AT:"2026-11-08T20:00:00-03:00",
 GOOGLE_CALENDAR_DIRECT_REAGENDAR_PAGO_ENABLED:"true",
 GOOGLE_CALENDAR_DIRECT_CANCELAR_ENABLED:"true",
 GOOGLE_CALENDAR_DIRECT_CRIAR_PIX_ENABLED:"true",
 GOOGLE_CALENDAR_DIRECT_REAGENDAR_ISENTO_ENABLED:"true",
 GOOGLE_CALENDAR_DIRECT_ALTERAR_SERVICO_ENABLED:"true",
 GOOGLE_CALENDAR_FRONTEND_PWA_READY:"true",
};
const payload={
 eventId:"evt_legado-bridge-1",
 operationId:"11111111-2222-4333-8444-555555555555",
 nomeCliente:"Cliente Ficticia",servico:"Manicure Gel",
 dataInicio:"2026-12-20T10:00:00",duracaoMinutos:90,
 origemData:"2026-12-20",origemHorario:"09:00",
};
function eventoLegado(){
 return {id:"evento-legado-bridge-1",status:"confirmed",etag:'"v1"',
  description:"Agendamento: evt_legado-bridge-1",
  summary:"Manicure Gel - Cliente Ficticia",
  start:{dateTime:"2026-12-20T09:00:00-03:00"},
  end:{dateTime:"2026-12-20T10:30:00-03:00"}};
}
const target=()=>{
 const inicio="2026-12-20T10:00:00-03:00";
 return {inicio,fim:new Date(Date.parse(inicio)+90*60000).toISOString()};
};
const atualizar=ev=>({
 ...ev,summary:payload.servico+" - "+payload.nomeCliente,
 start:{dateTime:target().inicio},end:{dateTime:target().fim},
});
async function criarLinkLegado(pool){
 await pool.query(
  "INSERT INTO public.google_calendar_event_links "+
  "(agendamento_id,calendar_id,google_event_id,origem,metodo_verificacao,verificado_em,verificado_por) "+
  "VALUES ('legado-bridge-1',$1,'evento-legado-bridge-1','legado_validado', "+
  "'revisao_manual_confirmada',NOW(),'testes-ci') ON CONFLICT (agendamento_id) DO NOTHING",
  [CAL],
 );
}
test("PG17 gateway: reagendamento legado, persistencia e idempotencia",async()=>{
 const pool=new Pool({max:3});
 try{
  await criarLinkLegado(pool);
  let atual=eventoLegado(),patches=0;
  const fake={
   atualizarEventoLegado:async()=>{patches++;atual=atualizar(atual);},
   consultarEventoLegado:async()=>atual,
  };
  const ponte=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake});
  const primeiro=await ponte.reagendarPago(payload);
  assert.equal(primeiro.confirmado,true);
  assert.equal(patches,1);
  const segundo=await ponte.reagendarPago(payload);
  assert.equal(segundo.jaConcluida,true);
  assert.equal(patches,1);
  const db=await pool.query(
   "SELECT estado FROM public.google_calendar_sync_operations WHERE operation_id=$1",
   [primeiro.operationId],
  );
  assert.equal(db.rows[0].estado,"concluida");
 }finally{await pool.end();}
});
test("PG17 gateway: timeout apos PATCH aplicado recupera por GET, sem outro PATCH",async()=>{
 const pool=new Pool({max:3});
 try{
  const id="legado-bridge-2",evId="evento-legado-bridge-2";
  await pool.query(
   "INSERT INTO public.google_calendar_event_links "+
   "(agendamento_id,calendar_id,google_event_id,origem,metodo_verificacao,verificado_em,verificado_por) "+
   "VALUES ($1,$2,$3,'legado_validado','revisao_manual_confirmada',NOW(),'testes-ci')",
   [id,CAL,evId],
  );
  let estado={...eventoLegado(),id:evId,description:"Ref: evt_"+id},patches=0;
  const fake={
   atualizarEventoLegado:async()=>{
    patches++;estado=atualizar(estado);throw new Error("timeout ficticio apos gravação");
   },
   consultarEventoLegado:async()=>estado,
  };
  const ponte=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake});
  const pedido={...payload,eventId:"evt_"+id,
   operationId:"22222222-3333-4444-8555-666666666666"};
  await assert.rejects(ponte.reagendarPago(pedido),/timeout ficticio/);
  assert.equal(patches,1);
  const recovered=await ponte.reagendarPago(pedido);
  assert.equal(recovered.recuperado,true);
  assert.equal(patches,1);
  const result=await pool.query(
   "SELECT estado FROM public.google_calendar_sync_operations WHERE operation_id=$1",
   [recovered.operationId],
  );
  assert.equal(result.rows[0].estado,"concluida");
 }finally{await pool.end();}
});
test("PG17 gateway: timeout sem alteracao nao reenvia PATCH",async()=>{
 const pool=new Pool({max:3});
 try{
  const id="legado-bridge-3",evId="evento-legado-bridge-3";
  await pool.query(
   "INSERT INTO public.google_calendar_event_links "+
   "(agendamento_id,calendar_id,google_event_id,origem,metodo_verificacao,verificado_em,verificado_por) "+
   "VALUES ($1,$2,$3,'legado_validado','revisao_manual_confirmada',NOW(),'testes-ci')",
   [id,CAL,evId],
  );
  let patches=0;
  const fake={
   atualizarEventoLegado:async()=>{patches++;throw new Error("timeout ficticio");},
   consultarEventoLegado:async()=>({...eventoLegado(),id:evId,description:"Ref: evt_"+id}),
  };
  const ponte=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake});
  const pedido={...payload,eventId:"evt_"+id,
   operationId:"33333333-4444-4555-8666-777777777777"};
  await assert.rejects(ponte.reagendarPago(pedido),/timeout ficticio/);
  await assert.rejects(ponte.reagendarPago(pedido),
    {codigo:"OPERACAO_PENDENTE_REVISAO"});
  assert.equal(patches,1);
 }finally{await pool.end();}
});
test("PG17 gateway: cancela apenas link validado por GET/DELETE",async()=>{
 const pool=new Pool({max:3});
 try{
  let apagado=false,deletes=0;
  const fake={
   excluirEventoLegado:async()=>{apagado=true;deletes++;},
   consultarEventoLegado:async()=>apagado?null:eventoLegado(),
  };
  const ponte=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake});
  const out=await ponte.cancelar({agendamento_id:"legado-bridge-1"});
  assert.equal(out.confirmado,true);
  assert.equal(deletes,1);
  const link=await pool.query(
   "SELECT situacao FROM public.google_calendar_event_links WHERE agendamento_id='legado-bridge-1'",
  );
  assert.equal(link.rows[0].situacao,"cancelado");
 }finally{await pool.end();}
});
test("PG17 gateway: nova reserva so cria com autorizacao previamente consumivel",async()=>{
 const pool=new Pool({max:3});
 try{
  const id="nova-bridge-1",eventId=gerarIdEventoGoogle(id);
  await pool.query(
   "INSERT INTO public.google_calendar_creation_authorizations "+
   "(agendamento_id,calendar_id,autorizacao,evidencia_sha256,autorizado_por) "+
   "VALUES ($1,$2,'nova_reserva_verificada',$3,'testes-ci')",
   [id,CAL,"a".repeat(64)],
  );
  let atual=null,posts=0;
  const fake={
   criarEvento:async(dados)=>{
    posts++;atual={id:eventId,status:"confirmed",
     summary:dados.servico+" - "+dados.nomeCliente,
     start:{dateTime:dados.inicio},end:{dateTime:dados.fim},
     extendedProperties:{private:{isabeleOrigem:"isabele-vps",isabeleAgendamentoId:id}}};
   },
   consultarEvento:async()=>atual,
  };
  const ponte=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake, obterTelefone:async(agendamentoId)=>{assert.equal(agendamentoId,id);return "11900001234";}});
  const pedido={agendamento_id:id,data_servico_iso:"2026-12-22",
    horario:"09:00:00",duracao_minutos:60,
    nome_cliente:"Cliente Nova",servico:"Manicure"};
  const resposta=await ponte.criarPix(pedido);
  assert.equal(resposta.confirmado,true);
  assert.equal(posts,1);
  assert.equal(atual.summary,"Manicure - Cliente Nova - (11) 90000-1234");
  const link=await pool.query(
   "SELECT origem,google_event_id FROM public.google_calendar_event_links WHERE agendamento_id=$1",[id],
  );
  assert.deepEqual(link.rows[0],{origem:"vps",google_event_id:eventId});
  assert.equal((await ponte.criarPix(pedido)).jaConcluida,true);
  assert.equal(posts,1);
 }finally{await pool.end();}
});

test("PG17 autorizacao de criacao: so nova outbox apos corte; tudo reverte no ROLLBACK", async()=>{
  const pool=new Pool({max:2});
  const con=await pool.connect();
  try{
    await con.query("BEGIN");
    // Isola o teste: essa tabela e criada dentro de uma transacao
    // revertida no final. O PG17 do CI nao tem outbox PIX real.
    await con.query(
      "CREATE TABLE public.pix_calendar_outbox ("+
      "id BIGSERIAL PRIMARY KEY,agendamento_id TEXT NOT NULL UNIQUE,"+
      "criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),"+
      "status TEXT NOT NULL DEFAULT 'pendente',tentativas INT NOT NULL DEFAULT 0)"
    );
    const recente=await con.query(
      "INSERT INTO public.pix_calendar_outbox (agendamento_id) "+
      "VALUES ('nova-autorizada-ci') RETURNING id"
    );
    const antiga=await con.query(
      "INSERT INTO public.pix_calendar_outbox (agendamento_id,criado_em) "+
      "VALUES ('antiga-bloqueada-ci','2026-01-01T00:00:00Z') RETURNING id"
    );
    const env={...ENV,
      GOOGLE_CALENDAR_DIRECT_CRIAR_PIX_ENABLED:"true",
      GOOGLE_CALENDAR_CUTOVER_STARTED_AT:"2026-11-08T20:00:00-03:00",
    };
    const ok=await autorizarCriacaoNovoCalendar(con,{
      outboxId:recente.rows[0].id,agendamentoId:"nova-autorizada-ci",env,
    });
    assert.equal(ok.autorizada,true);
    const dupla=await autorizarCriacaoNovoCalendar(con,{
      outboxId:recente.rows[0].id,agendamentoId:"nova-autorizada-ci",env,
    });
    assert.equal(dupla.autorizada,false);
    const old=await autorizarCriacaoNovoCalendar(con,{
      outboxId:antiga.rows[0].id,agendamentoId:"antiga-bloqueada-ci",env,
    });
    assert.equal(old.autorizada,false);
    const rows=await con.query(
      "SELECT agendamento_id FROM public.google_calendar_creation_authorizations "+
      "WHERE agendamento_id IN ('nova-autorizada-ci','antiga-bloqueada-ci')"
    );
    assert.deepEqual(rows.rows.map(x=>x.agendamento_id),["nova-autorizada-ci"]);
  }finally{
    await con.query("ROLLBACK").catch(()=>{});
    con.release();
    await pool.end();
  }
});

test("PG17 DELETE legado: tombstone cancelled confirma exclusao sem outra chamada",async()=>{
  const pool=new Pool({max:2});
  try{
    const id="legado-bridge-tombstone",evId="evento-legado-bridge-tombstone";
    await pool.query(
      "INSERT INTO public.google_calendar_event_links "+
      "(agendamento_id,calendar_id,google_event_id,origem,metodo_verificacao,verificado_em,verificado_por) "+
      "VALUES ($1,$2,$3,'legado_validado','revisao_manual_confirmada',NOW(),'testes-ci')",
      [id,CAL,evId],
    );
    let apagado=false, n=0;
    const fake={
      excluirEventoLegado:async()=>{apagado=true;n++;},
      consultarEventoLegado:async()=>apagado
        ? {id:evId,status:"cancelled"} : {id:evId,status:"confirmed"},
    };
    const bridge=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake});
    const result=await bridge.cancelar({agendamento_id:id});
    assert.equal(result.confirmado,true);
    assert.equal(n,1);
    assert.equal((await pool.query(
      "SELECT situacao FROM public.google_calendar_event_links WHERE agendamento_id=$1",[id]
    )).rows[0].situacao,"cancelado");
  }finally{await pool.end();}
});


test("PG17 recupera criacao com espacos normalizados apenas via GET, sem segunda escrita",async()=>{
  const pool=new Pool({max:3});
  const id="nova-bridge-espacos-1",eventId=gerarIdEventoGoogle(id);
  try {
    await pool.query(
      "INSERT INTO public.google_calendar_creation_authorizations "+
      "(agendamento_id,calendar_id,autorizacao,evidencia_sha256,autorizado_por) "+
      "VALUES ($1,$2,'nova_reserva_verificada',$3,'testes-ci')",
      [id,CAL,"b".repeat(64)],
    );
    const pedido={
      agendamento_id:id,data_servico_iso:"2026-12-23",horario:"13:15:00",
      duracao_minutos:90,nome_cliente:"  Cliente   Ficticia  ",
      servico:"  Alongamento   de Gel  ",
    };
    let evento=null,posts=0,gets=0;
    const fake={
      criarEvento:async(dados)=>{
        posts++;
        evento={
          id:eventId,status:"confirmed",
          summary:"Alongamento de Gel - Cliente Ficticia - (11) 90000-1234",
          start:{dateTime:dados.inicio},end:{dateTime:dados.fim},
          extendedProperties:{private:{
            isabeleOrigem:"isabele-vps",isabeleAgendamentoId:id,
          }},
        };
        throw new Error("timeout ficticio apos criar evento no Google");
      },
      consultarEvento:async()=>{gets++;return evento;},
    };
    const bridge=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake, obterTelefone:async()=> "11900001234"});
    await assert.rejects(bridge.criarPix(pedido),/timeout ficticio/);
    assert.equal(posts,1);
    const antes=await pool.query(
      "SELECT estado FROM public.google_calendar_sync_operations WHERE agendamento_id=$1",[id],
    );
    assert.equal(antes.rows[0].estado,"aguardando_confirmacao");
    const resposta=await bridge.criarPix(pedido);
    assert.equal(resposta.recuperado,true);
    assert.equal(posts,1,"a recuperação jamais chama POST novamente");
    assert.equal(gets,1,"reconciliacao faz apenas um GET remoto");
    const operacao=await pool.query(
      "SELECT estado FROM public.google_calendar_sync_operations WHERE agendamento_id=$1",[id],
    );
    assert.equal(operacao.rows[0].estado,"concluida");
    const link=await pool.query(
      "SELECT origem, google_event_id FROM public.google_calendar_event_links WHERE agendamento_id=$1",[id],
    );
    assert.deepEqual(link.rows[0],{origem:"vps",google_event_id:eventId});
    assert.equal((await bridge.criarPix(pedido)).jaConcluida,true);
    assert.equal(posts,1);
  }finally{await pool.end();}
});

test("PG17 nao aceita titulo diferente, horario diferente ou marcador falso na recuperacao",async()=>{
  const pool=new Pool({max:3});
  const id="nova-bridge-espacos-negativo-1",eventId=gerarIdEventoGoogle(id);
  try {
    await pool.query(
      "INSERT INTO public.google_calendar_creation_authorizations "+
      "(agendamento_id,calendar_id,autorizacao,evidencia_sha256,autorizado_por) "+
      "VALUES ($1,$2,'nova_reserva_verificada',$3,'testes-ci')",
      [id,CAL,"c".repeat(64)],
    );
    const pedido={
      agendamento_id:id,data_servico_iso:"2026-12-23",horario:"15:15:00",
      duracao_minutos:60,nome_cliente:" Cliente   Teste ",
      servico:" Manicure  em Gel ",
    };
    let evento=null,posts=0;
    const fake={
      criarEvento:async(dados)=>{
        posts++;
        evento={id:eventId,status:"confirmed",
          summary:"Outro servico - Cliente Teste",
          start:{dateTime:dados.inicio},end:{dateTime:dados.fim},
          extendedProperties:{private:{
            isabeleOrigem:"isabele-vps",isabeleAgendamentoId:id,
          }},
        };
        throw new Error("timeout simulado");
      },
      consultarEvento:async()=>evento,
    };
    const bridge=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake});
    await assert.rejects(bridge.criarPix(pedido),/timeout simulado/);
    await assert.rejects(bridge.criarPix(pedido),{codigo:"OPERACAO_PENDENTE_REVISAO"});

    evento={...evento,summary:"Manicure em Gel - Cliente Teste",
      start:{dateTime:"2026-12-23T16:15:00-03:00"}};
    await assert.rejects(bridge.criarPix(pedido),{codigo:"OPERACAO_PENDENTE_REVISAO"});

    evento={...evento,start:{dateTime:"2026-12-23T15:15:00-03:00"},
      extendedProperties:{private:{isabeleOrigem:"isabele-vps",
        isabeleAgendamentoId:"outra-cliente"}}};
    await assert.rejects(bridge.criarPix(pedido),{codigo:"OPERACAO_PENDENTE_REVISAO"});
    assert.equal(posts,1,"dados divergentes nunca disparam segunda criacao");
    assert.equal((await pool.query(
      "SELECT estado FROM public.google_calendar_sync_operations WHERE agendamento_id=$1",[id],
    )).rows[0].estado,"aguardando_confirmacao");
    assert.equal((await pool.query(
      "SELECT COUNT(*)::int AS total FROM public.google_calendar_event_links WHERE agendamento_id=$1",[id],
    )).rows[0].total,0);
  }finally{await pool.end();}
});


test("PG17 criacao ausente: recupera com mesmo ID e reserva validada",async()=>{
  const pool=new Pool({max:3});
  const id="recuperar-ausente-ci",eventId=gerarIdEventoGoogle(id);
  try {
    await pool.query(
      "INSERT INTO public.google_calendar_creation_authorizations "+
      "(agendamento_id,calendar_id,autorizacao,evidencia_sha256,autorizado_por) "+
      "VALUES ($1,$2,'nova_reserva_verificada',$3,'testes-ci')",[id,CAL,"d".repeat(64)]);
    let evento=null,posts=0;
    const fake={
      criarEvento:async(d)=>{
        posts++;
        if(posts===1)throw new Error("timeout antes da criacao");
        evento={id:eventId,status:"confirmed",summary:d.servico+" - "+d.nomeCliente,
          start:{dateTime:d.inicio},end:{dateTime:d.fim},
          extendedProperties:{private:{isabeleOrigem:"isabele-vps",isabeleAgendamentoId:id}}};
      },
      consultarEvento:async()=>evento,
    };
    const pedido={id:100,agendamento_id:id,data_servico_iso:"2099-12-23",
      horario:"13:15:00",duracao_minutos:90,nome_cliente:"Cliente CI",servico:"Gel",tentativas:1};
    const bridge=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake,
      validarCriacao:async row=>row.agendamento_id===id});
    await assert.rejects(bridge.criarPix(pedido),/timeout/);
    const result=await bridge.criarPix({...pedido,tentativas:2});
    assert.equal(result.recuperado,true);
    assert.equal(result.eventId,eventId);
    assert.equal(posts,2);
    assert.equal((await bridge.criarPix(pedido)).jaConcluida,true);
    assert.equal(posts,2);
    const op=(await pool.query("SELECT estado,tentativas FROM public.google_calendar_sync_operations WHERE agendamento_id=$1",[id])).rows[0];
    assert.deepEqual(op,{estado:"concluida",tentativas:2});
  }finally{await pool.end();}
});

test("PG17 criacao ausente: reserva divergente e limite impedem escrita adicional",async()=>{
  const pool=new Pool({max:3});
  const id="recuperar-limite-ci";
  try {
    await pool.query(
      "INSERT INTO public.google_calendar_creation_authorizations "+
      "(agendamento_id,calendar_id,autorizacao,evidencia_sha256,autorizado_por) "+
      "VALUES ($1,$2,'nova_reserva_verificada',$3,'testes-ci')",[id,CAL,"e".repeat(64)]);
    let posts=0;
    const fake={criarEvento:async()=>{posts++;throw Error("timeout");},
      consultarEvento:async()=>null};
    const pedido={id:101,agendamento_id:id,data_servico_iso:"2099-12-23",horario:"13:15:00",
      duracao_minutos:90,nome_cliente:"Cliente CI",servico:"Gel",tentativas:1};
    const bridge=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake,validarCriacao:async()=>false});
    await assert.rejects(bridge.criarPix(pedido),/timeout/);
    await assert.rejects(bridge.criarPix({...pedido,tentativas:2}),{codigo:"CALENDAR_RESERVA_DIVERGENTE"});
    await assert.rejects(bridge.criarPix({...pedido,tentativas:3}),{codigo:"CALENDAR_RESERVA_DIVERGENTE"});
    await assert.rejects(bridge.criarPix({...pedido,tentativas:4}),{codigo:"OPERACAO_PENDENTE_REVISAO"});
    assert.equal(posts,1);
  }finally{await pool.end();}
});


test("PG17 isento: intencao atomica com reserva, retomavel apos commit",async()=>{
  const pool=new Pool({max:3});
  const id="isento-retomavel-ci", eventId=gerarIdEventoGoogle(id);
  const payload={agendamentoId:id,operationId:"12345678-1234-4234-8234-123456789012",
    nomeCliente:"Cliente CI",servico:"Gel",data:"2099-12-24",horario:"10:00",
    duracao:60,origemData:"2099-12-23",origemHorario:"09:00"};
  try{
    await pool.query("INSERT INTO public.google_calendar_event_links "+
      "(agendamento_id,calendar_id,google_event_id,origem,metodo_verificacao,verificado_em,verificado_por) "+
      "VALUES ($1,$2,$3,'vps','google_api',NOW(),'testes-ci')",[id,CAL,eventId]);
    let patches=0;
    let evento={id:eventId,status:"confirmed",etag:"v1",summary:"Gel - Cliente CI",
      start:{dateTime:"2099-12-23T09:00:00-03:00"},end:{dateTime:"2099-12-23T10:00:00-03:00"},
      extendedProperties:{private:{isabeleOrigem:"isabele-vps",isabeleAgendamentoId:id}}};
    const fake={consultarEvento:async()=>evento,atualizarEvento:async d=>{
      patches++;
      if(patches===1)throw Error("timeout antes da escrita");
      assert.equal(d.etagEsperado,"v1");
      evento={...evento,etag:"v2",start:{dateTime:d.inicio},end:{dateTime:d.fim}};
    }};
    const ponte=criarPonteCalendarDireto(pool,{env:ENV,adapterFactory:()=>fake});
    const con=await pool.connect();
    try{
      await con.query("BEGIN");
      await ponte.prepararReagendamentoIsento(payload,con);
      assert.equal(patches,0);
      await con.query("ROLLBACK");
      await con.query("BEGIN");
      await ponte.prepararReagendamentoIsento(payload,con);
      await con.query("COMMIT");
    }finally{await con.query("ROLLBACK").catch(()=>{});con.release();}
    assert.equal((await pool.query("SELECT estado FROM public.google_calendar_sync_operations WHERE agendamento_id=$1",[id])).rows[0].estado,"pendente");
    await assert.rejects(ponte.reagendarIsento(payload),/timeout/);
    assert.equal((await ponte.reagendarIsento(payload)).recuperado,true);
    assert.equal(patches,2);
    assert.equal((await ponte.reagendarIsento(payload)).jaConcluida,true);
    assert.equal(patches,2);
  }finally{await pool.end();}
});
