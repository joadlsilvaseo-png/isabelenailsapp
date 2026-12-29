// Apresentação compartilhada dos detalhes. As ações são fornecidas pela tela
// responsável e continuam sujeitas à autorização no servidor.
export function formatarDataDetalhes(valor) {
  const data = String(valor ?? "").trim();
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  return partes ? `${partes[3]}/${partes[2]}/${partes[1]}` : data || "Não informada";
}

export function rotuloStatusDetalhes(valor) {
  const status = String(valor || "agendado").trim().toLowerCase();
  const rotulos = {
    agendado: "Agendado", confirmado: "Confirmado", reagendado: "Reagendado",
    concluido: "Concluído", "concluído": "Concluído", realizado: "Realizado",
    cancelado_cliente: "Cancelado pela cliente",
    cancelado_profissional: "Cancelado pela profissional", cancelado: "Cancelado",
  };
  return rotulos[status] || String(valor || "Agendado");
}

export function camposBasicosDetalhes({ servico, status, data, horario }) {
  return [
    ["Serviço", servico || "Não informado"],
    ["Status", rotuloStatusDetalhes(status)],
    ["Data", formatarDataDetalhes(data)],
    ["Horário", String(horario || "").slice(0, 5) || "Não informado"],
  ];
}

export function camposFinanceirosDetalhes(dados = {}) {
  const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const campos = [];
  const total = dados.precoSnapshot ?? dados.valor ?? dados.preco;
  if (total !== undefined && total !== null && total !== "") {
    const numero = typeof total === "number" ? total : Number(String(total).replace(",", "."));
    if (Number.isFinite(numero)) campos.push(["Valor total", moeda.format(numero)]);
  }
  if (dados.pixCobrancaId || dados.pixPagamentoId || dados.origemPagamento === "mercado_pago_pix") {
    for (const [rotulo, valor] of [
      ["Sinal PIX", dados.valorSinalCentavos],
      ["Restante no atendimento", dados.valorRestanteCentavos],
    ]) {
      if (valor !== undefined && valor !== null && valor !== "" && Number.isFinite(Number(valor))) {
        campos.push([rotulo, moeda.format(Number(valor) / 100)]);
      }
    }
  }
  return campos;
}

function iniciais(nome) {
  const partes = String(nome || "Cliente").trim().split(/\s+/).filter(Boolean);
  return (partes.length > 1 ? partes[0][0] + partes.at(-1)[0] : (partes[0] || "CL").slice(0, 2)).toUpperCase();
}

function criarElemento(tag, classe, texto) {
  const elemento = document.createElement(tag);
  if (classe) elemento.className = classe;
  if (texto !== undefined && texto !== null) elemento.textContent = String(texto);
  return elemento;
}

let sequencia = 0;

