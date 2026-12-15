import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, SignJWT, exportJWK, createLocalJWKSet } from "jose";
import { criarVerificadorFirebase, responderFalhaAutenticacao, statusFalhaAutenticacao } from "../src/firebaseAuthDiagnostics.js";
import { lerSaudeRelogio } from "../src/saudeProntidao.js";
import { consultarDisponibilidadePix } from "../src/pixDisponibilidadeApi.js";

const agora = 1797336000;
const { privateKey, publicKey } = await generateKeyPair("RS256");
const jwk = { ...await exportJWK(publicKey), kid: "teste", alg: "RS256" };
const resolver = createLocalJWKSet({ keys: [jwk] });
const verificar = criarVerificadorFirebase({ resolver, agora: () => new Date(agora * 1000) });
async function token(overrides = {}, signer = privateKey) {
  return new SignJWT({ sub: "teste", iss: "https://securetoken.google.com/isabele-nails-app",
    aud: "isabele-nails-app", iat: agora, auth_time: agora - 60, exp: agora + 3600, ...overrides })
    .setProtectedHeader({ alg: "RS256", kid: "teste" }).sign(signer);
}
async function req(overrides, signer) {
  return { headers: { authorization: "Bearer " + await token(overrides, signer) } };
}
test("aceita token válido e os 23 segundos reproduzidos na VPS; limite inclusivo 30s", async () => {
  for (const delta of [0, 23, 30]) {
    assert.equal(await verificar(await req({ iat: agora + delta, auth_time: agora + delta })), "teste");
  }
});
test("rejeita iat ou auth_time acima do limite", async () => {
  for (const claims of [{ iat: agora + 31 }, { auth_time: agora + 31 }]) {
    await assert.rejects(verificar(await req(claims)), e => e.code === "TOKEN_NO_FUTURO" && statusFalhaAutenticacao(e) === 401);
  }
});
test("expiração, nbf, assinatura, emissor, audiência e claims continuam obrigatórios", async () => {
  for (const claims of [{ exp: agora - 1 }, { exp: agora }, { nbf: agora + 1 },
    { iss: "https://invalid.example" }, { aud: "outro" }, { sub: "" },
    { iat: undefined }, { auth_time: undefined }, { exp: undefined }, { auth_time: "123" }]) {
    await assert.rejects(verificar(await req(claims)), e => statusFalhaAutenticacao(e) === 401);
  }
  const outro = await generateKeyPair("RS256");
  await assert.rejects(verificar(await req({}, outro.privateKey)), e => statusFalhaAutenticacao(e) === 401);
  await assert.rejects(verificar({ headers: {} }), e => statusFalhaAutenticacao(e) === 401);
});
test("falha técnica do JWKS vira 503 e não permite acesso nem consulta SQL", async () => {
  const falhar = criarVerificadorFirebase({ resolver: async () => { throw Object.assign(new Error("segredo sintético"), { code: "ERR_JWKS_TIMEOUT" }); },
    agora: () => new Date(agora * 1000) });
  const requisicao = await req();
  let falha;
  try { await falhar(requisicao); } catch (e) { falha = e; }
  assert.equal(statusFalhaAutenticacao(falha), 503);
  responderFalhaAutenticacao((_r, status, body) => {
    assert.equal(status, 503);
    assert.equal(body.codigo, "AUTENTICACAO_INDISPONIVEL");
    assert.doesNotMatch(JSON.stringify(body), /segredo/);
  }, {}, falha, "Não autenticado");
  let status, corpo;
  await consultarDisponibilidadePix({ ...requisicao, url: "/pix/disponibilidade?data=2026-12-16" },
    { writeHead(s) { status = s; }, end(s) { corpo = JSON.parse(s); } },
    { query() { assert.fail("não deve acessar o banco"); } }, { verificarUsuario: falhar });
  assert.equal(status, 503);
  assert.equal(corpo.codigo, "AUTENTICACAO_INDISPONIVEL");
});
test("saúde temporal falha se ausente, antiga, não sincronizada ou desvio crítico", async () => {
  const base = { versao: 1, timestamp: agora, sincronizado: true, desvio_s: 0.1 };
  const ler = (patch) => lerSaudeRelogio({ arquivo: "/teste", agora: agora * 1000,
    ler: async () => JSON.stringify({ ...base, ...patch }) });
  assert.equal(await ler({}), "normal");
  assert.equal(await ler({ desvio_s: -2 }), "alerta");
  assert.equal(await ler({ desvio_s: 22.696 }), "critico");
  assert.equal(await ler({ sincronizado: false }), "critico");
  assert.equal(await ler({ desvio_s: null }), "critico");
  assert.equal(await ler({ timestamp: agora - 181 }), "desatualizado");
  assert.equal(await ler({ timestamp: agora + 11 }), "desatualizado");
  assert.equal(await lerSaudeRelogio({ arquivo: "/teste", ler: async () => { throw Error("ausente"); } }), "indisponivel");
});
