import { useRef, useState } from 'react';
import {
  UtensilsCrossed, Plus, Trash2, Copy, Check, ExternalLink,
  MessageCircle, Image as ImageIcon, DollarSign, Pencil, ChevronUp, ChevronDown, X, Upload,
} from 'lucide-react';
import { useApp } from '@/store';
import { useAuth } from '@/auth/AuthContext';
import { menuItems as initialItems, menuCategories as initialCats, products as initialProducts, formatCurrency } from '@/mockData';
import type { MenuItem, MenuCategory, MenuIngredient, Product } from '@/types';
import { usePersistentState } from '@/hooks/usePersistentState';
import { uploadProductImage } from '@/lib/imageUpload';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CurrencyInput } from '@/components/ui/currency-input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';

export function MenuModule() {
  const { selectedEstablishment, viewPublicPage } = useApp();
  const [tab, setTab] = useState('items');

  if (!selectedEstablishment) return null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <UtensilsCrossed className="h-6 w-6 text-primary" />
            Cardápio Digital
          </h1>
          <p className="text-muted-foreground">Cadastre itens e receba pedidos via WhatsApp</p>
        </div>
        <div className="flex items-center gap-2">
          <CopyLinkButton slug={selectedEstablishment.slug} />
          <Button size="sm" onClick={() => viewPublicPage(selectedEstablishment.slug, 'menu')}>
            <ExternalLink className="h-4 w-4 mr-1" />
            Ver cardápio público
          </Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="items">Itens do Cardápio</TabsTrigger>
          <TabsTrigger value="categories">Categorias</TabsTrigger>
          <TabsTrigger value="whatsapp">WhatsApp</TabsTrigger>
        </TabsList>

        <TabsContent value="items" className="mt-4">
          <ItemsTab />
        </TabsContent>
        <TabsContent value="categories" className="mt-4">
          <CategoriesTab />
        </TabsContent>
        <TabsContent value="whatsapp" className="mt-4">
          <WhatsAppTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function CopyLinkButton({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);
  const link = `cardapio/${slug}`;
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        navigator.clipboard?.writeText(link);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
        toast.success('Link copiado!');
      }}
    >
      {copied ? <Check className="h-4 w-4 text-emerald-600 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
      {link}
    </Button>
  );
}

