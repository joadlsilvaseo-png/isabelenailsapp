import { criarModalDetalhesAgendamento, camposBasicosDetalhes, camposFinanceirosDetalhes, acoesClienteDetalhes, rotuloStatusDetalhes, formatarDataDetalhes } from "./agendamentoDetalhes.mjs?v=1";
import { executarAcaoAgendamento } from "./agendamentosApi.js";
import { auth, db } from "./firebase-config.js";
import { webhookUrl } from "./config.js";
import { consultarFotoPerfil } from "./foto-perfil-api.js";
import { ehProcedimentoCicloGel, ehRemocaoDeGel, encontrarManutencaoSugerida, formatarDataSugestao } from "./perfilManutencao.mjs?v=1.1.0";
import { clienteTemAtendimentoConcluido } from "./avaliacoesGoogle.mjs?v=1";
import { instanteAgendamentoSaoPaulo } from "./infra/backend/src/agendaLembretes.js";
import {
  onAuthStateChanged,
  signOut,
} from "https://www.gstatic.com/firebasejs/12.14.0/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  addDoc,
} from "https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js";

let containerAtendimentos = null;
let filtroAtivo = "agendados";
let nomeContaAtual = "Cliente";
let detalhesCliente = null;

// Pausa temporária do reagendamento pela cliente. Alterar para true quando autorizado.
const EXIBIR_REAGENDAMENTO_CLIENTE = false;

function limparContainers() {
  if (!containerAtendimentos) return;

  const cards = Array.from(
    containerAtendimentos.querySelectorAll(".perfil-card"),
  );

  cards.forEach((card) => card.remove());
}
function obterGrupoStatus(status) {
  const statusNormalizado = String(status || "")
    .trim()
    .toLowerCase()
    .replace("concluído", "concluido");

  if (
    statusNormalizado === "agendado" ||
    statusNormalizado === "confirmado" ||
    statusNormalizado === "reagendado"
  ) {
    return "agendados";
  }

  if (statusNormalizado === "realizado" || statusNormalizado === "concluido") {
    return "realizados";
  }

  if (statusNormalizado.startsWith("cancelado")) {
    return "cancelados";
  }

  return "outros";
}

function atualizarContadoresAtendimentos() {
  if (!containerAtendimentos) return;

  const cards = Array.from(
    containerAtendimentos.querySelectorAll(".perfil-card[data-grupo-status]"),
  );

  const contadores = {
    todos: cards.length,
    agendados: 0,
    realizados: 0,
    cancelados: 0,
  };

  cards.forEach((card) => {
    const grupo = card.dataset.grupoStatus;

    if (grupo && grupo in contadores) {
      contadores[grupo] += 1;
    }
  });

  document.querySelectorAll("[data-filter-count]").forEach((element) => {
    const filtro = element.dataset.filterCount;

    element.textContent = contadores[filtro] || 0;
  });

  const totalElement = document.getElementById("perfil-total-atendimentos");

  if (totalElement) {
    totalElement.textContent = contadores.todos;
  }
}

function aplicarFiltroAtendimentos(filtro = filtroAtivo) {
  if (!containerAtendimentos) return;

  filtroAtivo = filtro;

  const cards = Array.from(
    containerAtendimentos.querySelectorAll(".perfil-card[data-grupo-status]"),
  );

  let quantidadeVisivel = 0;

  cards.forEach((card) => {
    const deveExibir =
      filtro === "todos" || card.dataset.grupoStatus === filtro;

    card.hidden = !deveExibir;

    if (deveExibir) {
      quantidadeVisivel += 1;
    }
  });

  document.querySelectorAll(".perfil-filter").forEach((button) => {
    const ativo = button.dataset.filter === filtro;

    button.classList.toggle("is-active", ativo);
    button.setAttribute("aria-pressed", String(ativo));
  });

  const emptyElement = document.getElementById("perfil-filter-empty");

  if (emptyElement) {
    const mensagens = {
      agendados: "Você não possui agendamentos ativos.",
      realizados: "Nenhum atendimento realizado até o momento.",
      cancelados: "Nenhum atendimento cancelado.",
      todos: "Nenhum atendimento encontrado.",
    };

    emptyElement.textContent =
      mensagens[filtro] || "Nenhum atendimento nesta categoria.";

    emptyElement.hidden = quantidadeVisivel > 0;
  }
}

