import { createRemoteJWKSet, jwtVerify } from "jose";
import { performance } from "node:perf_hooks";

const PROJECT_ID = "isabele-nails-app";
export const TOLERANCIA_EMISSAO_SEGUNDOS = 30;
const chaves = createRemoteJWKSet(new URL(
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
));

class FalhaAutenticacao extends Error {
  constructor(codigo, status = 401) {
    super("Falha na autenticação");
    this.name = "FalhaAutenticacao";
    this.code = codigo;
    this.status = status;
  }
}

const invalidos = new Set([
  "ERR_JWT_EXPIRED", "ERR_JWT_CLAIM_VALIDATION_FAILED", "ERR_JWT_INVALID",
  "ERR_JWS_INVALID", "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
  "ERR_JOSE_ALG_NOT_ALLOWED", "ERR_JWKS_NO_MATCHING_KEY",
  "ERR_JOSE_NOT_SUPPORTED",
]);
const tecnicos = new Set([
  "ERR_JWKS_TIMEOUT", "ERR_JWKS_INVALID", "ERR_JWKS_MULTIPLE_MATCHING_KEYS",
  "ETIMEDOUT", "ENETUNREACH", "ECONNRESET", "ECONNREFUSED", "ENOTFOUND",
  "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET", "ERR_JOSE_GENERIC",
]);
const ultimosLogs = new Map();
let ultimaFalhaTecnica = null;

function registrar(codigo, status, detalhe = {}) {
  if (status === 503) ultimaFalhaTecnica = performance.now();
  const agora = performance.now();
  if (agora - (ultimosLogs.get(codigo) ?? -Infinity) < 60000) return;
  ultimosLogs.set(codigo, agora);
  // Somente categorias conhecidas e números; nunca token, UID, URL ou erro bruto.
  console.warn("[Auth Firebase]", JSON.stringify({ codigo, status, ...detalhe }));
}

export function estadoAutenticacao() {
  return ultimaFalhaTecnica !== null && performance.now() - ultimaFalhaTecnica < 120000
    ? "falha_tecnica_recente" : "sem_falha_tecnica_recente";
}

export function statusFalhaAutenticacao(erro) {
  return erro instanceof FalhaAutenticacao && erro.status === 503 ? 503 : 401;
}

export function responderFalhaAutenticacao(responder, res, erro, mensagem) {
  const status = statusFalhaAutenticacao(erro);
  return responder(res, status, status === 503
    ? { erro: "Autenticação temporariamente indisponível. Tente novamente.", codigo: "AUTENTICACAO_INDISPONIVEL" }
    : { erro: mensagem });
}

export function criarVerificadorFirebase({ resolver = chaves, agora = () => new Date() } = {}) {
  return async function verificarUsuario(req) {
    const authorization = req.headers?.authorization || "";
    if (typeof authorization !== "string" || !authorization.startsWith("Bearer ") ||
        authorization.length > 6000 || authorization.length <= 7) {
      registrar("TOKEN_AUSENTE_OU_INVALIDO", 401);
      throw new FalhaAutenticacao("TOKEN_AUSENTE_OU_INVALIDO");
    }
    const token = authorization.slice(7);
    let payload;
    try {
      ({ payload } = await jwtVerify(token, resolver, {
        issuer: `https://securetoken.google.com/${PROJECT_ID}`,
        audience: PROJECT_ID,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "iat", "auth_time", "sub"],
        // Expiração e nbf continuam estritos. A tolerância abaixo é apenas iat/auth_time.
        currentDate: agora(),
      }));
    } catch (erro) {
      if (invalidos.has(erro?.code)) {
        registrar(erro.code, 401);
        throw new FalhaAutenticacao(erro.code);
      }
      const codigo = tecnicos.has(erro?.cause?.code) ? erro.cause.code
        : tecnicos.has(erro?.code) ? erro.code : "FALHA_VALIDACAO_EXTERNA";
      registrar(codigo, 503);
      throw new FalhaAutenticacao(codigo, 503);
    }
    const segundos = Math.floor(agora().getTime() / 1000);
    if (typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 128 ||
        !Number.isInteger(payload.iat) || !Number.isInteger(payload.auth_time)) {
      registrar("IDENTIDADE_INVALIDA", 401);
      throw new FalhaAutenticacao("IDENTIDADE_INVALIDA");
    }
    const futuro = Math.max(payload.iat, payload.auth_time) - segundos;
    if (futuro > TOLERANCIA_EMISSAO_SEGUNDOS) {
      registrar("TOKEN_NO_FUTURO", 401, { desvio_s: Math.min(futuro, 86400) });
      throw new FalhaAutenticacao("TOKEN_NO_FUTURO");
    }
    if (futuro > 0) registrar("TOLERANCIA_TEMPORAL_UTILIZADA", 200, { desvio_s: futuro });
    return payload.sub;
  };
}

export const verificarUsuario = criarVerificadorFirebase();
