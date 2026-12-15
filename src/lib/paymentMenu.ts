import { supabase } from '@/lib/supabase';
import type { MenuItem } from '@/types';

// A comanda pode ter ficado aberta enquanto outro terminal alterou o cardápio.
export async function paymentMenu(establishmentId: string, localMenu: MenuItem[], useLocal: boolean) {
  if (!supabase || useLocal) return localMenu;
  const { data, error } = await supabase.from('tenant_records')
    .select('value').eq('storage_key', `menu-items:${establishmentId}`).maybeSingle();
  if (error || (data && !Array.isArray(data.value))) {
    throw new Error('Não foi possível atualizar o cardápio para o pagamento.');
  }
  return (data?.value ?? []) as MenuItem[];
}
