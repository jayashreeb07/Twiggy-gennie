/** Pricing and ETA. Money is integer rupees everywhere. */

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371; const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function travelMinutes(distanceKm: number): number {
  // 25 km/h average rider speed + 5 min handover buffer.
  return Math.ceil((distanceKm / 25) * 60) + 5;
}

export function etaMinutes(prepMinutes: number, distanceKm: number): number {
  return prepMinutes + travelMinutes(distanceKm);
}

export interface Totals { subtotal: number; deliveryFee: number; tax: number; total: number; distanceKm: number; }

/**
 * delivery_fee = min(₹40, ₹15 + ₹2 × ceil(distance_km)), free at subtotal ≥ ₹499
 * tax          = round(5% × subtotal)
 * Budget checks always compare against `total`, never the subtotal.
 * (Fee kept gentle so small stated budgets like "dessert under ₹150" remain
 * achievable; the grand-total rule still catches budget traps.)
 */
export function computeTotals(
  items: Array<{ unitPrice: number; quantity: number }>,
  distanceKm: number,
): Totals {
  const subtotal = items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
  const deliveryFee = subtotal === 0 || subtotal >= 499
    ? 0
    : Math.min(40, 15 + 2 * Math.ceil(distanceKm));
  const tax = Math.round(0.05 * subtotal);
  return {
    subtotal, deliveryFee, tax,
    total: subtotal + deliveryFee + tax,
    distanceKm: Math.round(distanceKm * 10) / 10,
  };
}
