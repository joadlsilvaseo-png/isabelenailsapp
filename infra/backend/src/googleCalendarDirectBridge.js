/**
 * Roteador opt-in para substituicao progressiva do Apps Script.
 * Se um fluxo direto falha, NUNCA chama GAS como fallback.
 * As flags especificas sao independentes da conexao OAuth (somente leitura).
 */
import { nomeParaCalendar } from "./identidadeAgendamento.js";
import { randomUUID } from "node:crypto";
import { criarAdaptadorGoogleCalendarComOAuth } from "./googleCalendarTokenProvider.js";
import { gerarIdEventoGoogle } from "./googleCalendarEvents.js";
import { registrarIntencaoCalendar, reivindicarIntencaoCalendar,
  confirmarIntencaoCalendar, suspenderIntencaoIncerta } from "./googleCalendarSafeStore.js";

const FLUXOS = {
  criar_pix: "GOOGLE_CALENDAR_DIRECT_CRIAR_PIX_ENABLED",
  cancelar: "GOOGLE_CALENDAR_DIRECT_CANCELAR_ENABLED",
  reagendar_pago: "GOOGLE_CALENDAR_DIRECT_REAGENDAR_PAGO_ENABLED",
  reagendar_isento: "GOOGLE_CALENDAR_DIRECT_REAGENDAR_ISENTO_ENABLED",
  alterar_servico: "GOOGLE_CALENDAR_DIRECT_ALTERAR_SERVICO_ENABLED",
};
// Uma operacao pode gravar no maximo tres vezes, sempre no mesmo ID.
const MAX_ESCRITAS = 3;
const MAX_TENTATIVAS_FILA = 8;
const normalizar = valor => String(valor ?? "").trim().replace(/\s+/g," ");

function codigoSeguro(e) {
  const codigo = String(e?.codigo ?? e?.code ?? "");
  return /^[A-Z][A-Z0-9_]{1,63}$/.test(codigo)
    ? codigo : "GOOGLE_CALENDAR_SEM_CONFIRMACAO";
}

export function criacaoAindaValida(atual, row, agora = Date.now()) {
  return !!atual && ["confirmado","agendado","reagendado"].includes(atual.status)
    && atual.data === row.data_servico_iso
    && String(atual.horario || "").slice(0,5) === String(row.horario).slice(0,5)
    && Number(atual.duracaoSnapshot ?? atual.duracao) === Number(row.duracao_minutos)
    && normalizar(atual.nomeCliente) === normalizar(row.nome_cliente)
    && normalizar(atual.servico) === normalizar(row.servico)
    && Date.parse(row.data_servico_iso+"T"+String(row.horario).slice(0,5)+":00-03:00") > agora;
}
async function validarCriacaoAtual(pool, row) {
  // Somente reservas da fila real, ainda em processamento; nunca backfill.
  if (!row?.id || !Number.isInteger(Number(row.tentativas)) ||
      Number(row.tentativas) < 2 || Number(row.tentativas) > MAX_TENTATIVAS_FILA) return false;
  const { getApps, initializeApp, applicationDefault } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  if (!getApps().length) initializeApp({credential:applicationDefault(),projectId:"isabele-nails-app"});
  const doc = await getFirestore().collection("agendamentos").doc(row.agendamento_id).get();
  if (!doc.exists || !criacaoAindaValida(doc.data(),row)) return false;
  const q = await pool.query(
    `SELECT 1 FROM public.pix_calendar_outbox o
     WHERE o.id=$1 AND o.agendamento_id=$2 AND o.status='enviando'
       AND o.tentativas=$3 AND o.bloqueado_ate > NOW()
       AND NOT EXISTS (SELECT 1 FROM public.agendamento_cancelamentos c
         WHERE c.agendamento_id=o.agendamento_id AND c.estado IN ('solicitada','concluida'))
       AND NOT EXISTS (SELECT 1 FROM public.google_calendar_event_links l
         WHERE l.agendamento_id=o.agendamento_id)
       AND NOT EXISTS (SELECT 1 FROM public.google_calendar_reconciliation_candidates c
         WHERE c.agendamento_id=o.agendamento_id AND c.situacao <> 'rejeitado')`,
    [row.id,row.agendamento_id,Number(row.tentativas)]);
  return q.rows.length === 1;
}
const GERAIS = ["GOOGLE_CALENDAR_OAUTH_ENABLED","GOOGLE_CALENDAR_DIRECT_WRITE_ENABLED",
  "GOOGLE_CALENDAR_CUTOVER_QUEUE_ENABLED","GOOGLE_CALENDAR_CUTOVER_WORKER_ENABLED"];
