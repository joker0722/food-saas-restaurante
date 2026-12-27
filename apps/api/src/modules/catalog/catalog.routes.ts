import { env } from '../../config/env.js';
import { requirePermission, tenantPermissions } from '../../common/middleware/permissions.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  calculateCmvPercent,
  calculateMarginPercent,
  mergeRolePermissions,
  type KdsStation,
  type PublicMenuDTO,
} from '@food-saas/shared';
import { prisma } from '../../config/prisma.js';
import { requireAuth } from '../../common/middleware/auth.middleware.js';
import { resolvePublicTenant } from '../../common/middleware/tenant-public.middleware.js';
import { requireActiveSubscriptionWrite } from '../../common/middleware/feature-gate.middleware.js';
import { computeRecipeCmvCents } from '../inventory/inventory.service.js';
import { computeStoreDynamicEta } from '../orders/eta.service.js';
import { isSafePublicImageUrl } from '../../common/security/guards.js';
import { Errors } from '../../common/errors/app-error.js';

const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  station: z.enum(['CHAPA', 'FRITADEIRA', 'BEBIDAS', 'MONTAGEM']).default('CHAPA'),
  sortOrder: z.number().int().default(0),
});

const createProductSchema = z.object({
  categoryId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  description: z.string().max(1500).optional(),
  imageUrl: z
    .string()
    .max(500)
    .refine((val) => val === '' || isSafePublicImageUrl(val), {
      message: 'URL de imagem deve usar HTTPS público válido',
    })
    .optional(),
  priceCents: z.number().int().positive(),
  isAvailable: z.boolean().default(true),
  isFeatured: z.boolean().default(false),
  isUpsell: z.boolean().default(false),
  isCombo: z.boolean().default(false),
  allowHalfAndHalf: z.boolean().default(false),
});

const createDeliveryZoneSchema = z.object({
  name: z.string().min(2).max(80),
  feeCents: z.number().int().nonnegative(),
  estimatedMinutes: z.number().int().min(10).max(180).default(40),
  minOrderCents: z.number().int().nonnegative().default(0),
});

const updateProductSchema = createProductSchema.partial();

const createCourierSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().optional(),
  vehicle: z.string().optional(),
  dailyFeeCents: z.number().int().nonnegative().default(0),
  perRouteFeeCents: z.number().int().nonnegative().default(500),
});

