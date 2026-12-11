/**
 * Dashboard | Vista administrativa de planejamento, exclusivamente leitura.
 * Nunca altera horários, PIX, bloqueios ou regras de disponibilidade.
 */
import { auth } from "./firebase-config.js";
import { consultasLimitadas } from "./agendaConsultasLimitadas.mjs?v=1";
import { obterHojeSaoPaulo, obterJanelaAgendamento } from "./infra/backend/src/agendamentoRegras.mjs";
import { construirDiasMes, lotesDeConsulta, construirAnaliseMensal,
  mesInicialDashboard, tituloMes, diaTexto, duracaoTexto, horaTexto } from "./dashboardAgendaCore.mjs";

let inicializado = false;
let usuario = null, registros = [], analise = null, hoje = "", requestId = 0, selecionado = "";
const byId = id => document.getElementById(id);
const set = (id, valor) => { const e = byId(id); if (e) e.textContent = String(valor); };
const el = (tag, classe, texto) => {
  const x = document.createElement(tag);
  if (classe) x.className = classe;
  if (texto !== undefined) x.textContent = String(texto);
  return x;
};
const autorizado = () => !!usuario?.uid && auth.currentUser?.uid === usuario.uid
  && document.body.dataset.accessState === "allowed";
const percent = n => n === null || !Number.isFinite(n)
  ? "—" : new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(n) + "%";
const minutosAgendados = dia => dia.agendamentos.every(a => {
  const n = Number(a?.duracaoSnapshot ?? a?.duracao ?? a?.duracaoMinutos);
  return Number.isInteger(n) && n > 0 && n <= 1440;
}) ? dia.agendamentos.reduce((n, a) => n + Number(a.duracaoSnapshot ?? a.duracao ?? a.duracaoMinutos), 0) : null;

