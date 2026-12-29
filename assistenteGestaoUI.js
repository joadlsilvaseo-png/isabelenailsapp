/** Assistente Isabele: somente leitura após autenticação administrativa. */
import { auth, db } from "./firebase-config.js";
import { getDocs, collection } from "https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js";
import { obterHojeSaoPaulo, obterJanelasAtendimento, obterJanelaAgendamento } from "./infra/backend/src/agendamentoRegras.mjs?v=2.5.0";
import { consultasLimitadas } from "./agendaConsultasLimitadas.mjs?v=1";
import { prepararPeriodoOcupacaoMensal, agruparDatasOcupacao, calcularOcupacaoMensal } from "./assistenteOcupacaoMensal.mjs?v=2";
import { montarVisaoGestao, formatarDuracao, formatarDataBR, mensagemRetorno, linkWhatsApp } from "./assistenteGestaoCore.mjs?v=4";

const $ = (root, seletor) => root.querySelector(seletor);
const set = (root, seletor, valor) => { const el = $(root, seletor); if (el) el.textContent = String(valor); };
function el(tag, classe, texto) {
  const node = document.createElement(tag);
  if (classe) node.className = classe;
  if (texto !== undefined) node.textContent = String(texto);
  return node;
}
function horaSP(data = new Date()) {
  const partes = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(data);
  const obj = Object.fromEntries(partes.map((p) => [p.type, p.value]));
  return obj.hour + ":" + obj.minute;
}
async function consultarPix(user, data, expediente) {
  if (!expediente.length) return [];
  try {
    const url = new URL("/api/pix/disponibilidade", window.location.origin);
    url.searchParams.set("data", data);
    const resposta = await fetch(url, { cache: "no-store",
      signal: AbortSignal.timeout(12000),
      headers: { Authorization: "Bearer " + await user.getIdToken() } });
    if (!resposta.ok) throw new Error("Disponibilidade indisponível");
    const conteudo = await resposta.json();
    if (!Array.isArray(conteudo?.intervalos)) throw new Error("Resposta inválida da disponibilidade");
    return conteudo.intervalos;
  } catch (error) {
    console.warn("[Assistente Gestão] Tempo livre não confirmado:", error.message);
    return null; // Não estimar disponibilidade se o PIX/bloqueios não puderem ser consultados.
  }
}
// Consulta em lote por semana, com no máximo 7 datas corridas por chamada.
// A API devolve bloqueios e reservas; reservas PIX pendentes não são
// atendimentos confirmados e não entram na ocupação percentual.
async function consultarBloqueiosMes(user, periodo) {
  const grupos = agruparDatasOcupacao(periodo);
  const token = await user.getIdToken();
  const consultas = await consultasLimitadas(grupos, async (datas) => {
    const url = new URL("/api/pix/disponibilidade", window.location.origin);
    url.searchParams.set("datas", datas.join(","));
    const resposta = await fetch(url, { cache: "no-store",
      signal: AbortSignal.timeout(12000),
      headers: { Authorization: "Bearer " + token } });
    if (!resposta.ok) throw new Error("Bloqueios mensais indisponíveis");
    const json = await resposta.json();
    if (!json?.intervalosPorData || typeof json.intervalosPorData !== "object") {
      throw new Error("Bloqueios mensais inválidos");
    }
    return datas.map((data) => {
      const intervalos = json.intervalosPorData[data];
      if (!Array.isArray(intervalos) || intervalos.some((p) =>
        p?.tipo !== "bloqueio" && p?.tipo !== "reserva")) {
        throw new Error("Dados de bloqueios inesperados");
      }
      return [data, intervalos.filter((p) => p.tipo === "bloqueio")];
    });
  }, 2);
  const primeiraFalha = consultas.find((r) => r.status === "rejected");
  if (primeiraFalha) throw primeiraFalha.reason;
  return Object.fromEntries(consultas.flatMap((r) => r.value));
}
function minutosEmHorasTexto(minutos) {
  const h = Math.floor(minutos / 60), m = minutos % 60;
  return h + "h" + (m ? String(m).padStart(2, "0") : "");
}
async function atualizarOcupacaoMensal(root, user, hoje, agora, agendamentos, autorizado) {
  const periodo = prepararPeriodoOcupacaoMensal(hoje, obterJanelaAgendamento(agora).fim);
  if (!periodo || !autorizado()) return;
  set(root, "[data-ig-ocupacao-mes]", periodo.titulo + (periodo.parcial ? " · restante" : ""));
  const valor = $(root, "[data-ig-ocupacao-percentual]");
  const barra = $(root, "[data-ig-ocupacao-barra]");
  const trilha = $(root, "[data-ig-ocupacao-trilha]");
  const indisponivel = (mensagem) => {
    if (!autorizado()) return;
    if (valor) valor.textContent = "—";
    if (barra) barra.style.width = "0%";
    if (trilha) {
      trilha.removeAttribute("aria-valuenow");
      trilha.setAttribute("aria-valuetext", "Ocupação indisponível");
    }
    set(root, "[data-ig-ocupacao-leitura]", mensagem);
  };
  try {
    const bloqueiosPorData = await consultarBloqueiosMes(user, periodo);
    if (!autorizado()) return;
    const ocupacao = calcularOcupacaoMensal({ periodo, agendamentos, bloqueiosPorData });
    if (!ocupacao.disponivel) {
      indisponivel(ocupacao.motivo);
      return;
    }
    const percentualTexto = new Intl.NumberFormat("pt-BR", {
      maximumFractionDigits: 1,
    }).format(ocupacao.percentual) + "%";
    if (valor) valor.textContent = percentualTexto;
    if (barra) barra.style.width = ocupacao.percentual + "%";
    if (trilha) {
      trilha.setAttribute("aria-valuenow", String(Math.round(ocupacao.percentual)));
      trilha.setAttribute("aria-valuetext", percentualTexto + " da agenda reservada");
    }
    set(root, "[data-ig-ocupacao-leitura]",
      (periodo.parcial ? "Agenda restante no período: " : "Agenda do mês: ")
      + minutosEmHorasTexto(ocupacao.reservadosMinutos) + " reservadas de "
      + minutosEmHorasTexto(ocupacao.capacidadeMinutos)
      + " de capacidade para atendimento.");
  } catch (error) {
    console.warn("[Assistente Gestão] Ocupação mensal indisponível:", error.message);
    indisponivel("Não foi possível confirmar a agenda mensal. Consulte o calendário.");
  }
}
function destino(item, contexto) {
  if (item.link === "#ig-radar" || item.link === "#ig-semana") {
    return contexto === "home" ? "./admin-assistente.html" + item.link : item.link;
  }
  return item.link === "./admin-agendamentos.html" ? item.link : "./admin-assistente.html";
}
function criarResumoSemanalVisual(semana) {
  const atual = semana.atual.concluidos;
  const anterior = semana.anterior.concluidos;
  const diferenca = atual - anterior;
  const formatarPercentual = (valor) => new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 1, maximumFractionDigits: 1,
  }).format(valor) + "%";

  // Não calcular porcentagem com referência zero: não existe base comparável.
  const semBase = anterior === 0;
  const tendencia = semBase ? "sem-base"
    : diferenca > 0 ? "alta" : diferenca < 0 ? "queda" : "estavel";
  const variacao = semBase ? "—" : diferenca === 0 ? "0%"
    : (diferenca > 0 ? "+" : "−")
      + formatarPercentual(Math.abs(diferenca / anterior * 100));
  const progressoPercentual = semBase ? 0 : atual / anterior * 100;
  const percentualBarra = Math.min(100, Math.max(0, progressoPercentual));
  const progressoTexto = semBase
    ? "Sem referência anterior"
    : formatarPercentual(progressoPercentual) + " da referência";
  const diferencaAbsoluta = Math.abs(diferenca);
  const unidade = diferencaAbsoluta === 1 ? "atendimento" : "atendimentos";
  const leitura = semBase
    ? (atual === 0 ? "Sem atendimentos concluídos nas duas semanas."
      : "Semana passada sem atendimentos. Cada conclusão desta semana conta!")
    : diferenca < 0
      ? "Faltam " + diferencaAbsoluta + " " + unidade + " para igualar a semana passada."
      : diferenca === 0
        ? "Semana passada igualada! Mais 1 atendimento para superar."
        : "Você superou a semana passada em " + diferencaAbsoluta + " " + unidade + "!";
  return { atual, anterior, variacao, tendencia, leitura,
    progressoTexto, percentualBarra };
}