function ItemsTab() {
  const { selectedEstablishment } = useApp();
  const { user } = useAuth();
  const isBurgerHouse = selectedEstablishment?.slug === 'burger-house';
  const [items, setItems] = usePersistentState<MenuItem[]>(
    `menu-items:${selectedEstablishment?.id ?? 'default'}`,
    isBurgerHouse ? initialItems : [],
  );
  const [inventory, , inventoryLoaded] = usePersistentState<Product[]>(
    `inventory:${selectedEstablishment?.id ?? 'default'}`,
    selectedEstablishment?.slug === 'mercadinho-central' ? initialProducts : [],
    { readOnly: true },
  );
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [price, setPrice] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [cat, setCat] = useState(initialCats[0]?.name ?? '');
  const [image, setImage] = useState('');
  const [ingredients, setIngredients] = useState<MenuIngredient[]>([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const clearForm = () => {
    setEditingId(null);
    setName('');
    setDesc('');
    setPrice('');
    setUnitCost('');
    setImage('');
    setIngredients([]);
    setCat(initialCats[0]?.name ?? '');
    setEditorOpen(false);
  };

  const addItem = () => {
    setEditingId(null);
    setName('');
    setDesc('');
    setPrice('');
    setUnitCost('');
    setImage('');
    setIngredients([]);
    setCat(initialCats[0]?.name ?? '');
    setEditorOpen(true);
  };

  const handleImageUpload = async (file?: File) => {
    if (!file || !user) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Selecione um arquivo de imagem.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error('A imagem deve ter até 8 MB.');
      return;
    }
    if (!selectedEstablishment) {
      toast.error('Selecione uma loja para carregar a foto.');
      return;
    }
    setUploadingImage(true);
    try {
      const imageUrl = await uploadProductImage('product-images', selectedEstablishment.id, Boolean(user.isDemo), file);
      setImage(imageUrl);
      toast.success('Foto carregada com sucesso!');
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Não foi possível carregar a foto.');
    } finally {
      setUploadingImage(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  const saveItem = () => {
    const numericPrice = Number(price);
    const numericUnitCost = unitCost.trim() ? Number(unitCost) : undefined;
    if (!name.trim() || !Number.isFinite(numericPrice) || numericPrice <= 0) {
      toast.error('Informe nome e um preço maior que zero');
      return;
    }
    if (numericUnitCost !== undefined && (!Number.isFinite(numericUnitCost) || numericUnitCost < 0)) {
      toast.error('O custo deve ser um valor maior ou igual a zero');
      return;
    }
    if (ingredients.some((ingredient) => !ingredient.productId || !Number.isFinite(ingredient.quantity) || ingredient.quantity <= 0)) {
      toast.error('Selecione cada ingrediente e informe uma quantidade maior que zero.');
      return;
    }
    if (new Set(ingredients.map((ingredient) => ingredient.productId)).size !== ingredients.length) {
      toast.error('Cada produto do estoque pode aparecer apenas uma vez na ficha técnica.');
      return;
    }
    if (ingredients.some((ingredient) => !inventory.some((product) => product.id === ingredient.productId))) {
      toast.error('Um ingrediente não está mais cadastrado no estoque. Atualize a ficha técnica.');
      return;
    }
    const nextItem: MenuItem = {
      id: editingId ?? `m${Date.now()}`,
      name: name.trim(),
      description: desc.trim(),
      price: Math.round(numericPrice * 100) / 100,
      unitCost: numericUnitCost === undefined ? undefined : Math.round(numericUnitCost * 100) / 100,
      category: cat.trim(),
      image: image.trim(),
      ...(ingredients.length ? { ingredients: ingredients.map((ingredient) => ({ ...ingredient })) } : {}),
    };
    setItems((current) => editingId
      ? current.map((item) => item.id === editingId ? nextItem : item)
      : [...current, nextItem]);
    clearForm();
    toast.success(editingId ? 'Item atualizado!' : 'Item adicionado!');
  };

  const submitItem = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    saveItem();
  };

  const editItem = (item: MenuItem) => {
    setEditingId(item.id);
    setName(item.name);
    setDesc(item.description);
    setPrice(String(item.price));
    setUnitCost(item.unitCost === undefined ? '' : String(item.unitCost));
    setCat(item.category);
    setImage(item.image);
    setIngredients(item.ingredients?.map((ingredient) => ({ ...ingredient })) ?? []);
    setEditorOpen(true);
  };

  const moveItem = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= items.length) return;
    setItems((current) => {
      const reordered = [...current];
      [reordered[index], reordered[nextIndex]] = [reordered[nextIndex], reordered[index]];
      return reordered;
    });
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    if (editingId === id) clearForm();
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <div className="flex items-center justify-between gap-3">
        <div><h3 className="font-semibold">Itens do cardápio</h3><p className="text-sm text-muted-foreground">Edite valores e detalhes sem sair da lista.</p></div>
        <Button type="button" onClick={addItem}><Plus className="mr-1 h-4 w-4" />Novo item</Button>
      </div>
      <div className="space-y-2">
        {items.map((item, index) => (
          <Card key={item.id} className="p-3 flex flex-wrap items-center gap-3 hover:shadow-sm transition-shadow">
            <div className="h-16 w-16 rounded-lg overflow-hidden bg-muted shrink-0">
              {item.image ? (
                <img src={item.image} alt={item.name} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                  <ImageIcon className="h-6 w-6" />
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <p className="font-medium truncate">{item.name}</p>
                <Badge variant="secondary" className="text-[10px]">{item.category}</Badge>
              </div>
              <p className="text-sm text-muted-foreground truncate">{item.description}</p>
            </div>
            <div className="ml-auto flex items-center gap-1 shrink-0">
              <span className="font-bold text-primary">{formatCurrency(item.price)}</span>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={index === 0} onClick={() => moveItem(index, -1)} aria-label={`Mover ${item.name} para cima`}><ChevronUp className="h-4 w-4" /></Button>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={index === items.length - 1} onClick={() => moveItem(index, 1)} aria-label={`Mover ${item.name} para baixo`}><ChevronDown className="h-4 w-4" /></Button>
              <Button type="button" variant="outline" size="sm" onClick={() => editItem(item)}><Pencil className="mr-1 h-3.5 w-3.5" />Editar</Button>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => removeItem(item.id)} aria-label={`Excluir ${item.name}`}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </Card>
        ))}
      </div>

      <Dialog open={editorOpen} onOpenChange={(open) => { if (!open) clearForm(); }}>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Editar item do cardápio' : 'Adicionar item ao cardápio'}</DialogTitle>
            <DialogDescription>As alterações serão refletidas na lista do cardápio e no caixa desta loja.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitItem} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm font-medium">Nome<Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex: Cheeseburger" required /></label>
              <label className="space-y-1 text-sm font-medium">Preço (R$)<CurrencyInput value={Number(price) || 0} onValueChange={(value) => setPrice(value === null ? '' : String(value))} required /></label>
              <label className="space-y-1 text-sm font-medium">Custo unitário (R$)<CurrencyInput value={unitCost.trim() ? Number(unitCost) : null} onValueChange={(value) => setUnitCost(value === null ? '' : String(value))} placeholder="Opcional" /><span className="block text-xs font-normal text-muted-foreground">Usado apenas nos relatórios internos.</span></label>
              <label className="space-y-1 text-sm font-medium sm:col-span-2">Descrição<Input value={desc} onChange={(event) => setDesc(event.target.value)} placeholder="Ingredientes e detalhes" /></label>
              <label className="space-y-1 text-sm font-medium">Categoria<Input value={cat} onChange={(event) => setCat(event.target.value)} placeholder="Burgers" /></label>
              <div className="space-y-2 sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">Ficha técnica / ingredientes</p>
                    <p className="text-xs font-normal text-muted-foreground">A quantidade usa a unidade cadastrada no estoque e será baixada ao registrar a venda.</p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!inventoryLoaded || !inventory.length}
                    onClick={() => setIngredients((current) => [...current, { productId: '', quantity: 1 }])}
                  >
                    <Plus className="mr-1 h-4 w-4" />Ingrediente
                  </Button>
                </div>
                {!inventoryLoaded && <p className="text-xs text-muted-foreground">Carregando estoque...</p>}
                {inventoryLoaded && !inventory.length && <p className="text-xs text-muted-foreground">Cadastre produtos no estoque antes de criar a ficha técnica.</p>}
                {ingredients.map((ingredient, index) => {
                  const product = inventory.find((entry) => entry.id === ingredient.productId);
                  return (
                    <div key={`${ingredient.productId}-${index}`} className="flex items-center gap-2">
                      <select
                        aria-label={`Ingrediente ${index + 1}`}
                        className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
                        value={ingredient.productId}
                        onChange={(event) => setIngredients((current) => current.map((entry, entryIndex) => entryIndex === index
                          ? { ...entry, productId: event.target.value }
                          : entry))}
                      >
                        <option value="">Selecione do estoque</option>
                        {inventory.map((entry) => (
                          <option key={entry.id} value={entry.id}>{entry.name} ({entry.unit})</option>
                        ))}
                      </select>
                      <Input
                        aria-label={`Quantidade do ingrediente ${index + 1}`}
                        type="number"
                        min="0.001"
                        step="0.001"
                        className="w-24"
                        value={ingredient.quantity}
                        onChange={(event) => setIngredients((current) => current.map((entry, entryIndex) => entryIndex === index
                          ? { ...entry, quantity: Number(event.target.value) }
                          : entry))}
                      />
                      <span className="w-10 text-xs text-muted-foreground">{product?.unit ?? 'un.'}</span>
                      <Button type="button" variant="ghost" size="icon" aria-label={`Remover ingrediente ${index + 1}`} onClick={() => setIngredients((current) => current.filter((_, entryIndex) => entryIndex !== index))}>
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  );
                })}
              </div>
              <div className="space-y-1 text-sm font-medium">
                Foto do produto
                <div className="flex gap-2">
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(event) => void handleImageUpload(event.target.files?.[0])}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    disabled={uploadingImage}
                    onClick={() => imageInputRef.current?.click()}
                  >
                    <Upload className="mr-1 h-4 w-4" />
                    {uploadingImage ? 'Enviando...' : 'Escolher foto'}
                  </Button>
                  {image && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setImage('')}
                      title="Remover foto"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                {image && (
                  <div className="mt-2 rounded-lg overflow-hidden bg-muted h-32 w-full">
                    <img src={image} alt="Preview" className="h-full w-full object-cover" />
                  </div>
                )}
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={clearForm}><X className="mr-1 h-4 w-4" />Cancelar</Button>
              <Button type="submit">{editingId ? 'Salvar alterações' : 'Adicionar item'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CategoriesTab() {
  const { selectedEstablishment } = useApp();
  const isBurgerHouse = selectedEstablishment?.slug === 'burger-house';
  const [cats, setCats] = usePersistentState<MenuCategory[]>(
    `menu-categories:${selectedEstablishment?.id ?? 'default'}`,
    isBurgerHouse ? initialCats : [],
  );
  const [, setItems] = usePersistentState<MenuItem[]>(
    `menu-items:${selectedEstablishment?.id ?? 'default'}`,
    isBurgerHouse ? initialItems : [],
  );
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const save = () => {
    const normalizedName = name.trim();
    if (!normalizedName) { toast.error('Informe o nome'); return; }
    if (cats.some((category) => category.name.toLowerCase() === normalizedName.toLowerCase() && category.id !== editingId)) {
      toast.error('Já existe uma categoria com esse nome'); return;
    }
    if (editingId) {
      const previousName = cats.find((category) => category.id === editingId)?.name;
      setCats((current) => current.map((category) => category.id === editingId ? { ...category, name: normalizedName } : category));
      if (previousName) setItems((current) => current.map((item) => item.category === previousName ? { ...item, category: normalizedName } : item));
      toast.success('Categoria atualizada!');
    } else {
      setCats((current) => [...current, { id: `c${Date.now()}`, name: normalizedName }]);
      toast.success('Categoria adicionada!');
    }
    setEditingId(null); setName('');
  };

  const remove = (id: string) => {
    const category = cats.find((item) => item.id === id);
    setCats((prev) => prev.filter((c) => c.id !== id));
    if (category) setItems((current) => current.map((item) => item.category === category.name ? { ...item, category: '' } : item));
    if (editingId === id) { setEditingId(null); setName(''); }
  };

  const move = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= cats.length) return;
    setCats((current) => {
      const reordered = [...current];
      [reordered[index], reordered[nextIndex]] = [reordered[nextIndex], reordered[index]];
      return reordered;
    });
  };

  return (
    <div className="space-y-4 max-w-2xl">
      <Card className="p-5">
        <h3 className="font-semibold mb-4">{editingId ? 'Editar Categoria' : 'Adicionar Categoria'}</h3>
        <div className="flex gap-3">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: Sobremesas" />
          <Button onClick={save} size="sm">
            {editingId ? <Pencil className="mr-1 h-4 w-4" /> : <Plus className="mr-1 h-4 w-4" />}
            {editingId ? 'Salvar' : 'Adicionar'}
          </Button>
          {editingId && <Button type="button" size="icon" variant="outline" onClick={() => { setEditingId(null); setName(''); }} aria-label="Cancelar edição"><X className="h-4 w-4" /></Button>}
        </div>
      </Card>
      <div className="space-y-2">
        {cats.map((c, index) => (
          <Card key={c.id} className="flex items-center gap-2 p-3">
            <span className="min-w-0 flex-1 font-medium">{c.name}</span>
            <Button type="button" size="icon" variant="ghost" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Mover categoria ${c.name} para cima`}><ChevronUp className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant="ghost" disabled={index === cats.length - 1} onClick={() => move(index, 1)} aria-label={`Mover categoria ${c.name} para baixo`}><ChevronDown className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant="ghost" onClick={() => { setEditingId(c.id); setName(c.name); }} aria-label={`Editar categoria ${c.name}`}><Pencil className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant="ghost" className="text-destructive" onClick={() => remove(c.id)} aria-label={`Excluir categoria ${c.name}`}><Trash2 className="h-4 w-4" /></Button>
          </Card>
        ))}
      </div>
    </div>
  );
}

function WhatsAppTab() {
  const { selectedEstablishment } = useApp();
  const [whatsapp, setWhatsapp] = useState(selectedEstablishment?.whatsapp ?? '');

  return (
    <div className="max-w-2xl space-y-4">
      <Card className="p-5 space-y-4">
        <h3 className="font-semibold flex items-center gap-2">
          <MessageCircle className="h-4 w-4 text-emerald-600" />
          WhatsApp para Pedidos
        </h3>
        <div className="space-y-1">
          <Label>Número do WhatsApp</Label>
          <Input
            value={whatsapp}
            onChange={(e) => setWhatsapp(e.target.value)}
            placeholder="5511999999999"
          />
          <p className="text-xs text-muted-foreground">
            Os pedidos do cardápio digital serão enviados para este número com todos os itens e o total.
          </p>
        </div>
        <Button onClick={() => toast.success('WhatsApp configurado!')}>
          Salvar
        </Button>
      </Card>

      <Card className="p-5">
        <h3 className="font-semibold mb-3 flex items-center gap-2">
          <DollarSign className="h-4 w-4 text-primary" />
          Como Funciona o Fluxo de Pedidos
        </h3>
        <ol className="space-y-2 text-sm text-muted-foreground">
          <li className="flex gap-2"><Badge variant="outline">1</Badge> O cliente acessa seu link público do cardápio</li>
          <li className="flex gap-2"><Badge variant="outline">2</Badge> Adiciona itens à sacola e revisa o pedido</li>
          <li className="flex gap-2"><Badge variant="outline">3</Badge> Confirma e o app monta uma mensagem com todos os itens</li>
          <li className="flex gap-2"><Badge variant="outline">4</Badge> O cliente é direcionado para o WhatsApp do seu estabelecimento</li>
        </ol>
      </Card>
    </div>
  );
}
