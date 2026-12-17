import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Headphones, History, MessageCircle, Paperclip, Send, Sparkles, X } from 'lucide-react';
import { useAuth } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SupportAttachmentLink } from '@/components/SupportAttachmentLink';
import { PaginationControls, usePagination } from '@/components/PaginationControls';
import { cn } from '@/lib/utils';
import {
  addSupportMessage,
  appendSupportMessage,
  createSupportConversation,
  getSupportAttachmentMimeType,
  getKitoAnswer,
  listSupportConversations,
  requestHumanSupport,
  subscribeToLocalSupportChanges,
  uploadSupportAttachment,
  waitForKitoResponse,
  type SupportConversation,
} from '@/lib/supportChat';
import { toast } from 'sonner';

export function SupportChat({ establishmentId, establishmentName }: {
  establishmentId: string;
  establishmentName: string;
}) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [history, setHistory] = useState<SupportConversation[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [sending, setSending] = useState(false);
  const [kitoTyping, setKitoTyping] = useState(false);
  const messageListRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadErrorShown = useRef(false);
  const refreshSequence = useRef(0);
  const appliedSequence = useRef(0);
  const closedConversationIds = useRef(new Set<string>());
  const knownConversation = useRef<{
    id: string;
    messageIds: Set<string>;
    adminJoinedAt: string | null;
  } | null>(null);
  const isHuman = Boolean(conversation?.humanRequestedAt && !conversation.closedAt);
  const historicalConversation = history.find((item) => item.id === historyId) ?? null;
  const displayedConversation = showHistory ? historicalConversation : conversation;
  const historyPagination = usePagination(history, `${establishmentId}|${user?.id ?? ''}`);

  const refresh = useCallback(async () => {
    if (!user || user.role === 'super-admin') return;
    const sequence = ++refreshSequence.current;
    try {
      const conversations = await listSupportConversations({
        isDemo: Boolean(user.isDemo),
        isAdmin: false,
        userId: user.id,
        establishmentId,
      });
      if (sequence <= appliedSequence.current) return;
      appliedSequence.current = sequence;
      const sorted = [...conversations].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      const latest = sorted[0] ?? null;
      const current = latest && !latest.closedAt ? latest : null;
      const closed = sorted.filter((item): item is SupportConversation & { closedAt: string } => typeof item.closedAt === 'string')
        .sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt));
      closedConversationIds.current = new Set(closed.map((item) => item.id));
      setHistory(closed);
      const known = knownConversation.current;
      if (known && closedConversationIds.current.has(known.id)) {
        toast.info('O atendimento foi finalizado.');
        setDraft('');
        setFile(null);
      }
      if (current) {
        if (known?.id === current.id) {
          if (current.adminJoinedAt && current.adminJoinedAt !== known.adminJoinedAt) {
            toast.info('Um administrador entrou no atendimento.');
          }
          if (current.messages.some((message) =>
            message.sender === 'admin' && !known.messageIds.has(message.id),
          )) {
            toast.info('Você recebeu uma resposta da equipe de suporte.');
          }
        }
        knownConversation.current = {
          id: current.id,
          messageIds: new Set(current.messages.map((message) => message.id)),
          adminJoinedAt: current.adminJoinedAt,
        };
      } else {
        knownConversation.current = null;
      }
      setConversation(current);
      setLoaded(true);
      setLoadError('');
      loadErrorShown.current = false;
    } catch (error) {
      if (sequence > appliedSequence.current) {
        const message = error instanceof Error ? error.message : 'Não foi possível atualizar o chat.';
        setLoadError(message);
        if (!loadErrorShown.current) {
          toast.error(message);
          loadErrorShown.current = true;
        }
      }
    }
  }, [establishmentId, user]);

  useEffect(() => {
    if (!user || user.role === 'super-admin') return;
    const sequenceRef = refreshSequence;
    const appliedRef = appliedSequence;
    void refresh();
    const intervalId = window.setInterval(() => void refresh(), 4000);
    const unsubscribe = subscribeToLocalSupportChanges(() => void refresh());
    return () => {
      appliedRef.current = ++sequenceRef.current;
      window.clearInterval(intervalId);
      unsubscribe();
    };
  }, [refresh, user]);

  useEffect(() => {
    messageListRef.current?.scrollTo({ top: messageListRef.current.scrollHeight });
  }, [displayedConversation?.id, displayedConversation?.messages.length, open, showHistory]);

  if (!user || user.role === 'super-admin') return null;

  const ensureConversation = async () => {
    if (conversation && !conversation.closedAt) return conversation;
    const created = await createSupportConversation({
      isDemo: Boolean(user.isDemo),
      establishmentId,
      establishmentName,
      userId: user.id,
      userName: user.displayName,
    });
    appliedSequence.current = ++refreshSequence.current;
    knownConversation.current = {
      id: created.id,
      messageIds: new Set(),
      adminJoinedAt: created.adminJoinedAt,
    };
    setConversation(created);
    return created;
  };

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if ((!body && !file) || sending || !loaded) return;
    setSending(true);
    setDraft('');
    const selectedFile = file;
    let activeConversation: SupportConversation | null = null;
    setFile(null);
    try {
      activeConversation = await ensureConversation();
      const activeId = activeConversation.id;
      const attachment = selectedFile
        ? await uploadSupportAttachment({
            isDemo: Boolean(user.isDemo),
            conversationId: activeId,
            file: selectedFile,
          })
        : null;
      const sentMessage = await addSupportMessage({
        isDemo: Boolean(user.isDemo),
        conversationId: activeConversation.id,
        sender: 'merchant',
        senderId: user.id,
        senderName: user.displayName,
        body,
        attachment,
      });
      setConversation((current) => current && current.id === activeId
        ? appendSupportMessage(current, sentMessage)
        : current);
      if (body && (!activeConversation.humanRequestedAt || activeConversation.closedAt)) {
        setKitoTyping(true);
        await waitForKitoResponse();
        await addSupportMessage({
          isDemo: Boolean(user.isDemo),
          conversationId: activeId,
          sender: 'ai',
          senderId: user.id,
          senderName: 'Kito AI',
          body: getKitoAnswer(body),
        });
      }
      await refresh();
    } catch (error) {
      await refresh();
      if (!activeConversation || !closedConversationIds.current.has(activeConversation.id)) {
        setDraft(body);
        setFile(selectedFile);
      }
      toast.error(error instanceof Error ? error.message : 'Não foi possível enviar a mensagem.');
    } finally {
      setKitoTyping(false);
      setSending(false);
    }
  };

  const askForHuman = async () => {
    if (!loaded || sending) return;
    setSending(true);
    try {
      const activeConversation = await ensureConversation();
      if (activeConversation.humanRequestedAt) return;
      await requestHumanSupport({ isDemo: Boolean(user.isDemo), conversationId: activeConversation.id });
      await addSupportMessage({
        isDemo: Boolean(user.isDemo),
        conversationId: activeConversation.id,
        sender: 'system',
        senderId: user.id,
        senderName: 'Kito PDV',
        body: `${user.displayName} solicitou atendimento humano.`,
      });
      await refresh();
      toast.success('Solicitação enviada ao administrador.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível solicitar atendimento.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="relative z-40 flex shrink-0 justify-end">
      {open && (
        <Card className="absolute right-0 top-full mt-2 flex h-[min(34rem,calc(100vh-7rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden shadow-xl supports-[height:100dvh]:h-[min(34rem,calc(100dvh-7rem))]">
          <div className="flex items-center justify-between border-b p-4">
            <div className="flex items-center gap-2">
              {showHistory ? <History className="h-5 w-5 text-primary" /> : isHuman ? <Headphones className="h-5 w-5 text-primary" /> : <Sparkles className="h-5 w-5 text-primary" />}
              <div>
                <p className="font-semibold">{showHistory ? 'Histórico de atendimentos' : isHuman ? 'Suporte Humano' : 'Kito AI'}</p>
                <p className="text-xs text-muted-foreground">{establishmentName}</p>
              </div>
            </div>
            <div className="flex items-center">
              {showHistory ? <Button type="button" variant="ghost" size="icon" aria-label={historyId ? 'Voltar ao histórico' : 'Voltar ao chat'} onClick={() => historyId ? setHistoryId(null) : setShowHistory(false)}><ArrowLeft className="h-4 w-4" /></Button>
                : <Button type="button" variant="ghost" size="icon" aria-label="Histórico de atendimentos" title="Histórico de atendimentos" disabled={!loaded} onClick={() => setShowHistory(true)}><History className="h-4 w-4" /></Button>}
              <Button type="button" variant="ghost" size="icon" aria-label="Fechar chat" onClick={() => setOpen(false)}><X className="h-4 w-4" /></Button>
            </div>
          </div>

          <div ref={messageListRef} className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className="space-y-3">
              {loadError && <div role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                <p>{loadError}</p>
                <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void refresh()}>Tentar novamente</Button>
              </div>}
              {!loaded && !loadError && <p className="text-sm text-muted-foreground">Carregando atendimento...</p>}
              {showHistory && !historicalConversation && <>
                <p className="text-sm text-muted-foreground">Atendimentos finalizados, disponíveis somente para consulta.</p>
                {historyPagination.pageItems.map((item) => <button key={item.id} type="button" onClick={() => setHistoryId(item.id)}
                  className="w-full rounded-lg border p-3 text-left text-sm hover:bg-muted">
                  <span className="block font-medium">Finalizado em {new Date(item.closedAt ?? item.createdAt).toLocaleString('pt-BR')}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.messages.at(-1)?.body ?? 'Sem mensagens'}</span>
                </button>)}
                {!history.length && <p className="text-sm text-muted-foreground">Nenhum atendimento anterior.</p>}
                <PaginationControls pagination={historyPagination} />
              </>}
              {showHistory && historicalConversation && <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">Atendimento finalizado · somente leitura</p>}
              {loaded && !showHistory && !conversation?.messages.length && (
                <div className="rounded-lg bg-muted p-3 text-sm">
                  Olá, {user.displayName}! Sou o Kito AI. Pergunte como encontrar ou usar uma parte do aplicativo.
                </div>
              )}
              {!showHistory && conversation?.humanRequestedAt && (
                <p className="rounded-md bg-primary/10 px-3 py-2 text-xs text-primary">
                  {conversation.closedAt ? 'Este atendimento foi finalizado. Envie uma nova mensagem para iniciar outro.' : 'Esta conversa está com o Suporte Humano.'}
                </p>
              )}
              {!showHistory && conversation?.adminJoinedAt && conversation.humanRequestedAt && (
                <p className="rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-950/50 dark:text-sky-100">
                  A equipe de suporte entrou nesta conversa.
                </p>
              )}
              {displayedConversation?.messages.map((message) => (
                <div key={message.id} className={cn(
                  'max-w-[90%] rounded-lg px-3 py-2 text-sm',
                  message.sender === 'merchant' ? 'ml-auto bg-primary text-primary-foreground' : 'bg-muted',
                  message.sender === 'admin' && 'border border-sky-200 bg-sky-50 text-slate-800 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-50',
                  message.sender === 'system' && 'mx-auto max-w-full bg-transparent text-center text-xs text-muted-foreground',
                )}>
                  {message.sender !== 'merchant' && message.sender !== 'system' && (
                    <p className="mb-1 text-[11px] font-semibold opacity-75">
                      {message.sender === 'admin' ? 'Equipe de suporte' : message.senderName}
                    </p>
                  )}
                  <p className="whitespace-pre-wrap">{message.body}</p>
                  {message.attachment && <SupportAttachmentLink attachment={message.attachment} isDemo={Boolean(user.isDemo)} />}
                </div>
              ))}
              {!showHistory && ((kitoTyping && !isHuman) || (
                conversation?.adminTypingAt
                && !conversation.closedAt
                && Date.now() - Date.parse(conversation.adminTypingAt) < 12_000
              )) ? (
                <div className="flex w-fit items-center gap-1.5 rounded-lg bg-muted px-3 py-3" role="status" aria-label={isHuman ? 'Administrador está digitando' : 'Kito AI está digitando'}>
                  {[0, 1, 2].map((dot) => (
                    <span
                      key={dot}
                      className="typing-dot h-2 w-2 rounded-full bg-muted-foreground"
                      style={{ animationDelay: `${dot * 180}ms` }}
                    />
                  ))}
                  <span className="sr-only">{isHuman ? 'Administrador está digitando' : 'Kito AI está digitando'}</span>
                </div>
              ) : null}
            </div>
          </div>

          {!showHistory && !isHuman && (
            <div className="border-t px-4 pt-3">
              <Button type="button" variant="outline" size="sm" className="w-full" disabled={sending || !loaded} onClick={() => void askForHuman()}>
                <Headphones className="mr-2 h-4 w-4" />Falar com humano
              </Button>
            </div>
          )}
          {!showHistory && <form onSubmit={(event) => void sendMessage(event)} className="flex gap-2 p-4">
            <Input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Digite sua dúvida..." maxLength={1000} aria-label="Mensagem do chat" disabled={!loaded} />
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
              className="sr-only"
              aria-label="Anexar PDF ou JPEG"
              onChange={(event) => {
                const selectedFile = event.target.files?.[0];
                event.target.value = '';
                if (!selectedFile) return;
                try {
                  getSupportAttachmentMimeType(selectedFile);
                  setFile(selectedFile);
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : 'Não foi possível anexar o arquivo.');
                }
              }}
            />
            <Button type="button" size="icon" variant="outline" aria-label="Anexar PDF ou JPEG" disabled={sending || !loaded} onClick={() => fileInputRef.current?.click()}>
              <Paperclip className="h-4 w-4" />
            </Button>
            {file && <span className="sr-only" aria-live="polite">Anexo selecionado: {file.name}</span>}
            <Button type="submit" size="icon" aria-label="Enviar mensagem" disabled={(!draft.trim() && !file) || sending || !loaded}><Send className="h-4 w-4" /></Button>
          </form>}
          {!showHistory && file && (
            <div className="flex items-center justify-between border-t px-4 py-2 text-xs text-muted-foreground">
              <span className="truncate">{file.name}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => setFile(null)}>Remover</Button>
            </div>
          )}
        </Card>
      )}
      <Button type="button" className="h-9 rounded-full px-4" onClick={() => setOpen((value) => !value)}>
        {open ? <X className="mr-2 h-4 w-4" /> : <MessageCircle className="mr-2 h-4 w-4" />}
        {open ? 'Fechar' : 'Ajuda'}
      </Button>
    </div>
  );
}
