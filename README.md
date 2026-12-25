<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./.github/assets/banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./.github/assets/banner-light.svg" />
  <img alt="Food SaaS — Plataforma Omnichannel para Restaurantes" src="./.github/assets/banner-dark.svg" width="100%" />
</picture>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-Monorepo-FF9954?style=flat-square&logo=typescript&logoColor=171815&labelColor=242521" alt="Monorepo TypeScript" />
  <img src="https://img.shields.io/badge/Web-Next.js%2015-F8F6EE?style=flat-square&logo=nextdotjs&logoColor=171815&labelColor=242521" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/API-Fastify%205-F8F6EE?style=flat-square&logo=fastify&logoColor=171815&labelColor=242521" alt="Fastify 5" />
  <img src="https://img.shields.io/badge/PDV-Electron%2035-FF9954?style=flat-square&logo=electron&logoColor=171815&labelColor=242521" alt="Electron 35" />
  <img src="https://img.shields.io/badge/Dados-Prisma%20%2B%20PostgreSQL-F8F6EE?style=flat-square&logo=postgresql&logoColor=171815&labelColor=242521" alt="Prisma e PostgreSQL" />
  <img src="https://img.shields.io/badge/Testes-Vitest-FF9954?style=flat-square&logo=vitest&logoColor=171815&labelColor=242521" alt="Vitest" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/Licen%C3%A7a-Estudo%20e%20Teste%20Local-8C8C82?style=flat-square&labelColor=242521" alt="Licença Restrita" /></a>
</p>

<p align="center">
  <a href="#m%C3%B3dulos-do-sistema">Módulos</a> ·
  <a href="#arquitetura-do-monorepo">Arquitetura</a> ·
  <a href="#seguran%C3%A7a-e-engenharia">Segurança</a> ·
  <a href="#instala%C3%A7%C3%A3o-para-testes-locais">Instalação Local</a> ·
  <a href="./GUIA-MOBILE.md">Guia de Uso</a> ·
  <a href="./SECURITY.md">Política de Segurança</a> ·
  <a href="./LICENSE">Licença</a>
</p>

> [!IMPORTANT]
> **© 2026 joker0722 · Licença restrita.** Apenas estudo e testes locais sem finalidade comercial. Uso comercial e redistribuição exigem autorização prévia por escrito. É proibido usar o projeto para treinamento de Claude e de modelos da Anthropic. Consulte a [licença completa](./LICENSE), inclusive as condições aplicáveis aos forks no GitHub.

---

**Food SaaS** é uma plataforma omnichannel para operação completa de restaurantes — conectando o **cardápio digital na mesa por QR Code**, a **fila da cozinha (KDS) em tempo real**, **entregas com rastreamento GPS**, **PDV desktop offline (Electron)** com impressão térmica e **gestão financeira (DRE, estoque e margem por item)** com permissões isoladas por perfil.

---

## Módulos do Sistema

| Área | Recursos Principais |
| :--- | :--- |
| **Cardápio Digital** | Pedidos na mesa via QR sem cadastro obrigatório, montagem de pizza meio a meio, favoritos e cashback para clientes recorrentes. |
| **Atendimento & Cozinha (KDS)** | Comandas digitais, fila de preparo por estação na cozinha, atualizações em tempo real via **SSE**, entregas com GPS e acompanhamento ao vivo do pedido. |
| **PDV Desktop (Caixa)** | Aplicativo instalável em **Electron + Vite** com pagamento dividido, operação com fila offline, caixa cego e impressão térmica **ESC/POS**. |
| **Gestão & Financeiro** | Controle de acesso por função (dono, gerente, caixa, cozinha), gestão de estoque, margem por item, **DRE**, registro de compras e trilha de auditoria. |

---

## Arquitetura do Monorepo

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./.github/assets/architecture-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./.github/assets/architecture-light.svg" />
  <img alt="Arquitetura do Monorepo Food SaaS" src="./.github/assets/architecture-dark.svg" width="100%" />
</picture>