function mostrarResumoSemanalHome(root, semana) {
  mostrarExtraordinariosSemana(root, "[data-ig-resumo-extra]", semana);
  const resumo = criarResumoSemanalVisual(semana);
  set(root, "[data-ig-resumo-atual]", resumo.atual);
  set(root, "[data-ig-resumo-anterior]", resumo.anterior);
  set(root, "[data-ig-resumo-variacao]", resumo.variacao);
  set(root, "[data-ig-resumo-meta]", resumo.progressoTexto);
  set(root, "[data-ig-resumo-leitura]", resumo.leitura);
  const tendencia = $(root, "[data-ig-resumo-tendencia]");
  if (tendencia) tendencia.setAttribute("data-ig-tendencia", resumo.tendencia);
  const barra = $(root, "[data-ig-resumo-barra]");
  if (barra) {
    barra.style.width = resumo.percentualBarra + "%";
    barra.setAttribute("data-ig-tendencia", resumo.tendencia);
  }
  const trilha = $(root, "[data-ig-resumo-trilha]");
  if (trilha) {
    trilha.setAttribute("aria-valuenow", String(Math.round(resumo.percentualBarra)));
    trilha.setAttribute("aria-valuetext", resumo.progressoTexto);
  }
}
function recomendacoes(root, itens, contexto) {
  let indice = 0;
  const proxima = $(root, "[data-ig-proxima]");
  function exibir() {
    const item = itens[indice];
    // A comparação numérica já aparece no resumo visual da home.
    // A recomendação semanal explica a próxima ação, sem repetir números.
    const semanalHome = contexto === "home" && item.tipo === "semanal";
    set(root, "[data-ig-recomendacao-titulo]",
      semanalHome ? "Entenda o desempenho da semana" : item.titulo);
    set(root, "[data-ig-recomendacao-texto]",
      semanalHome
        ? "Veja os atendimentos, cancelamentos e serviços em destaque na análise completa."
        : item.descricao);
    const link = $(root, "[data-ig-recomendacao-link]");
    if (link) { link.href = destino(item, contexto); link.textContent = item.acao; }
  }
  if (proxima) {
    proxima.hidden = itens.length < 2;
    proxima.onclick = () => { indice = (indice + 1) % itens.length; exibir(); };
  }
  exibir();
}
function copiarMensagem(texto, status) {
  const botao = el("button", "ig-botao ig-botao--secundario", "Copiar mensagem");
  botao.type = "button";
  botao.addEventListener("click", async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard indisponível");
      await navigator.clipboard.writeText(texto);
      status.textContent = "Mensagem copiada; revise antes de enviar.";
    } catch { status.textContent = "Não foi possível copiar. Selecione o texto da mensagem."; }
  });
  return botao;
}
function radarClientes(root, radar) {
  const lista = $(root, "[data-ig-radar-lista]");
  if (!lista) return;
  lista.replaceChildren();
  set(root, "[data-ig-radar-contagem]", radar.length + " sugestão(ões) de retorno");
  if (!radar.length) {
    lista.append(el("p", "ig-vazio", "Nenhuma oportunidade de retorno foi identificada nas condições analisadas."));
    return;
  }
  for (const cliente of radar.slice(0, 6)) {
    const card = el("article", "ig-cliente");
    const prazo = cliente.diasParaRetorno < 0 ? "Sugestão há " + Math.abs(cliente.diasParaRetorno) + " dia(s)"
      : cliente.diasParaRetorno === 0 ? "Retorno sugerido para hoje"
        : "Retorno sugerido em " + cliente.diasParaRetorno + " dia(s)";
    const mensagem = mensagemRetorno(cliente);
    const status = el("p", "ig-status-acao");
    status.setAttribute("role", "status");
    const acoes = el("div", "ig-acoes");
    const endereco = linkWhatsApp(cliente.telefone, mensagem);
    if (endereco) {
      const link = el("a", "ig-botao ig-botao--primario", "Abrir WhatsApp");
      link.href = endereco;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", "Revisar mensagem de " + cliente.nome + " no WhatsApp");
      acoes.append(link);
    } else {
      acoes.append(el("span", "ig-sem-telefone", "Sem telefone válido cadastrado"));
    }
    acoes.append(copiarMensagem(mensagem, status));
    card.append(
      el("h4", "ig-cliente-nome", cliente.nome),
      el("p", "ig-cliente-meta", prazo + " · Última visita: " + formatarDataBR(cliente.ultimaVisita)),
      el("p", "ig-cliente-meta", cliente.criterio + "."),
      el("p", "ig-mensagem", mensagem),
      acoes, status,
    );
    lista.append(card);
  }
  if (radar.length > 6) lista.append(el("p", "ig-nota", "Mostrando as 6 oportunidades mais relevantes. Confira os demais históricos na gestão de clientes."));
}
function mostrarExtraordinariosSemana(root, seletor, semana) {
  const nota = $(root, seletor);
  if (!nota) return;
  const atual = semana.atual.extraordinarios || 0;
  const anterior = semana.anterior.extraordinarios || 0;
  const partes = [];
  const rotulo = n => n === 1 ? "atendimento extraordinário" : "atendimentos extraordinários";
  if (atual) partes.push("+" + atual + " " + rotulo(atual) + " nesta semana");
  if (anterior) partes.push("+" + anterior + " " + rotulo(anterior) + " na semana passada");
  nota.textContent = partes.join(" · ");
  nota.hidden = partes.length === 0;
}
function semanaDados(root, semana) {
  mostrarExtraordinariosSemana(root, "[data-ig-semana-extra]", semana);
  set(root, "[data-ig-semana-atual]", semana.atual.concluidos);
  set(root, "[data-ig-semana-anterior]", semana.anterior.concluidos);
  set(root, "[data-ig-semana-cancelamentos]", semana.atual.cancelados);
  set(root, "[data-ig-semana-servico]", semana.atual.maisFrequente || "Nenhum neste período");
  const resumo = criarResumoSemanalVisual(semana);
  set(root, "[data-ig-semana-leitura]", resumo.leitura
    + " A referência é a semana passada completa (terça a sábado); "
    + "ambas incluem conclusões extraordinárias do domingo e da segunda anteriores. "
    + "A meta reinicia na terça-feira.");
  const valor = semana.atual.receitaEstimada;
  set(root, "[data-ig-semana-valor]", valor === null
    ? "Valor não disponível: alguns atendimentos não possuem preço registrado."
    : "Valor cadastrado dos serviços concluídos: "
      + new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(valor)
      + ". Não equivale necessariamente a valores recebidos.");
}
function exibir(root, visao, contexto) {
  set(root, "[data-ig-atendimentos]", visao.resumo.atendimentos);
  set(root, "[data-ig-livre]", visao.resumo.tempoLivreRestante === null
    ? "—" : formatarDuracao(visao.resumo.tempoLivreRestante));
  set(root, "[data-ig-livre-nota]", visao.resumo.tempoLivreRestante === null
    ? "Não foi possível confirmar as reservas PIX e bloqueios. Confira a agenda."
    : "Tempo restante livre no expediente, considerando reservas e bloqueios.");
  set(root, "[data-ig-proximo]", visao.resumo.proximo
    ? "Próximo atendimento às " + visao.resumo.proximo.horario
    : "Nenhum próximo atendimento registrado para hoje.");
  recomendacoes(root, visao.recomendacoes, contexto);
  if (contexto === "home") {
    mostrarResumoSemanalHome(root, visao.semana);
    // A explicação de indisponibilidade permanece visível; a nota
    // repetitiva de disponibilidade confirmada não ocupa a expansão.
    const notaLivre = $(root, "[data-ig-livre-nota]");
    if (notaLivre) notaLivre.hidden = visao.resumo.tempoLivreRestante !== null;
  }
  if (contexto === "detalhe") {
    radarClientes(root, visao.radar);
    semanaDados(root, visao.semana);
  }
  set(root, "[data-ig-atualizado]", "Consulta às " + horaSP() + ". Nenhuma alteração feita na agenda.");
  $(root, "[data-ig-estado]").hidden = true;
  root.querySelectorAll("[data-ig-dados]").forEach((dados) => { dados.hidden = false; });
}
/**
 * O card da principal inicia recolhido. Indicadores diários e resumo
 * semanal ficam visíveis; recomendações e ações aparecem na expansão.
 */
