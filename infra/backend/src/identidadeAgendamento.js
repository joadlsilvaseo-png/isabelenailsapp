// O documento público agendamentos não deve conter telefone.
// A identidade é obtida do cadastro autenticado; nunca do corpo HTTP.
export function normalizarTelefoneAgendamento(valor) {
  if (typeof valor !== "string") return "";
  const digitos = valor.replace(/\D/g, "");
  const local = (digitos.length === 12 || digitos.length === 13) && digitos.startsWith("55")
    ? digitos.slice(2) : digitos;
  if (!/^\d{10,11}$/.test(local)) return "";
  return "(" + local.slice(0, 2) + ") " + local.slice(2, -4) + "-" + local.slice(-4);
}

export async function obterIdentidadeAgendamento(db, uid) {
  const snap = await db.collection("clientes").doc(uid).get();
  const perfil = snap.data();
  const nome = perfil?.nome || perfil?.nomeCliente;
  const nomeCliente = typeof nome === "string" ? nome.trim().replace(/\s+/g, " ").slice(0, 120) : "";
  if (!snap.exists || !nomeCliente) return null;
  return {
    nomeCliente,
    telefoneCliente: normalizarTelefoneAgendamento(perfil.telefone || perfil.celular || perfil.whatsapp)
  };
}

// Coleção de acesso exclusivamente pelo Admin SDK (sem regra pública).
export function referenciaContatoAgendamento(db, id) {
  return db.collection("agendamentos_contatos").doc(id);
}

export function gravarContatoAgendamento(tx, db, id, uid, telefoneCliente) {
  tx.create(referenciaContatoAgendamento(db, id), {
    clienteId: uid,
    telefoneCliente: normalizarTelefoneAgendamento(telefoneCliente),
  });
}

export async function obterTelefoneCalendar(id) {
  const { getApps, initializeApp, applicationDefault } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  if (!getApps().length) initializeApp({ credential: applicationDefault(), projectId: "isabele-nails-app" });
  const contato = await referenciaContatoAgendamento(getFirestore(), id).get();
  return normalizarTelefoneAgendamento(contato.data()?.telefoneCliente);
}

// Apenas a representação no Calendar recebe o sufixo. O nome do cadastro,
// da reserva e da fila permanece canônico. Sem snapshot, o título legado é igual.
export function nomeParaCalendar(nome, telefone) {
  const contato = normalizarTelefoneAgendamento(telefone);
  return contato && typeof nome === "string" && nome.trim() ? nome + " - " + contato : nome;
}
