ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "rolePermissionsJson" JSONB;
ALTER TABLE "CustomerWallet" ADD COLUMN IF NOT EXISTS "googleSub" TEXT;
ALTER TABLE "Courier" ADD COLUMN IF NOT EXISTS "userId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "CustomerWallet_tenantId_googleSub_key"
  ON "CustomerWallet" ("tenantId", "googleSub");
CREATE UNIQUE INDEX IF NOT EXISTS "Courier_userId_key" ON "Courier" ("userId");

-- Vincula apenas correspondências únicas na mesma loja.
UPDATE "Courier" c SET "userId" = u.id
FROM "User" u
WHERE u."tenantId" = c."tenantId" AND u.name = c.name AND u.role = 'COURIER'
  AND c."userId" IS NULL AND c."isActive" AND u."isActive"
  AND NOT EXISTS (SELECT 1 FROM "Courier" x WHERE x."userId" = u.id)
  AND (SELECT count(*) FROM "User" x WHERE x."tenantId" = u."tenantId" AND x.name = u.name) = 1
  AND (SELECT count(*) FROM "Courier" x WHERE x."tenantId" = c."tenantId" AND x.name = c.name) = 1;
