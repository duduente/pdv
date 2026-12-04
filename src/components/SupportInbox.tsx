import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Bell, CheckCircle2, Headphones, Send, UserRound } from 'lucide-react';
import { useAuth } from '@/auth/AuthContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { SupportAttachmentLink } from '@/components/SupportAttachmentLink';
import { PaginationControls, usePagination } from '@/components/PaginationControls';
import { cn } from '@/lib/utils';
import {
  addSupportMessage,
  closeSupportConversation,
  getSupportSeenThrough,
  getUnreadSupportCount,
  listSupportConversations,
  markSupportConversationSeen,
  setSupportAdminTyping,
  subscribeToLocalSupportChanges,
  type SupportConversation,
} from '@/lib/supportChat';
import { toast } from 'sonner';

function playAlert() {
  const AudioContextConstructor = window.AudioContext
    ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextConstructor) return;
  const context = new AudioContextConstructor();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.value = 880;
  gain.gain.setValueAtTime(0.0001, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.3);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.32);
  oscillator.onended = () => { void context.close(); };
}

export function SupportInbox({ active, onUnreadCountChange }: { active: boolean; onUnreadCountChange: (count: number) => void }) {
  const { user } = useAuth();
  const [conversations, setConversations] = useState<SupportConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [closing, setClosing] = useState(false);
  const [showFinished, setShowFinished] = useState(false);
  const alertInterval = useRef<number | null>(null);
  const loadErrorShown = useRef(false);
  const seenErrorShown = useRef(false);
  const seenAttempt = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user || user.role !== 'super-admin') return;
    try {
      setConversations(await listSupportConversations({
        isDemo: Boolean(user.isDemo),
        isAdmin: true,
        userId: user.id,
      }));
      loadErrorShown.current = false;
    } catch (error) {
      if (!loadErrorShown.current) {
        toast.error(error instanceof Error ? error.message : 'Não foi possível carregar os atendimentos.');
        loadErrorShown.current = true;
      }
    }
  }, [user]);

  useEffect(() => {
    if (!user || user.role !== 'super-admin') return;
    void refresh();
    const intervalId = window.setInterval(() => void refresh(), 4000);
    const unsubscribe = subscribeToLocalSupportChanges(() => void refresh());
    return () => {
      window.clearInterval(intervalId);
      unsubscribe();
    };
  }, [refresh, user]);

  const unreadHumanThreads = useMemo(() => conversations.filter((conversation) => getUnreadSupportCount(conversation) > 0), [conversations]);
  const unreadCount = useMemo(() => conversations.reduce((total, conversation) => total + getUnreadSupportCount(conversation), 0), [conversations]);
  const selected = conversations.find((conversation) => conversation.id === selectedId && Boolean(conversation.closedAt) === showFinished) ?? null;
  const selectedConversationId = selected?.id ?? null;
  const selectedClosedAt = selected?.closedAt ?? null;
  const isDrafting = Boolean(draft.trim());

  const filteredConversations = useMemo(() => {
    const hasHumanRequest = (c: SupportConversation) => c.humanRequestedAt;
    const isOpen = (c: SupportConversation) => !c.closedAt;
    const isFinished = (c: SupportConversation) => !!c.closedAt;
    
    const withHuman = conversations.filter(hasHumanRequest);
    return showFinished ? withHuman.filter(isFinished) : withHuman.filter(isOpen);
  }, [conversations, showFinished]);
  const finishedPagination = usePagination(filteredConversations, String(showFinished));

  useEffect(() => { onUnreadCountChange(unreadCount); }, [onUnreadCountChange, unreadCount]);

  useEffect(() => {
    if (alertInterval.current !== null) window.clearInterval(alertInterval.current);
    if (unreadHumanThreads.length) {
      playAlert();
      alertInterval.current = window.setInterval(playAlert, 3000);
    }
    return () => {
      if (alertInterval.current !== null) window.clearInterval(alertInterval.current);
      alertInterval.current = null;
    };
  }, [unreadHumanThreads.length]);

  useEffect(() => {
    if (!active || !selected || !selectedConversationId || !selected.humanRequestedAt || selected.closedAt) {
      seenAttempt.current = null;
      return;
    }
    if (!user) return;
    const seenThrough = getSupportSeenThrough(selected);
    const attempt = `${selectedConversationId}:${seenThrough}`;
    if (seenAttempt.current === attempt) return;
    seenAttempt.current = attempt;
    void markSupportConversationSeen({
      isDemo: Boolean(user.isDemo),
      conversationId: selectedConversationId,
      seenThrough,
    }).then(() => {
      seenErrorShown.current = false;
      void refresh();
    }).catch((error: unknown) => {
      if (seenAttempt.current === attempt) seenAttempt.current = null;
      if (!seenErrorShown.current) {
        toast.error(error instanceof Error ? error.message : 'Não foi possível marcar a conversa como lida.');
        seenErrorShown.current = true;
      }
    });
  }, [active, refresh, selected, selectedConversationId, user]);

  useEffect(() => {
    if (!active || !user || !selectedConversationId || selectedClosedAt || !isDrafting) return;
    let mounted = true;
    let errorShown = false;
    const updateTyping = async () => {
      try {
        await setSupportAdminTyping({
          isDemo: Boolean(user.isDemo),
          conversationId: selectedConversationId,
          isTyping: true,
        });
        errorShown = false;
      } catch (error) {
        if (mounted && !errorShown) {
          toast.error(error instanceof Error ? error.message : 'Não foi possível atualizar o status de digitação.');
          errorShown = true;
        }
      }
    };
    void updateTyping();
    const intervalId = window.setInterval(() => void updateTyping(), 5000);
    return () => {
      mounted = false;
      window.clearInterval(intervalId);
      void setSupportAdminTyping({
        isDemo: Boolean(user.isDemo),
        conversationId: selectedConversationId,
        isTyping: false,
      }).catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : 'Não foi possível atualizar o status de digitação.');
      });
    };
  }, [active, isDrafting, selectedClosedAt, selectedConversationId, user]);

  if (!user || user.role !== 'super-admin') return null;

  const sendReply = async (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || !selected || selected.closedAt || sending) return;
    setSending(true);
    setDraft('');
    try {
      await addSupportMessage({
        isDemo: Boolean(user.isDemo),
        conversationId: selected.id,
        sender: 'admin',
        senderId: user.id,
        senderName: 'Equipe de suporte',
        body,
      });
      await refresh();
    } catch (error) {
      setDraft(body);
      toast.error(error instanceof Error ? error.message : 'Não foi possível enviar a resposta.');
    } finally {
      setSending(false);
    }
  };

  const finishConversation = async () => {
    if (!selected || selected.closedAt || closing) return;
    setClosing(true);
    try {
      await closeSupportConversation({
        isDemo: Boolean(user.isDemo),
        conversationId: selected.id,
      });
      setSelectedId(null);
      setDraft('');
      await refresh();
      toast.success('Atendimento finalizado.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível finalizar o atendimento.');
    } finally {
      setClosing(false);
    }
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-semibold"><Headphones className="h-5 w-5" />Atendimentos de suporte</h2>
            <p className="text-sm text-muted-foreground">Converse com usuários que solicitaram ajuda humana.</p>
          </div>
          <Badge variant={unreadHumanThreads.length ? 'destructive' : 'secondary'}>
            {unreadCount ? `${unreadCount} não lida(s)` : `${conversations.filter((item) => item.humanRequestedAt && !item.closedAt).length} atendimentos ativos`}
          </Badge>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant={!showFinished ? 'default' : 'outline'}
            size="sm"
            onClick={() => { setShowFinished(false); setSelectedId(null); setDraft(''); }}
          >
            Em Aberto ({conversations.filter((item) => item.humanRequestedAt && !item.closedAt).length})
          </Button>
          <Button
            type="button"
            variant={showFinished ? 'default' : 'outline'}
            size="sm"
            onClick={() => { setShowFinished(true); setSelectedId(null); setDraft(''); }}
          >
            Finalizados ({conversations.filter((item) => item.humanRequestedAt && item.closedAt).length})
          </Button>
        </div>
      </div>
      <div className="grid min-h-[22rem] md:grid-cols-[minmax(13rem,0.8fr)_minmax(0,1.5fr)]">
        <div className="border-b md:border-b-0 md:border-r">
          <ScrollArea className="h-80 md:h-[25rem]">
            {(showFinished ? finishedPagination.pageItems : filteredConversations).map((conversation) => {
              const isUnread = unreadHumanThreads.some((item) => item.id === conversation.id);
              return (
                <button
                  type="button"
                  key={conversation.id}
                  onClick={() => { setSelectedId(conversation.id); setDraft(''); }}
                  className={cn('w-full border-b p-4 text-left hover:bg-muted/60', selectedId === conversation.id && 'bg-muted')}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{conversation.userName}</span>
                    {isUnread && <Bell className="h-4 w-4 shrink-0 text-destructive" />}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{conversation.establishmentName}</span>
                  <span className="mt-1 block truncate text-xs text-muted-foreground">{conversation.messages.at(-1)?.body ?? 'Solicitou suporte humano'}</span>
                  {conversation.closedAt && <span className="mt-1 inline-block text-[11px] text-muted-foreground">Atendimento finalizado</span>}
                </button>
              );
            })}
            {!filteredConversations.length && <p className="p-5 text-sm text-muted-foreground">Nenhum atendimento {showFinished ? 'finalizado' : 'em aberto'}.</p>}
          </ScrollArea>
          {showFinished && <div className="px-4 pb-4"><PaginationControls pagination={finishedPagination} /></div>}
        </div>
        <div className="flex h-[25rem] max-h-[calc(100vh-12rem)] min-h-0 min-w-0 flex-col">
          {selected ? (
            <>
              <div className="flex items-center gap-2 border-b p-4">
                <UserRound className="h-4 w-4 text-muted-foreground" />
                <div className="min-w-0"><p className="truncate text-sm font-medium">{selected.userName}</p><p className="truncate text-xs text-muted-foreground">{selected.establishmentName}</p></div>
                <Badge className="ml-auto" variant={selected.closedAt ? 'secondary' : 'default'}>{selected.closedAt ? 'Finalizado' : 'Suporte Humano'}</Badge>
                {!selected.closedAt && (
                  <Button type="button" size="sm" variant="outline" disabled={closing} onClick={() => void finishConversation()}>
                    <CheckCircle2 className="mr-1 h-4 w-4" />Finalizar
                  </Button>
                )}
              </div>
              <ScrollArea className="min-h-0 flex-1 p-4">
                <div className="space-y-3">
                  {selected.messages.map((message) => (
                    <div key={message.id} className={cn(
                      'max-w-[90%] rounded-lg px-3 py-2 text-sm',
                      message.sender === 'merchant' && 'mr-auto bg-primary text-primary-foreground',
                      message.sender === 'ai' && 'mr-auto bg-muted',
                      message.sender === 'admin' && 'ml-auto border border-sky-200 bg-sky-50 text-slate-800 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-50',
                      message.sender === 'system' && 'mx-auto max-w-full bg-transparent text-center text-xs text-muted-foreground',
                    )}>
                      {message.sender !== 'system' && <p className="mb-1 text-[11px] font-semibold opacity-75">{message.sender === 'admin' ? 'Equipe de suporte' : message.senderName}</p>}
                      <p className="whitespace-pre-wrap">{message.body}</p>
                      {message.attachment && <SupportAttachmentLink attachment={message.attachment} isDemo={Boolean(user.isDemo)} />}
                    </div>
                  ))}
                  {selected.adminTypingAt && !selected.closedAt && Date.now() - Date.parse(selected.adminTypingAt) < 12_000 && (
                    <div className="mr-auto flex w-fit items-center gap-1.5 rounded-lg bg-muted px-3 py-3" role="status" aria-label="Administrador está digitando">
                      {[0, 1, 2].map((dot) => <span key={dot} className="typing-dot h-2 w-2 rounded-full bg-muted-foreground" style={{ animationDelay: `${dot * 180}ms` }} />)}
                      <span className="sr-only">Administrador está digitando</span>
                    </div>
                  )}
                </div>
              </ScrollArea>
              <form onSubmit={(event) => void sendReply(event)} className="flex gap-2 border-t p-4">
                <Input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Escreva uma resposta clara e acolhedora..." maxLength={1000} aria-label="Resposta do administrador" disabled={Boolean(selected.closedAt)} />
                <Button type="submit" size="icon" aria-label="Enviar resposta" disabled={!draft.trim() || sending || Boolean(selected.closedAt)}><Send className="h-4 w-4" /></Button>
              </form>
            </>
          ) : <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">Selecione uma conversa para responder.</div>}
        </div>
      </div>
    </Card>
  );
}
