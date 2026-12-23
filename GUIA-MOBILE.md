# Atendimento no celular

## Cartão de visitante

- O cardápio cria um cartão na primeira compra sem login. No mesmo navegador e endereço do site, abra **Cashback** para consultar o extrato. O cliente pode marcar o resgate no pedido. O sistema reserva no mínimo R$ 0,01 para pagamento quando aplica cashback.
- Cada ponto representa um centavo. O crédito usa o percentual da loja, limitado a 25%, sobre o total pago após descontos. O pagamento confirmado gera os pontos. Em uma venda em dinheiro, confirme o recebimento antes de concluir. O cancelamento reverte o lançamento.
- A referência pública de 12 caracteres identifica o cartão. Em **Mais → Consultar cashback**, a equipe com acesso ao caixa ou marketing consulta o saldo. No PDV, informe essa referência antes de vender para acumular no cartão já existente. Só o cliente resgata pelo cardápio.
- No caixa, sem referência, entregue ao cliente o comprovante com o novo código privado. Se a venda for offline, o código funciona após sincronização. Em Mesas, ao fechar uma conta com itens lançados pela equipe sem cartão, entregue o código exibido pelo sistema. Esses itens geram um cartão compartilhado para a conta.
- Em outro aparelho, navegador ou link de teste, abra **Cashback**, informe o código privado de 32 caracteres e toque em **Recuperar**. Guarde o código anterior antes de trocar. Os saldos de cartões diferentes e da conta com login ficam separados.
- Quem tem o código privado consegue gastar o saldo. Não fotografe, publique nem peça esse código no caixa. Sem código, navegador original ou conta vinculada, não há como provar a titularidade de uma compra anônima. Compras antigas sem identificação precisam de conferência manual.
- No cardápio, favoritos e endereços salvos ficam no aparelho. Ao repetir uma compra, confira os itens e o preço. Observações pessoais precisam ser digitadas novamente.

## Equipe

Quem tem várias áreas pode trocar pela barra inferior do celular. Em **Painel**, abra uma aba e toque em **Fixar aba** para priorizá-la. **Mais** abre as configurações da equipe. Se a sessão for antiga, faça login novamente.

- **Código do salão** permite exigir de 4 a 8 dígitos nos pedidos de mesa. A equipe pode trocar a cada turno ou desativar deixando o campo vazio.
- **Meus dispositivos** permite encerrar outras sessões da própria conta. **Duas etapas** está disponível ao dono e ao gerente. Para ativar, informe a senha atual, leia o QR em um autenticador e confirme com o código de seis dígitos. Guarde uma cópia segura no autenticador. A ativação encerra as outras sessões.
- **Ativar avisos** requer permissão no navegador. O cliente também pode ativar avisos na tela de acompanhamento. A equipe recebe avisos conforme as permissões da sessão.
- **Entregas** agrupa rotas pelo bairro e prioriza a proximidade dentro de cada grupo quando há coordenadas. Permita a abertura do Maps. Mantenha a tela de entregas aberta para transmitir GPS. O serviço limpa coordenadas inativas após 15 minutos, em ciclos de cinco minutos.
- **Financeiro** apresenta a margem bruta estimada por item com base na receita atual e nos descontos proporcionais. O preço sugerido usa custo-alvo de 30%. Revise despesas, taxas e adicionais ao definir o preço.
- O cardápio já aberto permite montar o carrinho durante uma queda de rede. Reconecte para confirmar. O PDV tem fila de sincronização por loja. Vendas que exigem PIN precisam de rede. Confira o registro do pedido antes de reenviar manualmente.

## Operação de teste

A comanda permite gerar Pix para o pedido associado à carteira atual. Use apenas a simulação no ambiente de teste. Não cobre valores reais com o provedor de demonstração.

O WhatsApp fica desligado até configurar WA_TOKEN, WA_PHONE_ID, WA_TEMPLATE e WA_VERSION na API e NEXT_PUBLIC_WHATSAPP_ENABLED=true na compilação web. O modelo pt_BR recebe número do pedido e situação. O envio depende da escolha do cliente no checkout. O envio de mensagens e push é feito por evento, sem fila externa de reenvio.

A API usa MFA_KEY, BACKUP_KEY e o par VAPID_PUBLIC e VAPID_PRIVATE no ambiente local. Preserve essas chaves separadamente em local seguro. Configure VAPID_SUBJECT com um contato da operação antes de usar em produção. Não envie o arquivo .env.

Com a API ativa, o backup diário criptografado fica em apps/api/private-backups. A rotina testa a carga em tabelas temporárias e confere as quantidades antes de concluir. Essa verificação não substitui um ensaio completo de recuperação em outro servidor. A cópia local não protege contra perda do computador. Monitore o espaço disponível.

Em outra instalação, aplique apps/api/prisma/sql/visitors.sql ao banco já existente e gere o cliente Prisma antes de iniciar a versão atualizada.
