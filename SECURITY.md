# Segurança do Food SaaS

## Alcance

Esta aplicação está em teste. As proteções abaixo reduzem riscos e precisam de validação na infraestrutura de cada instalação. Não publique chaves, links privados, comprovantes ou dados de clientes em issues. Relate problemas em privado ao mantenedor [joker0722](https://github.com/joker0722), com a versão afetada e uma descrição sem dados reais.

## Controles da aplicação

| Controle | Implementação e limites |
| --- | --- |
| Acesso à API | Novas rotas de negócio em `/api/` exigem autenticação por padrão. As exceções por método e caminho estão em `apps/api/src/app.ts`. Login, cadastro, cardápio, QR, webhook e acompanhamento têm regras próprias. |
| Sessões | JWT com validade, emissor e audiência verificados por perfil. A equipe tem rotação de refresh, revogação por aparelho e revalidação periódica de SSE. A sessão Master termina no logout e no reinício da API. |
| Login | Limites por rota e bloqueio progressivo. Contadores e sessões Master são locais ao processo. Use armazenamento compartilhado antes de escalar para múltiplas instâncias. |
| Senhas e PIN | A aplicação usa bcrypt. O segundo fator por autenticador é opcional para dono e gerente. |
| Separação de dados | Filtre por loja e proprietário no servidor, inclusive nas escritas. A consulta da cozinha omite localização, contato, token de rastreio e pagamentos. Trate o link de acompanhamento, o QR da mesa e o código de recuperação como dados privados. |
| Chaves | Configuração local em arquivos ignorados pelo Git. A chave da plataforma não tem valor padrão. A ausência dela desativa o login Master. Não inclua chaves privadas em variáveis públicas do Next.js ou do Vite. |
| Entradas | Validação de parâmetros, consultas e corpo, limites de tamanho e profundidade, esquemas Zod e consultas Prisma. Preserve o escape de texto do React. Evite interpolar dados não confiáveis em HTML ou SQL. |
| Arquivos | Fotos cadastradas por URL HTTPS ou incluídas no aplicativo. A API recusa multipart e anexos, com limite geral de corpo de 256 KiB. Não há serviço de upload. |
| Erros | Mensagens de erro de infraestrutura e validação são genéricas para o cliente. Não registrar tokens, URLs privadas, corpos de pedidos ou credenciais em proxies e logs externos. |
| Gastos de IA | Não há chamadas a provedores pagos de IA. Antes de adicionar uma, exija cotas de tokens, limites de custo por loja e período, reserva de orçamento e bloqueio ao atingir o teto. |
| Backups | A API em execução gera cópia diária com AES-256-GCM em `apps/api/private-backups`. A verificação lê o arquivo e carrega as linhas em tabelas temporárias, com conferência de quantidades. É um teste parcial de restauração. |

## Antes de operar

- Guarde `BACKUP_KEY` e `MFA_KEY` em local seguro, separado dos arquivos. Configure uma cópia externa com retenção e monitore a execução do backup. Ensaie a recuperação em outra instalação incluindo esquema, chaves, arquivos de mídia e autenticação.
- Para instalações novas, use `npm run setup:local`. Em ambientes existentes, configure uma chave Master exclusiva e de alta entropia somente no servidor, se necessária. Em produção a chave precisa de pelo menos 32 caracteres. Não há botão de preenchimento da chave.
- Use HTTPS, origens explícitas e proxy confiável. Limite a exposição dos serviços locais de impressão e banco de dados. Revise dependências, configurações de cookies e proteções de rede antes de expor o sistema à internet.
- Ao suspeitar que uma chave foi publicada, revogue-a no provedor e trate sessões existentes. Remover a chave do código não remove cópias anteriores.

## Verificação local

Execute `npm test` e `npm run typecheck --workspaces --if-present`. Consulte `apps/api/src/__tests__/api-boundaries.test.ts` e `security-hardening.test.ts` para os cenários de autorização e privacidade. Verifique também se o cardápio anônimo, o login e os fluxos autorizados continuam funcionando.

Referências técnicas da OWASP sobre [autorização](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), [APIs REST](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html) e [tratamento de erros](https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html).
