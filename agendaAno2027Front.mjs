/** Filtro visual derivado da mesma regra pública usada pela API. */
import { dataPublica2027Permitida } from "./infra/backend/src/agendamentoRegras.mjs?v=2.4.0";

export const MESES_2027_ABERTOS_FRONT = Object.freeze(["2027-01"]);

export function dataPermitidaNoCalendarioFront(dataIso) {
  return dataPublica2027Permitida(dataIso);
}