function configurarFiltrosAtendimentos() {
  document.querySelectorAll(".perfil-filter").forEach((button) => {
    button.addEventListener("click", () => {
      aplicarFiltroAtendimentos(button.dataset.filter || "agendados");
    });
  });
}
async function resolveNomeServicoVisual(dados) {
  // 1. Prioridade: Campo 'servico' gravado no agendamento (Novo fluxo)
  if (
    dados.servico &&
    typeof dados.servico === "string" &&
    dados.servico.trim()
  ) {
     return dados.servico.trim();
  }

  // 2. Prioridade: Busca dinâmica pelo idServico (Legado/Agendamentos antigos)
  if (dados.idServico) {
    try {
      const servicoRef = doc(db, "servicos", dados.idServico);
      const servicoSnap = await getDoc(servicoRef);
      if (servicoSnap.exists()) {
        const nome = servicoSnap.data().nome || "Serviço Agendado";
         return nome;
      }
    } catch (error) {
      console.warn("Não foi possível consultar o nome do serviço.");
    }
  }

  // 3. Fallback final
  console.warn("[meu-perfil] ⚠️ Usando fallback - serviço não identificado");
  return "Serviço Agendado";
}

/* ============================================================
   CARD PERSONALIZADO — SUGESTÃO DE MANUTENÇÃO (SOMENTE FRONT)
   ============================================================ */

function renderizarSugestaoManutencao(sugestao) {
  const card = document.getElementById("perfil-manutencao");
  if (!card) return;

  if (!sugestao) {
    card.hidden = true;
    return;
  }

  const dataAtendimento = formatarDataSugestao(sugestao.dataUltimoAtendimentoISO);
  const dataSugerida = formatarDataSugestao(sugestao.dataSugeridaISO);
  if (!dataAtendimento || !dataSugerida) {
    card.hidden = true;
    return;
  }

  document.getElementById("perfil-manutencao-servico").textContent = sugestao.servico;
  document.getElementById("perfil-manutencao-tipo").textContent =
    sugestao.tipoProcedimento === "manutencao" ? "sua manutenção de" : "sua aplicação de";
  document.getElementById("perfil-manutencao-ultimo").textContent = dataAtendimento;
  document.getElementById("perfil-manutencao-data").textContent = dataSugerida;
  card.hidden = false;
}

/**
 * Dados históricos já são carregados pelo perfil. Consulta apenas a ficha de
 * serviços concluídos cujos nomes não permitem identificar a categoria.
 * Assim "Aplicação de Alongamento" e "Manutenção" da categoria
 * "Unhas em Gel" podem reiniciar o ciclo, sem confundir manicure ou esmaltação. 
 */
async function descobrirSugestaoManutencao(concluidos) {
  const enriquecidos = concluidos.map((item) => ({ ...item }));
  const cacheServicos = new Map();

  for (const atendimento of enriquecidos) {
    if (ehProcedimentoCicloGel({
      nome: atendimento.nomeServico,
      categoria: atendimento.categoria,
    }) || ehRemocaoDeGel({
      nome: atendimento.nomeServico,
      categoria: atendimento.categoria,
    }) || !atendimento.idServico) continue;

    const idServico = String(atendimento.idServico).trim();
    if (!idServico) continue;

    if (!cacheServicos.has(idServico)) {
      try {
        const snapshot = await getDoc(doc(db, "servicos", idServico));
        cacheServicos.set(idServico, snapshot.exists() ? snapshot.data() : null);
      } catch (erro) {
        console.warn("Não foi possível consultar o serviço para a manutenção:", erro.message);
        cacheServicos.set(idServico, null);
      }
    }

    const dadosServico = cacheServicos.get(idServico);
    if (dadosServico) {
      atendimento.nomeServico = String(
        dadosServico.nome || dadosServico.nomeServico || atendimento.nomeServico,
      ).trim();
      atendimento.categoria = String(
        dadosServico.categoria || dadosServico.categoriaSlug ||
        dadosServico.categoriaNome || atendimento.categoria,
      ).trim();
    }
  }

  return encontrarManutencaoSugerida(enriquecidos);
}

