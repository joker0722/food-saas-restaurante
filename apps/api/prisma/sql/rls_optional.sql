-- =============================================================================
-- Reforço Opcional de Defesa em Profundidade: Row-Level Security (PostgreSQL)
-- Aplique após `prisma migrate deploy` caso deseje isolamento no nível do banco.
-- Na aplicação, defina `SET LOCAL app.current_tenant_id = '<tenantId>';`
-- dentro de transações que executam consultas multi-tenant.
-- =============================================================================

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'User',
    'DiningTable',
    'DeliveryZone',
    'Courier',
    'Category',
    'Product',
    'ModifierGroup',
    'Ingredient',
    'StockMovement',
    'Order',
    'Payment',
    'CashRegister',
    'Subscription',
    'TenantFeatureOverride',
    'SubscriptionInvoice'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I;', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (current_setting(''app.current_tenant_id'', true) IS NULL OR "tenantId" = current_setting(''app.current_tenant_id'', true));',
      tbl
    );
  END LOOP;
END $$;
