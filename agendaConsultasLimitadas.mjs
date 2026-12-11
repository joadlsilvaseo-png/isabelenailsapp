/**
 * Chamadas GET de disponibilidade somente leitura, com concorrencia limitada.
 * Preserva ordem e falhas para evitar percentual inventado quando API falha.
 */
export async function consultasLimitadas(itens, consultar, limite = 2) {
  if (!Array.isArray(itens) || typeof consultar !== "function" ||
      !Number.isSafeInteger(limite) || limite < 1 || limite > 8) {
    throw new TypeError("Parâmetros inválidos de consulta");
  }
  const resultados = new Array(itens.length);
  let proximo = 0;
  async function executar() {
    while (proximo < itens.length) {
      const indice = proximo++;
      try {
        resultados[indice] = { status: "fulfilled", value: await consultar(itens[indice], indice) };
      } catch (reason) {
        resultados[indice] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limite, itens.length) }, executar));
  return resultados;
}