/* ============================================================
   MODAL PERSONALIZADO DE CANCELAMENTO — CLIENTE
   ============================================================ */

function formatarDataCancelamento(data) {
  const texto = String(data || "").trim();
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);

  if (!partes) return texto;

  return `${partes[3]}/${partes[2]}/${partes[1]}`;
}

function criarLinkWhatsappAgendamento({ titulo, data, horario, observacoes }) {
  // Usa os dados do próprio agendamento, sem depender do cache de confirmação.
  const nomeAtual =
    (nomeContaAtual !== "Cliente" ? nomeContaAtual : "") ||
    auth.currentUser?.displayName ||
    "Não informado";
  const linhasMensagem = [
    "Olá, Isabele! Gostaria de enviar os dados do meu agendamento:",
    "",
    `Cliente: ${nomeAtual}`,
    `Serviço: ${titulo || "Não informado"}`,
    `Data: ${formatarDataCancelamento(data) || "Não informada"}`,
    `Horário: ${horario || "Não informado"}`,
  ];

  if (typeof observacoes === "string" && observacoes.trim()) {
    linhasMensagem.push(`Observações: ${observacoes.trim()}`);
  }
  linhasMensagem.push("", "Obrigada!");

  return `https://wa.me/5511949494062?text=${encodeURIComponent(linhasMensagem.join("\n"))}`;
}

function exibirModalCancelamento({
  titulo,
  mensagem,
  exigirConfirmacao = false,
  sucesso = false,
}) {
  return new Promise((resolver) => {
    const modal = document.getElementById("perfil-cancelamento-modal");
    const painel = modal?.querySelector(".perfil-cancelamento-painel");
    const tituloElement = document.getElementById("perfil-cancelamento-titulo");
    const descricao = document.getElementById("perfil-cancelamento-descricao");
    const aviso = modal?.querySelector(".perfil-cancelamento-aviso");
    const icone = modal?.querySelector(".perfil-cancelamento-icone");
    const simbolo = icone?.querySelector("svg path");
    const acoes = modal?.querySelector(".perfil-cancelamento-acoes");
    const botaoVoltar = document.getElementById("perfil-cancelamento-voltar");
    const botaoConfirmar = document.getElementById(
      "perfil-cancelamento-confirmar",
    );
    const overlay = modal?.querySelector(".perfil-cancelamento-overlay");

    if (
      !modal ||
      !painel ||
      !tituloElement ||
      !descricao ||
      !aviso ||
      !acoes ||
      !botaoVoltar ||
      !botaoConfirmar
    ) {
      console.error("Modal de cancelamento não encontrado no HTML.");
      resolver(false);
      return;
    }

    if (!modal.hidden) {
      resolver(false);
      return;
    }

    const focoAnterior = document.activeElement;
    const overflowAnterior = document.body.style.overflow;
    const eventos = new AbortController();

    tituloElement.textContent = titulo;
    descricao.textContent = mensagem;

    aviso.hidden = !exigirConfirmacao;
    icone?.classList.toggle("perfil-cancelamento-icone--sucesso", sucesso);

    simbolo?.setAttribute(
      "d",
      sucesso ? "M7 12.5l3 3 7-7" : "M12 8v5M12 17h.01",
    );
    botaoConfirmar.hidden = !exigirConfirmacao;

    botaoVoltar.textContent = exigirConfirmacao ? "Voltar" : "Entendi";

    botaoConfirmar.textContent = "Confirmar cancelamento";

    acoes.style.gridTemplateColumns = exigirConfirmacao
      ? "repeat(2, minmax(0, 1fr))"
      : "minmax(0, 1fr)";

    modal.hidden = false;
    document.body.style.overflow = "hidden";
    botaoVoltar.focus();

    function fechar(confirmado = false) {
      if (modal.hidden) return;

      eventos.abort();
      modal.hidden = true;
      document.body.style.overflow = overflowAnterior;

      if (
        focoAnterior?.isConnected &&
        typeof focoAnterior.focus === "function"
      ) {
        focoAnterior.focus();
      }

      resolver(confirmado);
    }

    botaoVoltar.addEventListener("click", () => fechar(false), {
      signal: eventos.signal,
    });

    botaoConfirmar.addEventListener("click", () => fechar(true), {
      signal: eventos.signal,
    });

    overlay?.addEventListener("click", () => fechar(false), {
      signal: eventos.signal,
    });

    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          fechar(false);
          return;
        }

        if (event.key !== "Tab") return;

        const botoes = exigirConfirmacao
          ? [botaoVoltar, botaoConfirmar]
          : [botaoVoltar];

        const primeiro = botoes[0];
        const ultimo = botoes[botoes.length - 1];

        if (!botoes.includes(document.activeElement)) {
          event.preventDefault();
          primeiro.focus();
        } else if (event.shiftKey && document.activeElement === primeiro) {
          event.preventDefault();
          ultimo.focus();
        } else if (!event.shiftKey && document.activeElement === ultimo) {
          event.preventDefault();
          primeiro.focus();
        }
      },
      { signal: eventos.signal },
    );
  });
}

