function elemento(tag, classe, texto) {
  const item = document.createElement(tag);
  if (classe) item.className = classe;
  if (texto) item.textContent = texto;
  return item;
}

function dataLocal(data) {
  return /^\d{4}-\d{2}-\d{2}$/.test(data || "") ? data.split("-").reverse().join("/") : "";
}

function prazoLocal(iso) {
  const data = new Date(iso);
  if (!Number.isFinite(data.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit",
  }).format(data);
}

function cartaoReserva(reserva, tipo, abrir) {
  const cartao = elemento("article", "reservas-pix__cartao");
  const topo = elemento("div", "reservas-pix__topo");
  topo.append(elemento("h3", "reservas-pix__titulo", reserva.servico || "Serviço"));
  if (tipo === "pendentes") topo.append(elemento("span", "reservas-pix__selo", "Pagamento pendente"));
  cartao.append(topo, elemento("p", "reservas-pix__texto",
    `${dataLocal(reserva.data)} às ${reserva.horario || "—"}`));
  if (tipo === "pendentes") {
    const hora = prazoLocal(reserva.venceEm);
    if (hora) cartao.append(elemento("p", "reservas-pix__texto",
      `Pague até ${hora} para confirmar a reserva.`));
    const botao = elemento("button", "reservas-pix__acao", "Continuar pagamento");
    botao.type = "button";
    botao.addEventListener("click", async () => {
      botao.disabled = true;
      try { await abrir(reserva); }
      catch { aviso.textContent = "Não foi possível abrir o pagamento. Tente novamente."; }
      finally { botao.disabled = false; }
    });
    const aviso = elemento("p", "reservas-pix__texto");
    aviso.setAttribute("role", "status");
    cartao.append(botao, aviso);
  } else {
    const estado = { expirada: "Reserva expirada", cancelada: "Reserva cancelada", falha: "Reserva não concluída" };
    cartao.append(elemento("p", "reservas-pix__texto",
      `${estado[reserva.estado] || "Reserva não concluída"} · sem agendamento confirmado`));
  }
  return cartao;
}

async function consultar(user, tipo, offset) {
  const token = await user.getIdToken();
  const resposta = await fetch(`/api/cliente/reservas-pix?tipo=${tipo}&offset=${offset}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
  });
  if (!resposta.ok) throw new Error("Consulta indisponível");
  return resposta.json();
}

async function abrirPagamento(reserva) {
  const { retomarPagamentoPix } = await import("./pixCheckout.js");
  await retomarPagamentoPix(reserva);
}

export function iniciarReservasPixCliente({ user, consultarReservas = consultar, abrir = abrirPagamento } = {}) {
  const pendentes = document.querySelector("[data-reservas-pix-pendentes]");
  const historico = document.querySelector("[data-reservas-pix-historico]");
  if (!user) return;
  async function carregar(secao, tipo, offset = 0) {
    if (!secao || secao.dataset.carregando === "true") return;
    secao.dataset.carregando = "true";
    const lista = secao.querySelector(".reservas-pix__lista");
    const estado = secao.querySelector("[data-reservas-estado]");
    const mais = secao.querySelector("[data-reservas-mais]");
    if (mais) mais.hidden = true;
    try {
      const dados = await consultarReservas(user, tipo, offset);
      if (offset === 0) lista.replaceChildren();
      estado.textContent = "";
      for (const reserva of dados.reservas || []) lista.append(cartaoReserva(reserva, tipo, abrir));
      secao.hidden = tipo === "pendentes" && !lista.children.length;
      estado.textContent = tipo === "historico" && !lista.children.length
        ? "Nenhuma reserva não concluída encontrada." : "";
      if (mais && dados.proximoOffset != null) {
        mais.hidden = false;
        mais.onclick = () => void carregar(secao, tipo, dados.proximoOffset);
      }
    } catch {
      if (tipo === "pendentes" && offset === 0) lista.replaceChildren();
      secao.hidden = false;
      estado.textContent = tipo === "pendentes"
        ? "Não foi possível consultar pagamentos pendentes. "
        : "Não foi possível consultar as reservas. ";
      const tentar = elemento("button", "reservas-pix__acao", "Tentar novamente");
      tentar.type = "button";
      tentar.onclick = () => void carregar(secao, tipo, offset);
      estado.append(tentar);
    } finally { delete secao.dataset.carregando; }
  }
  void carregar(pendentes, "pendentes");
  void carregar(historico, "historico");
  if (pendentes) {
    const atualizar = () => {
      if (document.visibilityState === "visible") void carregar(pendentes, "pendentes");
    };
    const intervalo = setInterval(atualizar, 60_000);
    document.addEventListener("visibilitychange", atualizar);
    return () => {
      clearInterval(intervalo);
      document.removeEventListener("visibilitychange", atualizar);
    };
  }
}
