import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.14.0/firebase-auth.js";
import { collection, onSnapshot, query, where } from "https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js";
import { listarPendenciasAnteriores, pendenciasParaAviso, STATUS_PENDENTES_CONCLUSAO } from "./infra/backend/src/pendenciasConclusao.mjs";

const sessoes = new WeakMap();
let ancoraExibida = false;

function elemento(tag, classe, texto) {
  const no = document.createElement(tag);
  if (classe) no.className = classe;
  if (texto !== undefined) no.textContent = texto;
  return no;
}

function renderizar(cartao, registros, assinaturaAnterior) {
  const anteriores = listarPendenciasAnteriores(registros);
  const revisarHoje = cartao.id === "pendencias-conclusao" &&
    new URLSearchParams(window.location.search).get("revisaoConclusao") === "hoje";
  const pendencias = revisarHoje ? [...anteriores, ...pendenciasParaAviso(registros)] : anteriores;
  const assinatura = JSON.stringify(pendencias.map(({ id, data, horario, servico, nomeCliente }) =>
    [id, data, horario, servico, nomeCliente]));
  if (assinatura === assinaturaAnterior) return assinatura;
  const resumo = cartao.querySelector("[data-conclusao-resumo]");
  const lista = cartao.querySelector("[data-conclusao-lista]");
  const detalhes = cartao.querySelector("details");
  if (!resumo || !lista || !detalhes) return assinaturaAnterior;
  cartao.hidden = pendencias.length === 0;
  if (!pendencias.length) {
    detalhes.open = false;
    lista.replaceChildren();
    return assinatura;
  }
  resumo.textContent = revisarHoje
    ? `${pendencias.length} atendimento(s) para revisar, incluindo os de hoje com horário encerrado.`
    : pendencias.length === 1
      ? "1 atendimento de um dia anterior ainda está sem conclusão."
      : `${pendencias.length} atendimentos de dias anteriores ainda estão sem conclusão.`;
  const itens = pendencias.map((item) => {
    const li = elemento("li", "ig-pendencias-item");
    const [ano, mes, dia] = item.data.split("-");
    li.append(elemento("strong", "", item.servico || "Atendimento"),
      elemento("span", "", `${item.nomeCliente || "Cliente"} · ${dia}/${mes}/${ano} · ${item.horario || "Horário não informado"}`));
    if (/^[A-Za-z0-9_-]{1,200}$/.test(item.id || "")) {
      const link = elemento("a", "ig-botao ig-botao--secundario", "Revisar atendimento");
      link.href = "./admin-agendamentos.html?agendamentoId=" + encodeURIComponent(item.id);
      li.append(link);
    }
    return li;
  });
  lista.replaceChildren(...itens);
  if (!ancoraExibida && revisarHoje && window.location.hash === "#pendencias-conclusao") {
    ancoraExibida = true;
    cartao.scrollIntoView({ block: "start" });
  }
  return assinatura;
}

export function iniciarPendenciasConclusao({ root, user, autorizado }) {
  const cartao = root.querySelector("[data-conclusao-cartao]");
  if (!cartao || !autorizado()) return;
  const anterior = sessoes.get(root);
  if (anterior?.uid === user.uid) return;
  anterior?.parar();
  let registros = null;
  let assinatura = null;
  let pararDados = () => {};
  let pararAuth = () => {};
  let timer;
  const parar = () => {
    pararDados();
    pararAuth();
    clearInterval(timer);
    cartao.hidden = true;
    sessoes.delete(root);
  };
  sessoes.set(root, { uid: user.uid, parar });
  pararAuth = onAuthStateChanged(auth, (atual) => {
    if (atual?.uid !== user.uid) parar();
  });
  pararDados = onSnapshot(
    query(collection(db, "agendamentos"), where("status", "in", STATUS_PENDENTES_CONCLUSAO)),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!autorizado()) { parar(); return; }
      // Aguarda a primeira resposta do servidor para evitar alertas antigos do cache.
      if (snapshot.metadata.fromCache && registros === null) return;
      registros = snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
      assinatura = renderizar(cartao, registros, assinatura);
    },
    (erro) => {
      cartao.hidden = true;
      console.warn("[Assistente] Pendências indisponíveis:", erro.message);
      parar();
    },
  );
  timer = setInterval(() => {
    if (!autorizado()) { parar(); return; }
    if (registros) assinatura = renderizar(cartao, registros, assinatura);
  }, 60000);
}
