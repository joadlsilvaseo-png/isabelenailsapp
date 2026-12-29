// Os mesmos diálogos de ação são usados na agenda e no perfil administrativo.
export function instalarModaisAcoesAdmin() {
  if (document.getElementById("admin-cancelamento-modal")) return;
  const modelo = document.createElement("template");
  modelo.innerHTML = `  <!-- ======================================================
     MODAL DE CANCELAMENTO — ADMINISTRADORA
====================================================== -->

  <div id="admin-cancelamento-modal" class="admin-cancelamento-modal" hidden>

    <div class="admin-cancelamento-overlay"></div>

    <section class="admin-cancelamento-painel" role="dialog" aria-modal="true" aria-labelledby="admin-cancelamento-titulo" aria-describedby="admin-cancelamento-descricao" tabindex="-1">

      <div class="admin-cancelamento-icone" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none">
          <path d="M12 8v5M12 17h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />

          <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8" />
        </svg>
      </div>

      <h2 id="admin-cancelamento-titulo">
        Cancelar agendamento?
      </h2>

      <p id="admin-cancelamento-descricao">
        Tem certeza de que deseja cancelar
        o atendimento desta cliente?
      </p>

      <div class="admin-cancelamento-aviso">
        Se houver um sinal PIX pago, o cancelamento
        não realizará o estorno automático.
        Eventual reembolso deverá ser tratado
        diretamente com a cliente.
      </div>

      <div class="admin-cancelamento-acoes">

        <button type="button" id="admin-cancelamento-voltar">
          Voltar
        </button>

        <button type="button" id="admin-cancelamento-confirmar">
          Confirmar cancelamento
        </button>

      </div>

    </section>

  </div>

  <div id="admin-alterar-servico-modal" class="admin-alterar-servico-modal" hidden>
    <button type="button" class="admin-alterar-servico-overlay" data-service-close aria-label="Fechar alteração de serviço"></button>
    <section id="admin-alterar-servico-painel" class="admin-alterar-servico-painel" role="dialog" aria-modal="true" aria-labelledby="admin-alterar-servico-titulo" aria-describedby="admin-alterar-servico-descricao" tabindex="-1">
      <header>
        <span class="admin-modal-eyebrow">Atendimento</span>
        <h2 id="admin-alterar-servico-titulo">Alterar Serviço</h2>
      </header>
      <p id="admin-alterar-servico-descricao">A data e o horário de início serão preservados. O novo período precisa estar disponível.</p>
      <div class="admin-alterar-servico-atual"><span>Serviço atual</span><strong id="admin-servico-atual"></strong></div>
      <label for="admin-servico-novo">Novo serviço ativo</label>
      <select id="admin-servico-novo" required>
        <option value="">Selecione um serviço</option>
      </select>
      <div class="admin-alterar-servico-resumo" id="admin-alterar-servico-resumo" aria-live="polite"></div>
      <p id="admin-alterar-servico-erro" class="admin-conclusao-erro" role="alert" hidden></p>
      <div class="admin-alterar-servico-acoes">
        <button type="button" data-service-close>Cancelar</button>
        <button type="button" id="admin-alterar-servico-confirmar" disabled>Confirmar alteração</button>
      </div>
    </section>
  </div>

  <!-- Modal de conclusão: mantém a identidade do modal de cancelamento. -->
  <div id="admin-conclusao-modal" class="admin-cancelamento-modal admin-conclusao-modal" hidden>
    <button type="button" class="admin-cancelamento-overlay" id="admin-conclusao-overlay" aria-label="Voltar sem concluir atendimento"></button>
    <section class="admin-cancelamento-painel admin-conclusao-painel" role="dialog" aria-modal="true"
             aria-labelledby="admin-conclusao-titulo" aria-describedby="admin-conclusao-descricao" tabindex="-1">
      <div class="admin-cancelamento-icone" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none">
          <rect x="3.5" y="5" width="17" height="14" rx="3" stroke="currentColor" stroke-width="1.8"/>
          <path d="M7 9h10M7 13h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
      </div>
      <h2 id="admin-conclusao-titulo">Concluir atendimento</h2>
      <p id="admin-conclusao-descricao">Informe o valor final cobrado no atendimento.</p>
      <form id="admin-conclusao-form" novalidate>
        <label class="admin-conclusao-rotulo" for="admin-conclusao-valor">Valor final cobrado</label>
        <div class="admin-conclusao-campo">
          <span aria-hidden="true">R$</span>
          <input id="admin-conclusao-valor" type="text" inputmode="decimal" autocomplete="off"
                 maxlength="16" placeholder="0,00" aria-describedby="admin-conclusao-ajuda admin-conclusao-erro" required>
        </div>
        <p id="admin-conclusao-ajuda" class="admin-conclusao-ajuda">Confirme o valor antes de registrar a conclusão.</p>
        <p id="admin-conclusao-erro" class="admin-conclusao-erro" role="alert" hidden></p>
        <div class="admin-cancelamento-acoes">
          <button type="button" id="admin-conclusao-voltar">Voltar</button>
          <button type="submit" id="admin-conclusao-confirmar">Concluir atendimento</button>
        </div>
      </form>
    </section>
  </div>

`;
  document.body.append(modelo.content.cloneNode(true));
}
