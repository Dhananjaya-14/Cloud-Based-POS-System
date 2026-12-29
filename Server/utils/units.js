// utils/units.js
//
// The one place that converts a recipe quantity (e.g. 250 g) into the unit
// the raw material is stocked in (e.g. kg). Used by order stock checks,
// kitchen deduction, order items and branch products.

// factor to multiply by: FACTORS[recipeUnit][stockUnit]
const FACTORS = {
  g: { kg: 1 / 1000, mg: 1000 },
  kg: { g: 1000, mg: 1_000_000 },
  mg: { g: 1 / 1000, kg: 1 / 1_000_000 },
  ml: { l: 1 / 1000 },
  l: { ml: 1000 },
  pcs: { dozen: 1 / 12 },
  units: { dozen: 1 / 12 },
  dozen: { pcs: 12, units: 12 },
};

export function convertRecipeQty(quantity, recipeUnit, stockUnit) {
  const from = String(recipeUnit || "").toLowerCase().trim();
  const to = String(stockUnit || "").toLowerCase().trim();

  if (!from || !to || from === to) return quantity;

  const factor = FACTORS[from]?.[to];
  return factor === undefined ? quantity : quantity * factor;
}
