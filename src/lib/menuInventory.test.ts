import { describe, expect, it } from 'vitest';
import type { CashSale, MenuItem, Product, SaleItem } from '@/types';
import { applySaleInventory, attachMenuRecipeSnapshots, reverseSaleInventory } from './menuInventory';

const menuItems: MenuItem[] = [{
  id: 'burger',
  name: 'Hambúrguer',
  description: '',
  price: 30,
  category: 'Lanches',
  image: '',
  ingredients: [
    { productId: 'bread', quantity: 1 },
    { productId: 'meat', quantity: 0.15 },
  ],
}];

const products: Product[] = [
  { id: 'bread', name: 'Pão', price: 2, stock: 10, category: 'Ingredientes', unit: 'un' },
  { id: 'meat', name: 'Carne', price: 30, stock: 1, category: 'Ingredientes', unit: 'kg' },
];

const saleItem: SaleItem = { productId: 'menu:burger', name: 'Hambúrguer', price: 30, quantity: 2 };

function sale(items: SaleItem[]): CashSale {
  return {
    id: 'sale',
    establishmentId: 'store',
    sessionId: 'session',
    createdAt: '2026-12-03T00:00:00.000Z',
    items,
    total: 60,
    origin: 'cardapio',
    paymentMethod: 'pix',
    amountReceived: 60,
    change: 0,
  };
}

describe('menu recipe inventory', () => {
  it('uses the original menu ID of a pending order and freezes cost and recipe at payment', () => {
    const menu = [{ ...menuItems[0], unitCost: 9 }];
    const item = { ...saleItem, productId: 'order:abc:0:burger', menuItemId: 'burger', unitCost: 4 };
    const [paid] = attachMenuRecipeSnapshots([item], menu);
    menu[0].unitCost = 12;
    expect(paid.unitCost).toBe(9);
    expect(paid.stockConsumptions).toContainEqual({ productId: 'bread', quantity: 2 });
    expect(attachMenuRecipeSnapshots([item], menuItems)[0].unitCost).toBeUndefined();
  });

  it('snapshots ingredients per sale item quantity, including menu-prefixed IDs', () => {
    expect(attachMenuRecipeSnapshots([saleItem], menuItems)[0].stockConsumptions).toEqual([
      { productId: 'bread', quantity: 2 },
      { productId: 'meat', quantity: 0.3 },
    ]);
  });

  it('deducts recipe quantities and reports shortages while allowing the sale', () => {
    const items = attachMenuRecipeSnapshots([saleItem], menuItems);
    const result = applySaleInventory(sale(items), products, '2026-12-03T00:00:00.000Z', () => 'movement');

    expect(result.products.map((product) => product.stock)).toEqual([8, 0.7]);
    expect(result.movements).toHaveLength(2);
    expect(result.shortages).toEqual([]);

    const shortStock = products.map((product) => product.id === 'meat' ? { ...product, stock: 0.1 } : product);
    const shortageResult = applySaleInventory(sale(items), shortStock, '2026-12-03T00:00:00.000Z', () => 'movement');
    expect(shortageResult.products.find((product) => product.id === 'meat')?.stock).toBe(-0.2);
    expect(shortageResult.shortages).toEqual([{ name: 'Carne', required: 0.3, available: 0.1, unit: 'kg' }]);
  });

  it('restores the exact ingredient snapshot stored on a sale', () => {
    const items = attachMenuRecipeSnapshots([saleItem], menuItems);
    const reversed = reverseSaleInventory(sale(items), products, '2026-12-03T01:00:00.000Z', () => 'return');

    expect(reversed?.products.map((product) => product.stock)).toEqual([12, 1.3]);
    expect(reversed?.movements).toHaveLength(2);
    expect(reverseSaleInventory(sale([saleItem]), products, '', () => 'return')).toBeNull();
  });
});