function horarioFuturo(data, horario, agora = Date.now()) {
  const inicio = instanteAgendamentoSaoPaulo(data, horario);
  return Boolean(inicio && inicio.getTime() > agora);
}

function obterDetalhesCliente(agendamento) {
  const { titulo, data, horario, status, dados, observacoes } = agendamento;
  return {
    nome: nomeContaAtual,
    campos: [
      ...camposBasicosDetalhes({ servico: titulo, status, data, horario }),
      ...camposFinanceirosDetalhes(dados),
    ],
    observacoes,
  };
}

function abrirDetalhesCliente(agendamento) {
  if (!detalhesCliente) {
    detalhesCliente = criarModalDetalhesAgendamento();
    detalhesCliente.elemento.addEventListener("click", (evento) => {
      const botao = evento.target.closest("[data-modal-action]");
      const atual = detalhesCliente.elemento.agendamentoAtual;
      if (!botao || !atual) return;
      if (botao.dataset.modalAction === "whatsapp") {
        window.open(criarLinkWhatsappAgendamento(atual), "_blank", "noopener,noreferrer");
      }
      if (botao.dataset.modalAction === "reagendar" && EXIBIR_REAGENDAMENTO_CLIENTE &&
          horarioFuturo(atual.data, atual.horario) && atual.idServico) {
        const parametros = new URLSearchParams({ id: atual.idServico, reagendar: atual.id });
        window.location.href = `agendamento.html?${parametros}`;
      }
      if (botao.dataset.modalAction === "cancelar" &&
          horarioFuturo(atual.data, atual.horario) &&
          ["agendado", "confirmado", "reagendado"].includes(atual.status)) {
        detalhesCliente.fechar();
        void cancelarAgendamentoCliente(atual);
      }
    });
  }
  detalhesCliente.elemento.agendamentoAtual = agendamento;
  detalhesCliente.abrir(obterDetalhesCliente(agendamento), acoesClienteDetalhes({
    status: agendamento.status,
    futuro: horarioFuturo(agendamento.data, agendamento.horario),
    permitirReagendar: EXIBIR_REAGENDAMENTO_CLIENTE,
  }));
}