function grau(dia) {
  if (!dia.confiavel || dia.percentual === null) return "sem";
  return dia.percentual >= 95 ? "lotado"
    : dia.percentual >= 75 ? "alta"
      : dia.percentual > 35 ? "media" : "livre";
}
function formatarDiaCompleto(data) {
  return new Intl.DateTimeFormat("pt-BR", {
    weekday: "long", day: "2-digit", month: "long", year: "numeric", timeZone: "UTC",
  }).format(new Date(data + "T12:00:00Z"));
}
function botaoDia(dia) {
  const b = el("button", "da-dia");
  b.type = "button";
  b.dataset.agendaData = dia.data;
  b.dataset.nivel = grau(dia);
  const ativo = dia.data === selecionado;
  b.classList.toggle("is-active", ativo);
  b.setAttribute("aria-pressed", String(ativo));
  b.setAttribute("aria-label",
    formatarDiaCompleto(dia.data) + ": " + dia.quantidade + " agendamentos. "
    + (dia.percentual === null ? dia.estado : percent(dia.percentual) + " de ocupação") + ". Ver detalhes");
  return b;
}
function renderizarResumo() {
  const r = analise.resumo;
  set("da-agendamentos", r.totalReservas);
  set("da-capacidade", r.diasConsultados ? duracaoTexto(r.capacidade) : "—");
  set("da-reservadas", r.diasConsultados ? duracaoTexto(r.ocupado) : "—");
  set("da-livres", r.diasConsultados ? duracaoTexto(r.livre) : "—");
  set("da-lotados", r.diasConsultados
    ? analise.dias.filter(d => d.confiavel && d.percentual !== null && d.percentual >= 95).length : "—");
  set("da-ocupacao", percent(r.percentual));
  set("da-ocupacao-rotulo", r.cobertura === "completo" ? "Mês inteiro confirmado"
    : r.cobertura === "parcial" ? "Somente dias consultados" : "Sem capacidade confirmada");
  const trilha = byId("da-progresso");
  const barra = byId("da-progresso-barra");
  if (barra) barra.style.width = r.percentual === null ? "0%" : Math.min(100, r.percentual) + "%";
  if (trilha) {
    if (r.percentual === null) trilha.removeAttribute("aria-valuenow");
    else trilha.setAttribute("aria-valuenow", String(Math.round(r.percentual)));
    trilha.setAttribute("aria-valuetext", r.percentual === null ? "Não disponível" : percent(r.percentual));
  }
  const total = r.diasExpediente;
  let aviso = r.cobertura === "completo"
    ? "Capacidade integral de " + tituloMes(analise.mes) + " confirmada com bloqueios reais."
    : r.cobertura === "parcial"
      ? "Visão parcial: " + r.diasConsultados + " de " + total
        + " dias de expediente confirmados. A porcentagem e as horas exibidas referem-se APENAS aos dias consultados, não ao mês inteiro."
      : "Sem dados confirmados de capacidade neste mês. Os agendamentos por dia continuam disponíveis.";
  set("da-aviso", aviso);
  const nota = r.reservaPix > 0
    ? "Além dos atendimentos registrados, " + duracaoTexto(r.reservaPix)
      + " estão indisponíveis por reservas PIX não identificadas nos agendamentos (sem supor pagamento)."
    : "O tempo livre desconta reservas PIX adicionais e bloqueios manuais confirmados.";
  set("da-nota", nota + " Fechamentos por código só podem ser alterados nas regras de agendamento.");
}
function selecionarDia(data) {
  if (!analise || !analise.dias.some(d => d.data === data)) return;
  selecionado = data;
  renderizarMapa();
  renderizarTabela();
  renderizarDetalhe();

  // Ao escolher uma data no mapa, tabela ou em "Ver dia", revelar
  // automaticamente os detalhes sem esconder as outras análises.
  const detalhes = byId("da-detalhe");
  if (detalhes) {
    detalhes.open = true;
    const reduzirMovimento = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    detalhes.scrollIntoView({ behavior: reduzirMovimento ? "auto" : "smooth", block: "start" });
  }
}
function renderizarMapa() {
  const destino = byId("da-mapa");
  if (!destino) return;
  destino.replaceChildren();
  for (const dia of analise.dias) {
    const b = botaoDia(dia);
    b.classList.add("da-mapa-dia");
    b.title = dia.estado + " · " + dia.quantidade + " agendamentos";
    b.append(el("span", "da-mapa-numero", dia.dia),
      el("strong", "da-mapa-valor", dia.percentual === null ? "—" : Math.round(dia.percentual) + "%"));
    destino.append(b);
  }
}
function renderizarTabela() {
  const destino = byId("da-dias");
  if (!destino) return;
  destino.replaceChildren();
  for (const dia of analise.dias) {
    const b = botaoDia(dia);
    b.classList.add("da-tabela-linha");
    const data = el("span", "da-data");
    data.append(el("strong", "", diaTexto(dia.data)), el("small", "", dia.semana));
    const quantidade = el("span", "da-celula-quantidade", String(dia.quantidade));
    const minutos = minutosAgendados(dia);
    const duracao = el("span", "da-celula-tempo", minutos === null ? "—" : duracaoTexto(minutos));
    const situacao = el("span", "da-situacao");
    situacao.append(el("strong", "", dia.percentual === null ? "—" : percent(dia.percentual)),
      el("small", "", dia.estado));
    b.append(data, quantidade, duracao, situacao);
    destino.append(b);
  }
}
function metrica(nome, valor) {
  const item = el("div", "da-mini-metrica");
  item.append(el("span", "", nome), el("strong", "", valor));
  return item;
}
function renderizarDetalhe() {
  const dia = analise.dias.find(d => d.data === selecionado);
  if (!dia) return;
  set("da-detalhe-titulo", formatarDiaCompleto(dia.data));
  set("da-detalhe-subtitulo", dia.estado + " · " + dia.quantidade
    + (dia.quantidade === 1 ? " atendimento" : " atendimentos") + " registrados");
  const link = byId("da-gerenciar");
  if (link) {
    // Gerenciar Calendário só permite datas com expediente e bloqueios manuais.
    link.hidden = !(dia.data >= hoje && !dia.fechadoCodigo && dia.confiavel && dia.bloqueado > 0);
    link.href = "admin-calendario.html?data=" + dia.data;
  }
  const metricas = byId("da-detalhe-dados");
  metricas.replaceChildren(
    metrica("Agendamentos", String(dia.quantidade)),
    metrica("Capacidade", dia.capacidade === null ? "—" : duracaoTexto(dia.capacidade)),
    metrica("Ocupado", dia.ocupado === null ? "—" : duracaoTexto(dia.ocupado)),
    metrica("Livre", dia.livre === null ? "—" : duracaoTexto(dia.livre)),
    metrica("Bloqueios", dia.bloqueado === null ? "—" : duracaoTexto(dia.bloqueado)),
    metrica("Reservas PIX extras", dia.reservaPix === null ? "—" : duracaoTexto(dia.reservaPix)),
  );
  let aviso;
  if (dia.fechadoCodigo) aviso = "Dia fechado por regra do aplicativo. Para abrir, é preciso revisar frontend e API; esta tela não altera o expediente.";
  else if (!dia.confiavel) aviso = dia.passado
    ? "Dia passado: os atendimentos são históricos, mas os bloqueios antigos não estão disponíveis para reconstituir a taxa de ocupação."
    : "Fora da janela consultável ou sem resposta da API. Não foi estimada a ocupação.";
  else aviso = "Grade de 15 minutos. Reservas PIX podem conter pagamentos pendentes; por isso aparecem separadas de atendimentos confirmados.";
  if (dia.fechadoCodigo && dia.quantidade) aviso += " Atenção: há atendimentos registrados neste dia fechado.";
  if (dia.horariosInvalidos) aviso += " Existem agendamentos sem duração/horário confiável.";
  set("da-detalhe-alerta", aviso);

  const grade = byId("da-detalhe-grade");
  grade.replaceChildren();
  if (dia.confiavel) {
    for (const slot of dia.slots) {
      const nome = { livre: "Livre", ocupado: "Atendimento",
        bloqueado: "Bloqueado", pix: "Reserva PIX", fora: "Fora do expediente" }[slot.tipo];
      const celula = el("div", "da-slot da-slot--" + slot.tipo);
      celula.title = horaTexto(slot.inicio) + "–" + horaTexto(slot.fim) + ": " + nome;
      celula.append(el("strong", "", horaTexto(slot.inicio)), el("span", "", nome));
      grade.append(celula);
    }
    if (!dia.slots.length) grade.append(el("p", "da-vazio", "Sem intervalos de expediente nesta data."));
  } else grade.append(el("p", "da-vazio", "Grade indisponível sem confirmação de horários e bloqueios."));

  const lista = byId("da-detalhe-agendamentos");
  lista.replaceChildren();
  if (!dia.agendamentos.length) lista.append(el("p", "da-vazio", "Nenhum agendamento ativo ou concluído registrado."));
  for (const a of dia.agendamentos) {
    const nome = String(a.nomeCliente || a.clienteNome || a.nome || "Cliente");
    const servico = String(a.servico || a.nomeServico || a.servicoNome || "Serviço não informado");
    const horario = String(a.horario || a.hora || "Horário não informado");
    const n = Number(a.duracaoSnapshot ?? a.duracao ?? a.duracaoMinutos);
    const item = el("article", "da-agendamento");
    const linha = el("div", "da-agendamento-cabecalho");
    linha.append(el("strong", "", horario + " · " + nome),
      el("span", "", Number.isInteger(n) && n > 0 ? duracaoTexto(n) : "Duração não informada"));
    item.append(linha, el("p", "", servico + " · " + String(a.status || "Sem status")));
    lista.append(item);
  }
}
function renderizarOportunidades() {
  const destino = byId("da-oportunidades");
  destino.replaceChildren();
  const itens = analise.resumo.oportunidades;
  if (!itens.length) {
    destino.append(el("p", "da-vazio",
      "Nenhuma oportunidade prioritária detectada nos dias com capacidade confirmada. Confira a tabela diária."));
    return;
  }
  for (const item of itens.slice(0, 12)) {
    const bloco = el("article", "da-oportunidade da-oportunidade--" + item.tipo);
    const topo = el("div", "da-oportunidade-topo");
    topo.append(el("strong", "", diaTexto(item.data) + " · " + item.titulo));
    const b = el("button", "da-link", "Ver dia");
    b.type = "button";
    b.dataset.agendaData = item.data;
    topo.append(b);
    bloco.append(topo, el("p", "", item.descricao));
    if (item.tipo === "rever-bloqueio") {
      const link = el("a", "da-link", "Abrir Gerenciar Calendário");
      link.href = "admin-calendario.html?data=" + item.data;
      bloco.append(link);
    }
    destino.append(bloco);
  }
  if (itens.length > 12) destino.append(el("p", "da-vazio", "Mostrando 12 oportunidades. Todos os dias permanecem disponíveis na tabela."));
}
async function consultarIntervalos(user, dias, pedido) {
  const lotes = lotesDeConsulta(dias);
  if (!lotes.length) return { porData: {}, falhas: 0 };
  const token = await user.getIdToken();
  const resultados = await consultasLimitadas(lotes, async (datas) => {
    const url = new URL("/api/pix/disponibilidade", window.location.origin);
    url.searchParams.set("datas", datas.join(","));
    const resposta = await fetch(url, {
      cache: "no-store", signal: AbortSignal.timeout(12000),
      headers: { Authorization: "Bearer " + token },
    });
    if (!resposta.ok) throw new Error("Consulta de disponibilidade falhou");
    const json = await resposta.json();
    if (!json?.intervalosPorData || typeof json.intervalosPorData !== "object") {
      throw new Error("Resposta de disponibilidade incompleta");
    }
    const validados = {};
    for (const data of datas) {
      const lista = json.intervalosPorData[data];
      if (!Array.isArray(lista) || lista.some(x => !["reserva", "bloqueio"].includes(x?.tipo))) {
        throw new Error("Um dos dias não contém períodos válidos");
      }
      validados[data] = lista;
    }
    return validados;
  }, 2);
  if (pedido !== requestId || !autorizado()) return null;
  const porData = {}, falhas = resultados.filter(r => r.status === "rejected").length;
  for (const r of resultados) if (r.status === "fulfilled") Object.assign(porData, r.value);
  return { porData, falhas };
}
async function atualizar() {
  if (!autorizado()) return;
  const mes = byId("da-mes")?.value;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes || "")) {
    set("da-aviso", "Selecione um mês válido para consultar.");
    return;
  }
  const pedido = ++requestId;
  hoje = obterHojeSaoPaulo(new Date());
  set("da-aviso", "Conferindo agendamentos, bloqueios e reservas para " + tituloMes(mes) + "...");
  const painel = byId("dashboard-agenda");
  painel?.setAttribute("aria-busy", "true");
  try {
    const fimJanela = obterJanelaAgendamento(new Date()).fim;
    const dias = construirDiasMes(mes, hoje, fimJanela, registros);
    const resultado = await consultarIntervalos(usuario, dias, pedido);
    if (!resultado || pedido !== requestId || !autorizado()) return;
    analise = construirAnaliseMensal({ mes, hoje, fimJanela,
      agendamentos: registros, intervalosPorData: resultado.porData });
    const valido = analise.dias.some(d => d.data === selecionado);
    if (!valido) {
      const maisProcurado = [...analise.dias].filter(d => d.quantidade > 0)
        .sort((a, b) => b.quantidade - a.quantidade)[0];
      selecionado = maisProcurado?.data || analise.dias.find(d => d.consultavel)?.data
        || analise.dias[0]?.data || "";
    }
    renderizarResumo();
    if (resultado.falhas) set("da-aviso",
      "A consulta de " + resultado.falhas + " grupo(s) de dias falhou. Os dias sem confirmação aparecem com —; nenhum percentual foi estimado.");
    renderizarMapa();
    renderizarTabela();
    renderizarDetalhe();
    renderizarOportunidades();
  } catch (erro) {
    console.warn("[Dashboard Agenda] Não foi possível consultar o período:", erro);
    if (pedido !== requestId || !autorizado()) return;
    // Fallback: manter a tabela de contagens mesmo sem bloqueios autenticados.
    analise = construirAnaliseMensal({ mes, hoje, fimJanela: obterJanelaAgendamento(new Date()).fim,
      agendamentos: registros, intervalosPorData: {} });
    if (!analise.dias.some(d => d.data === selecionado)) selecionado = analise.dias[0]?.data || "";
    renderizarResumo(); renderizarMapa(); renderizarTabela();
    renderizarDetalhe(); renderizarOportunidades();
    set("da-aviso", "Não foi possível consultar bloqueios e reservas. Exibindo apenas o histórico de agendamentos; ocupação não confirmada.");
  } finally {
    if (pedido === requestId) painel?.setAttribute("aria-busy", "false");
  }
}
export function iniciarPainelAgenda({ user, agendamentos }) {
  if (!user?.uid || auth.currentUser?.uid !== user.uid
    || document.body.dataset.accessState !== "allowed") return;
  usuario = user;
  registros = Array.isArray(agendamentos) ? agendamentos : [];
  if (!inicializado) {
    inicializado = true;
    const filtro = byId("da-mes");
    if (!filtro) return;
    filtro.value = mesInicialDashboard();
    filtro.addEventListener("change", () => { selecionado = ""; void atualizar(); });
    for (const id of ["da-dias", "da-mapa", "da-oportunidades"]) {
      byId(id)?.addEventListener("click", evento => {
        const alvo = evento.target.closest("button[data-agenda-data]");
        if (alvo) selecionarDia(alvo.dataset.agendaData);
      });
    }
  }
  void atualizar();
}
