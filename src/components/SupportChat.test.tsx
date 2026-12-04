// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SupportChat } from './SupportChat';
import { addSupportMessage, closeSupportConversation, createSupportConversation, listSupportConversations } from '@/lib/supportChat';
import * as supportChat from '@/lib/supportChat';
import type { SupportConversation } from '@/lib/supportChat';

const user = { id: 'user-1', displayName: 'Cliente', role: 'merchant', isDemo: true };
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user }) }));
vi.mock('@/lib/supportChat', async (original) => ({
  ...await original<typeof import('@/lib/supportChat')>(),
  waitForKitoResponse: async () => {},
}));

it('clears a finished chat, keeps a private read-only history and starts a new conversation', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });
  window.localStorage.removeItem('kito-support-conversations');
  const create = (userId: string, establishmentId: string) => createSupportConversation({
    isDemo: true, userId, establishmentId, establishmentName: 'Loja', userName: 'Cliente',
  });

  const old = await create(user.id, 'store-1');
  await addSupportMessage({ isDemo: true, conversationId: old.id, sender: 'merchant', senderId: user.id, senderName: 'Cliente', body: 'Dúvida anterior' });
  const otherUser = await create('user-2', 'store-1');
  await addSupportMessage({ isDemo: true, conversationId: otherUser.id, sender: 'merchant', senderId: 'user-2', senderName: 'Outro', body: 'Mensagem de outra pessoa' });
  await closeSupportConversation({ isDemo: true, conversationId: otherUser.id });
  const otherStore = await create(user.id, 'store-2');
  await addSupportMessage({ isDemo: true, conversationId: otherStore.id, sender: 'merchant', senderId: user.id, senderName: 'Cliente', body: 'Mensagem de outra loja' });
  await closeSupportConversation({ isDemo: true, conversationId: otherStore.id });

  const container = document.createElement('div');
  document.body.appendChild(container);
  let root = createRoot(container);
  await act(async () => root.render(<SupportChat establishmentId="store-1" establishmentName="Loja" />));
  const click = async (label: string) => {
    const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button).toBeTruthy();
    await act(async () => button?.click());
  };
  const help = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Ajuda'));
  await act(async () => help?.click());
  expect(container.textContent).toContain('Dúvida anterior');
  const draft = container.querySelector<HTMLInputElement>('input[aria-label="Mensagem do chat"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(draft, 'Rascunho antigo');
    draft?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => closeSupportConversation({ isDemo: true, conversationId: old.id }));
  expect(container.textContent).not.toContain('Dúvida anterior');
  expect(container.querySelector<HTMLInputElement>('input[aria-label="Mensagem do chat"]')?.value).toBe('');
  await expect(addSupportMessage({ isDemo: true, conversationId: old.id, sender: 'merchant', senderId: user.id, senderName: 'Cliente', body: 'Não deve ser enviada' })).rejects.toThrow();

  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<SupportChat establishmentId="store-1" establishmentName="Loja" />));
  const helpAgain = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Ajuda'));
  await act(async () => helpAgain?.click());
  expect(container.textContent).not.toContain('Dúvida anterior');
  await click('Histórico de atendimentos');
  expect(container.textContent).toContain('Dúvida anterior');
  expect(container.textContent).not.toContain('Mensagem de outra pessoa');
  expect(container.textContent).not.toContain('Mensagem de outra loja');
  const historyEntry = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Dúvida anterior'));
  await act(async () => historyEntry?.click());
  expect(container.textContent).toContain('somente leitura');
  expect(container.textContent).toContain('Dúvida anterior');
  expect(container.querySelector('[aria-label="Mensagem do chat"]')).toBeNull();
  expect(container.querySelector('[aria-label="Enviar mensagem"]')).toBeNull();
  await click('Voltar ao histórico');
  await click('Voltar ao chat');

  const input = container.querySelector<HTMLInputElement>('input[aria-label="Mensagem do chat"]');
  expect(input).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'Nova dúvida');
    input?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const form = input?.closest('form');
  await act(async () => form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(container.textContent).toContain('Nova dúvida');
  expect(container.textContent).not.toContain('Dúvida anterior');
  const conversations = await listSupportConversations({ isDemo: true, isAdmin: false, userId: user.id, establishmentId: 'store-1' });
  expect(conversations).toHaveLength(2);
  expect(conversations.find((item) => item.id === old.id)?.messages.map((message) => message.body)).toEqual(['Dúvida anterior']);
  expect(conversations.find((item) => item.id !== old.id)?.messages[0].body).toBe('Nova dúvida');
  await act(async () => root.unmount());
  container.remove();
  window.localStorage.removeItem('kito-support-conversations');
});

it('waits for the initial load and ignores an older response after a conversation closes', async () => {
  const active: SupportConversation = {
    id: 'chat', establishmentId: 'store-1', establishmentName: 'Loja', userId: user.id, userName: user.displayName,
    humanRequestedAt: null, adminSeenAt: null, adminJoinedAt: null, adminTypingAt: null, closedAt: null,
    createdAt: '2026-01-01T10:00:00.000Z', updatedAt: '2026-01-01T10:00:00.000Z',
    messages: [{ id: 'message', sender: 'merchant', senderId: user.id, senderName: user.displayName, body: 'Mensagem antiga', createdAt: '2026-01-01T10:00:00.000Z', attachment: null }],
  };
  let resolveFirst: (conversations: SupportConversation[]) => void = () => {};
  const first = new Promise<SupportConversation[]>((resolve) => { resolveFirst = resolve; });
  const list = vi.spyOn(supportChat, 'listSupportConversations')
    .mockReturnValueOnce(first)
    .mockResolvedValue([{ ...active, closedAt: '2026-01-01T10:05:00.000Z' }]);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<SupportChat establishmentId="store-1" establishmentName="Loja" />));
  const help = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Ajuda'));
  await act(async () => help?.click());
  expect(container.querySelector<HTMLInputElement>('input[aria-label="Mensagem do chat"]')?.disabled).toBe(true);
  await act(async () => window.dispatchEvent(new Event('kito:support-conversations-changed')));
  expect(container.querySelector<HTMLInputElement>('input[aria-label="Mensagem do chat"]')?.disabled).toBe(false);
  await act(async () => resolveFirst([active]));
  expect(container.textContent).not.toContain('Mensagem antiga');
  const history = container.querySelector<HTMLButtonElement>('button[aria-label="Histórico de atendimentos"]');
  await act(async () => history?.click());
  expect(container.textContent).toContain('Mensagem antiga');
  await act(async () => root.unmount());
  container.remove();
  list.mockRestore();
});

it('allows retrying a failed initial load without starting a new conversation', async () => {
  const list = vi.spyOn(supportChat, 'listSupportConversations')
    .mockRejectedValueOnce(new Error('Falha ao carregar'))
    .mockResolvedValue([]);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<SupportChat establishmentId="store-1" establishmentName="Loja" />));
  const help = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Ajuda'));
  await act(async () => help?.click());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Falha ao carregar');
  expect(container.querySelector<HTMLInputElement>('input[aria-label="Mensagem do chat"]')?.disabled).toBe(true);
  const retry = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Tentar novamente');
  await act(async () => retry?.click());
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector<HTMLInputElement>('input[aria-label="Mensagem do chat"]')?.disabled).toBe(false);
  await act(async () => root.unmount());
  container.remove();
  list.mockRestore();
});
