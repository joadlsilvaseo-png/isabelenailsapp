/**
 * Portão visual de abertura de 2027, exclusivo do frontend de agendamento.
 * A janela móvel e a API não são modificadas nesta implementação.
 * Para liberar um mês futuramente, inclua explicitamente YYYY-MM na lista,
 * somente após a autorização da profissional.
 */
export const MESES_2027_ABERTOS_FRONT = Object.freeze(["2027-01"]);

export function dataPermitidaNoCalendarioFront(dataIso) {
  if (typeof dataIso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dataIso)) return false;
  if (!dataIso.startsWith("2027-")) return true;
  return MESES_2027_ABERTOS_FRONT.includes(dataIso.slice(0, 7));
}
