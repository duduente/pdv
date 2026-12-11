import { describe, expect, it } from 'vitest';
import { translateText } from './i18n';

describe('interface translations', () => {
  it('translates known interface strings and leaves business-provided text unchanged', () => {
    expect(translateText('Configurações da loja', 'en')).toBe('Store settings');
    expect(translateText('Redes sociais', 'es')).toBe('Redes sociales');
    expect(translateText('Nome da empresa', 'en')).toBe('Nome da empresa');
    expect(translateText('Dashboard', 'pt-BR')).toBe('Dashboard');
  });

  it('translates the exact module labels shown in the sidebar', () => {
    const moduleLabels: Record<string, [string, string]> = {
      'Agendamento Online': ['Online booking', 'Reservas en línea'],
      'Cardápio Digital': ['Digital menu', 'Menú digital'],
      'Frente de Caixa (PDV)': ['Point of sale (POS)', 'Punto de venta (TPV)'],
      'Controle de Estoque & Clientes': ['Inventory & customers', 'Inventario y clientes'],
      Comandas: ['Tabs', 'Cuentas'],
      Delivery: ['Delivery', 'Entrega'],
      Finanças: ['Finance', 'Finanzas'],
      Funcionários: ['Employees', 'Empleados'],
    };

    for (const [label, [english, spanish]] of Object.entries(moduleLabels)) {
      expect(translateText(label, 'en')).toBe(english);
      expect(translateText(label, 'es')).toBe(spanish);
    }
  });
});

describe('public route translations', () => {
  it('translates the public status pages', () => {
    expect(translateText('Loja não encontrada', 'en')).toBe('Store not found');
    expect(translateText('Loja indisponível no momento', 'es')).toBe('Tienda no disponible en este momento');
    expect(translateText('Tentar novamente', 'en')).toBe('Try again');
  });
});