async function cancelarAgendamentoCliente(agendamento) {
  const { titulo, data, horario, id } = agendamento;
  const confirmado = await exibirModalCancelamento({
    titulo: "Cancelar agendamento?",
    mensagem: `Deseja cancelar ${titulo}, no dia ${formatarDataCancelamento(data)}, às ${horario}?`,
    exigirConfirmacao: true,
  });
  if (!confirmado) {
    abrirDetalhesCliente(agendamento);
    return;
  }
  try {
    const cancelamento = await executarAcaoAgendamento(auth, { agendamentoId: id, acao: "cancelar_cliente" });
    if (cancelamento.firestoreCancelado) {
      const evento = {
        tipo: "cancelamento_cliente", clienteId: auth.currentUser?.uid || null,
        agendamentoId: id, processado: false, timestamp: new Date().toISOString(),
      };
      try {
        await addDoc(collection(db, "eventos_notificacao"), evento);
      } catch (erro) {
        console.warn("Cancelamento salvo, mas o aviso externo não foi registrado:", erro);
      }
      if (webhookUrl) {
        void fetch(webhookUrl, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(evento),
        }).catch((erro) => console.warn("Falha ao comunicar o cancelamento:", erro));
      }
    }
    let tituloResultado = "Agendamento cancelado!";
    let mensagemResultado = "Agendamento cancelado com sucesso!";
    if (cancelamento.cancelamentoPendente) {
      tituloResultado = "Cancelamento em andamento";
      mensagemResultado = cancelamento.firestoreCancelado
        ? "O cancelamento foi registrado. A liberação do horário está sendo concluída em segundo plano."
        : "Sua solicitação foi recebida e será concluída após a sincronização dos sistemas.";
    } else if (cancelamento.pixPago) {
      mensagemResultado = "Agendamento cancelado. O sinal PIX continua registrado como pago. Eventual reembolso deverá ser tratado diretamente com a profissional.";
    }
    await exibirModalCancelamento({
      titulo: tituloResultado, mensagem: mensagemResultado,
      sucesso: cancelamento.firestoreCancelado === true && !cancelamento.cancelamentoPendente,
    });
    if (cancelamento.firestoreCancelado && auth.currentUser) {
      await carregarAgendamentos(auth.currentUser.uid);
    } else if (!cancelamento.firestoreCancelado) {
      abrirDetalhesCliente(agendamento);
    }
  } catch (erro) {
    console.error("Erro ao cancelar agendamento:", erro);
    await exibirModalCancelamento({
      titulo: "Não foi possível cancelar",
      mensagem: "Ocorreu um problema ao cancelar seu agendamento. Tente novamente mais tarde.",
    });
    abrirDetalhesCliente(agendamento);
  }
}

function criarCardAgendamento(agendamento, proximo = false) {
  const grupo = obterGrupoStatus(agendamento.status);
  const card = document.createElement("article");
  card.className = `perfil-card ${grupo === "agendados" ? "perfil-card--confirmed" : "perfil-card--history"}`;
  card.dataset.grupoStatus = grupo;
  card.dataset.status = agendamento.status;
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "perfil-card-abrir";
  botao.setAttribute("aria-label", `Detalhes de ${agendamento.titulo}, ${formatarDataDetalhes(agendamento.data)}, às ${agendamento.horario}`);
  const texto = document.createElement("span");
  texto.className = "perfil-card-conteudo";
  if (proximo) {
    const destaque = document.createElement("span");
    destaque.className = "perfil-card-proximo";
    destaque.textContent = "Próximo atendimento";
    texto.append(destaque);
  }
  const titulo = document.createElement("strong");
  titulo.className = "perfil-card-title";
  titulo.textContent = agendamento.titulo;
  const status = document.createElement("span");
  status.className = "perfil-card-status";
  status.textContent = rotuloStatusDetalhes(agendamento.status);
  const meta = document.createElement("span");
  meta.className = "perfil-card-meta";
  for (const valor of [formatarDataDetalhes(agendamento.data), agendamento.horario]) {
    const item = document.createElement("span");
    item.className = "perfil-card-date";
    item.textContent = valor;
    meta.append(item);
  }
  texto.append(titulo, status, meta);
  const seta = document.createElement("span");
  seta.className = "perfil-card-seta";
  seta.textContent = "›";
  seta.setAttribute("aria-hidden", "true");
  botao.append(texto, seta);
  botao.addEventListener("click", () => abrirDetalhesCliente(agendamento));
  card.append(botao);
  return card;
}

