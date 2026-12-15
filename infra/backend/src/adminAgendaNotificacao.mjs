// Somente destinos administrativos já existentes recebem o ID do agendamento.
export function idAgendamentoValido(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(id);
}
export function destinoComAgendamento(destino, id) {
  if (destino !== "./admin-agendamentos.html" || !idAgendamentoValido(id)) return destino;
  return destino + "?agendamentoId=" + encodeURIComponent(id);
}
export function lerIdNotificacao(search) {
  const params = new URLSearchParams(search);
  if (params.getAll("agendamentoId").length !== 1) return null;
  const id = params.get("agendamentoId");
  return idAgendamentoValido(id) ? id : null;
}
// Resolve exclusivamente pelo ID real e pelo grupo de status atual, nunca pelo nome.
export function resolverContextoNotificacao(registros, id, obterGrupo, obterClienteId) {
  if (!idAgendamentoValido(id)) return null;
  const alvo = registros.find(r => r.id === id);
  if (!alvo) return null;
  const clienteId = obterClienteId(alvo);
  const grupo = obterGrupo(alvo.status);
  return { alvo, clienteId, status: ["confirmados","concluidos","cancelados"].includes(grupo) ? grupo : "todos" };
}
export function pertenceAoContexto(registro, contexto, obterClienteId) {
  if (!contexto) return true;
  return contexto.clienteId ? obterClienteId(registro) === contexto.clienteId : registro.id === contexto.alvo.id;
}