function prepararExpansaoHome(root) {
  const botao = $(root, "[data-ig-toggle]");
  const painel = $(root, "[data-ig-expansivel]");
  if (!botao || !painel) return;
  const label = $(botao, "[data-ig-toggle-texto]");
  function aplicar(aberto) {
    painel.hidden = !aberto;
    botao.setAttribute("aria-expanded", String(aberto));
    if (label) label.textContent = aberto ? "Recolher" : "Expandir";
    root.classList.toggle("ig-aberto", aberto);
  }
  aplicar(false);
  botao.onclick = () => aplicar(botao.getAttribute("aria-expanded") !== "true");
}

export async function iniciarAssistenteGestao({ user, contexto = "home" }) {
  const root = document.querySelector('[data-ig-contexto="' + contexto + '"]');
  if (!root || !user?.uid) return;
  const autorizado = () => auth.currentUser?.uid === user.uid &&
    (contexto === "home" ? document.body.dataset.userRole === "admin"
      : document.body.dataset.accessState === "allowed");
  if (!autorizado()) return;
  // A revisão de baixas funciona independentemente das demais métricas.
  void import("./assistentePendenciasConclusaoUI.js?v=2")
    .then(({ iniciarPendenciasConclusao }) => {
      if (autorizado()) iniciarPendenciasConclusao({ root, user, autorizado });
    })
    .catch((erro) => console.warn("[Assistente] Pendências indisponíveis:", erro.message));
  if (contexto === "home") {
    prepararExpansaoHome(root);
    // A lista de amanha carrega em paralelo e nao atrasa o resumo do dia.
    void import("./assistenteLembretesWhatsappUI.js?v=3")
      .then(({ iniciarLembretesAmanha }) => {
        if (autorizado()) iniciarLembretesAmanha({ root, user });
      })
      .catch((erro) => {
        console.warn("[Assistente Gestão] Lembretes WhatsApp indisponíveis:", erro.message);
      });
  }
  const estado = $(root, "[data-ig-estado]"), dados = root.querySelectorAll("[data-ig-dados]");
  estado.hidden = false;
  estado.textContent = "Preparando recomendações com seus dados...";
  dados.forEach((elemento) => { elemento.hidden = true; });
  const atualizar = $(root, "[data-ig-atualizar]");
  if (atualizar) {
    atualizar.onclick = () => { void iniciarAssistenteGestao({ user, contexto }); };
    atualizar.disabled = true;
  }
  try {
    const agora = new Date(), hoje = obterHojeSaoPaulo(agora);
    const janelas = obterJanelasAtendimento(hoje);
    const [agendamentos, clientes, intervalosPix] = await Promise.all([
      getDocs(collection(db, "agendamentos")), getDocs(collection(db, "clientes")),
      consultarPix(user, hoje, janelas),
    ]);
    if (!autorizado()) return;
    const registrosAgendamentos = agendamentos.docs.map((d) => ({ id: d.id, ...d.data() }));
    const visao = montarVisaoGestao({
      hoje, horarioAtual: horaSP(agora), janelas, intervalosPix,
      agendamentos: registrosAgendamentos,
      clientes: clientes.docs.map((d) => ({ id: d.id, ...d.data() })),
    });
    exibir(root, visao, contexto);
    // Carregar o percentual sem atrasar as métricas e lembretes existentes.
    if (contexto === "home") {
      void atualizarOcupacaoMensal(root, user, hoje, agora, registrosAgendamentos, autorizado);
    }
  } catch (error) {
    if (!autorizado()) return;
    console.error("[Assistente Gestão] Erro de leitura:", error);
    dados.forEach((elemento) => { elemento.hidden = true; });
    estado.hidden = false;
    estado.textContent = "Não foi possível conferir os dados da gestão. Tente atualizar.";
  } finally { if (atualizar) atualizar.disabled = false; }
}
