export const ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'PAID',
  'IN_KITCHEN',
  'READY',
  'OUT_FOR_DELIVERY',
  'COMPLETED',
  'CANCELED',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_CHANNELS = ['DELIVERY', 'PICKUP', 'COUNTER', 'TABLE'] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];

export const KDS_STATIONS = ['CHAPA', 'FRITADEIRA', 'BEBIDAS', 'MONTAGEM'] as const;
export type KdsStation = (typeof KDS_STATIONS)[number];

export const STATION_ITEM_STATUSES = ['PENDING', 'PREPARING', 'READY'] as const;
export type StationItemStatus = (typeof STATION_ITEM_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Aguardando Pagamento',
  PAID: 'Pago',
  IN_KITCHEN: 'Na Cozinha',
  READY: 'Pronto',
  OUT_FOR_DELIVERY: 'Saiu para Entrega',
  COMPLETED: 'Concluído',
  CANCELED: 'Cancelado',
};

export const ORDER_CHANNEL_LABELS: Record<OrderChannel, string> = {
  DELIVERY: 'Delivery',
  PICKUP: 'Retirada',
  COUNTER: 'Balcão',
  TABLE: 'Mesa',
};

export const KDS_STATION_LABELS: Record<KdsStation, string> = {
  CHAPA: 'Chapa / Burgers',
  FRITADEIRA: 'Fritadeira / Porções',
  BEBIDAS: 'Bebidas',
  MONTAGEM: 'Montagem / Expedição',
};

export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING_PAYMENT: ['PAID', 'IN_KITCHEN', 'CANCELED'],
  PAID: ['IN_KITCHEN', 'READY', 'CANCELED'],
  IN_KITCHEN: ['READY', 'CANCELED'],
  READY: ['OUT_FOR_DELIVERY', 'COMPLETED', 'IN_KITCHEN', 'CANCELED'],
  OUT_FOR_DELIVERY: ['COMPLETED', 'READY', 'CANCELED'],
  COMPLETED: [],
  CANCELED: [],
};

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return true;
  return ALLOWED_ORDER_TRANSITIONS[from].includes(to);
}