function falhar(codigo) {
  throw Object.assign(new Error("Calendar bloqueado: "+codigo),{codigo});
}
function validarAg(id) {
  if(typeof id!=="string"|| !/^[A-Za-z0-9_-]{1,128}$/.test(id))falhar("AGENDAMENTO_INVALIDO");
  return id;
}
function periodo(data,hora,duracao) {
  const inicio=String(data||"")+"T"+String(hora||"").slice(0,5)+":00-03:00";
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00-03:00$/.test(inicio) ||
     !Number.isFinite(Date.parse(inicio)))falhar("DATA_INVALIDA");
  const n=Number(duracao);
  if(!Number.isSafeInteger(n)||n<1||n>600)falhar("DURACAO_INVALIDA");
  return {inicio,fim:new Date(Date.parse(inicio)+n*60000).toISOString()};
}
// O adaptador Google normaliza os espacos do nome e do servico ao criar
// o evento. A confirmacao deve usar a MESMA formatacao (sem tolerar
// diferencas reais de titulo, horario ou marcadores de propriedade).
function tituloEsperadoCalendar(dados) {
  if(typeof dados?.servico!=="string"||typeof dados?.nomeCliente!=="string")return null;
  const servico=dados.servico.trim().replace(/\s+/g," ");
  const nome=dados.nomeCliente.trim().replace(/\s+/g," ");
  return servico&&nome?servico+" - "+nome:null;
}
function corresponde(evento,tipo,dados,origem) {
  if(tipo==="cancelar")return !evento||evento.status==="cancelled";
  const titulo=tituloEsperadoCalendar(dados);
  if(!titulo||!evento||evento.status==="cancelled"||
     Date.parse(evento.start?.dateTime)!==Date.parse(dados.inicio)||
     Date.parse(evento.end?.dateTime)!==Date.parse(dados.fim)||
     evento.summary!==titulo)return false;
  if(origem==="legado_validado"){
    const ref="evt_"+dados.agendamentoId;
    return typeof evento.description==="string" &&
      new RegExp("(^|[^A-Za-z0-9_-])"+ref+"(?=$|[^A-Za-z0-9_-])")
        .test(evento.description);
  }
  const p=evento.extendedProperties?.private;
  return p?.isabeleOrigem==="isabele-vps" &&
    p?.isabeleAgendamentoId===dados.agendamentoId;
}
export function criarPonteCalendarDireto(pool,{
  env=process.env,adapterFactory=()=>criarAdaptadorGoogleCalendarComOAuth(pool,{env}),
  validarCriacao=(row)=>validarCriacaoAtual(pool,row),
  obterTelefone=async()=>"",
}={}) {
  if(typeof pool?.query!=="function")falhar("POSTGRES_INDISPONIVEL");
  const calendarId=String(env.GOOGLE_CALENDAR_ID||"");
  let client;
  function habilitado(fluxo) {
    const flag=FLUXOS[fluxo];
    if(!flag)falhar("FLUXO_DESCONHECIDO");
    if(env[flag]!=="true")return false;
    if(!GERAIS.every(k=>env[k]==="true")||!calendarId||
       calendarId.length>300||/\s/.test(calendarId)){
      falhar("CUTOVER_FLAGS_INCOMPLETAS");
    }
    if(fluxo==="criar_pix"){
      // Evento novo da API usa marcador privado, nao a descricao legada
      // usada pelo GAS. Todas as operacoes subsequentes tambem precisam
      // usar API direta, e o frontend deve suprimir o POST legado no-cors.
      const dependentes=["cancelar","reagendar_pago","reagendar_isento","alterar_servico"];
      if(dependentes.some(nome=>env[FLUXOS[nome]]!=="true") ||
         env.GOOGLE_CALENDAR_FRONTEND_PWA_READY!=="true"){
        falhar("CUTOVER_CRIACAO_EXIGE_FLUXOS_E_FRONTEND");
      }
      const cutoff=String(env.GOOGLE_CALENDAR_CUTOVER_STARTED_AT||"");
      if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/.test(cutoff)||
         !Number.isFinite(Date.parse(cutoff))||
         Date.parse(cutoff)>Date.now()+60000)falhar("CUTOVER_START_INVALIDO");
    }
    return true;
  }
  const adaptador=()=>client ||= adapterFactory();
  async function buscarLink(id, conexao=pool){
    const q=await conexao.query(
      "SELECT agendamento_id,google_event_id,origem,metodo_verificacao,situacao,calendar_id "+
      "FROM public.google_calendar_event_links WHERE agendamento_id=$1",[id]);
    const l=q.rows?.[0];
    if(!l||l.calendar_id!==calendarId||l.situacao!=="ativo"||
       !(l.origem==="vps"||
         (l.origem==="legado_validado" &&
          l.metodo_verificacao==="revisao_manual_confirmada"))){
      falhar("VINCULO_NAO_VALIDADO");
    }
    return l;
  }
  async function getRemoto(link,id){
    return link?.origem==="legado_validado"
      ? adaptador().consultarEventoLegado({eventId:id})
      : adaptador().consultarEvento({eventId:id});
  }
  async function enviar({fluxo,tipo,agendamentoId,chave,nomeCliente,servico,inicio,fim,inicioAnterior=null,rowCriacao=null,anterior=null}){
    if(!habilitado(fluxo))falhar("FLUXO_DESATIVADO");
    const id=validarAg(agendamentoId);
    if(typeof chave!=="string"||!/^[A-Za-z0-9_-]{16,160}$/.test(chave)){
      falhar("CHAVE_INVALIDA");
    }
    const link=tipo==="criar"?null:await buscarLink(id);
    const eventId=link?.google_event_id||gerarIdEventoGoogle(id);
    // O snapshot privado é imutável. A confirmação, fingerprint e
    // retentativas usam exatamente o mesmo nome apresentado no Calendar.
    if(tipo!=="cancelar"){
      const telefone=await obterTelefone(id);
      nomeCliente=nomeParaCalendar(nomeCliente,telefone);
      if(anterior) anterior={...anterior,nomeCliente:nomeParaCalendar(anterior.nomeCliente,telefone)};
    }
    const dados={agendamentoId:id,nomeCliente,servico,inicio,fim};
    const intencao=await registrarIntencaoCalendar(pool,{
      chaveIdempotencia:chave,agendamentoId:id,calendarId,tipo,
      googleEventId:eventId,pedido:{nomeCliente,servico,inicio,fim,inicioAnterior},
    },{env});
    if(intencao.estado==="concluida"){
      return {eventId,operationId:intencao.operationId,jaConcluida:true};
    }
    const operationId=intencao.operationId;
    let estado=intencao.estado;
    let leaseToken;
    // Se o processo morreu, primeiro consultar o remoto; nunca reenviar
    // a partir de um lease ainda valido.
    if(estado==="processando") {
      const vencida=await pool.query(
        "UPDATE public.google_calendar_sync_operations SET estado='aguardando_confirmacao', "+
        "bloqueado_ate=NULL, atualizado_em=NOW() WHERE operation_id=$1 "+
        "AND estado='processando' AND bloqueado_ate<=NOW() RETURNING operation_id",[operationId]);
      if(!vencida.rows.length)falhar("OPERACAO_EM_PROCESSAMENTO");
      estado="aguardando_confirmacao";
    }
    if(estado==="aguardando_confirmacao") {
      const evento=await getRemoto(link,eventId);
      if(corresponde(evento,tipo,dados,link?.origem)) {
        const lease=await pool.query(
          "SELECT lease_token FROM public.google_calendar_sync_operations "+
          "WHERE operation_id=$1 AND estado='aguardando_confirmacao'",[operationId]);
        leaseToken=lease.rows?.[0]?.lease_token;
        if(!leaseToken)falhar("LEASE_INDISPONIVEL");
        await confirmarIntencaoCalendar(pool,{operationId,leaseToken,
          googleEvent:evento||{id:eventId,status:"cancelled",ausenteConfirmado:true}},{env});
        return {eventId,operationId,recuperado:true};
      }
      // Uma criacao ausente pode ser repetida somente se a reserva real
      // continuar ativa, com o snapshot exato. Tombstones/divergencias
      // continuam bloqueados. Nao gerar outro ID nem chamar GAS.
      const novaCriacao=tipo==="criar" && evento===null && rowCriacao
        && Number(rowCriacao.tentativas)>=2
        && Number(rowCriacao.tentativas)<=MAX_TENTATIVAS_FILA;
      // Para eventos nativos, cancelar e reagendar podem repetir a mesma
      // intencao se o evento ainda pertencer a reserva e nao tiver mudado.
      const dono=evento?.status!=="cancelled" && evento?.id===eventId
        && evento?.extendedProperties?.private?.isabeleOrigem==="isabele-vps"
        && evento?.extendedProperties?.private?.isabeleAgendamentoId===id;
      const cancelarNovamente=tipo==="cancelar" && link?.origem==="vps" && dono && !!evento.etag;
      const reagendarNovamente=tipo==="reagendar" && link?.origem==="vps" && dono && !!evento.etag
        && evento.summary===tituloEsperadoCalendar(dados)
        && Date.parse(evento.start?.dateTime)===Date.parse(inicioAnterior)
        && Date.parse(evento.end?.dateTime)-Date.parse(evento.start?.dateTime)
          ===Date.parse(fim)-Date.parse(inicio);
      const alterarNovamente=tipo==="alterar_servico" && link?.origem==="vps" && dono
        && !!evento.etag && anterior && corresponde(evento,"alterar_servico",anterior,"vps");
      if(!novaCriacao && !cancelarNovamente && !reagendarNovamente && !alterarNovamente)
        falhar("OPERACAO_PENDENTE_REVISAO");
      // Reclama a MESMA intencao de forma atomica. O fencing token antigo
      // nao pode mais confirmar; o contador impede novas gravacoes ilimitadas.
      leaseToken=randomUUID();
      const claimed=await pool.query(
        "UPDATE public.google_calendar_sync_operations SET estado='processando', "+
        "lease_token=$2, tentativas=tentativas+1, bloqueado_ate=NOW()+INTERVAL '2 minutes', "+
        "atualizado_em=NOW() WHERE operation_id=$1 AND estado='aguardando_confirmacao' "+
        "AND tentativas<$3 RETURNING operation_id",[operationId,leaseToken,MAX_ESCRITAS]);
      if(!claimed.rows.length)falhar("OPERACAO_PENDENTE_REVISAO");
      try {
        // Reconsulta imediatamente antes de gravar: se ja apareceu, apenas
        // confirma; se outro operador mudou o evento, nao sobrescreve.
        const recente=await getRemoto(link,eventId);
        if(corresponde(recente,tipo,dados,link?.origem)) {
          await confirmarIntencaoCalendar(pool,{operationId,leaseToken,
            googleEvent:recente||{id:eventId,status:"cancelled",ausenteConfirmado:true}},{env});
          return {eventId,operationId,recuperado:true};
        }
        if(novaCriacao ? recente!==null : (!evento.etag || recente?.etag!==evento.etag))
          falhar("OPERACAO_PENDENTE_REVISAO");
        if(novaCriacao && !await validarCriacao(rowCriacao))falhar("CALENDAR_RESERVA_DIVERGENTE");
        if(novaCriacao) await adaptador().criarEvento(dados);
        else if(cancelarNovamente) await adaptador().excluirEvento({eventId,agendamentoId:id,etagEsperado:evento.etag});
        else await adaptador().atualizarEvento({...dados,eventId,etagEsperado:evento.etag});
        const confirmado=await getRemoto(link,eventId);
        if(!corresponde(confirmado,tipo,dados,link?.origem))falhar("GOOGLE_RESPOSTA_DIVERGENTE");
        await confirmarIntencaoCalendar(pool,{operationId,leaseToken,
          googleEvent:confirmado||{id:eventId,status:"cancelled",ausenteConfirmado:true}},{env});
        return {eventId,operationId,recuperado:true};
      } catch(e) {
        await suspenderIntencaoIncerta(pool,{operationId,leaseToken,codigo:codigoSeguro(e)},{env}).catch(()=>{});
        throw e;
      }
    }
    if(estado!=="pendente")falhar("OPERACAO_EM_PROCESSAMENTO");
    const claimed=await reivindicarIntencaoCalendar(pool,{calendarId,operationId},{env});
    if(claimed?.operation_id!==operationId)falhar("OPERACAO_EM_PROCESSAMENTO");
    leaseToken=claimed.lease_token;
    try {
      if(tipo==="criar") await adaptador().criarEvento(dados);
      else if(tipo==="cancelar") {
        if(link.origem==="legado_validado"){
          await adaptador().excluirEventoLegado({
            eventId,agendamentoId:id,legacyEventId:"evt_"+id,
          });
        } else await adaptador().excluirEvento({eventId,agendamentoId:id});
      } else if(link.origem==="legado_validado") {
        await adaptador().atualizarEventoLegado({
          ...dados,eventId,legacyEventId:"evt_"+id,inicioAnterior,
        });
      } else await adaptador().atualizarEvento({...dados,eventId});
      const evento=await getRemoto(link,eventId);
      if(!corresponde(evento,tipo,dados,link?.origem)){
        falhar("GOOGLE_RESPOSTA_DIVERGENTE");
      }
      await confirmarIntencaoCalendar(pool,{operationId,leaseToken,
        googleEvent:evento||{id:eventId,status:"cancelled",ausenteConfirmado:true}},{env});
      return {eventId,operationId,confirmado:true};
    }catch(e){
      await suspenderIntencaoIncerta(pool,{
        operationId,leaseToken,codigo:codigoSeguro(e),
      },{env}).catch(()=>{});
      throw e;
    }
  }
  function dadosReagendamentoIsento({agendamentoId,operationId,nomeCliente,servico,data,horario,duracao,origemData,origemHorario}) {
    const id=validarAg(agendamentoId);
    const p=periodo(data,horario,duracao);
    const inicioAnterior=periodo(origemData,origemHorario,1).inicio;
    return {fluxo:"reagendar_isento",tipo:"reagendar",agendamentoId:id,
      chave:"imn-reagendar-isento-"+String(operationId||""),
      nomeCliente,servico,...p,inicioAnterior};
  }
  return {
    habilitado,
    async prepararReagendamentoIsento(payload, conexao) {
      if(!habilitado("reagendar_isento"))falhar("FLUXO_DESATIVADO");
      const d=dadosReagendamentoIsento(payload);
      const link=await buscarLink(d.agendamentoId,conexao);
      d.nomeCliente=nomeParaCalendar(d.nomeCliente,await obterTelefone(d.agendamentoId));
      return registrarIntencaoCalendar(pool,{
        chaveIdempotencia:d.chave,agendamentoId:d.agendamentoId,calendarId,
        tipo:d.tipo,googleEventId:link.google_event_id,
        pedido:{nomeCliente:d.nomeCliente,servico:d.servico,inicio:d.inicio,
          fim:d.fim,inicioAnterior:d.inicioAnterior},
      },{env,conexaoExistente:conexao});
    },
    criarPix(row) {
      const id=validarAg(row.agendamento_id);
      const p=periodo(row.data_servico_iso,row.horario,row.duracao_minutos);
      return enviar({fluxo:"criar_pix",tipo:"criar",agendamentoId:id,
        chave:"imn-criar-"+id,nomeCliente:row.nome_cliente,servico:row.servico,rowCriacao:row,...p});
    },
    cancelar(row) {
      const id=validarAg(row.agendamento_id);
      return enviar({fluxo:"cancelar",tipo:"cancelar",agendamentoId:id,
        chave:"imn-cancelar-"+id,nomeCliente:null,servico:null,inicio:null,fim:null});
    },
    reagendarPago(payload) {
      const legacy=String(payload.eventId||"");
      if(!/^evt_[A-Za-z0-9_-]{1,128}$/.test(legacy))falhar("REFERENCIA_INVALIDA");
      const str=String(payload.dataInicio||"");
      if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/.test(str))falhar("DATA_INVALIDA");
      const p=periodo(str.slice(0,10),str.slice(11,16),payload.duracaoMinutos);
      if(!payload.origemData || !payload.origemHorario)falhar("ORIGEM_AUSENTE");
      const inicioAnterior=periodo(payload.origemData,payload.origemHorario,1).inicio;
      return enviar({fluxo:"reagendar_pago",tipo:"reagendar",
        agendamentoId:legacy.slice(4),
        chave:"imn-reagendar-"+String(payload.operationId||""),
        nomeCliente:payload.nomeCliente,servico:payload.servico,...p,inicioAnterior});
    },
    reagendarIsento(payload) {
      return enviar(dadosReagendamentoIsento(payload));
    },
    alterarServico(row) {
      const legacy=String(row.calendar_event_id||"");
      if(!/^evt_[A-Za-z0-9_-]{1,128}$/.test(legacy))falhar("REFERENCIA_INVALIDA");
      const hora=String(Math.floor(Number(row.inicio_minuto)/60)).padStart(2,"0")+":"+
        String(Number(row.inicio_minuto)%60).padStart(2,"0");
      const p=periodo(row.data_servico,hora,row.duracao_nova);
      const anterior=typeof row.servico_anterior_nome==="string" && row.servico_anterior_nome.trim()
        && Number.isSafeInteger(Number(row.duracao_anterior)) && Number(row.duracao_anterior)>0
        ? {agendamentoId:legacy.slice(4),nomeCliente:row.nome_cliente,
           servico:row.servico_anterior_nome,...periodo(row.data_servico,hora,row.duracao_anterior)}
        : null;
      return enviar({fluxo:"alterar_servico",tipo:"alterar_servico",
        agendamentoId:legacy.slice(4),
        chave:"imn-servico-"+String(row.operation_id||""),
        nomeCliente:row.nome_cliente,servico:row.novo_servico_nome,...p,inicioAnterior:p.inicio,anterior});
    },
  };
}