function estadoListaAgendamentos(mensagem = "", erro = false) {
  const estado = document.getElementById("perfil-agendamentos-estado");
  if (!estado) return;
  estado.hidden = !mensagem;
  document.getElementById("perfil-agendamentos-mensagem").textContent = mensagem;
  document.getElementById("perfil-agendamentos-tentar").hidden = !erro;
}

async function carregarAgendamentos(uid) {
  if (!containerAtendimentos) return;

  const conviteAvaliacao = document.getElementById("perfil-avaliacao-google");
  if (conviteAvaliacao) conviteAvaliacao.hidden = true;
  limparContainers();
  renderizarSugestaoManutencao(null);

  const uidBusca = String(uid || "").trim();
  if (!uidBusca) {
    console.warn("Sessão de consulta inválida.");

    atualizarContadoresAtendimentos();
    aplicarFiltroAtendimentos(filtroAtivo);

    return;
  }

  estadoListaAgendamentos("Carregando seus agendamentos…");
  containerAtendimentos.setAttribute("aria-busy", "true");
  try {
    const agendamentosRef = collection(db, "agendamentos");

    // Buscar apenas agendamentos vinculados à conta autenticada.
    // Campos distintos são utilizados por documentos novos e legados.
    // A checagem final mantém a mesma prioridade de identificação anterior.
    const [porClienteId, porIdCliente] = await Promise.all([
      getDocs(query(agendamentosRef, where("clienteId", "==", uidBusca))),
      getDocs(query(agendamentosRef, where("idCliente", "==", uidBusca))),
    ]);

    if (auth.currentUser?.uid !== uidBusca) return;
    estadoListaAgendamentos();
    const documentosProprios = new Map();
    for (const resultado of [porClienteId, porIdCliente]) {
      resultado.forEach((documento) => {
        const dados = documento.data();
        const clienteId = dados.clienteId || dados.idCliente;
        if (clienteId === uidBusca) {
          documentosProprios.set(documento.id, documento);
        }
      });
    }
    const mergedDocs = Array.from(documentosProprios.values());
    if (conviteAvaliacao && auth.currentUser?.uid === uidBusca) {
      conviteAvaliacao.hidden = !clienteTemAtendimentoConcluido(mergedDocs, uidBusca);
    }

    if (mergedDocs.length === 0) {
      atualizarContadoresAtendimentos();
      aplicarFiltroAtendimentos(filtroAtivo);
      return;
    }

    mergedDocs.sort((a, b) => {
      const x = a.data(), y = b.data();
      const ativoX = obterGrupoStatus(x.status || "agendado") === "agendados";
      const ativoY = obterGrupoStatus(y.status || "agendado") === "agendados";
      if (ativoX !== ativoY) return ativoX ? -1 : 1;
      const chaveX = `${x.data || ""}T${x.horario || ""}`;
      const chaveY = `${y.data || ""}T${y.horario || ""}`;
      return ativoX ? chaveX.localeCompare(chaveY) : chaveY.localeCompare(chaveX);
    });
    let proximoMarcado = false;

    // Os candidatos da sugestão são concluídos/realizados, nunca reservas ativas.
    const candidatosManutencao = [];

    // Itera sobre os documentos combinados e ordenados
    for (const docItem of mergedDocs) {
      const dados = docItem.data();

      const horarioValido = String(dados.horario || "")
        .trim()
        .toLowerCase();
      if (
        !horarioValido ||
        horarioValido === "não disponível" ||
        horarioValido === "não selecionado"
      ) {
        console.warn("Um agendamento possui horário inválido e não foi exibido.");
        continue;
      }

       const nomeServicoVisual = await resolveNomeServicoVisual(dados);
      if (auth.currentUser?.uid !== uidBusca) return;
      const statusManutencao = String(dados.status || "").trim().toLowerCase();
      if (statusManutencao === "concluido" || statusManutencao === "realizado") {
        candidatosManutencao.push({
          nomeServico: nomeServicoVisual,
          idServico: dados.idServico || dados.servicoId,
          categoria: dados.categoria || dados.categoriaNome || dados.categoriaSlug || "",
          data: dados.data,
          status: dados.status,
        });
      }

      const agendamentoData = {
        titulo: nomeServicoVisual,
        data: dados.data || "--/--",
        horario: dados.horario || "--:--",
        id: docItem.id,
        idServico: dados.idServico,
        observacoes:
          typeof (dados.observacoes || dados.observacao) === "string"
            ? (dados.observacoes || dados.observacao).trim()
            : "",
        status: String(dados.status || "agendado").trim().toLowerCase(),
        dados,
      };
      if (obterGrupoStatus(agendamentoData.status) !== "outros") {
        const proximo = !proximoMarcado && obterGrupoStatus(agendamentoData.status) === "agendados" &&
          horarioFuturo(agendamentoData.data, agendamentoData.horario);
        if (proximo) proximoMarcado = true;
        containerAtendimentos.appendChild(criarCardAgendamento(agendamentoData, proximo));
      } else {
        console.warn("Um agendamento possui status não reconhecido.");
      }
    }

    atualizarContadoresAtendimentos();
    aplicarFiltroAtendimentos(filtroAtivo);

    if (auth.currentUser?.uid === uidBusca) {
      try {
        const sugestao = await descobrirSugestaoManutencao(candidatosManutencao);
        if (auth.currentUser?.uid === uidBusca) renderizarSugestaoManutencao(sugestao);
      } catch (erro) {
        console.warn("Não foi possível calcular a sugestão de manutenção.");
        renderizarSugestaoManutencao(null);
      }
    }
  } catch (error) {
    if (auth.currentUser?.uid === uidBusca) {
      estadoListaAgendamentos("Não foi possível carregar seus agendamentos.", true);
      const vazio = document.getElementById("perfil-filter-empty");
      if (vazio) vazio.hidden = true;
    }
    console.error("Não foi possível carregar os agendamentos da conta.", error);
  } finally {
    containerAtendimentos.setAttribute("aria-busy", "false");
  }
}

