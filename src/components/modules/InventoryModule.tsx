import { useEffect, useRef, useState } from 'react';
import { Camera, Package, Plus, Trash2, AlertTriangle, Boxes, History, Upload, X } from 'lucide-react';
import { products as initialProducts, formatCurrency } from '@/mockData';
import { useApp } from '@/store';
import type { InventoryMovement, Product } from '@/types';
import { PERSISTENT_STATE_ERROR_EVENT, syncPersistentState, usePersistentState } from '@/hooks/usePersistentState';
import { commitEmployeeRecords } from '@/lib/atomicEmployeeRecords';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/auth/AuthContext';
import { uploadProductImage } from '@/lib/imageUpload';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CurrencyInput } from '@/components/ui/currency-input';
import { PaginationControls, usePagination } from '@/components/PaginationControls';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { toast } from 'sonner';
import { getUniqueInventoryCategories, resolveInventoryCategory } from '@/lib/inventoryCategories';
import { useLanguage } from '@/i18n';

const NEW_CATEGORY_OPTION = '__new_category__';

type BarcodeDetectorInstance = {
  detect: (video: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
};

type BarcodeDetectorConstructor = {
  new (options?: { formats?: string[] }): BarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
};

function getBarcodeDetector() {
  return (window as Window & { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
}

function BarcodeScannerDialog({
  open,
  onOpenChange,
  onDetected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDetected: (barcode: string) => void;
}) {
  const { t } = useLanguage();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const onDetectedRef = useRef(onDetected);
  const onOpenChangeRef = useRef(onOpenChange);
  onDetectedRef.current = onDetected;
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    let stream: MediaStream | undefined;
    let scanTimer: number | undefined;
    let scanInProgress = false;
    setError('');

    const startCamera = async () => {
      const Detector = getBarcodeDetector();
      if (!Detector) {
        setError('A leitura pela câmera não é compatível com este navegador. Use um leitor USB/Bluetooth ou digite o código.');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Este navegador não permite acessar a câmera. Use um leitor USB/Bluetooth ou digite o código.');
        return;
      }

      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();

      const supportedFormats = await Detector.getSupportedFormats?.();
      const formats = [
        'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf',
      ].filter((format) => !supportedFormats || supportedFormats.includes(format));
      if (formats.length === 0) {
        setError('Este navegador não oferece suporte a formatos de código de barras comuns. Use um leitor USB/Bluetooth ou digite o código.');
        return;
      }
      const detector = new Detector({ formats });
      scanTimer = window.setInterval(async () => {
        if (scanInProgress || !video.videoWidth) return;
        scanInProgress = true;
        try {
          const detections = await detector.detect(video);
          const value = detections.find((detection) => detection.rawValue.trim())?.rawValue.trim();
          if (value) {
            onDetectedRef.current(value);
            onOpenChangeRef.current(false);
          }
        } catch {
          if (!cancelled) {
            setError('Não foi possível ler o código pela câmera. Tente novamente ou use um leitor USB/Bluetooth.');
            if (scanTimer !== undefined) window.clearInterval(scanTimer);
          }
        } finally {
          scanInProgress = false;
        }
      }, 250);
    };

    void startCamera().catch((reason: unknown) => {
      if (!cancelled) {
        setError(reason instanceof Error ? reason.message : 'Não foi possível iniciar a câmera.');
      }
    });

    return () => {
      cancelled = true;
      if (scanTimer !== undefined) window.clearInterval(scanTimer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Ler código de barras')}</DialogTitle>
          <DialogDescription>{t('Posicione o código dentro da imagem. Também é possível usar um leitor USB/Bluetooth no campo de código.')}</DialogDescription>
        </DialogHeader>
        <video ref={videoRef} className="w-full rounded-md bg-black" aria-label={t('Imagem da câmera para leitura do código de barras')} playsInline muted />
        {error && <p role="alert" className="text-sm text-destructive">{t(error)}</p>}
      </DialogContent>
    </Dialog>
  );
}

export function InventoryModule() {
  const { selectedEstablishment } = useApp();
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const establishmentId = selectedEstablishment?.id ?? 'default';
  const defaultProducts = selectedEstablishment?.slug === 'mercadinho-central' ? initialProducts : [];
  const [items, setItems, itemsLoaded, itemsSnapshot] = usePersistentState<Product[]>(
    `inventory:${selectedEstablishment?.id ?? 'default'}`,
    defaultProducts,
  );
  const [movements, setMovements, movementsLoaded, movementsSnapshot] = usePersistentState<InventoryMovement[]>(
    `inventory-movements:${selectedEstablishment?.id ?? 'default'}`,
    [],
  );
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [stock, setStock] = useState('');
  const [minimumStock, setMinimumStock] = useState('5');
  const [categoryChoice, setCategoryChoice] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [unit, setUnit] = useState('un');
  const [barcode, setBarcode] = useState('');
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  const [image, setImage] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [thresholdDrafts, setThresholdDrafts] = useState<Record<string, string>>({});
  const [costDrafts, setCostDrafts] = useState<Record<string, string>>({});
  const [adjustmentAmounts, setAdjustmentAmounts] = useState<Record<string, string>>({});
  const [stockDecreaseProductId, setStockDecreaseProductId] = useState<string | null>(null);
  const [stockDecreaseReason, setStockDecreaseReason] = useState('');
  const imageInputRef = useRef<HTMLInputElement>(null);
  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);

  const commitStock = async (updatedItems: Product[], updatedMovements: InventoryMovement[]) => {
    if (savingRef.current) return false;
    savingRef.current = true;
    try {
      if (supabase && user && !user.isDemo) {
        const operations = [
          { snapshot: { ...itemsSnapshot, value: items }, value: updatedItems, write: true },
          { snapshot: { ...movementsSnapshot, value: movements }, value: updatedMovements, write: true },
        ];
        await commitEmployeeRecords(establishmentId, operations);
        for (const operation of operations) syncPersistentState(operation.snapshot.key, operation.value);
      } else {
        setItems(updatedItems);
        setMovements(updatedMovements);
      }
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Falha ao salvar o estoque.';
      window.dispatchEvent(new CustomEvent(PERSISTENT_STATE_ERROR_EVENT, {
        detail: { key: `inventory:${establishmentId}`, message },
      }));
      return false;
    } finally {
      savingRef.current = false;
    }
  };

  const filtered = items.filter((p) =>
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    p.category.toLowerCase().includes(search.toLowerCase()) ||
    (p.barcode ?? '').toLowerCase().includes(search.trim().toLowerCase())
  );
  const categoryOptions = getUniqueInventoryCategories(items.map((item) => item.category));

  const thresholdFor = (product: Product) => product.minimumStock ?? 24;
  const lowStock = items.filter((product) => product.stock > 0 && product.stock <= thresholdFor(product));
  const outOfStock = items.filter((product) => product.stock <= 0);

  const handleImageUpload = async (file?: File) => {
    if (!file || !user) return;
    if (!selectedEstablishment) {
      toast.error('Selecione uma loja para carregar a foto.');
      return;
    }
    if (!file.type.startsWith('image/')) {
      toast.error('Selecione um arquivo de imagem.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error(t('A imagem deve ter até 8 MB.'));
      return;
    }
    setUploadingImage(true);
    try {
      const imageUrl = await uploadProductImage('product-pictures', establishmentId, Boolean(user.isDemo), file);
      setImage(imageUrl);
      toast.success('Foto carregada com sucesso!');
    } catch (reason) {
      toast.error(reason instanceof Error ? t(reason.message) : t('Não foi possível carregar a foto.'));
    } finally {
      setUploadingImage(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  const clearForm = () => {
    setName('');
    setPrice('');
    setUnitCost('');
    setStock('');
    setMinimumStock('5');
    setCategoryChoice('');
    setNewCategory('');
    setUnit('un');
    setBarcode('');
    setImage('');
  };

  const addProduct = async () => {
    const parsedPrice = Number(price);
    const parsedUnitCost = unitCost.trim() ? Number(unitCost) : undefined;
    const parsedStock = Number(stock);
    const parsedMinimumStock = Number(minimumStock);
    if (!name.trim() || price === '' || stock === '' || minimumStock === '' || !unit.trim()) {
      toast.error(t('Preencha nome, preço, estoque, unidade e limite de alerta'));
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0
      || !Number.isFinite(parsedStock) || parsedStock < 0
      || !Number.isFinite(parsedMinimumStock) || parsedMinimumStock < 0) {
      toast.error(t('Informe valores válidos e não negativos para preço e estoque'));
      return;
    }
    if (parsedUnitCost !== undefined && (!Number.isFinite(parsedUnitCost) || parsedUnitCost < 0)) {
      toast.error(t('O custo unitário deve ser um valor maior ou igual a zero'));
      return;
    }
    const normalizedBarcode = barcode.trim();
    if (normalizedBarcode && items.some((item) => item.barcode?.trim().toLowerCase() === normalizedBarcode.toLowerCase())) {
      toast.error(t('Já existe um produto cadastrado com este código de barras.'));
      return;
    }
    if (categoryChoice === NEW_CATEGORY_OPTION && !newCategory.trim()) {
      toast.error('Informe o nome da nova categoria');
      return;
    }
    const requestedCategory = categoryChoice === NEW_CATEGORY_OPTION
      ? newCategory.trim()
      : categoryChoice || 'Geral';
    const productCategory = resolveInventoryCategory(requestedCategory, categoryOptions);
    const id = globalThis.crypto?.randomUUID?.() ?? `pr${Date.now()}`;
    const newProduct: Product = {
      id,
      name: name.trim(),
      ...(normalizedBarcode ? { barcode: normalizedBarcode } : {}),
      price: parsedPrice,
      unitCost: parsedUnitCost === undefined ? undefined : Math.round(parsedUnitCost * 100) / 100,
      stock: parsedStock,
      minimumStock: parsedMinimumStock,
      category: productCategory,
      unit: unit.trim(),
      image: image.trim() || undefined,
    };
    const updatedItems = [...items, newProduct];
    const updatedMovements: InventoryMovement[] = parsedStock > 0
      ? [...movements, {
        id: globalThis.crypto?.randomUUID?.() ?? `inventory-${Date.now()}`,
        productId: id,
        productName: name.trim(),
        type: 'restock',
        quantity: parsedStock,
        unit: unit.trim(),
        createdAt: new Date().toISOString(),
      }]
      : movements;
    if (!await commitStock(updatedItems, updatedMovements)) return;
    clearForm();
    toast.success('Produto adicionado!');
  };

  const removeProduct = (id: string) => {
    setItems((prev) => prev.filter((p) => p.id !== id));
  };

  const adjustStock = async (id: string, direction: -1 | 1, reason?: string): Promise<boolean> => {
    const product = items.find((item) => item.id === id);
    const quantity = Number(adjustmentAmounts[id] || 1);
    if (!product) return false;
    if (!Number.isFinite(quantity) || quantity <= 0) {
      toast.error('Informe uma quantidade de ajuste maior que zero');
      return false;
    }
    if (direction < 0 && product.stock < quantity) {
      toast.error(t('O ajuste não pode deixar o estoque negativo'));
      return false;
    }
    if (direction < 0 && !reason?.trim()) {
      toast.error('Informe o motivo da perda ou ajuste');
      return false;
    }
    const delta = quantity * direction;
    const updatedItems = items.map((item) => item.id === id ? { ...item, stock: item.stock + delta } : item);
    const updatedMovements: InventoryMovement[] = [...movements, {
      id: globalThis.crypto?.randomUUID?.() ?? `inventory-${Date.now()}`,
      productId: product.id,
      productName: product.name,
      type: delta > 0 ? 'restock' : 'adjustment',
      quantity,
      unit: product.unit,
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
      createdAt: new Date().toISOString(),
    }];
    return commitStock(updatedItems, updatedMovements);
  };

  const confirmStockDecrease = async () => {
    if (!stockDecreaseProductId || !await adjustStock(stockDecreaseProductId, -1, stockDecreaseReason)) return;
    setStockDecreaseProductId(null);
    setStockDecreaseReason('');
  };

  const updateMinimumStock = (productId: string) => {
    const draft = thresholdDrafts[productId];
    const value = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(value) || value < 0) {
      toast.error(t('O limite de alerta deve ser um número igual ou maior que zero'));
      setThresholdDrafts((current) => {
        const next = { ...current };
        delete next[productId];
        return next;
      });
      return;
    }
    setItems((previous) => previous.map((product) => product.id === productId
      ? { ...product, minimumStock: value }
      : product));
    setThresholdDrafts((current) => {
      const next = { ...current };
      delete next[productId];
      return next;
    });
  };

  const updateProductCost = (productId: string) => {
    const draft = costDrafts[productId];
    if (draft === undefined) return;
    const value = draft.trim() === '' ? undefined : Number(draft);
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
      toast.error(t('O custo unitário deve ser um valor maior ou igual a zero'));
      setCostDrafts((current) => ({ ...current, [productId]: String(items.find((item) => item.id === productId)?.unitCost ?? '') }));
      return;
    }
    setItems((previous) => previous.map((product) => product.id === productId
      ? { ...product, unitCost: value === undefined ? undefined : Math.round(value * 100) / 100 }
      : product));
    setCostDrafts((current) => {
      const next = { ...current };
      delete next[productId];
      return next;
    });
  };

  const recentMovements = [...movements].sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  const movementPagination = usePagination(recentMovements, establishmentId);
  const movementLabel: Record<InventoryMovement['type'], string> = {
    sale: 'Venda',
    restock: 'Entrada',
    adjustment: t('Ajuste / saída'),
    return: 'Estorno de venda',
  };

  if (!itemsLoaded || !movementsLoaded) return <p>Carregando estoque...</p>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Package className="h-6 w-6 text-primary" />
          Controle de Estoque
        </h1>
        <p className="text-muted-foreground">Cadastre produtos e acompanhe o estoque</p>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Boxes className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('Total de produtos')}</p>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-50">{items.length}</p>
            </div>
          </div>
        </Card>
        <Card className="p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('Estoque baixo')}</p>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-50">{lowStock.length}</p>
            </div>
          </div>
        </Card>
        <Card className="p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <Package className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('Produtos sem estoque')}</p>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-50">{outOfStock.length}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Add product */}
      <Card className="p-6">
        <h3 className="font-semibold mb-4">{t('Cadastrar Produto')}</h3>
        <div className="grid grid-cols-1 sm:grid-cols-10 gap-3">
          <div className="sm:col-span-2 space-y-1">
            <Label className="text-xs">{t('Nome')}</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Ex: Arroz 5kg')} />
          </div>
          <div className="sm:col-span-2 space-y-1">
            <Label className="text-xs">{t('Código de barras (opcional)')}</Label>
            <div className="flex gap-1">
              <Input
                ref={barcodeInputRef}
                value={barcode}
                onChange={(event) => setBarcode(event.target.value)}
                placeholder={t('Digite ou use um leitor')}
                autoComplete="off"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t('Ler código de barras com a câmera')}
                title={t('Ler código de barras com a câmera')}
                onClick={() => setBarcodeScannerOpen(true)}
              >
                <Camera className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">{t('Leitores USB/Bluetooth também podem digitar neste campo.')}</p>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('Preço (R$)')}</Label>
            <CurrencyInput value={Number(price) || 0} onValueChange={(value) => setPrice(value === null ? '' : String(value))} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('Custo unitário (R$)')}</Label>
            <CurrencyInput value={unitCost.trim() ? Number(unitCost) : null} onValueChange={(value) => setUnitCost(value === null ? '' : String(value))} placeholder={t('Opcional')} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('Estoque')}</Label>
            <Input type="number" min="0" step="0.01" value={stock} onChange={(e) => setStock(e.target.value)} placeholder="48" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('Unidade')}</Label>
            <Input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="un, kg, L..." />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('Alertar com estoque em')}</Label>
            <Input type="number" min="0" step="0.01" value={minimumStock} onChange={(e) => setMinimumStock(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('Categoria')}</Label>
            <select
              aria-label={t('Categoria do produto')}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={categoryChoice}
              onChange={(event) => {
                setCategoryChoice(event.target.value);
                if (event.target.value !== NEW_CATEGORY_OPTION) setNewCategory('');
              }}
            >
              <option value="">{t('Geral (padrão)')}</option>
              {categoryOptions.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
              <option value={NEW_CATEGORY_OPTION}>＋ {t('Nova categoria...')}</option>
            </select>
            {categoryChoice === NEW_CATEGORY_OPTION && (
              <Input
                aria-label={t('Nome da nova categoria')}
                value={newCategory}
                onChange={(event) => setNewCategory(event.target.value)}
                placeholder={t('Ex.: Mercearia')}
                maxLength={60}
              />
            )}
          </div>
        </div>
        <div className="mt-4 space-y-2">
          <Label className="text-xs">{t('Foto do Produto (Opcional)')}</Label>
          <div className="flex gap-2 items-center">
            {image && (
              <div className="relative h-16 w-16 rounded border border-border overflow-hidden">
                <img src={image} alt={t('Pré-visualização')} className="h-full w-full object-cover" />
                <button
                  type="button"
                  onClick={() => setImage('')}
                  className="absolute -top-1.5 -right-1.5 bg-destructive text-white rounded-full p-0.5 hover:bg-destructive/90"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={uploadingImage}
              onClick={() => imageInputRef.current?.click()}
              className="gap-2"
            >
              <Upload className="h-4 w-4" />
              {uploadingImage ? t('Enviando...') : t('Escolher foto')}
            </Button>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handleImageUpload(e.target.files?.[0])}
            />
          </div>
        </div>
        <Button className="mt-3" size="sm" onClick={addProduct} disabled={uploadingImage}>
          <Plus className="h-4 w-4 mr-1" />
          {t('Adicionar produto')}
        </Button>
      </Card>

      {/* Table */}
      <Card className="overflow-hidden">
        <div className="border-b p-4">
          <Input
            placeholder={t('Buscar produto, categoria ou código de barras...')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-xs"
          />
        </div>
        <div className="overflow-x-auto">
          <Table className="block xl:table">
            <TableHeader className="sr-only xl:not-sr-only xl:table-header-group">
              <TableRow className="bg-muted/50">
                <TableHead>{t('Produto')}</TableHead>
                <TableHead>{t('Código de barras')}</TableHead>
                <TableHead>{t('Categoria')}</TableHead>
                <TableHead>{t('Preço')}</TableHead>
                <TableHead>{t('Custo unitário')}</TableHead>
                <TableHead>{t('Estoque')}</TableHead>
                <TableHead>{t('Alerta abaixo de')}</TableHead>
                <TableHead className="text-right">{t('Ações')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="block xl:table-row-group">
              {filtered.map((p) => (
                <TableRow key={p.id} className="block p-3 transition-colors hover:bg-muted/30 xl:table-row xl:p-0">
                  <TableCell className="block px-0 py-2 font-medium xl:table-cell xl:px-3 xl:py-3">
                    <div className="flex items-center gap-2">
                      {p.image && (
                        <img src={p.image} alt={p.name} className="h-8 w-8 shrink-0 rounded object-cover" />
                      )}
                      <span className="min-w-0 break-words">{p.name}</span>
                    </div>
                  </TableCell>
                  <TableCell className="block px-0 py-2 text-xs xl:table-cell xl:px-3 xl:py-3">
                    <span className="mb-1 block font-sans text-xs text-muted-foreground xl:hidden">{t('Código de barras')}</span>
                    <span className="break-all font-mono">{p.barcode || '—'}</span>
                  </TableCell>
                  <TableCell className="block px-0 py-2 xl:table-cell xl:px-3 xl:py-3">
                    <span className="mb-1 block text-xs text-muted-foreground xl:hidden">{t('Categoria')}</span>
                    <Badge variant="secondary">{p.category}</Badge>
                  </TableCell>
                  <TableCell className="block px-0 py-2 xl:table-cell xl:px-3 xl:py-3">
                    <span className="mb-1 block text-xs text-muted-foreground xl:hidden">{t('Preço')}</span>
                    <span className="font-mono">{formatCurrency(p.price)}</span>
                  </TableCell>
                  <TableCell className="block px-0 py-2 xl:table-cell xl:px-3 xl:py-3">
                    <span className="mb-1 block text-xs text-muted-foreground xl:hidden">{t('Custo unitário')}</span>
                    <CurrencyInput
                      aria-label={`${t('Custo unitário para')} ${p.name}`}
                      placeholder={t('Não informado')}
                      value={(costDrafts[p.id] ?? (p.unitCost === undefined ? '' : String(p.unitCost))).trim()
                        ? Number(costDrafts[p.id] ?? p.unitCost)
                        : null}
                      onFocus={() => setCostDrafts((current) => ({ ...current, [p.id]: String(p.unitCost ?? '') }))}
                      onValueChange={(value) => setCostDrafts((current) => ({ ...current, [p.id]: value === null ? '' : String(value) }))}
                      onBlur={() => updateProductCost(p.id)}
                      className="w-28"
                    />
                  </TableCell>
                  <TableCell className="block px-0 py-2 xl:table-cell xl:px-3 xl:py-3">
                    <span className="mb-1 block text-xs text-muted-foreground xl:hidden">{t('Estoque')}</span>
                    <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
                      <Button variant="outline" size="icon" aria-label={`${t('Registrar saída de estoque para')} ${p.name}`} className="h-7 w-7" onClick={() => {
                        setStockDecreaseProductId(p.id);
                        setStockDecreaseReason('');
                      }}>
                        <span className="text-xs">−</span>
                      </Button>
                      <Input
                        type="number"
                        min="0.01"
                        step="0.01"
                        aria-label={`${t('Quantidade de ajuste para')} ${p.name}`}
                        value={adjustmentAmounts[p.id] ?? '1'}
                        onChange={(event) => setAdjustmentAmounts((current) => ({ ...current, [p.id]: event.target.value }))}
                        className="h-7 w-16 px-1 text-center"
                      />
                      <span className={`min-w-16 text-center font-medium ${p.stock <= thresholdFor(p) ? 'text-amber-600' : ''}`}>
                        {p.stock} {p.unit}
                      </span>
                      <Button variant="outline" size="icon" aria-label={`${t('Adicionar estoque para')} ${p.name}`} className="h-7 w-7" onClick={() => adjustStock(p.id, 1)}>
                        <Plus className="h-3 w-3" />
                      </Button>
                      {p.stock <= thresholdFor(p) && (
                        <Badge variant="outline" className="ml-1 rounded-full border border-amber-200/70 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-700">
                          <AlertTriangle className="h-3 w-3 mr-0.5" />
                          {p.stock <= 0 ? t('Sem estoque') : t('Baixo')}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="block px-0 py-2 xl:table-cell xl:px-3 xl:py-3">
                    <span className="mb-1 block text-xs text-muted-foreground xl:hidden">{t('Alerta abaixo de')}</span>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      aria-label={`${t('Limite de alerta para')} ${p.name}`}
                      value={thresholdDrafts[p.id] ?? thresholdFor(p)}
                      onFocus={() => setThresholdDrafts((current) => ({ ...current, [p.id]: String(thresholdFor(p)) }))}
                      onChange={(event) => setThresholdDrafts((current) => ({ ...current, [p.id]: event.target.value }))}
                      onBlur={() => {
                        if (thresholdDrafts[p.id] !== undefined) updateMinimumStock(p.id);
                      }}
                      className="w-24"
                    />
                  </TableCell>
                  <TableCell className="block px-0 py-2 text-right xl:table-cell xl:px-3 xl:py-3">
                    <Button variant="ghost" size="icon" aria-label={`${t('Excluir produto')} ${p.name}`} className="h-8 w-8 text-destructive" onClick={() => removeProduct(p.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
      <BarcodeScannerDialog
        open={barcodeScannerOpen}
        onOpenChange={setBarcodeScannerOpen}
        onDetected={(value) => {
          setBarcode(value);
          barcodeInputRef.current?.focus();
          toast.success(t('Código de barras lido.'));
        }}
      />
      <Dialog open={stockDecreaseProductId !== null} onOpenChange={(open) => {
        if (!open) {
          setStockDecreaseProductId(null);
          setStockDecreaseReason('');
        }
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Registrar saída de estoque')}</DialogTitle>
            <DialogDescription>
              {items.find((item) => item.id === stockDecreaseProductId)?.name}
              {' · '}
              {t('Quantidade')}: {stockDecreaseProductId ? adjustmentAmounts[stockDecreaseProductId] ?? '1' : ''}
              . {t('Informe o motivo para registrar esta perda ou correção no histórico.')}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="stock-decrease-reason">{t('Motivo obrigatório')}</Label>
            <Textarea
              id="stock-decrease-reason"
              autoFocus
              value={stockDecreaseReason}
              onChange={(event) => setStockDecreaseReason(event.target.value)}
              placeholder={t('Ex.: produto quebrado, vencido, perda ou correção de inventário')}
              maxLength={500}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setStockDecreaseProductId(null);
              setStockDecreaseReason('');
            }}>
              {t('Cancelar')}
            </Button>
            <Button onClick={confirmStockDecrease} disabled={!stockDecreaseReason.trim()}>
              {t('Confirmar saída')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Card className="overflow-hidden">
        <div className="flex items-center gap-2 border-b p-4">
          <History className="h-4 w-4 text-primary" />
          <div><h3 className="font-semibold">{t('Histórico de movimentações')}</h3><p className="text-xs text-muted-foreground">{t('Entradas, ajustes, vendas e estornos.')}</p></div>
        </div>
        {recentMovements.length
          ? <div className="divide-y px-4">
            {movementPagination.pageItems.map((movement) => (
              <div key={movement.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div>
                  <p className="font-medium">{movement.productName}</p>
                  <p className="text-xs text-muted-foreground">
                    {t(movementLabel[movement.type])} · {new Date(movement.createdAt).toLocaleString(language)}
                    {movement.reason ? ` · ${t('Motivo')}: ${movement.reason}` : ''}
                  </p>
                </div>
                <span className={movement.type === 'sale' || movement.type === 'adjustment' ? 'font-semibold text-rose-700' : 'font-semibold text-emerald-700'}>
                  {movement.type === 'sale' || movement.type === 'adjustment' ? '−' : '+'}{movement.quantity} {movement.unit}
                </span>
              </div>
            ))}
          </div>
          : <p className="p-6 text-center text-sm text-muted-foreground">{t('Nenhuma movimentação registrada.')}</p>}
        <div className="px-4 pb-4"><PaginationControls pagination={movementPagination} /></div>
      </Card>
    </div>
  );
}