// Reusa a fila de intencoes para reagendamento isento, sem nova tabela.
// Nunca reconstrui um pedido a partir de dados antigos ou de outro UUID.
export function payloadIsentoPendente(op, atual) {
  const prefixo="imn-reagendar-isento-";
  const uuid=String(op.chave_idempotencia||"").slice(prefixo.length);
  if(!String(op.chave_idempotencia||"").startsWith(prefixo)
      || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uuid)
      || !atual || atual.reagendamentoOperacao!==uuid || atual.status!=="reagendado"
      || atual.data!==op.data_iso || String(atual.horario||"").slice(0,5)!==op.hora_iso
      || Number(atual.duracaoSnapshot??atual.duracao)!==Number(op.duracao)
      || atual.alteracaoServicoOperacaoPendente
      || atual.pixCobrancaId || atual.pixPagamentoId) return null;
  return {agendamentoId:op.agendamento_id,operationId:uuid,
    nomeCliente:String(atual.nomeCliente||""),servico:String(atual.servico||""),
    data:atual.data,horario:op.hora_iso,duracao:Number(op.duracao),
    origemData:atual.reagendamentoOrigemData,origemHorario:atual.reagendamentoOrigemHorario};
}

async function lerAgendamentoIsento(id) {
  const { getApps, initializeApp, applicationDefault }=await import("firebase-admin/app");
  const { getFirestore }=await import("firebase-admin/firestore");
  if(!getApps().length) initializeApp({credential:applicationDefault(),projectId:"isabele-nails-app"});
  const doc=await getFirestore().collection("agendamentos").doc(id).get();
  return doc.exists?doc.data():null;
}