/* FOTO PERSONALIZADA — MEU PERFIL */

let urlFotoPersonalizada = null;

async function carregarFotoPersonalizadaPerfil(user, elementoFoto) {
  if (!elementoFoto) return;

  const fotoAnterior = elementoFoto.src;

  try {
    const imagem = await consultarFotoPerfil();

    if (!imagem) return;

    // Não substitui uma prévia editada enquanto a consulta ocorria.
    if (
      auth.currentUser?.uid !== user.uid ||
      elementoFoto.src !== fotoAnterior
    ) {
      return;
    }

    const novaURL = URL.createObjectURL(imagem);
    const urlAntiga = urlFotoPersonalizada;

    urlFotoPersonalizada = novaURL;
    elementoFoto.src = novaURL;
    const botaoRemover = document.getElementById("remover-foto-perfil");

    if (botaoRemover) {
      botaoRemover.hidden = false;
    }
    if (urlAntiga) {
      URL.revokeObjectURL(urlAntiga);
    }
  } catch (erro) {
    console.warn("Foto personalizada indisponível:", erro.message);
  }
}

window.addEventListener("pagehide", () => {
  if (urlFotoPersonalizada) {
    URL.revokeObjectURL(urlFotoPersonalizada);
    urlFotoPersonalizada = null;
  }
});

