import type { CashSale, InventoryMovement, MenuItem, Product, SaleItem } from '@/types';

export interface MenuInventoryResult {
  products: Product[];
  movements: InventoryMovement[];
  shortages: Array<{ name: string; required: number; available: number; unit: string; missing?: boolean }>;
}

function roundStockQuantity(quantity: number) {
  return Math.round(quantity * 1_000_000) / 1_000_000;
}

export function describeIngredientShortages(shortages: MenuInventoryResult['shortages']) {
  return shortages.map((shortage) => shortage.missing
    ? `${shortage.name} (ingrediente removido do estoque)`
    : `${shortage.name} (${shortage.available} ${shortage.unit} disponível; precisa ${shortage.required} ${shortage.unit})`).join(', ');
}

function getMenuItemForSaleItem(item: SaleItem, menuItems: MenuItem[]) {
  const menuItemId = item.menuItemId ?? (item.productId.startsWith('menu:') ? item.productId.slice('menu:'.length) : item.productId);
  return menuItems.find((menuItem) => menuItem.id === menuItemId);
}

export function attachMenuRecipeSnapshots(items: SaleItem[], menuItems: MenuItem[]): SaleItem[] {
  return items.map((item) => {
    const menuItem = getMenuItemForSaleItem(item, menuItems);
    const snapshot = { ...item, unitCost: menuItem ? menuItem.unitCost : item.unitCost };
    if (!menuItem?.ingredients?.length) {
      delete snapshot.stockConsumptions;
      return snapshot;
    }

    const ingredientQuantities = new Map<string, number>();
    for (const ingredient of menuItem.ingredients) {
      ingredientQuantities.set(
        ingredient.productId,
        roundStockQuantity((ingredientQuantities.get(ingredient.productId) ?? 0) + ingredient.quantity * item.quantity),
      );
    }

    return {
      ...snapshot,
      stockConsumptions: [...ingredientQuantities].map(([productId, quantity]) => ({ productId, quantity })),
    };
  });
}

export function applySaleInventory(
  sale: CashSale,
  products: Product[],
  createdAt: string,
  createId: () => string,
): MenuInventoryResult {
  const quantities = new Map<string, number>();
  const reasons = new Map<string, Set<string>>();

  for (const item of sale.items) {
    if (sale.origin === 'produto_estoque') {
      quantities.set(item.productId, roundStockQuantity((quantities.get(item.productId) ?? 0) + item.quantity));
      const itemReasons = reasons.get(item.productId) ?? new Set<string>();
      itemReasons.add('Venda');
      reasons.set(item.productId, itemReasons);
    }
    for (const consumption of item.stockConsumptions ?? []) {
      quantities.set(
        consumption.productId,
        roundStockQuantity((quantities.get(consumption.productId) ?? 0) + consumption.quantity),
      );
      const itemReasons = reasons.get(consumption.productId) ?? new Set<string>();
      itemReasons.add(`Ficha técnica: ${item.name}`);
      reasons.set(consumption.productId, itemReasons);
    }
  }

  const productById = new Map(products.map((product) => [product.id, product]));
  const shortages = [...quantities].flatMap(([productId, required]) => {
    const product = productById.get(productId);
    if (!product) return [{ name: productId, required, available: 0, unit: '', missing: true }];
    return product.stock < required
      ? [{ name: product.name, required, available: product.stock, unit: product.unit }]
      : [];
  });
  const updatedProducts = products.map((product) => {
    const quantity = quantities.get(product.id);
    return quantity ? { ...product, stock: roundStockQuantity(product.stock - quantity) } : product;
  });
  const movements = [...quantities].flatMap(([productId, quantity]) => {
    const product = productById.get(productId);
    if (!product) return [];
    return [{
      id: createId(),
      productId,
      productName: product.name,
      type: 'sale' as const,
      quantity,
      unit: product.unit,
      reason: [...(reasons.get(productId) ?? [])].join('; '),
      createdAt,
    }];
  });

  return { products: updatedProducts, movements, shortages };
}

export function reverseSaleInventory(
  sale: CashSale,
  products: Product[],
  createdAt: string,
  createId: () => string,
): { products: Product[]; movements: InventoryMovement[] } | null {
  const quantities = new Map<string, number>();
  for (const item of sale.items) {
    if (sale.origin === 'produto_estoque') {
      quantities.set(item.productId, roundStockQuantity((quantities.get(item.productId) ?? 0) + item.quantity));
    }
    for (const consumption of item.stockConsumptions ?? []) {
      quantities.set(
        consumption.productId,
        roundStockQuantity((quantities.get(consumption.productId) ?? 0) + consumption.quantity),
      );
    }
  }
  if (!quantities.size) return null;

  const productById = new Map(products.map((product) => [product.id, product]));
  const returnedProducts = [...quantities].flatMap(([productId, quantity]) => {
    const product = productById.get(productId);
    return product ? [{ product, quantity }] : [];
  });
  const returned = new Map(returnedProducts.map(({ product, quantity }) => [product.id, quantity]));

  return {
    products: products.map((product) => {
      const quantity = returned.get(product.id);
      return quantity ? { ...product, stock: roundStockQuantity(product.stock + quantity) } : product;
    }),
    movements: returnedProducts.map(({ product, quantity }) => ({
      id: createId(),
      productId: product.id,
      productName: product.name,
      unit: product.unit,
      type: 'return',
      quantity,
      reason: 'Estorno de venda',
      createdAt,
    })),
  };
}