export function criarModalDetalhesAgendamento({ aoFechar } = {}) {
  const id = `agendamento-detalhes-${++sequencia}`;
  const raiz = document.createElement("div");
  raiz.className = "agendamento-detalhes";
  raiz.hidden = true;
  raiz.setAttribute("role", "dialog");
  raiz.setAttribute("aria-modal", "true");
  raiz.setAttribute("aria-labelledby", id);
  raiz.innerHTML = `
    <button type="button" class="agendamento-detalhes-fundo" data-close-modal aria-label="Fechar detalhes" tabindex="-1"></button>
    <section class="agendamento-detalhes-painel">
      <header class="agendamento-detalhes-cabecalho">
        <div><span>Atendimento</span><h2 id="${id}">Detalhes do agendamento</h2></div>
        <button type="button" class="agendamento-detalhes-fechar" data-close-modal aria-label="Fechar detalhes">×</button>
      </header>
      <div class="agendamento-detalhes-conteudo"></div>
      <footer class="agendamento-detalhes-acoes"></footer>
    </section>`;
  document.body.append(raiz);
  const conteudo = raiz.querySelector(".agendamento-detalhes-conteudo");
  const acoes = raiz.querySelector(".agendamento-detalhes-acoes");
  const fecharBotao = raiz.querySelector(".agendamento-detalhes-fechar");
  let focoAnterior = null;
  let overflowAnterior = "";

  function fechar() {
    if (raiz.hidden) return;
    raiz.hidden = true;
    document.body.style.overflow = overflowAnterior;
    conteudo.replaceChildren();
    acoes.replaceChildren();
    aoFechar?.();
    if (focoAnterior?.isConnected) focoAnterior.focus();
    focoAnterior = null;
  }

  raiz.addEventListener("click", (evento) => {
    if (evento.target.closest("[data-close-modal]")) fechar();
  });
  raiz.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") {
      evento.preventDefault();
      evento.stopPropagation();
      fechar();
    }
    if (evento.key !== "Tab") return;
    const itens = [...raiz.querySelectorAll("button:not([disabled]):not([tabindex='-1']), a[href], [tabindex='0']")];
    if (!itens.length) return;
    if (evento.shiftKey && document.activeElement === itens[0]) {
      evento.preventDefault();
      itens.at(-1).focus();
    } else if (!evento.shiftKey && document.activeElement === itens.at(-1)) {
      evento.preventDefault();
      itens[0].focus();
    }
  });

  function abrir({ nome, contato, campos = [], observacoes, historico }, botoes = []) {
    if (raiz.hidden) {
      focoAnterior = document.activeElement;
      overflowAnterior = document.body.style.overflow;
    }
    conteudo.replaceChildren();
    acoes.replaceChildren();
    const pessoa = criarElemento("div", "agendamento-detalhes-pessoa");
    const avatar = criarElemento("span", "agendamento-detalhes-avatar", iniciais(nome));
    avatar.setAttribute("aria-hidden", "true");
    const identidade = criarElemento("div", "agendamento-detalhes-identidade");
    identidade.append(criarElemento("strong", "", nome || "Cliente"));
    if (contato) identidade.append(criarElemento("span", "", contato));
    pessoa.append(avatar, identidade);
    conteudo.append(pessoa);
    const grade = criarElemento("dl", "agendamento-detalhes-grade");
    for (const [rotulo, valor] of campos) {
      if (valor === undefined || valor === null || valor === "") continue;
      const item = criarElemento("div", "agendamento-detalhes-campo");
      item.append(criarElemento("dt", "", rotulo), criarElemento("dd", "", valor));
      grade.append(item);
    }
    conteudo.append(grade);
    const nota = criarElemento("section", "agendamento-detalhes-nota");
    nota.append(criarElemento("h3", "", "Observações"),
      criarElemento("p", "", observacoes || "Nenhuma observação informada."));
    conteudo.append(nota);
    if (historico) {
      const bloco = criarElemento("section", "agendamento-detalhes-nota");
      bloco.append(criarElemento("h3", "", "Último reagendamento"));
      const lista = criarElemento("dl", "agendamento-detalhes-grade");
      for (const [rotulo, valor] of [
        ["Horário anterior", historico.origem || "Não disponível neste registro"],
        ["Horário atual", historico.destino], ["Alterado em", historico.registradoEm],
      ]) {
        if (!valor) continue;
        const item = criarElemento("div", "agendamento-detalhes-campo");
        item.append(criarElemento("dt", "", rotulo), criarElemento("dd", "", valor));
        lista.append(item);
      }
      bloco.append(lista, criarElemento("p", "", "O status do aplicativo não confirma a atualização do Google Agenda."));
      conteudo.append(bloco);
    }
    for (const { label, action, variant = "secondary" } of botoes) {
      const botao = criarElemento("button", `agendamento-detalhes-botao agendamento-detalhes-botao--${variant}`, label);
      botao.type = "button";
      botao.dataset.modalAction = action;
      acoes.append(botao);
    }
    raiz.hidden = false;
    document.body.style.overflow = "hidden";
    conteudo.scrollTop = 0;
    fecharBotao.focus();
  }

  return { elemento: raiz, conteudo, acoes, abrir, fechar };
}

export function acoesClienteDetalhes({ status, futuro, permitirReagendar = false }) {
  const estado = String(status || "").trim().toLowerCase();
  if (!["agendado", "confirmado", "reagendado"].includes(estado)) return [];
  const acoes = [{ label: "Enviar pelo WhatsApp", action: "whatsapp", variant: "whatsapp" }];
  if (futuro && permitirReagendar) {
    acoes.push({ label: "Reagendar", action: "reagendar", variant: "warning" });
  }
  if (futuro) acoes.push({ label: "Cancelar", action: "cancelar", variant: "danger" });
  return acoes;
}

export function acoesProfissionalDetalhes({
  status, possuiPix = false, temTelefone = false, temServico = false,
  alterarServicoDisponivel = false, operacaoPixPendente = false,
}) {
  const estado = String(status || "agendado").trim().toLowerCase();
  const acoes = [];
  if (temTelefone) acoes.push({ label: "WhatsApp", action: "whatsapp", variant: "whatsapp" });
  if (!["agendado", "confirmado", "reagendado"].includes(estado)) return acoes;
  if (estado === "agendado" && !possuiPix) {
    acoes.push({ label: "Confirmar agendamento", action: "confirmar", variant: "primary" });
  }
  if (alterarServicoDisponivel && ["confirmado", "reagendado"].includes(estado)) {
    acoes.push({ label: "Alterar serviço", action: "alterar-servico", variant: "primary" });
  }
  if (temServico && !operacaoPixPendente) {
    acoes.push({ label: "Reagendar atendimento", action: "reagendar", variant: "warning" });
  }
  if (!operacaoPixPendente && (["confirmado", "reagendado"].includes(estado) ||
      (estado === "agendado" && !possuiPix))) {
    acoes.push({ label: "Concluir atendimento", action: "concluir", variant: "success" });
  }
  acoes.push({ label: "Cancelar agendamento", action: "cancelar", variant: "danger" });
  return acoes;
}
