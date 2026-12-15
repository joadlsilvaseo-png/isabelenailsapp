# Prevenção da falha temporal de autenticação — 15/12/2026

## Incidente confirmado
Em 15/12, a VPS estava 22,696 s atrasada. O systemd-timesyncd não sincronizava com o NTP padrão; após configurar ntp2/ntp3.locaweb.com.br, o ntp3 sincronizou. Com o mesmo backend, rotas autenticadas retornaram 200 em lugar de 401. Não se conclui que todos os erros anteriores tenham essa causa, nem que o tráfego UDP externo esteja bloqueado pelo provedor.

## Proteções
- Tolerância de 30 s somente para iat/auth_time de tokens RS256 já verificados; assinatura, projeto, emissor, expiração, nbf e autorização de negócio preservados.
- Falhas técnicas do verificador passam a 503, tokens inválidos continuam 401; diagnóstico categorizado e limitado a uma mensagem por categoria/minuto, sem tokens nem identificadores.
- /health permanece igual. /health/ready verifica banco, amostra recente de relógio e falha técnica recente observada no processo de autenticação. Não é um teste de login nem uma nova chamada Google a cada requisição. Estado sem monitor não indica prontidão (503).
- Sonda no host consulta ntp3 e ntp2 a cada minuto; não altera o relógio. Até 1 s normal, acima de 1 s alerta, acima de 5 s ou sem sincronização/amostra crítico. JSON atômico, somente leitura no container.
- Alertas disponíveis no journal e no endpoint; nenhum canal externo de notificação foi configurado. Configurar monitor externo com alertas e testar a entrega antes de considerar o acompanhamento completo.

## Implantação controlada (não executar automaticamente)
1. Confirmar NTP atual, container API, imagem ID, labels Compose efetivos, flags de workers e saúde. Preservar a pilha real e o overlay de timeout de rede. Não imprimir ambiente/secrets.
2. A partir do checkout exato aprovado, instalar apenas a sonda e unidades no host:
```bash
install -d -m 0755 /usr/local/lib/isabele
install -m 0755 infra/scripts/isabele-clock-monitor.py /usr/local/lib/isabele/isabele-clock-monitor.py
install -m 0644 infra/systemd/isabele-clock-monitor.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl start isabele-clock-monitor.service
systemctl enable --now isabele-clock-monitor.timer
cat /var/lib/isabele-clock-monitor/status.json
systemctl list-timers isabele-clock-monitor.timer --no-pager
```
3. Derivar uma imagem da imagem exata atualmente instalada (ID/tag verificado, sem pull), copiando apenas src alterado e arquivos novos, preservando Node/dependências e usuário. Validar sintaxe e testes em ambiente isolado. Não iniciar uma segunda API de produção com workers ativos.
4. Acrescentar infra/compose.clock-monitor.yaml aos overlays efetivos, junto do overlay da imagem aprovada. Validar configuração sem imprimir segredos e fazer recriação exclusiva da API com --no-deps --no-build --pull never. Não recriar PostgreSQL.
5. Conferir /health, /health/ready, monitor, logs e requisições com token real renovado em navegador, sem imprimir tokens. Conferir agenda, PIX, Calendar, notificações. Verificar depois de mais de um ciclo do timer.
6. Rollback: restaurar imagem e lista exata de overlays anteriores, recriar somente API. Monitor independente pode continuar; se necessário desabilitar timer com systemctl disable --now isabele-clock-monitor.timer. Não reverter a sincronização NTP que corrigiu o incidente.

Não inclui alterações da agenda de janeiro, banco/migrações, frontend, Dockerfile ou versões de dependências.
