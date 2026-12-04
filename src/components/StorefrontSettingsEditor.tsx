import { useRef, useState } from 'react';
import { ImagePlus, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import type { Establishment, StorefrontSection, StorefrontSettings } from '@/types';
import { getStorefrontSettings, STOREFRONT_SECTION_PRESETS } from '@/lib/storefront';
import { blobToDataUrl, resizeImage } from '@/lib/imageUpload';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/auth/AuthContext';
import { useApp } from '@/store';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { useLanguage } from '@/i18n';

export function StorefrontSettingsEditor({ establishment }: { establishment: Establishment }) {
  const { updateEstablishment } = useApp();
  const { user } = useAuth();
  const { t } = useLanguage();
  const [settings, setSettings] = useState<StorefrontSettings>(() => getStorefrontSettings(establishment.theme.storefront));
  const [saving, setSaving] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const coverInputRef = useRef<HTMLInputElement>(null);

  const updateSection = (id: string, updates: Partial<StorefrontSection>) => {
    setSettings((current) => ({
      ...current,
      sections: current.sections.map((section) => section.id === id ? { ...section, ...updates } : section),
    }));
  };

  const chooseCover = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error(t('Selecione um arquivo de imagem.'));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error(t('A imagem deve ter até 8 MB.'));
      return;
    }

    setUploadingCover(true);
    try {
      const imageBlob = await resizeImage(file, 1200);
      if (imageBlob.size > 2 * 1024 * 1024) {
        throw new Error(t('A imagem ficou maior que 2 MB após a otimização. Escolha uma imagem menor.'));
      }
      let coverImage: string;
      if (supabase && user && !user.isDemo) {
        const path = `${establishment.id}/cover-${crypto.randomUUID()}.jpg`;
        const { error } = await supabase.storage.from('establishment-logos').upload(path, imageBlob, {
          contentType: 'image/jpeg',
          upsert: true,
        });
        if (error) throw error;
        coverImage = supabase.storage.from('establishment-logos').getPublicUrl(path).data.publicUrl;
      } else {
        coverImage = await blobToDataUrl(imageBlob);
      }
      setSettings((current) => ({ ...current, template: 'custom', coverImage }));
      toast.success(t('Capa carregada. Salve para aplicar à página.'));
    } catch (reason) {
      toast.error(reason instanceof Error ? t(reason.message) : t('Não foi possível carregar a imagem.'));
    } finally {
      setUploadingCover(false);
      if (coverInputRef.current) coverInputRef.current.value = '';
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await updateEstablishment(establishment.id, {
        theme: { ...establishment.theme, storefront: settings },
      });
      toast.success(t('Página pública salva!'));
    } catch (reason) {
      toast.error(reason instanceof Error ? t(reason.message) : t('Não foi possível salvar a página pública.'));
    } finally {
      setSaving(false);
    }
  };

  const reset = () => setSettings(getStorefrontSettings());
  const addCustomSection = () => {
    const id = `custom-${globalThis.crypto?.randomUUID?.() ?? Date.now()}`;
    setSettings((current) => ({
      ...current,
      sections: [...current.sections, { id, type: 'custom', title: t('Nova seção'), enabled: true, content: '' }],
    }));
  };
  const removeCustomSection = (id: string) => {
    setSettings((current) => ({ ...current, sections: current.sections.filter((section) => section.id !== id) }));
  };

  return (
    <Card className="space-y-6 p-6">
      <div>
        <h2 className="text-lg font-semibold">{t('Aparência e conteúdo')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('Essas escolhas aparecem tanto no cardápio/delivery quanto na página de agendamento.')}</p>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t('Modelo visual')}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            ['standard', t('Padrão da plataforma'), t('Mantém o visual simples e familiar do PDV.')],
            ['custom', t('Personalizado'), t('Usa a capa e a frase escolhidas para destacar sua marca.')],
          ] as const).map(([value, title, description]) => (
            <label key={value} className="flex cursor-pointer gap-3 rounded-xl border p-4">
              <input
                type="radio"
                name="storefront-template"
                checked={settings.template === value}
                onChange={() => setSettings((current) => ({ ...current, template: value }))}
              />
              <span><span className="block text-sm font-medium">{title}</span><span className="mt-1 block text-xs text-muted-foreground">{description}</span></span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="space-y-4 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Label>{t('Foto de capa')}</Label>
            <p className="mt-1 text-xs text-muted-foreground">{t('Imagem otimizada em JPEG, até 2 MB. O modelo personalizado usa a foto como banner.')}</p>
          </div>
          <input ref={coverInputRef} type="file" accept="image/*" className="sr-only" onChange={(event) => void chooseCover(event.target.files?.[0])} />
          <div className="flex gap-2">
            {settings.coverImage && <Button type="button" variant="outline" size="sm" onClick={() => setSettings((current) => ({ ...current, coverImage: '' }))}>{t('Remover foto')}</Button>}
            <Button type="button" variant="outline" size="sm" disabled={uploadingCover} onClick={() => coverInputRef.current?.click()}>
              {settings.coverImage ? <ImagePlus className="mr-2 h-4 w-4" /> : <Upload className="mr-2 h-4 w-4" />}
              {uploadingCover ? t('Carregando...') : settings.coverImage ? t('Trocar foto') : t('Escolher foto')}
            </Button>
          </div>
        </div>
        {settings.coverImage && <img src={settings.coverImage} alt="Prévia da foto de capa" className="h-36 w-full rounded-lg object-cover sm:h-48" />}
        <div className="space-y-1.5">
          <Label htmlFor="storefront-tagline">{t('Frase de apresentação')}</Label>
          <Input id="storefront-tagline" value={settings.tagline} onChange={(event) => setSettings((current) => ({ ...current, tagline: event.target.value }))} placeholder="Ex.: Feito com carinho para você" maxLength={160} />
        </div>
      </div>

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">{t('Seções opcionais')}</h3>
            <p className="mt-1 text-xs text-muted-foreground">{t('Ative apenas o que quiser mostrar. As seções ficam disponíveis nas duas páginas públicas.')}</p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={addCustomSection}><Plus className="mr-2 h-4 w-4" />{t('Criar seção')}</Button>
        </div>

        {settings.sections.map((section) => {
          const isPreset = STOREFRONT_SECTION_PRESETS.some((preset) => preset.id === section.id);
          return (
            <section key={section.id} className="space-y-3 rounded-xl border p-4">
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={section.enabled} onChange={(event) => updateSection(section.id, { enabled: event.target.checked })} />
                  {t(section.title)}
                </label>
                {!isPreset && <Button type="button" size="icon" variant="ghost" aria-label={`Remover ${section.title}`} onClick={() => removeCustomSection(section.id)}><Trash2 className="h-4 w-4" /></Button>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`${section.id}-title`}>{t('Título')}</Label>
                <Input id={`${section.id}-title`} value={t(section.title)} onChange={(event) => updateSection(section.id, { title: event.target.value })} maxLength={60} />
              </div>

              {(section.type === 'about' || section.type === 'info' || section.type === 'custom') && (
                <div className="space-y-1.5">
                  <Label htmlFor={`${section.id}-content`}>{section.type === 'about' ? t('Apresente sua empresa') : t('Texto')}</Label>
                  <Textarea id={`${section.id}-content`} value={section.content} onChange={(event) => updateSection(section.id, { content: event.target.value })} rows={3} maxLength={1000} placeholder={t('Escreva uma breve descrição...')} />
                </div>
              )}

              {section.type === 'social' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {([
                    ['instagram', 'Instagram'],
                    ['facebook', 'Facebook'],
                    ['tiktok', 'TikTok'],
                    ['website', 'Site'],
                  ] as const).map(([field, label]) => (
                    <div key={field} className="space-y-1.5">
                      <Label htmlFor={`${section.id}-${field}`}>{t(label)}</Label>
                      <Input id={`${section.id}-${field}`} type="url" value={section[field] ?? ''} onChange={(event) => updateSection(section.id, { [field]: event.target.value })} placeholder="https://" />
                    </div>
                  ))}
                </div>
              )}

              {section.type === 'location' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${section.id}-address`}>{t('Endereço')}</Label>
                    <Input id={`${section.id}-address`} value={section.address ?? ''} onChange={(event) => updateSection(section.id, { address: event.target.value })} placeholder="Rua, número, bairro e cidade" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${section.id}-map`}>{t('Link do mapa')}</Label>
                    <Input id={`${section.id}-map`} type="url" value={section.mapsUrl ?? ''} onChange={(event) => updateSection(section.id, { mapsUrl: event.target.value })} placeholder="https://" />
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button type="button" onClick={() => void save()} disabled={saving || uploadingCover}>{saving ? t('Salvando...') : t('Salvar página pública')}</Button>
        <Button type="button" variant="outline" onClick={reset}><RotateCcw className="mr-2 h-4 w-4" />{t('Restaurar padrão')}</Button>
      </div>
    </Card>
  );
}
