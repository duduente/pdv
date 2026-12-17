import { describe, expect, it } from 'vitest';
import { calculateProfitSummary } from './criticalFlows';
import type { CashExpense, CashSale } from '@/types';
import ExcelJS from 'exceljs';
import { createEmployeeConsumptionWorkbook, createFinancialReportBackup, createFinancialReportWorkbook } from './reportExport';

describe('exportação de relatórios Excel', () => {
  const report = {
    establishmentName: 'Loja Teste',
    periodLabel: 'Diário',
    periodDescription: '09/11/2026',
    sales: [],
    expenses: [],
    movements: [],
    auditEvents: [],
    deliveryRows: [],
    deliveryEnabled: true,
    profit: {
      revenue: 0,
      knownProductCost: 0,
      expenseTotal: 0,
      estimatedProfit: 0,
      marginPercent: 0,
      itemsWithoutCost: 0,
    },
  };

  it('gera um backup JSON versionado que pode ser reaberto', () => {
    const backup = JSON.parse(createFinancialReportBackup(report)) as Record<string, unknown>;

    expect(backup.format).toBe('pdv-financial-report');
    expect(backup.version).toBe(1);
    expect(backup.establishmentName).toBe(report.establishmentName);
    expect(backup.sales).toEqual([]);
  });

  it('exports consumption amounts, rounded discounts and cancelled status', async () => {
    const bytes = await createEmployeeConsumptionWorkbook({
      establishmentName: 'Loja Teste',
      employees: [{ id: 'e1', name: 'Ana', salaryCents: 0, commissionPercent: 0, consumptionDiscountPercent: 0, active: true }],
      consumptions: [
        { consumptionId: 'c1', employeeId: 'e1', month: '2026-11', createdAt: '2026-11-09', description: 'Produto × 1', amountCents: 999, discountPercent: 12.5 },
        { consumptionId: 'c2', employeeId: 'missing', month: '2026-11', amountCents: 500, discountPercent: 0, cancelled: true },
      ],
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    const sheet = workbook.getWorksheet('Consumos');
    expect(Array.from({ length: 9 }, (_, index) => sheet?.getRow(2).getCell(index + 1).value)).toEqual([
      'Ana', '2026-11-09', '2026-11', 'Produto × 1', 9.99, 12.5, 8.74, 'Ativo', 'c1',
    ]);
    expect(sheet?.getCell('A3').value).toBe('Funcionário não encontrado (missing)');
    expect(sheet?.getCell('G3').value).toBe(5);
    expect(sheet?.getCell('H3').value).toBe('Cancelado');
  });

  it('omits delivery-specific report sections when delivery is disabled', async () => {
    const bytes = await createFinancialReportWorkbook({ ...report, deliveryEnabled: false });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    expect(workbook.getWorksheet('Entregadores')).toBeUndefined();
    expect(workbook.getWorksheet('Resumo')?.getCell('A12').value).toBeNull();
    expect(workbook.getWorksheet('Vendas')).toBeDefined();
  });

  it('concilia o resumo com as linhas efetivas, mantendo os valores originais dos estornos', async () => {
    const sale: CashSale = {
      id: 'sale', establishmentId: 'store', sessionId: 'session', createdAt: '2026-11-09T12:00:00',
      items: [{ productId: 'p', name: 'Produto', price: 100, quantity: 1, unitCost: 40 }],
      total: 100, origin: 'produto_estoque', paymentMethod: 'pix', amountReceived: 100, change: 0,
    };
    const expense: CashExpense = {
      id: 'stock', establishmentId: 'store', createdAt: sale.createdAt, description: 'Mercadoria',
      category: 'Compras', amount: 40, paymentMethod: 'pix', recordedBy: 'Admin', inventoryPurchase: true,
    };
    const sales: CashSale[] = [sale, { ...sale, id: 'void', status: 'cancelled' }];
    const expenses = [expense, { ...expense, id: 'void', inventoryPurchase: false, cancelledAt: sale.createdAt }];
    const bytes = await createFinancialReportWorkbook({
      ...report, sales, expenses, profit: calculateProfitSummary(sales, expenses),
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    const cells = (name: string, keys: string[]) => keys.map((key) => workbook.getWorksheet(name)?.getCell(key).value);
    expect(cells('Resumo', ['B5', 'B6', 'B7', 'B8', 'B9'])).toEqual([100, 40, 0, 60, 60]);
    expect(cells('Vendas', ['F3', 'G3', 'H3', 'M3'])).toEqual([0, 0, 0, 100]);
    expect(cells('Despesas', ['D2', 'J2', 'D3', 'J3', 'K3'])).toEqual([0, 40, 0, 0, 40]);
  });

  it('gera planilhas de resumo, vendas, despesas e entregadores', async () => {
    const bytes = await createFinancialReportWorkbook({
      establishmentName: 'Loja Teste',
      periodLabel: 'Diário',
      periodDescription: '09/11/2026',
      sales: [{
        id: 'sale-1',
        establishmentId: 'store-1',
        sessionId: 'session-1',
        createdAt: '2026-11-09T12:00:00.000Z',
        items: [{ productId: 'product-1', name: 'Produto', price: 20, unitCost: 8, quantity: 2 }],
        total: 40,
        origin: 'delivery',
        paymentMethod: 'pix',
        amountReceived: 40,
        change: 0,
      }],
      expenses: [{
        id: 'expense-1',
        establishmentId: 'store-1',
        createdAt: '2026-11-09T10:00:00.000Z',
        description: 'Energia',
        category: 'Contas',
        amount: 5,
        paymentMethod: 'pix',
        recordedBy: 'Operador',
      }],
      movements: [{
        id: 'movement-1',
        establishmentId: 'store-1',
        sessionId: 'session-1',
        createdAt: '2026-11-09T10:00:00.000Z',
        type: 'withdrawal',
        amount: 5,
        note: 'Compra emergencial',
      }],
      auditEvents: [{
        id: 'event-1',
        entityType: 'sale',
        entityId: 'sale-1',
        action: 'created',
        actorId: 'user-1',
        actorName: 'Operador',
        occurredAt: '2026-11-09T12:00:00.000Z',
        summary: 'Venda registrada.',
      }],
      deliveryRows: [{ name: 'Entregador', deliveries: 1, total: 40 }],
      deliveryEnabled: true,
      profit: {
        revenue: 40,
        knownProductCost: 16,
        expenseTotal: 5,
        estimatedProfit: 19,
        marginPercent: 47.5,
        itemsWithoutCost: 0,
      },
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);

    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      'Resumo',
      'Vendas',
      'Despesas',
      'Movimentações',
      'Entregadores',
      'Histórico',
    ]);
    expect(workbook.getWorksheet('Resumo')?.getCell('B8').value).toBe(19);
    expect(workbook.getWorksheet('Resumo')?.getCell('B12').value).toBe(16);
    expect(workbook.getWorksheet('Vendas')?.getCell('G2').value).toBe(16);
    expect(workbook.getWorksheet('Despesas')?.getCell('D2').value).toBe(5);
  });
});