document.addEventListener("DOMContentLoaded", () => {
  const nomeCliente = document.getElementById("nome-cliente");
  const emailCliente = document.getElementById("email-cliente");
  const fotoCliente = document.getElementById("foto-cliente");
  const celularCliente = document.getElementById("celular-cliente");
  containerAtendimentos = document.getElementById("container-atendimentos");

  configurarFiltrosAtendimentos();
  document.getElementById("perfil-agendamentos-tentar")?.addEventListener("click", () => {
    if (auth.currentUser) void carregarAgendamentos(auth.currentUser.uid);
  });

  /* =========================================================
     NAVEGAÇÃO INFERIOR
  ========================================================= */

  const agendaNavigation = document.querySelector('[data-navigation="agenda"]');

  const profileNavigation = document.querySelector(
    '[data-navigation="profile"]',
  );

  // Links antigos continuam levando à nova página de agendamentos.
  if (window.location.pathname.endsWith("/meu-perfil.html") && window.location.hash === "#meus-agendamentos") {
    window.location.replace("meus-agendamentos.html");
    return;
  }
  const agendaAtiva = document.body.dataset.page === "meus-agendamentos";
  if (agendaNavigation && profileNavigation) {
    agendaNavigation.classList.toggle("client-navigation-item--active", agendaAtiva);
    profileNavigation.classList.toggle("client-navigation-item--active", !agendaAtiva);
    (agendaAtiva ? agendaNavigation : profileNavigation).setAttribute("aria-current", "page");
    (agendaAtiva ? profileNavigation : agendaNavigation).removeAttribute("aria-current");
  }

  const logoutButton = document.getElementById("logout-button");

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      detalhesCliente?.fechar();
      window.location.replace("login.html");
      return;
    }

    let dadosCliente = {};

    try {
      const clienteRef = doc(db, "clientes", user.uid);

      const clienteSnapshot = await getDoc(clienteRef);

      if (clienteSnapshot.exists()) {
        dadosCliente = clienteSnapshot.data();
      }
    } catch (error) {
      console.error("Erro ao carregar os dados da cliente:", error);
    }

    const userName = String(
      dadosCliente.nome || user.displayName || "Cliente",
    ).trim();

    nomeContaAtual = userName;
    const userEmail = dadosCliente.email || user.email || "";

    const userPhone =
      dadosCliente.telefone ||
      dadosCliente.celular ||
      dadosCliente.whatsapp ||
      "";

    const userPhoto =
      dadosCliente.foto ||
      user.photoURL ||
      "https://www.w3schools.com/howto/img_avatar2.png";

    localStorage.setItem("nomeUsuario", userName);

    if (nomeCliente) {
      nomeCliente.textContent = userName;
    }

    if (emailCliente) {
      emailCliente.value = userEmail;
    }

    if (celularCliente) {
      celularCliente.value = userPhone;
    }

    if (fotoCliente) {
      fotoCliente.src = userPhoto;

      // Prioriza a foto personalizada, quando existir.
      void carregarFotoPersonalizadaPerfil(user, fotoCliente);
    }

    if (logoutButton) {
      logoutButton.addEventListener("click", (event) => {
        event.preventDefault();
        signOut(auth)
          .then(() => {
            window.location.href = "login.html";
          })
          .catch((error) => {
            console.error("Erro ao fazer logout:", error);
            window.alert("Não foi possível sair no momento. Tente novamente.");
          });
      });
    }

    if (document.body.dataset.page === "meu-perfil") {
      void import("./reservasPixCliente.mjs?v=1")
        .then(({ iniciarReservasPixCliente }) => iniciarReservasPixCliente({ user }))
        .catch(() => {});
    }
    await carregarAgendamentos(user.uid);
  });
});
