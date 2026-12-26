export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";

export interface User { id: string; email: string; passwordHash: string; name: string | null; createdAt: string; }
export interface Profile {
  userId: string; address: string; city: string; lat: number; lng: number;
  diet: Diet; allergens: string[]; defaultBudget: number | null;
}
export interface Restaurant {
  id: string; name: string; city: string; cuisine: string;
  descriptionRaw: string; descriptionClean: string;
  lat: number; lng: number; rating: number; openHours: string;
  isOpen: boolean; priceBand: number;
}
export interface Dish {
  id: string; restaurantId: string; name: string; vegType: VegType;
  jainFriendly: boolean; spiceLevel: number; allergens: string[];
  price: number; prepMinutes: number; rating: number;
}
export interface CartItem { dishId: string; quantity: number; unitPrice: number; }
export interface Cart { userId: string; restaurantId: string | null; items: CartItem[]; updatedAt: string; }
export interface Confirmation {
  id: string; userId: string; cartHash: string; total: number;
  highValue: boolean; expiresAt: string; usedAt: string | null; createdAt: string;
}
export interface OrderItemSnapshot { dishId: string; name: string; quantity: number; unitPrice: number; }
export interface Order {
  id: string; userId: string; restaurantId: string; items: OrderItemSnapshot[];
  subtotal: number; deliveryFee: number; tax: number; total: number;
  address: string; status: OrderStatus; etaMinutes: number; placedAt: string;
}
export interface ApiTokenRecord { id: string; userId: string; tokenHash: string; label: string; createdAt: string; revokedAt: string | null; }