export async function processarReagendamentoIsentoCalendar(pool, ponte, {ler=lerAgendamentoIsento}={}) {
  const consulta=await pool.query(`
    SELECT g.operation_id,g.agendamento_id,g.chave_idempotencia,
           g.criado_em < NOW()-INTERVAL '40 minutes' AS expirado,
           TO_CHAR(r.data_servico,'YYYY-MM-DD') AS data_iso,
           LPAD((r.inicio_minuto/60)::text,2,'0')||':'||
             LPAD((r.inicio_minuto%60)::text,2,'0') AS hora_iso,
           r.fim_minuto-r.inicio_minuto AS duracao
    FROM public.google_calendar_sync_operations g
    LEFT JOIN public.pix_reservas r ON r.agendamento_id=g.agendamento_id
      AND r.estado='confirmada' AND r.cobranca_id IS NULL
    WHERE g.tipo='reagendar' AND g.chave_idempotencia LIKE 'imn-reagendar-isento-%'
      AND g.proxima_tentativa_em<=NOW()
      AND (g.estado IN ('pendente','aguardando_confirmacao')
        OR (g.estado='processando' AND g.bloqueado_ate<=NOW()))
      AND NOT EXISTS (SELECT 1 FROM public.agendamento_cancelamentos c
        WHERE c.agendamento_id=g.agendamento_id AND c.estado IN ('solicitada','concluida'))
    ORDER BY g.proxima_tentativa_em,g.criado_em LIMIT 1
  `);
  const op=consulta.rows[0];
  if(!op)return {processado:false};
  let codigo=null;
  let revisar=op.expirado;
  try {
    if(revisar) falhar("CALENDAR_REVISAO_NECESSARIA");
    const payload=payloadIsentoPendente(op,await ler(op.agendamento_id));
    if(!payload){revisar=true;falhar("CALENDAR_RESERVA_DIVERGENTE");}
    await ponte.reagendarIsento(payload);
    return {processado:true,confirmado:true};
  }catch(e){
    codigo=codigoSeguro(e);
    if(["CALENDAR_RESERVA_DIVERGENTE","CHAVE_IDEMPOTENCIA_DIVERGENTE",
        "VINCULO_NAO_VALIDADO"].includes(codigo))revisar=true;
    await pool.query(`
      UPDATE public.google_calendar_sync_operations
      SET proxima_tentativa_em=CASE WHEN $2 THEN 'infinity'::timestamptz
        ELSE NOW()+INTERVAL '5 minutes' END,
        estado=CASE WHEN estado='processando' THEN 'aguardando_confirmacao' ELSE estado END,
        bloqueado_ate=NULL,
        ultimo_codigo_erro=CASE WHEN $2 THEN 'CALENDAR_REVISAO_NECESSARIA' ELSE $3 END,
        atualizado_em=NOW()
      WHERE operation_id=$1 AND (estado IN ('pendente','aguardando_confirmacao')
        OR (estado='processando' AND bloqueado_ate<=NOW()))
    `,[op.operation_id,revisar,codigo]);
    return {processado:true,confirmado:false,revisar,codigo};
  }
}

export function iniciarWorkerReagendamentoIsentoCalendar(pool,ponte) {
  if(!ponte.habilitado("reagendar_isento"))return;
  let ocupado=false;
  async function executar(){
    if(ocupado)return;
    ocupado=true;
    try{
      const r=await processarReagendamentoIsentoCalendar(pool,ponte);
      if(r.codigo)console.warn("[Calendar Isento] codigo="+r.codigo+" revisao="+r.revisar);
    }catch(e){console.error("[Calendar Isento] codigo="+codigoSeguro(e));}
    finally{ocupado=false;}
  }
  const timer=setInterval(executar,30000);
  timer.unref?.();
  void executar();
  return ()=>clearInterval(timer);
}
