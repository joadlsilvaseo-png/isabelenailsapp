/**
 * Representacao SOMENTE DE LEITURA do ultimo reagendamento registrado no Firestore.
 * Nao deduz sucesso no Google Calendar, nem altera status, PIX ou historicos.
 * O modelo atual salva apenas a ultima origem nos atendimentos SEM PIX;
 * nos atendimentos com PIX pago a origem fica na operacao do backend.
 */
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

function dataValida(iso) {
  if (typeof iso !== "string" || !ISO.test(iso)) return false;
  const d = new Date(iso + "T12:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}
function formatarData(iso) {
  if (!dataValida(iso)) return "";
  return iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);
}
function formatoHora(valor) {
  return HORA.test(String(valor ?? "").slice(0, 5)) ? String(valor).slice(0, 5) : "";
}
function formatarDestino(data, hora) {
  const dia = formatarData(data);
  const horario = formatoHora(hora);
  if (!dia) return "Data não informada";
  return dia + (horario ? " às " + horario : "");
}
function dataRegistro(valor) {
  if (!valor) return "";
  let data;
  try {
    if (typeof valor.toDate === "function") data = valor.toDate();
    else if (valor instanceof Date) data = valor;
    else if (typeof valor.seconds === "number") data = new Date(valor.seconds * 1000);
    else if (typeof valor === "string" || typeof valor === "number") data = new Date(valor);
  } catch { return ""; }
  if (!(data instanceof Date) || !Number.isFinite(data.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit",
    year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(data);
}
function status(dados) {
  return String(dados?.status ?? "").trim().toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
export function ultimoReagendamentoVisual(dados) {
  if (!dados || typeof dados !== "object") return null;
  const estado = status(dados);
  const sinal = estado === "reagendado" || Boolean(
    dados.reagendadoEm || dados.reagendamentoOrigemData ||
    dados.reagendamentoOperacao || dados.reagendamentoPixOperacaoId,
  );
  if (!sinal) return null;
  const origemData = String(dados.reagendamentoOrigemData ?? "");
  const origemHora = String(dados.reagendamentoOrigemHorario ?? "");
  const destinoData = String(dados.data ?? dados.dataAgendamento ?? "");
  const destinoHora = String(dados.horario ?? dados.hora ?? "");
  return {
    origem: dataValida(origemData) ? formatarDestino(origemData, origemHora) : null,
    destino: formatarDestino(destinoData, destinoHora),
    registradoEm: dataRegistro(dados.reagendadoEm),
    pixPago: Boolean(dados.pixCobrancaId || dados.pixPagamentoId),
    registroParcial: !dataValida(origemData),
  };
}
/**
 * Nunca substitui 'Concluido' ou 'Cancelado'. Se um atendimento reagendado
 * foi confirmado novamente, mostra 'Reagendado' so visualmente.
 */
export function statusVisualReagendamento(dados) {
  const estado = status(dados);
  if (estado === "reagendado" ||
      (estado === "confirmado" && ultimoReagendamentoVisual(dados))) {
    return { rotulo: "Reagendado", classe: "reagendado" };
  }
  return null;
}
