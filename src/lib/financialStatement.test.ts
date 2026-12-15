import { describe, expect, it } from 'vitest';
import type { CashExpense, CashSale } from '@/types';
import type { FinanceBill } from '@/lib/storeFinances';
import { buildFinancialStatement } from './financialStatement';

const createSale = (id: string, createdAt: string, total: number, status: CashSale['status'] = 'paid'): CashSale => ({
  id,
  establishmentId: 'store-1',
  sessionId: 'session-1',
  createdAt,
  items: [{ productId: 'product-1', name: 'Café', price: total, quantity: 1 }],
  total,
  origin: 'avulso',
  paymentMethod: 'pix',
  amountReceived: total,
  change: 0,
  status,
});

const createExpense = (
  id: string,
  createdAt: string,
  amount: number,
  cancelledAt?: string,
): CashExpense => ({
  id,
  establishmentId: 'store-1',
  createdAt,
  description: 'Energia',
  category: 'Contas',
  amount,
  paymentMethod: 'pix',
  recordedBy: 'Admin',
  cancelledAt,
});

const createBill = (id: string, paidAt?: string, recurringMonth?: string): FinanceBill => ({
  id,
  description: id,
  amount: 25,
  dueDate: '2026-11-09',
  boletoCode: '',
  validUntil: '',
  paidAt,
  recurringMonth,
});

describe('extrato financeiro', () => {
  it.each(['caixa', 'conta'])('reconhece o estoque no CMV uma única vez (compra via %s)', (source) => {
    const date = '2026-11-09T10:00:00';
    const sale = createSale('sale', date, 100);
    sale.items[0].unitCost = 40;
    const statement = buildFinancialStatement({
      sales: [sale],
      expenses: source === 'caixa' ? [{ ...createExpense('stock', date, 40), inventoryPurchase: true }] : [],
      storeBills: source === 'conta' ? [{ ...createBill('stock', date), amount: 40, inventoryPurchase: true }] : [],
      kitoBills: [],
      period: 'day',
      referenceDate: '2026-11-09',
    });
    expect(statement).toMatchObject({
      grossRevenue: 100, knownProductCost: 40, inventoryPurchases: 40, operatingExpenses: 0,
      balance: 60, estimatedResult: 60, marginPercent: 60,
    });
  });

  it('separa compras ainda não vendidas das despesas de mesmo valor', () => {
    const date = '2026-11-09T10:00:00';
    const statement = buildFinancialStatement({
      sales: [],
      expenses: [
        createExpense('rent', date, 25),
        { ...createExpense('cancelled', date, 25, date), inventoryPurchase: true },
      ],
      storeBills: [
        { ...createBill('stock', date), inventoryPurchase: true },
        { ...createBill('pending'), inventoryPurchase: true },
      ],
      kitoBills: [],
      period: 'day',
      referenceDate: '2026-11-09',
    });
    expect(statement).toMatchObject({
      balance: -50, estimatedResult: -25, inventoryPurchases: 25, operatingExpenses: 25, marginPercent: 0,
    });
  });

  it('sums only valid sales, expenses and bill payments within the selected period', () => {
    const statement = buildFinancialStatement({
      sales: [
        createSale('sale-today', '2026-11-09T10:00:00', 100),
        createSale('sale-cancelled', '2026-11-09T11:00:00', 900, 'cancelled'),
        createSale('sale-other-day', '2026-11-08T10:00:00', 500),
      ],
      expenses: [
        createExpense('expense-today', '2026-11-09T12:00:00', 20),
        createExpense('expense-cancelled', '2026-11-09T13:00:00', 500, '2026-11-09T14:00:00'),
      ],
      storeBills: [
        createBill('store-paid', '2026-11-09T15:00:00'),
        createBill('store-unpaid'),
      ],
      kitoBills: [
        createBill('kito-paid', '2026-11-09T16:00:00', '2026-11'),
        createBill('kito-unpaid'),
      ],
      period: 'day',
      referenceDate: '2026-11-09',
    });

    expect(statement).toMatchObject({
      grossRevenue: 100,
      cashExpenseTotal: 20,
      storeBillPaymentsTotal: 25,
      kitoBillPaymentsTotal: 25,
      totalOutflows: 70,
      balance: 30,
    });
    expect(statement.rows.map((row) => row.id)).toEqual([
      'kito-bill:kito-paid',
      'store-bill:store-paid',
      'expense:expense-today',
      'sale:sale-today',
    ]);
  });

  it('calculates known CMV and estimated result without changing cash balance', () => {
    const delivery: CashSale = {
      ...createSale('delivery', '2026-11-09T10:00:00', 50),
      origin: 'delivery',
      items: [
        { productId: 'item', name: 'Lanche', price: 20, unitCost: 6, quantity: 2 },
        { productId: 'other', name: 'Outro', price: 5, quantity: 1 },
        { productId: 'fee', name: 'Entrega', price: 5, unitCost: 0, quantity: 1 },
      ],
    };
    const stock: CashSale = {
      ...createSale('stock', '2026-11-09T11:00:00', 30),
      origin: 'produto_estoque',
      items: [{ productId: 'p', name: 'Produto', price: 30, unitCost: 10, quantity: 1 }],
    };
    const statement = buildFinancialStatement({
      sales: [delivery, stock, { ...delivery, id: 'cancelled', status: 'cancelled' }, { ...stock, id: 'other-day', createdAt: '2026-11-08T10:00:00' }],
      expenses: [createExpense('expense', '2026-11-09T12:00:00', 10)],
      storeBills: [createBill('paid', '2026-11-09T13:00:00')],
      kitoBills: [],
      period: 'day',
      referenceDate: '2026-11-09',
    });
    expect(statement).toMatchObject({
      grossRevenue: 80, totalOutflows: 35, balance: 45,
      knownProductCost: 22, deliveryProductCost: 12,
      itemsWithoutCost: 1, deliveryItemsWithoutCost: 1, estimatedResult: 23,
    });
  });
});