| Workspace | Tecnologia & Responsabilidade |
| :--- | :--- |
| [`apps/web`](./apps/web) | **Next.js 15 + React 19 + Tailwind CSS** — Cardápio digital mobile-first para clientes e painéis operacionais da equipe. |
| [`apps/api`](./apps/api) | **Fastify 5 + Prisma + PostgreSQL** — API REST, regras de domínio, SSE em tempo real, segurança e backups criptografados. |
| [`apps/desktop`](./apps/desktop) | **Electron 35 + Vite + React 19** — PDV desktop offline-first, KDS por estação e impressão térmica ESC/POS. |
| [`packages/shared`](./packages/shared) | **TypeScript** — Contratos, tipos e regras de negócio compartilhados entre web, API e desktop. |
| [`docs`](./docs) | Apresentação estática do produto com cenários ilustrativos fictícios. |

---

## Segurança e Engenharia

Os controles de segurança detalhados em [SECURITY.md](./SECURITY.md) incluem:

- **Default-deny em `/api/`:** rotas de negócio exigem autenticação por padrão, com exceções explícitas por método e caminho.
- **Sessões, 2FA e RBAC:** JWT com emissor/audiência verificados por perfil, rotação de *refresh token*, revogação por aparelho, revalidação periódica de conexões SSE, senhas/PIN com `bcrypt` e segundo fator **TOTP (2FA)** opcional para dono e gerente.
- **Isolamento multi-loja e privacidade:** filtragem rigorosa por loja e proprietário no servidor (inclusive em escritas); visão da cozinha omite contato, localização, token de rastreio e dados de pagamento.
- **Validação & resiliência:** validação com `Zod`, consultas parametrizadas com Prisma, rate limit com bloqueio progressivo, recusa de uploads multipart (limite de corpo 256 KiB) e **backups diários criptografados com `AES-256-GCM`** com verificação de integridade.

---

## Instalação para Testes Locais

**Pré-requisitos:** Node.js 22 LTS, npm e Docker com Compose. Execute na raiz de uma cópia nova com banco vazio dedicado ao teste (o gerador `setup:local` se recusa a sobrescrever arquivos `.env` existentes).

```bash
# 1. Instalar dependências e gerar configuração local
npm ci
npm run setup:local

# 2. Subir PostgreSQL via Docker Compose
docker compose up -d --wait

# 3. Compilar pacote compartilhado e preparar banco de dados
npm run build --workspace=@food-saas/shared
npm run db:generate
npm run db:push
npm run db:seed
```

Inicie cada serviço em um terminal dedicado:

```bash
npm run dev:api
npm run dev:web
npm run dev:desktop
```

### Rotas e Contas de Teste

- **Cardápio local:** [`http://localhost:3000/smash-house`](http://localhost:3000/smash-house) · **Pedidos na mesa:** [`http://localhost:3000/smash-house/mesa`](http://localhost:3000/smash-house/mesa)
- **Login da equipe:** [`http://localhost:3000/login`](http://localhost:3000/login) — use `dono@smashhouse.com`, `caixa@smashhouse.com` ou `cozinha@smashhouse.com` (consulte `SEED_PASSWORD` e `SEED_MANAGER_PIN` gerados em `apps/api/.env`).
- **PDV local:** [`http://localhost:5173`](http://localhost:5173) (Pix inicia em modo simulado; Google e WhatsApp dependem de configuração própria).

### Testes e Build

```bash
# Suíte de testes de API, autorização e hardening (Vitest)
npm test

# Verificação de tipos em todos os workspaces
npm run typecheck --workspaces --if-present

# Build completo de todos os aplicativos
npm run build
```

---

## Direitos e Materiais de Terceiros

O código original segue a [licença de estudo e teste local](./LICENSE). Para licenciamento comercial ou outras finalidades, [contate joker0722](https://github.com/joker0722). Dependências, marcas e [fotografias ilustrativas](./FOTOS.md) mantêm os direitos e licenças dos respectivos titulares.
