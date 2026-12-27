<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./.github/assets/banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./.github/assets/banner-light.svg" />
  <img alt="MesaFlow by WOW Systems — Plataforma Omnichannel para Restaurantes" src="./.github/assets/banner-dark.svg" width="100%" />
</picture>

<p align="center">
  <img src="https://img.shields.io/badge/WOW%20Systems-MesaFlow-EA5E28?style=flat-square&logoColor=F8F4EE&labelColor=191614" alt="MesaFlow by WOW Systems" />
  <img src="https://img.shields.io/badge/TypeScript-Monorepo-F2A365?style=flat-square&logo=typescript&logoColor=0E0C0B&labelColor=191614" alt="Monorepo TypeScript" />
  <img src="https://img.shields.io/badge/Web-Next.js%2015-F8F4EE?style=flat-square&logo=nextdotjs&logoColor=0E0C0B&labelColor=191614" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/API-Fastify%205-F8F4EE?style=flat-square&logo=fastify&logoColor=0E0C0B&labelColor=191614" alt="Fastify 5" />
  <img src="https://img.shields.io/badge/PDV-Electron%2035-EA5E28?style=flat-square&logo=electron&logoColor=F8F4EE&labelColor=191614" alt="Electron 35" />
  <img src="https://img.shields.io/badge/Dados-Prisma%20%2B%20PostgreSQL-F8F4EE?style=flat-square&logo=postgresql&logoColor=0E0C0B&labelColor=191614" alt="Prisma e PostgreSQL" />
  <img src="https://img.shields.io/badge/Testes-55%20Vitest-1FB87A?style=flat-square&logo=vitest&logoColor=0E0C0B&labelColor=191614" alt="55 testes Vitest" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/Licen%C3%A7a-Estudo%20e%20Teste%20Local-ADA39A?style=flat-square&labelColor=191614" alt="Licença Restrita" /></a>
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
> **© 2026 joker0722 · WOW Systems · Licença restrita.** Apenas estudo e testes locais sem finalidade comercial. Uso comercial e redistribuição exigem autorização prévia por escrito. É proibido usar o projeto para treinamento de Claude e de modelos da Anthropic. Consulte a [licença completa](./LICENSE), inclusive as condições aplicáveis aos forks no GitHub.

---

**MesaFlow** *(desenvolvido pela **WOW Systems**)* é uma plataforma omnichannel de alta agilidade para operação completa de restaurantes — conectando o **cardápio digital próprio (delivery e retirada)**, **autoatendimento na mesa por QR Code sem login**, **fila da cozinha (KDS) em tempo real**, **app do garçom**, **entregas com rastreamento GPS**, **PDV desktop offline-first (Electron)** com impressão térmica ESC/POS e **gestão financeira completa (DRE, estoque, CMV em cascata, Caixa Cego e Auditoria)** com fluxos otimizados para o mínimo de cliques.

---

## Módulos do Sistema

| Área | Recursos Principais |
| :--- | :--- |
| **Cardápio Digital** | Delivery próprio sem taxas de marketplace, ETA em tempo real, busca rápida, adição em 1 clique direto no card, montador de pizza inteira ou meio a meio com bordas recheadas, Pix e cashback. |
| **Salão QR & Garçom** | QR Code único do salão ou por mesa sem cadastro obrigatório, app do garçom com filtro por categoria em 1 toque, notinha de conferência, divisão por pessoas, atalhos de troco e recebimento em 1 clique. |
| **Cozinha (KDS) & Entregas GPS** | Fila de preparo em tempo real via **SSE** separada por estação (chapa, fritadeira, bebidas), conclusão por estação ou pedido inteiro em 1 clique, app do entregador com Waze/Google Maps e rastreio ao vivo no mapa. |
| **PDV Desktop (Caixa)** | Aplicativo instalável em **Electron 35 + Vite** com atalhos `F2`/`F4`, pagamento em 1 clique ou dividido, fila offline, caixa cego e impressão térmica **ESC/POS 80mm**. |
| **Gestão & Financeiro** | Painel unificado com todas as 10 abas visíveis, abrir/fechar loja em 1 clique, calculadora de margem e ficha técnica, recálculo de CMV em cascata, **DRE**, Curva ABC, lista de compras automática, CRM/cupons e trilha de auditoria. |

---

## Arquitetura do Monorepo

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./.github/assets/architecture-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./.github/assets/architecture-light.svg" />
  <img alt="Arquitetura do Monorepo MesaFlow by WOW Systems" src="./.github/assets/architecture-dark.svg" width="100%" />
</picture>

| Workspace | Tecnologia & Responsabilidade |
| :--- | :--- |
| [`apps/web`](./apps/web) | **Next.js 15 + React 19 + Tailwind CSS** — Cardápio digital, salão QR, app do garçom, cozinha KDS web, entregador GPS e painel administrativo completo. |
| [`apps/api`](./apps/api) | **Fastify 5 + Prisma + PostgreSQL** — API REST multi-tenant, regras de domínio, SSE em tempo real, memoização de QR Code, segurança e backups criptografados. |
| [`apps/desktop`](./apps/desktop) | **Electron 35 + Vite + React 19** — PDV desktop offline-first, KDS por estação com alerta sonoro, fechamento de mesas e impressão térmica ESC/POS 80mm. |
| [`packages/shared`](./packages/shared) | **TypeScript** — Contratos, tipos, permissões RBAC e regras de negócio compartilhados entre web, API e desktop. |
| [`docs`](./docs) | Apresentação estática do MesaFlow (by WOW Systems) com cenários ilustrativos fictícios. |

---

## Segurança e Engenharia

Os controles de segurança detalhados em [SECURITY.md](./SECURITY.md) incluem:

- **Default-deny em `/api/`:** rotas de negócio exigem autenticação por padrão, com exceções explícitas por método e caminho.
- **Sessões, 2FA e RBAC:** JWT com emissor/audiência verificados por perfil, rotação de *refresh token*, revogação imediata por aparelho/funcionário, revalidação periódica de conexões SSE, senhas/PIN com `bcrypt` e segundo fator **TOTP (2FA)** opcional para dono e gerente.
- **Isolamento multi-loja e privacidade:** filtragem rigorosa por loja e proprietário no servidor (inclusive em escritas); visão da cozinha omite contato, localização, token de rastreio e dados de pagamento.
- **Validação & resiliência:** validação com `Zod`, consultas parametrizadas com Prisma, rate limit com bloqueio progressivo, recusa de uploads multipart (limite de corpo 256 KiB) e **backups diários criptografados com `AES-256-GCM`** com verificação de integridade.

---

## Instalação para Testes Locais

**Pré-requisitos:** Node.js 22 LTS, npm e Docker com Compose (ou Prisma Dev Postgres local). Execute na raiz de uma cópia nova com banco vazio dedicado ao teste (o gerador `setup:local` se recusa a sobrescrever arquivos `.env` existentes).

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
- **Login da equipe:** [`http://localhost:3000/login`](http://localhost:3000/login) — use `dono@smashhouse.com`, `gerente@smashhouse.com`, `caixa@smashhouse.com`, `cozinha@smashhouse.com` ou `motoboy@smashhouse.com` (consulte `SEED_PASSWORD` e `SEED_MANAGER_PIN` gerados em `apps/api/.env`).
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

Desenvolvido por **WOW Systems** (`@joker0722`). O código original segue a [licença de estudo e teste local](./LICENSE). Para licenciamento comercial ou outras finalidades, [contate joker0722](https://github.com/joker0722). Dependências, marcas e [fotografias ilustrativas](./FOTOS.md) mantêm os direitos e licenças dos respectivos titulares.
