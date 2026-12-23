import type { KdsStation, OrderChannel, OrderStatus, StationItemStatus } from './order-machine.js';
import type { UserRole } from './permissions.js';

export type PaymentMethod = 'PIX' | 'CREDIT_CARD' | 'DEBIT_CARD' | 'CASH';
export type PaymentStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'REFUNDED';
export type ModifierType = 'REQUIRED_SINGLE' | 'EXTRA' | 'REMOVAL';

export interface AuthUserDTO {
  permissions?: import('./permissions.js').PermissionKey[];
  id: string;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface ModifierOptionDTO {
  id: string;
  name: string;
  priceCents: number;
  isDefault: boolean;
  isAvailable: boolean;
  ingredientId?: string | null;
  ingredientQty?: number | null;
}

export interface ModifierGroupDTO {
  id: string;
  name: string;
  type: ModifierType;
  minSelect: number;
  maxSelect: number;
  options: ModifierOptionDTO[];
}

export interface ProductDTO {
  id: string;
  categoryId: string;
  categoryName?: string;
  station: KdsStation;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  priceCents: number;
  isAvailable: boolean;
  isFeatured: boolean;
  isUpsell: boolean;
  isCombo?: boolean;
  allowHalfAndHalf?: boolean;
  modifierGroups: ModifierGroupDTO[];
  cmvCents?: number;
  marginPercent?: number;
}

export interface CategoryDTO {
  id: string;
  name: string;
  station: KdsStation;
  sortOrder: number;
  isActive: boolean;
  products: ProductDTO[];
}

export interface DeliveryZoneDTO {
  id: string;
  name: string;
  feeCents: number;
  estimatedMinutes: number;
  minOrderCents: number;
}

export interface PublicMenuDTO {
  tenant: {
    id: string;
    name: string;
    slug: string;
    phone?: string | null;
    isOpen: boolean;
    estimatedMinutesMin: number;
    estimatedMinutesMax: number;
    minOrderCents: number;
    freeDeliveryMinCents?: number | null;
    cashbackPercent?: number;
    liveEta?: {
      estimatedMinutesMin: number;
      estimatedMinutesMax: number;
      avgKitchenPrepMin: number;
      avgDeliveryTransitMin: number;
      trafficBufferMin: number;
      activeKitchenQueue: number;
      loadLevel: 'NORMAL' | 'MODERATE' | 'HIGH';
      updatedAt: string;
    };
    googleClientId?: string;
    customerPermissions?: {
      customer_delivery: boolean;
      customer_table_qr: boolean;
      customer_google_login: boolean;
      customer_track_gps: boolean;
    };
  };
  categories: CategoryDTO[];
  upsellProducts: ProductDTO[];
  deliveryZones: DeliveryZoneDTO[];
}

export interface OrderItemModifierDTO {
  id: string;
  modifierOptionId: string;
  name: string;
  type: ModifierType;
  priceCents: number;
  quantity: number;
}

export interface OrderItemDTO {
  id: string;
  productId: string;
  productName: string;
  station: KdsStation;
  stationStatus: StationItemStatus;
  quantity: number;
  unitPriceCents: number;
  notes?: string | null;
  modifiers: OrderItemModifierDTO[];
}

export interface PaymentDTO {
  id: string;
  method: PaymentMethod;
  provider: string;
  amountCents: number;
  status: PaymentStatus;
  pixQrCode?: string | null;
  pixCopyPaste?: string | null;
  expiresAt?: string | null;
  paidAt?: string | null;
}

export interface OrderDTO {
  id: string;
  tenantId: string;
  number: number;
  trackingToken: string;
  channel: OrderChannel;
  status: OrderStatus;
  tableCode?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  deliveryNeighborhood?: string | null;
  customerLat?: number | null;
  customerLng?: number | null;
  courierLat?: number | null;
  courierLng?: number | null;
  courierLocationUpdatedAt?: string | null;
  estimatedDeliveryMinutes?: number | null;
  trafficBufferMinutes?: number | null;
  estimatedArrivalAt?: string | null;
  courierId?: string | null;
  courierName?: string | null;
  subtotalCents: number;
  deliveryFeeCents: number;
  discountCents: number;
  totalCents: number;
  changeForCents?: number | null;
  notes?: string | null;
  createdAt: string;
  paidAt?: string | null;
  kitchenStartedAt?: string | null;
  readyAt?: string | null;
  dispatchedAt?: string | null;
  completedAt?: string | null;
  items: OrderItemDTO[];
  payments: PaymentDTO[];
}

export interface ThermalReceiptDTO {
  type: 'CUSTOMER' | 'KITCHEN';
  station?: KdsStation;
  tenantName: string;
  orderNumber: number;
  channel: OrderChannel;
  tableCode?: string | null;
  customerName?: string | null;
  deliveryAddress?: string | null;
  createdAt: string;
  items: Array<{
    quantity: number;
    name: string;
    unitPriceCents: number;
    modifiers: Array<{ name: string; type: ModifierType; priceCents: number }>;
    notes?: string | null;
  }>;
  subtotalCents: number;
  deliveryFeeCents: number;
  discountCents: number;
  totalCents: number;
  payments: Array<{ method: PaymentMethod; amountCents: number; status: PaymentStatus }>;
  notes?: string | null;
}

export interface RealtimeEventPayload {
  type:
    | 'order.created'
    | 'order.paid'
    | 'order.updated'
    | 'order.item_updated'
    | 'order.canceled'
    | 'courier.location'
    | 'table.bill_requested'
    | 'table.closed'
    | 'stock.low'
    | 'connected';
  tenantId?: string;
  orderId?: string;
  trackingToken?: string;
  data?: unknown;
  timestamp: string;
}
