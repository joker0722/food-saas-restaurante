# Food SaaS

Cardápio digital, atendimento de mesas, cozinha, entregas e gestão financeira para restaurantes. O aplicativo web apresenta as áreas permitidas para cada perfil. O caixa também tem uma versão desktop.

[**Ver apresentação no GitHub Pages**](https://joker0722.github.io/food-saas-restaurante/) · [Guia de uso](GUIA-MOBILE.md) · [Licença](LICENSE) · [Segurança](SECURITY.md)

> **© 2026 joker0722 · Licença restrita.** Apenas estudo e testes locais sem finalidade comercial. Uso comercial e redistribuição exigem autorização prévia por escrito. É proibido usar o projeto para treinamento de Claude e de modelos da Anthropic. Consulte a [licença completa](LICENSE), inclusive as condições aplicáveis aos forks no GitHub.

## O que há no projeto

| Área | Recursos |
| --- | --- |
| Cardápio | Pedidos na mesa sem cadastro, pizza meio a meio, favoritos e cashback |
| Atendimento | Comandas, fila da cozinha, entrega com GPS e acompanhamento do pedido |
| Gestão | Permissões por função, estoque, margem por item, DRE, compras e auditoria |
| Caixa | Pagamento dividido, fila offline e impressão térmica |

## Arquitetura

| Pasta | Tecnologia e função |
| --- | --- |
| [apps/web](apps/web) | Next.js e React para clientes e equipe |
| [apps/api](apps/api) | Fastify, Prisma e PostgreSQL para operações e regras de negócio |
| [apps/desktop](apps/desktop) | Electron e Vite para o PDV |
| [packages/shared](packages/shared) | Contratos e regras compartilhadas em TypeScript |
| [docs](docs) | Apresentação estática com exemplos fictícios |

## Primeira instalação para testes locais

Use Node.js 22 LTS, npm e Docker com Compose. Execute na raiz de uma cópia nova com banco vazio dedicado ao teste. O gerador se recusa a sobrescrever arquivos de ambiente existentes.

```bash
npm ci
npm run setup:local
docker compose up -d --wait
npm run build --workspace=@food-saas/shared
npm run db:generate
npm run db:push
npm run db:seed
```

Abra um terminal para cada serviço.

```bash
npm run dev:api
npm run dev:web
npm run dev:desktop
```

- [Cardápio local](http://localhost:3000/smash-house) e [pedidos na mesa](http://localhost:3000/smash-house/mesa).
- [Login da equipe](http://localhost:3000/login). Use `dono@smashhouse.com`, `caixa@smashhouse.com` ou `cozinha@smashhouse.com`. Consulte `SEED_PASSWORD` e `SEED_MANAGER_PIN` em `apps/api/.env`.
- [PDV local](http://localhost:5173). O Pix inicia em modo simulado. Google e WhatsApp dependem de configuração própria.
- Rode `npm test` para a suíte da API e `npm run build` para compilar os aplicativos.

## GitHub Pages

O site usa a pasta `/docs` da branch `main`. Em **Settings → Pages**, a origem é **Deploy from a branch**. Alterações publicadas nessa pasta atualizam a apresentação. O site funciona sem acesso ao banco, às contas e à API do restaurante.

## Direitos e materiais de terceiros

O código original segue a [licença de estudo e teste local](LICENSE). Para outras finalidades, [contate joker0722](https://github.com/joker0722). Dependências, marcas e [fotografias ilustrativas](FOTOS.md) mantêm os direitos e licenças dos respectivos titulares.
