import { readFile } from "node:fs/promises";
import { estadoAutenticacao } from "./firebaseAuthDiagnostics.js";

export async function lerSaudeRelogio({ arquivo = process.env.CLOCK_MONITOR_STATUS_FILE,
    agora = Date.now(), ler = readFile } = {}) {
  if (!arquivo) return "nao_configurado";
  try {
    const dado = JSON.parse(await ler(arquivo, "utf8"));
    if (dado.versao !== 1 || !Number.isFinite(dado.timestamp) ||
        agora - dado.timestamp * 1000 > 180000 || dado.timestamp * 1000 - agora > 10000)
      return "desatualizado";
    if (dado.sincronizado !== true || !Number.isFinite(dado.desvio_s) ||
        Math.abs(dado.desvio_s) > 5) return "critico";
    return Math.abs(dado.desvio_s) > 1 ? "alerta" : "normal";
  } catch {
    return "indisponivel";
  }
}

export async function atenderSaudeProntidao(res, pool) {
  let banco = "ok";
  try { await pool.query("SELECT 1"); } catch { banco = "indisponivel"; }
  const relogio = await lerSaudeRelogio();
  const autenticacao = estadoAutenticacao();
  const ok = banco === "ok" && ["normal", "alerta"].includes(relogio) &&
    autenticacao === "sem_falha_tecnica_recente";
  res.writeHead(ok ? 200 : 503, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify({ status: ok ? "pronto" : "degradado", banco, relogio, autenticacao }));
}
