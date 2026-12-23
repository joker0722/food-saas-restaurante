ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "tablePinHash" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "otpSecret" TEXT, ADD COLUMN IF NOT EXISTS "otpCounter" INTEGER;
ALTER TABLE "RefreshToken" ADD COLUMN IF NOT EXISTS "device" TEXT;
ALTER TABLE "CustomerWallet" ADD COLUMN IF NOT EXISTS "guestHash" TEXT, ADD COLUMN IF NOT EXISTS "guestRef" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "CustomerWallet_guestHash_key" ON "CustomerWallet"("guestHash");
CREATE UNIQUE INDEX IF NOT EXISTS "CustomerWallet_guestRef_key" ON "CustomerWallet"("guestRef");
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "loyaltyId" TEXT,
 ADD COLUMN IF NOT EXISTS "loyaltyPosted" BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS "loyaltyReversed" BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS "whatsappOptIn" BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS "requestKey" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Order_tenantId_requestKey_key" ON "Order"("tenantId","requestKey");
CREATE INDEX IF NOT EXISTS "Order_tenantId_loyaltyId_idx" ON "Order"("tenantId","loyaltyId");
CREATE TABLE IF NOT EXISTS "PushDevice" ("id" TEXT PRIMARY KEY,"tenantId" TEXT NOT NULL,"userId" TEXT,"orderId" TEXT,"endpoint" TEXT NOT NULL,"keys" JSONB NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"scope" TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS "PushDevice_endpoint_scope_key" ON "PushDevice" ("endpoint","scope");
CREATE INDEX IF NOT EXISTS "PushDevice_tenantId_idx" ON "PushDevice" ("tenantId");
UPDATE "Order" o SET "loyaltyId"=w."walletId","loyaltyPosted"=true FROM "WalletTransaction" w
 WHERE w."orderId"=o.id AND w.type='EARN' AND o."loyaltyId" IS NULL;
