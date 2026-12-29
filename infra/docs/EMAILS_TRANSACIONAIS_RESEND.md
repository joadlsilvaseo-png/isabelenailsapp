# E-mails transacionais com Resend

## O que é enviado

| Evento | Momento |
| --- | --- |
| PIX pendente | Quando faltam 10 minutos para expirar uma reserva com pedido PIX ativo |
| Reserva expirada | Após o estado expirado ser conciliado no PostgreSQL |
| Agendamento confirmado | Após a confirmação registrada no Firestore, incluindo isenção de sinal |
| Lembrete | 1 hora antes do início do atendimento |

O envio de 24 horas continua no fluxo atual de WhatsApp e notificações. O e-mail
é obtido da conta Firebase Authentication da própria cliente. Não são enviados
códigos PIX, tokens ou telefones. O link abre a página de agendamentos e exige
a autenticação normal do aplicativo.

A fila usa chaves únicas no PostgreSQL e idempotência no Resend. O worker
revalida o estado antes de enviar. Pagamentos de teste são excluídos. Reservas
que ainda aguardam conciliação financeira não recebem aviso de expiração.
A ativação não dispara confirmações antigas. Lembretes que já passaram são
ignorados. A API do Resend aceitar uma mensagem não comprova a entrega na caixa
de entrada. Consulte o painel do Resend para acompanhar entrega e rejeições.

## Configuração manual

1. No Resend, cadastre e verifique o domínio do remetente com os registros DNS
   exibidos no painel. Crie uma chave de API com permissão de envio e guarde-a
   somente na VPS. A documentação está em https://resend.com/docs.
2. Faça backup do PostgreSQL e preserve a imagem de rollback da API antes da
   atualização. Aplique a migração aditiva da mesma revisão no banco existente.
   Com o arquivo da revisão disponível na VPS, o comando abaixo usa as variáveis
   do container PostgreSQL sem imprimir a senha.

   ```bash
   docker exec -i isabele-infra-postgres-1 sh -c \
     'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
     < infra/migrations/028_emails_transacionais.sql
   ```

3. Crie `/root/.config/isabele-resend/api.env` com permissão 600. Não envie a
   chave no chat, no Git ou em logs. Substitua os exemplos pelos valores reais.

   ```dotenv
   RESEND_EMAIL_ENABLED=false
   RESEND_API_KEY=re_SUBSTITUIR
   RESEND_FROM=Isabele Mariana Nails <agenda@SEU-DOMINIO>
   RESEND_APP_URL=https://SEU-APP/
   RESEND_LIMITE_DIARIO=100
   RESEND_LIMITE_MENSAL=3000
   ```

   Ajuste os limites ao plano contratado. As cotas contam tentativas externas
   inclusive quando a resposta é incerta. O arquivo é lido pelo Docker Compose
   por meio do overlay `infra/compose.resend.yaml`.

4. Atualize a imagem da API pelo procedimento habitual, adicionando o overlay
   ao conjunto completo de arquivos Compose já usado pelo container. Preserve
   os overlays existentes, valide com `docker compose ... config -q` e recrie
   somente a API com `up -d --no-deps --no-build --pull never api`. Não imprima
   a configuração renderizada, pois ela contém segredos. Confira `/health` e
   `/health/ready`. Mantenha o envio desligado nessa primeira subida.
5. Após verificar domínio, endereço e limites, altere
   `RESEND_EMAIL_ENABLED=true` no arquivo privado e recrie somente a API com
   os mesmos overlays. O worker começa a registrar eventos novos. Não é preciso
   criar ou pagar reservas reais para executar os testes automatizados.

## Operação

Consulte contagens sem expor clientes ou endereços.

```sql
SELECT tipo, estado, COUNT(*)
FROM public.email_transacional_fila
GROUP BY tipo, estado ORDER BY tipo, estado;
```

Estados `aceito` indicam aceitação pela API. `revisao` exige inspeção do
código em `ultimo_codigo` e do painel do provedor antes de qualquer reenvio.
Falhas transitórias são tentadas novamente com a mesma chave. Após 23 horas
de tentativas incertas, o item vai para revisão para evitar duplicidade além
da janela de idempotência do provedor. Para interromper novos envios, desative
a flag e recrie apenas a API. Preserve as tabelas e a fila para auditoria.

## Front no Live Server

Abra `previa-reservas-pix.html` para conferir os componentes com dados fictícios,
sem login, sem consultar a VPS e sem gerar PIX. As telas reais são
`principal.html` e `meu-perfil.html`. Elas consultam `/api` com o token da
cliente e dependem de um proxy local ou da publicação com as reescritas da
Vercel para acessar a API. O histórico lista apenas reservas encerradas sem
pagamento e o botão retoma apenas o pedido já existente.
