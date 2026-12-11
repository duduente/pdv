import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button, type ButtonProps } from '@/components/ui/button';
import { buildPublicUrl, copyText, type PublicPageType } from '@/lib/publicLinks';
import { useLanguage } from '@/i18n';

export function CopyPublicLinkButton({
  slug, type, label = 'Copiar link', size = 'sm', variant = 'outline', className,
}: {
  slug: string;
  type: PublicPageType;
  label?: string;
  size?: ButtonProps['size'];
  variant?: ButtonProps['variant'];
  className?: string;
}) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await copyText(buildPublicUrl(type, slug));
      setCopied(true);
      toast.success(t('Link copiado!'));
    } catch {
      toast.error(t('Não foi possível copiar o link. Copie o endereço manualmente.'));
    }
  };

  return (
    <Button type="button" variant={variant} size={size} className={className} onClick={() => void copy()}>
      {copied ? <Check className="mr-2 h-4 w-4 text-emerald-600" /> : <Copy className="mr-2 h-4 w-4" />}
      {copied ? t('Copiado!') : t(label)}
    </Button>
  );
}
