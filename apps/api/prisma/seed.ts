import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const password = process.env.SEED_PASSWORD;
  const managerPin = process.env.SEED_MANAGER_PIN;
  if (!password || !managerPin || process.env.NODE_ENV === 'production') {
    throw new Error('Configure SEED_PASSWORD e SEED_MANAGER_PIN apenas no ambiente local de testes.');
  }
  console.log('🌱 Iniciando seed da plataforma SaaS de alimentação...');

  // 1. Feature Flags Globais
  const featureDefs = [
    { key: 'kds_stations', name: 'KDS por Estação', description: 'Monitor de cozinha separado por chapa, fritadeira, bebidas e montagem', isAddon: false, defaultBool: false },
    { key: 'inventory_recipe', name: 'Ficha Técnica & Baixa Automática', description: 'Baixa automática de insumos por venda e adicionais', isAddon: false, defaultBool: false },
    { key: 'cmv_alerts', name: 'CMV em Tempo Real & Alertas', description: 'Cálculo de custo e alertas de margem baixa', isAddon: false, defaultBool: false },
    { key: 'courier_dispatch', name: 'Gestão de Entregadores', description: 'Despacho por bairro e fechamento de diárias/rotas', isAddon: false, defaultBool: false },
    { key: 'tables_qr', name: 'Mapa de Mesas & Comandas QR', description: 'Atendimento de salão com transferência e pré-conta', isAddon: false, defaultBool: false },
    { key: 'thermal_printer', name: 'Impressão Térmica ESC/POS', description: 'Impressão automática de cupom de cozinha e balcão via App Desktop', isAddon: true, addonPriceCents: 4900, defaultBool: false },
    { key: 'whatsapp_crm', name: 'Automação WhatsApp & CRM', description: 'Status de pedido e reativação de clientes inativos', isAddon: true, addonPriceCents: 8900, defaultBool: false },
    { key: 'recurring_pix', name: 'Cobrança Recorrente Pix', description: 'Clubes de assinatura e combos mensais', isAddon: true, addonPriceCents: 4900, defaultBool: false },
  ];

  const flagsByKey: Record<string, { id: string }> = {};
  for (const def of featureDefs) {
    const flag = await prisma.featureFlag.upsert({
      where: { key: def.key },
      update: def,
      create: def,
    });
    flagsByKey[def.key] = flag;
  }

  // 2. Planos SaaS (Essencial, Pro, Enterprise)
  const essencial = await prisma.plan.upsert({
    where: { code: 'ESSENCIAL' },
    update: {},
    create: {
      code: 'ESSENCIAL',
      name: 'Essencial (Delivery & Smash)',
      description: 'Cardápio digital próprio, checkout Pix, gestor de pedidos e 1 PDV.',
      priceMonthlyCents: 12900,
      priceYearlyCents: 129000,
      trialDays: 14,
      maxUsers: 2,
      maxTables: 0,
      maxLocations: 1,
      sortOrder: 1,
    },
  });

  const pro = await prisma.plan.upsert({
    where: { code: 'PRO' },
    update: {},
    create: {
      code: 'PRO',
      name: 'Pro (Operação Completa)',
      description: 'Inclui KDS por estação, ficha técnica, baixa automática de estoque, CMV e motoboys.',
      priceMonthlyCents: 24900,
      priceYearlyCents: 249000,
      trialDays: 14,
      maxUsers: 8,
      maxTables: 10,
      maxLocations: 1,
      sortOrder: 2,
    },
  });

  const enterprise = await prisma.plan.upsert({
    where: { code: 'ENTERPRISE' },
    update: {},
    create: {
      code: 'ENTERPRISE',
      name: 'Enterprise / Rede',
      description: 'Salão completo com mesas QR, multi-filial, RBAC avançado e suporte prioritário.',
      priceMonthlyCents: 49900,
      priceYearlyCents: 499000,
      trialDays: 30,
      maxUsers: 50,
      maxTables: 100,
      maxLocations: 10,
      sortOrder: 3,
    },
  });

  // Vincula features aos planos
  const proFeatures = ['kds_stations', 'inventory_recipe', 'cmv_alerts', 'courier_dispatch'];
  for (const key of proFeatures) {
    await prisma.planFeature.upsert({
      where: { planId_featureId: { planId: pro.id, featureId: flagsByKey[key].id } },
      update: { enabledBool: true },
      create: { planId: pro.id, featureId: flagsByKey[key].id, enabledBool: true },
    });
  }

  for (const key of [...proFeatures, 'tables_qr', 'thermal_printer']) {
    await prisma.planFeature.upsert({
      where: { planId_featureId: { planId: enterprise.id, featureId: flagsByKey[key].id } },
      update: { enabledBool: true },
      create: { planId: enterprise.id, featureId: flagsByKey[key].id, enabledBool: true },
    });
  }

  // 3. Tenant Demo: Smash House Burger
  const tenant = await prisma.tenant.upsert({
    where: { slug: 'smash-house' },
    update: {},
    create: {
      name: 'Smash House Burger',
      slug: 'smash-house',
      document: '12.345.678/0001-90',
      phone: '(11) 99999-8888',
      isOpen: true,
      estimatedMinutesMin: 30,
      estimatedMinutesMax: 45,
      minOrderCents: 2000,
      autoPauseOutOfStock: false,
      maxCashierDiscountPct: 10,
    },
  });

  await prisma.tenantCounter.upsert({
    where: { tenantId: tenant.id },
    update: {},
    create: { tenantId: tenant.id, lastOrderNumber: 100 },
  });

  // Assinatura PRO ativa + Override do add-on de Impressão Térmica para demo
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const existingSub = await prisma.subscription.findFirst({ where: { tenantId: tenant.id } });
  if (!existingSub) {
    await prisma.subscription.create({
      data: {
        tenantId: tenant.id,
        planId: pro.id,
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        currentPeriodStart: now,
        currentPeriodEnd: nextMonth,
      },
    });
  }

  await prisma.tenantFeatureOverride.upsert({
    where: { tenantId_featureId: { tenantId: tenant.id, featureId: flagsByKey['thermal_printer'].id } },
    update: { enabledBool: true, reason: 'ADDON_PURCHASED' },
    create: {
      tenantId: tenant.id,
      featureId: flagsByKey['thermal_printer'].id,
      enabledBool: true,
      reason: 'ADDON_PURCHASED',
    },
  });

  // 4. Usuários de demonstração
  const passwordHash = await bcrypt.hash(password, 10);
  const pinHash = await bcrypt.hash(managerPin, 10);

  const users = [
    { name: 'Carlos Dono', email: 'dono@smashhouse.com', role: 'OWNER' as const, managerPinHash: pinHash },
    { name: 'Marina Gerente', email: 'gerente@smashhouse.com', role: 'MANAGER' as const, managerPinHash: pinHash },
    { name: 'Lucas Caixa', email: 'caixa@smashhouse.com', role: 'CASHIER' as const, managerPinHash: null },
    { name: 'João Chapa', email: 'cozinha@smashhouse.com', role: 'KITCHEN' as const, managerPinHash: null },
    { name: 'Rafael Motoboy', email: 'motoboy@smashhouse.com', role: 'COURIER' as const, managerPinHash: null },
  ];

  for (const u of users) {
    await prisma.user.upsert({
      where: { tenantId_email: { tenantId: tenant.id, email: u.email } },
      update: {},
      create: {
        tenantId: tenant.id,
        name: u.name,
        email: u.email,
        passwordHash,
        managerPinHash: u.managerPinHash,
        role: u.role,
      },
    });
  }

  // 5. Mesas, Zonas de Entrega e Entregadores
  for (const code of ['MESA 01', 'MESA 02', 'MESA 03', 'MESA 04']) {
    await prisma.diningTable.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code } },
      update: {},
      create: { tenantId: tenant.id, code, seats: 4 },
    });
  }

  const zones = [
    { name: 'Centro', feeCents: 600, estimatedMinutes: 30, minOrderCents: 2000 },
    { name: 'Jardins / Zona Sul', feeCents: 900, estimatedMinutes: 40, minOrderCents: 2500 },
    { name: 'Vila Nova / Zona Norte', feeCents: 1100, estimatedMinutes: 45, minOrderCents: 3000 },
  ];
  for (const z of zones) {
    await prisma.deliveryZone.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: z.name } },
      update: {},
      create: { tenantId: tenant.id, ...z },
    });
  }

  const existingCouriers = await prisma.courier.count({ where: { tenantId: tenant.id } });
  if (existingCouriers === 0) {
    await prisma.courier.createMany({
      data: [
        { tenantId: tenant.id, userId: (await prisma.user.findFirstOrThrow({ where: {tenantId: tenant.id, role: 'COURIER', email: 'motoboy@smashhouse.com'} })).id, name: 'Rafael Motoboy', phone: '(11) 98888-1111', vehicle: 'CG 160', dailyFeeCents: 6000, perRouteFeeCents: 600 },
        { tenantId: tenant.id, name: 'Thiago Entrega', phone: '(11) 98888-2222', vehicle: 'Factor 150', dailyFeeCents: 6000, perRouteFeeCents: 600 },
      ],
    });
  }

  // 6. Insumos (Estoque + Custo unitário em centavos)
  const ingredientsData = [
    { name: 'Blend Bovino 100g', unit: 'un', stockQty: 120, minStockQty: 25, unitCostCents: 420 },
    { name: 'Pão Brioche', unit: 'un', stockQty: 100, minStockQty: 20, unitCostCents: 180 },
    { name: 'Queijo Cheddar', unit: 'g', stockQty: 3000, minStockQty: 500, unitCostCents: 6 }, // R$ 0,06/g -> 30g = R$ 1,80
    { name: 'Bacon Fatiado', unit: 'g', stockQty: 2000, minStockQty: 400, unitCostCents: 8 }, // 40g = R$ 3,20
    { name: 'Batata Palito Congelada', unit: 'g', stockQty: 10000, minStockQty: 2000, unitCostCents: 2 }, // 200g = R$ 4,00
    { name: 'Molho Especial da Casa', unit: 'ml', stockQty: 2500, minStockQty: 400, unitCostCents: 2 },
    { name: 'Refrigerante Lata 350ml', unit: 'un', stockQty: 80, minStockQty: 15, unitCostCents: 250 },
    { name: 'Milkshake Base Baunilha', unit: 'ml', stockQty: 4000, minStockQty: 800, unitCostCents: 1 },
  ];

  const ingMap: Record<string, string> = {};
  for (const ing of ingredientsData) {
    const row = await prisma.ingredient.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: ing.name } },
      update: {},
      create: {
        tenantId: tenant.id,
        name: ing.name,
        unit: ing.unit,
        stockQty: ing.stockQty,
        minStockQty: ing.minStockQty,
        unitCostCents: ing.unitCostCents,
      },
    });
    ingMap[ing.name] = row.id;
  }

  // 7. Categorias & Produtos + Modificadores + Ficha Técnica
  const existingCats = await prisma.category.count({ where: { tenantId: tenant.id } });
  if (existingCats === 0) {
    const catSmash = await prisma.category.create({
      data: { tenantId: tenant.id, name: 'Smash Burgers', station: 'CHAPA', sortOrder: 1 },
    });
    const catArtesanal = await prisma.category.create({
      data: { tenantId: tenant.id, name: 'Burgers Artesanais', station: 'CHAPA', sortOrder: 2 },
    });
    const catPorcoes = await prisma.category.create({
      data: { tenantId: tenant.id, name: 'Porções & Batatas', station: 'FRITADEIRA', sortOrder: 3 },
    });
    const catBebidas = await prisma.category.create({
      data: { tenantId: tenant.id, name: 'Bebidas & Shakes', station: 'BEBIDAS', sortOrder: 4 },
    });

    // Grupos de modificadores
    const grpPonto = await prisma.modifierGroup.create({
      data: {
        tenantId: tenant.id,
        name: 'Ponto da Carne',
        type: 'REQUIRED_SINGLE',
        minSelect: 1,
        maxSelect: 1,
        sortOrder: 1,
        options: {
          create: [
            { name: 'Ao Ponto', priceCents: 0, isDefault: true },
            { name: 'Mal Passado', priceCents: 0, isDefault: false },
            { name: 'Bem Passado', priceCents: 0, isDefault: false },
          ],
        },
      },
    });

    const grpExtras = await prisma.modifierGroup.create({
      data: {
        tenantId: tenant.id,
        name: 'Adicionais (até 3)',
        type: 'EXTRA',
        minSelect: 0,
        maxSelect: 3,
        sortOrder: 2,
        options: {
          create: [
            { name: 'Bacon Crocante', priceCents: 600, ingredientId: ingMap['Bacon Fatiado'], ingredientQty: 40 },
            { name: 'Cheddar Extra', priceCents: 450, ingredientId: ingMap['Queijo Cheddar'], ingredientQty: 30 },
            { name: 'Blend Extra 100g', priceCents: 900, ingredientId: ingMap['Blend Bovino 100g'], ingredientQty: 1 },
            { name: 'Molho Especial Extra', priceCents: 300, ingredientId: ingMap['Molho Especial da Casa'], ingredientQty: 30 },
          ],
        },
      },
    });

    const grpRemocoes = await prisma.modifierGroup.create({
      data: {
        tenantId: tenant.id,
        name: 'Remover Ingredientes',
        type: 'REMOVAL',
        minSelect: 0,
        maxSelect: 4,
        sortOrder: 3,
        options: {
          create: [
            { name: 'Sem Cebola', priceCents: 0 },
            { name: 'Sem Picles', priceCents: 0 },
            { name: 'Sem Tomate', priceCents: 0 },
            { name: 'Sem Molho', priceCents: 0 },
          ],
        },
      },
    });

    // Produtos
    const smashDuplo = await prisma.product.create({
      data: {
        tenantId: tenant.id,
        categoryId: catSmash.id,
        name: 'Double Smash Cheddar',
        description: '2x blends smash 100g prensados na chapa, cheddar duplo derretido, cebola caramelizada e molho da casa no pão brioche.',
        priceCents: 3290,
        isFeatured: true,
        recipes: {
          create: [
            { ingredientId: ingMap['Blend Bovino 100g'], quantity: 2 },
            { ingredientId: ingMap['Pão Brioche'], quantity: 1 },
            { ingredientId: ingMap['Queijo Cheddar'], quantity: 50 },
            { ingredientId: ingMap['Molho Especial da Casa'], quantity: 30 },
          ],
        },
        modifierGroups: {
          create: [
            { modifierGroupId: grpPonto.id, sortOrder: 1 },
            { modifierGroupId: grpExtras.id, sortOrder: 2 },
            { modifierGroupId: grpRemocoes.id, sortOrder: 3 },
          ],
        },
      },
    });

    await prisma.product.create({
      data: {
        tenantId: tenant.id,
        categoryId: catSmash.id,
        name: 'Classic Smash Salada',
        description: 'Blend smash 100g, queijo cheddar, alface americana, tomate, picles e molho especial no pão brioche.',
        priceCents: 2490,
        isFeatured: true,
        recipes: {
          create: [
            { ingredientId: ingMap['Blend Bovino 100g'], quantity: 1 },
            { ingredientId: ingMap['Pão Brioche'], quantity: 1 },
            { ingredientId: ingMap['Queijo Cheddar'], quantity: 30 },
            { ingredientId: ingMap['Molho Especial da Casa'], quantity: 25 },
          ],
        },
        modifierGroups: {
          create: [
            { modifierGroupId: grpPonto.id, sortOrder: 1 },
            { modifierGroupId: grpExtras.id, sortOrder: 2 },
            { modifierGroupId: grpRemocoes.id, sortOrder: 3 },
          ],
        },
      },
    });

    await prisma.product.create({
      data: {
        tenantId: tenant.id,
        categoryId: catArtesanal.id,
        name: 'Bacon Monster Artesanal',
        description: '2x blends 100g, 60g de bacon crocante, cheddar cremoso e maionese defumada no brioche tostado na manteiga.',
        priceCents: 3890,
        isFeatured: true,
        recipes: {
          create: [
            { ingredientId: ingMap['Blend Bovino 100g'], quantity: 2 },
            { ingredientId: ingMap['Pão Brioche'], quantity: 1 },
            { ingredientId: ingMap['Queijo Cheddar'], quantity: 40 },
            { ingredientId: ingMap['Bacon Fatiado'], quantity: 60 },
            { ingredientId: ingMap['Molho Especial da Casa'], quantity: 35 },
          ],
        },
        modifierGroups: {
          create: [
            { modifierGroupId: grpPonto.id, sortOrder: 1 },
            { modifierGroupId: grpExtras.id, sortOrder: 2 },
            { modifierGroupId: grpRemocoes.id, sortOrder: 3 },
          ],
        },
      },
    });

    await prisma.product.create({
      data: {
        tenantId: tenant.id,
        categoryId: catPorcoes.id,
        name: 'Batata Frita Média',
        description: '200g de batata palito super crocante temperada com páprica e sal.',
        priceCents: 1490,
        isUpsell: true,
        recipes: {
          create: [{ ingredientId: ingMap['Batata Palito Congelada'], quantity: 200 }],
        },
      },
    });

    await prisma.product.create({
      data: {
        tenantId: tenant.id,
        categoryId: catPorcoes.id,
        name: 'Batata Cheddar & Bacon',
        description: '300g de batata frita coberta com cheddar cremoso e cubos de bacon crocante.',
        priceCents: 2690,
        isFeatured: true,
        recipes: {
          create: [
            { ingredientId: ingMap['Batata Palito Congelada'], quantity: 300 },
            { ingredientId: ingMap['Queijo Cheddar'], quantity: 60 },
            { ingredientId: ingMap['Bacon Fatiado'], quantity: 50 },
          ],
        },
      },
    });

    await prisma.product.create({
      data: {
        tenantId: tenant.id,
        categoryId: catBebidas.id,
        name: 'Refrigerante Lata 350ml',
        description: 'Coca-Cola, Guaraná Antarctica ou Sprite bem gelada.',
        priceCents: 750,
        isUpsell: true,
        recipes: {
          create: [{ ingredientId: ingMap['Refrigerante Lata 350ml'], quantity: 1 }],
        },
      },
    });

    await prisma.product.create({
      data: {
        tenantId: tenant.id,
        categoryId: catBebidas.id,
        name: 'Milkshake Ovomaltine 400ml',
        description: 'Sorvete de baunilha batido com Ovomaltine crocante e calda de chocolate.',
        priceCents: 1990,
        isUpsell: true,
        recipes: {
          create: [{ ingredientId: ingMap['Milkshake Base Baunilha'], quantity: 350 }],
        },
      },
    });

    console.log(`✅ Produtos criados (ex.: ${smashDuplo.name})`);
  }

  // 8. Cupons de Desconto Demo, Despesas Fixas/Variáveis (DRE) e Carteira CRM
  await prisma.coupon.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: 'BEMVINDO10' } },
    update: {},
    create: {
      tenantId: tenant.id,
      code: 'BEMVINDO10',
      type: 'PERCENT',
      value: 10,
      minOrderCents: 2500,
      firstOrderOnly: false,
      isActive: true,
    },
  });

  await prisma.coupon.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: 'FRETEGRATIS' } },
    update: {},
    create: {
      tenantId: tenant.id,
      code: 'FRETEGRATIS',
      type: 'FREE_DELIVERY',
      value: 0,
      minOrderCents: 4000,
      isActive: true,
    },
  });

  const existingExpenses = await prisma.expense.count({ where: { tenantId: tenant.id } });
  if (existingExpenses === 0) {
    const due = new Date();
    await prisma.expense.createMany({
      data: [
        { tenantId: tenant.id, category: 'Aluguel', description: 'Aluguel ponto comercial', type: 'FIXED', amountCents: 350000, dueDate: due, isPaid: true, paidAt: due },
        { tenantId: tenant.id, category: 'Folha', description: 'Equipe chapa + caixa', type: 'FIXED', amountCents: 620000, dueDate: due, isPaid: true, paidAt: due },
        { tenantId: tenant.id, category: 'Energia & Gás', description: 'Conta de luz e gás GLP', type: 'FIXED', amountCents: 115000, dueDate: due, isPaid: false },
        { tenantId: tenant.id, category: 'Embalagens', description: 'Caixas kraft, sacolas e lacres', type: 'VARIABLE', amountCents: 68000, dueDate: due, isPaid: true, paidAt: due },
        { tenantId: tenant.id, category: 'Marketing', description: 'Tráfego local Instagram/WhatsApp', type: 'VARIABLE', amountCents: 45000, dueDate: due, isPaid: true, paidAt: due },
      ],
    });
  }

  // Categoria Pizza (Meio a Meio) + Bordas Recheadas para demonstração completa
  let catPizza = await prisma.category.findFirst({
    where: { tenantId: tenant.id, name: 'Pizzas Artesanais (Meio a Meio)' },
  });
  if (!catPizza) {
    catPizza = await prisma.category.create({
      data: { tenantId: tenant.id, name: 'Pizzas Artesanais (Meio a Meio)', station: 'CHAPA', sortOrder: 5 },
    });
  }

  let grpBorda = await prisma.modifierGroup.findFirst({
    where: { tenantId: tenant.id, name: 'Borda Recheada' },
  });
  if (!grpBorda) {
    grpBorda = await prisma.modifierGroup.create({
      data: {
        tenantId: tenant.id,
        name: 'Borda Recheada',
        type: 'REQUIRED_SINGLE',
        minSelect: 1,
        maxSelect: 1,
        sortOrder: 1,
        options: {
          create: [
            { name: 'Borda Tradicional (Sem Recheio)', priceCents: 0, isDefault: true },
            { name: 'Borda Recheada de Catupiry', priceCents: 800, isDefault: false },
            { name: 'Borda Recheada de Cheddar Cremoso', priceCents: 800, isDefault: false },
            { name: 'Borda Recheada de Cream Cheese', priceCents: 900, isDefault: false },
            { name: 'Borda Recheada de Chocolate', priceCents: 1000, isDefault: false },
          ],
        },
      },
    });
  }

  const pizzaFlavors = [
    {
      name: 'Pizza Calabresa Defumada',
      description: 'Molho pelati, mussarela, calabresa artesanal fatiada e cebola roxa.',
      priceCents: 5490,
    },
    {
      name: 'Pizza Margherita Especial',
      description: 'Mussarela de búfala, tomate cereja, manjericão fresco e azeite extravirgem.',
      priceCents: 5890,
    },
    {
      name: 'Pizza Frango com Catupiry',
      description: 'Peito de frango desfiado temperado, milho e catupiry original gratinado.',
      priceCents: 5990,
    },
    {
      name: 'Pizza Quatro Queijos',
      description: 'Mussarela, provolone, parmesão ralado e gorgonzola cremoso.',
      priceCents: 6290,
    },
    {
      name: 'Pizza Portuguesa da Casa',
      description: 'Presunto, mussarela, ovos, cebola, azeitona preta e orégano.',
      priceCents: 6190,
    },
  ];

  for (const pf of pizzaFlavors) {
    let prod = await prisma.product.findFirst({
      where: { tenantId: tenant.id, name: pf.name },
    });
    if (!prod) {
      prod = await prisma.product.create({
        data: {
          tenantId: tenant.id,
          categoryId: catPizza.id,
          name: pf.name,
          description: pf.description,
          priceCents: pf.priceCents,
          allowHalfAndHalf: true,
        },
      });
    }
    await prisma.productModifierGroup.upsert({
      where: { productId_modifierGroupId: { productId: prod.id, modifierGroupId: grpBorda.id } },
      update: {},
      create: { productId: prod.id, modifierGroupId: grpBorda.id, sortOrder: 1 },
    });
  }

  console.log('✅ Seed concluído. Use a senha configurada em apps/api/.env.');
}

main()
  .catch((err) => {
    console.error('❌ Erro no seed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