export async function catalogRoutes(app: FastifyInstance) {
  // Cardápio Público (sem login) resolvido via :slug
  app.get(
    '/api/v1/public/:slug/menu',
    { preHandler: [resolvePublicTenant] },
    async (request): Promise<PublicMenuDTO> => {
      const tenantId = request.publicTenantId!;

      const [tenant, categories, deliveryZones] = await Promise.all([
        prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
        prisma.category.findMany({
          where: { tenantId, isActive: true },
          orderBy: { sortOrder: 'asc' },
          include: {
            products: {
              where: { isAvailable: true },
              orderBy: { name: 'asc' },
              include: {
                modifierGroups: {
                  orderBy: { sortOrder: 'asc' },
                  include: {
                    modifierGroup: {
                      include: {
                        options: { where: { isAvailable: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
        prisma.deliveryZone.findMany({
          where: { tenantId, isActive: true },
          orderBy: { feeCents: 'asc' },
        }),
      ]);

      const liveEtaPromise = computeStoreDynamicEta(
        tenant.id,
        tenant.estimatedMinutesMin,
        tenant.estimatedMinutesMax
      );

      const mapProduct = (p: (typeof categories)[number]['products'][number], station: KdsStation, categoryName: string) => ({
        id: p.id,
        categoryId: p.categoryId,
        categoryName,
        station,
        name: p.name,
        description: p.description,
        imageUrl: p.imageUrl,
        priceCents: p.priceCents,
        isAvailable: p.isAvailable,
        isFeatured: p.isFeatured,
        isUpsell: p.isUpsell,
        isCombo: p.isCombo,
        allowHalfAndHalf: p.allowHalfAndHalf,
        modifierGroups: p.modifierGroups.map((pmg) => ({
          id: pmg.modifierGroup.id,
          name: pmg.modifierGroup.name,
          type: pmg.modifierGroup.type,
          minSelect: pmg.modifierGroup.minSelect,
          maxSelect: pmg.modifierGroup.maxSelect,
          options: pmg.modifierGroup.options.map((o) => ({
            id: o.id,
            name: o.name,
            priceCents: o.priceCents,
            isDefault: o.isDefault,
            isAvailable: o.isAvailable,
          })),
        })),
      });

      const mappedCategories = categories.map((c) => ({
        id: c.id,
        name: c.name,
        station: c.station as KdsStation,
        sortOrder: c.sortOrder,
        isActive: c.isActive,
        products: c.products.map((p) => mapProduct(p, c.station as KdsStation, c.name)),
      }));

      const upsellProducts = mappedCategories
        .flatMap((c) => c.products)
        .filter((p) => p.isUpsell)
        .slice(0, 4);

      const liveEta = await liveEtaPromise;
      const baseMid = Math.max(20, Math.round((tenant.estimatedMinutesMin + tenant.estimatedMinutesMax) / 2));
      const dynamicDeltaMin = Math.max(0, liveEta.estimatedMinutesMin - baseMid);
      const permMatrix = mergeRolePermissions(tenant.rolePermissionsJson);

      return {
        tenant: {
          id: tenant.id,
          name: tenant.name,
          slug: tenant.slug,
          phone: tenant.phone,
          isOpen: tenant.isOpen,
          estimatedMinutesMin: liveEta.estimatedMinutesMin,
          estimatedMinutesMax: liveEta.estimatedMinutesMax,
          minOrderCents: tenant.minOrderCents,
          freeDeliveryMinCents: tenant.freeDeliveryMinCents,
          cashbackPercent: tenant.cashbackPercent,
          liveEta,
          googleClientId: permMatrix.CUSTOMER.customer_google_login ? env.GOOGLE_CLIENT_ID : '',
          customerPermissions: {
            customer_delivery: permMatrix.CUSTOMER.customer_delivery,
            customer_table_qr: permMatrix.CUSTOMER.customer_table_qr,
            customer_google_login: permMatrix.CUSTOMER.customer_google_login,
            customer_track_gps: permMatrix.CUSTOMER.customer_track_gps,
          },
        },
        categories: mappedCategories,
        upsellProducts,
        deliveryZones: deliveryZones.map((z) => ({
          id: z.id,
          name: z.name,
          feeCents: z.feeCents,
          estimatedMinutes: z.estimatedMinutes + dynamicDeltaMin + liveEta.trafficBufferMin,
          minOrderCents: z.minOrderCents,
        })),
      };
    }
  );

  // Catálogo interno autenticado (PDV + Admin, incluindo CMV calculado)
  app.get('/api/v1/catalog', { preHandler: [requireAuth, requirePermission('manage_catalog', 'view_margins', 'manage_tables_waiter', 'manage_cash_register', 'manage_inventory')] }, async (request) => {
    const tenantId = request.auth!.tenantId;

    const role = request.auth!.role;
    const grants = role === 'OWNER' ? null : (await tenantPermissions(tenantId))[role];
    const costs = !grants || grants.view_margins || grants.manage_inventory;
    const counter = !grants || grants.manage_cash_register;
    const [categories, deliveryZones, couriers, tables] = await Promise.all([
      prisma.category.findMany({
        where: { tenantId },
        orderBy: { sortOrder: 'asc' },
        include: {
          products: {
            orderBy: { name: 'asc' },
            include: {
              recipes: { include: { ingredient: true } },
              modifierGroups: {
                orderBy: { sortOrder: 'asc' },
                include: {
                  modifierGroup: {
                    include: { options: true },
                  },
                },
              },
            },
          },
        },
      }),
      prisma.deliveryZone.findMany({ where: { tenantId }, orderBy: { feeCents: 'asc' } }),
      prisma.courier.findMany({ where: { tenantId, isActive: true }, orderBy: { name: 'asc' } }),
      prisma.diningTable.findMany({ where: { tenantId, isActive: true }, orderBy: { code: 'asc' } }),
    ]);

    return {
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        station: c.station as KdsStation,
        sortOrder: c.sortOrder,
        isActive: c.isActive,
        products: c.products.map((p) => {
          const cmvCents = computeRecipeCmvCents(p.recipes);
          return {
            id: p.id,
            categoryId: p.categoryId,
            categoryName: c.name,
            station: c.station as KdsStation,
            name: p.name,
            description: p.description,
            imageUrl: p.imageUrl,
            priceCents: p.priceCents,
            isAvailable: p.isAvailable,
            isFeatured: p.isFeatured,
            isUpsell: p.isUpsell,
            ...(costs && {
            cmvCents,
            cmvPercent: calculateCmvPercent(p.priceCents, cmvCents),
            grossProfitCents: p.priceCents - cmvCents,
            marginPercent: calculateMarginPercent(p.priceCents, cmvCents),
            markup: cmvCents > 0 ? Number((p.priceCents / cmvCents).toFixed(2)) : 0,
            recipes: p.recipes.map((r) => ({
              ingredientId: r.ingredientId,
              ingredientName: r.ingredient.name,
              unit: r.ingredient.unit,
              quantity: Number(r.quantity),
              unitCostCents: r.ingredient.unitCostCents,
              subtotalCents: Math.round(Number(r.quantity) * r.ingredient.unitCostCents),
            })),
            }),
            modifierGroups: p.modifierGroups.map((pmg) => ({
              id: pmg.modifierGroup.id,
              name: pmg.modifierGroup.name,
              type: pmg.modifierGroup.type,
              minSelect: pmg.modifierGroup.minSelect,
              maxSelect: pmg.modifierGroup.maxSelect,
              options: pmg.modifierGroup.options.map((o) => ({
                id: o.id,
                name: o.name,
                priceCents: o.priceCents,
                isDefault: o.isDefault,
                isAvailable: o.isAvailable,
                ingredientId: o.ingredientId,
                ingredientQty: o.ingredientQty ? Number(o.ingredientQty) : null,
              })),
            })),
          };
        }),
      })),
      deliveryZones,
      couriers: counter ? couriers.map(({id,name}) => ({id,name})) : [],
      tables: counter || grants?.manage_tables_waiter ? tables : [],
    };
  });

  app.post(
    '/api/v1/catalog/categories',
    { preHandler: [requireAuth, requirePermission('manage_catalog'), requireActiveSubscriptionWrite] },
    async (request, reply) => {
      const body = createCategorySchema.parse(request.body);
      const created = await prisma.category.create({
        data: { tenantId: request.auth!.tenantId, ...body },
      });
      return reply.status(201).send(created);
    }
  );

  app.post(
    '/api/v1/catalog/products',
    { preHandler: [requireAuth, requirePermission('manage_catalog'), requireActiveSubscriptionWrite] },
    async (request, reply) => {
      const body = createProductSchema.parse(request.body);
      const category = await prisma.category.findFirst({
        where: { id: body.categoryId, tenantId: request.auth!.tenantId },
      });
      if (!category) throw Errors.notFound('Categoria não encontrada neste estabelecimento');

      const created = await prisma.product.create({
        data: {
          tenantId: request.auth!.tenantId,
          ...body,
          imageUrl: body.imageUrl || null,
        },
      });
      return reply.status(201).send(created);
    }
  );

  app.patch(
    '/api/v1/catalog/products/:productId',
    { preHandler: [requireAuth, requirePermission('manage_catalog'), requireActiveSubscriptionWrite] },
    async (request) => {
      const { productId } = request.params as { productId: string };
      const body = updateProductSchema.parse(request.body);

      const existing = await prisma.product.findFirst({
        where: { id: productId, tenantId: request.auth!.tenantId },
      });
      if (!existing) throw Errors.notFound('Produto não encontrado');

      // Previne IDOR cross-tenant ao trocar categoryId de um produto
      if (body.categoryId && body.categoryId !== existing.categoryId) {
        const targetCat = await prisma.category.findFirst({
          where: { id: body.categoryId, tenantId: request.auth!.tenantId },
          select: { id: true },
        });
        if (!targetCat) throw Errors.forbidden('Categoria de destino não pertence a esta unidade');
      }

      return prisma.product.update({
        where: { id: existing.id },
        data: {
          ...body,
          ...(body.imageUrl !== undefined ? { imageUrl: body.imageUrl || null } : {}),
        },
      });
    }
  );

  app.post(
    '/api/v1/catalog/couriers',
    { preHandler: [requireAuth, requirePermission('manage_catalog'), requireActiveSubscriptionWrite] },
    async (request, reply) => {
      const body = createCourierSchema.parse(request.body);
      const created = await prisma.courier.create({
        data: { tenantId: request.auth!.tenantId, ...body },
      });
      return reply.status(201).send(created);
    }
  );

  app.post(
    '/api/v1/catalog/delivery-zones',
    { preHandler: [requireAuth, requirePermission('manage_catalog'), requireActiveSubscriptionWrite] },
    async (request, reply) => {
      const body = createDeliveryZoneSchema.parse(request.body);
      const created = await prisma.deliveryZone.create({
        data: { tenantId: request.auth!.tenantId, ...body },
      });
      return reply.status(201).send(created);
    }
  );
}
