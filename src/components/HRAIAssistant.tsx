import React, { useState, useRef, useEffect, useCallback } from 'react';
import { X, Send, Loader2, Sparkles, RotateCcw, LifeBuoy } from 'lucide-react';
import { publicAnonKey } from '../utils/supabase/info';
import { toast } from 'sonner@2.0.3';
import { motion, AnimatePresence } from 'motion/react';
import { useAuth } from '../lib/auth-context';
import { useLocation, useNavigate } from 'react-router';
import { fetchFunctionsUrl } from '../lib/functions-base';
import { announcePanel, useOtherPanelOpen } from '../lib/floating-panels';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  isError?: boolean;
}

// Allowlist for safe internal paths: must start with / and contain only URL-safe characters (no fragment hashes)
const INTERNAL_PATH_PATTERN = /^\/[\w\-./?\=&%+]*$/;

// Renders markdown-style links [text](url) as clickable in-app navigation links
function RenderMessageContent({ content, onNavigate }: { content: string; onNavigate: (path: string) => void }) {
  // Split content by markdown link pattern [text](url)
  const parts = content.split(/(\[[^\]]+\]\([^)]+\))/g);
  
  return (
    <>
      {parts.map((part, idx) => {
        const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (linkMatch) {
          const [, text, href] = linkMatch;
          // Internal link (starts with / but NOT // which would be a protocol-relative external URL)
          if (href.startsWith('/') && !href.startsWith('//')) {
            // Validate internal path — only allow URL-safe characters to prevent XSS via crafted hrefs
            const safeInternalPath = INTERNAL_PATH_PATTERN.test(href) ? href : '/';
            return (
              <a
                key={idx}
                href={safeInternalPath}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate(safeInternalPath);
                }}
                className="text-blue-600 hover:text-blue-800 underline font-medium cursor-pointer"
              >
                {text}
              </a>
            );
          }
          // External link — only allow http/https URLs validated via URL constructor
          if (href.startsWith('https://') || href.startsWith('http://')) {
            try {
              const parsed = new URL(href);
              if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                return (
                  <a
                    key={idx}
                    href={parsed.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:text-blue-800 underline font-medium"
                  >
                    {text}
                  </a>
                );
              }
            } catch {
              // Invalid URL — fall through to plain text
            }
          }
          // Unsafe or invalid URL — render as plain text
          return <span key={idx}>{text}</span>;
        }
        return <span key={idx}>{part}</span>;
      })}
    </>
  );
}

const ASSISTANT_PATHS = ['/admin', '/manager', '/employee', '/superadmin', '/employee-portal', '/notifications'];

const PROVIDER_LABEL: Record<string, string> = {
  anthropic: 'Claude',
  openai: 'ChatGPT',
  builtin: 'Blumebyte AI',
};

const SUGGESTIONS = [
  'How do I request time off?',
  'What should I prepare for my performance review?',
  'How do I download my payslip?',
];

function greetingForNow() {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

interface AssistantInfo {
  provider: string;
  model: string | null;
  name: string;
  available: boolean;
}

/** In-app HR assistant, powered by the company's AI plugin (Claude or ChatGPT) or the built-in assistant. */
export function HRAIAssistant() {
  const { accessToken, user } = useAuth();
  const location = useLocation();
  const visible = !!accessToken && ASSISTANT_PATHS.some(p => location.pathname === p || location.pathname.startsWith(p + '/'));
  if (!visible) return null;
  return <HRAIAssistantPanel firstName={String(user?.name || '').split(' ')[0]} />;
}

function HRAIAssistantPanel({ firstName }: { firstName: string }) {
  const [isOpen, setIsOpenState] = useState(false);
  const setIsOpen = useCallback((open: boolean) => {
    setIsOpenState(open);
    announcePanel('hr-assistant', open);
  }, []);
  const closeForOther = useCallback(() => setIsOpenState(false), []);
  const otherPanelOpen = useOtherPanelOpen('hr-assistant', closeForOther);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [info, setInfo] = useState<AssistantInfo | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { getToken } = useAuth();
  const navigate = useNavigate();

  const authedFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    const token = await getToken();
    if (!token) throw new Error('Please sign in again to use the assistant.');
    return fetchFunctionsUrl(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${publicAnonKey}`,
        'X-User-Token': token,
        ...(init.headers || {}),
      },
    });
  }, [getToken]);

  useEffect(() => {
    if (!isOpen) return;
    inputRef.current?.focus();
    authedFetch('/ai-assistant/info')
      .then(res => (res.ok ? res.json() : null))
      .then(data => data && setInfo(data))
      .catch(() => {});
  }, [isOpen, authedFetch]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, isLoading]);

  const handleInAppNavigate = useCallback((path: string) => {
    navigate(path);
  }, [navigate]);

  const providerLabel = PROVIDER_LABEL[info?.provider || 'builtin'] || 'AI';

  const sendMessage = async (preset?: string) => {
    const text = (preset ?? input).trim();
    if (!text || isLoading) return;

    const userMessage: Message = { id: `${Date.now()}`, role: 'user', content: text, timestamp: new Date() };
    const history = messages.slice(-10).map(m => ({ role: m.role, content: m.content }));
    setMessages(prev => [...prev, userMessage]);
    setInput('');
    setIsLoading(true);

    try {
      const response = await authedFetch('/ai-assistant', {
        method: 'POST',
        body: JSON.stringify({ message: text, history }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error || !data.response) {
        throw new Error(data.error || 'The assistant could not answer right now. Please try again.');
      }
      if (data.provider && data.provider !== info?.provider) {
        setInfo(prev => ({ provider: data.provider, model: data.model ?? null, name: prev?.name || '', available: true }));
      }
      setMessages(prev => [...prev, { id: `${Date.now()}-a`, role: 'assistant', content: data.response, timestamp: new Date() }]);
    } catch (error: any) {
      const message = error?.message || 'The assistant could not answer right now. Please try again.';
      setMessages(prev => [...prev, { id: `${Date.now()}-e`, role: 'assistant', content: message, timestamp: new Date(), isError: true }]);
      if (/not set up|sign in/i.test(message)) toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="bb-chat">
      <AnimatePresence>
        {!isOpen && !otherPanelOpen && (
          <motion.button
            type="button"
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setIsOpen(true)}
            aria-label="Open HR assistant"
            title="HR assistant"
            className="bb-chat-accent fixed bottom-24 right-6 z-50 flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition-transform hover:scale-105"
          >
            <Sparkles className="h-5 w-5" />
          </motion.button>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            transition={{ duration: 0.2 }}
            role="dialog"
            aria-label="HR assistant"
            className="bb-chat-panel fixed bottom-6 right-6 z-[60] flex max-h-[calc(100dvh-3rem)] w-96 max-w-[calc(100vw-3rem)] flex-col overflow-hidden rounded-3xl shadow-2xl"
          >
            <div className="bb-chat-header px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15"><Sparkles className="h-5 w-5" /></span>
                  <div>
                    <p className="font-semibold leading-tight">HR assistant</p>
                    <p className="text-xs opacity-80">Powered by {providerLabel}{info?.model ? ` · ${info.model}` : ''}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {user?.role !== 'developer' && user?.role !== 'customer_care' && (
                    <button type="button" onClick={() => { setIsOpen(false); navigate('/support-requests?new=1'); }} aria-label="Contact a support agent" title="Talk to a person" className="rounded-full p-1.5 hover:bg-white/15">
                      <LifeBuoy className="h-4 w-4" />
                    </button>
                  )}
                  {messages.length > 0 && (
                    <button type="button" onClick={() => setMessages([])} aria-label="Start a new conversation" title="New conversation" className="rounded-full p-1.5 hover:bg-white/15">
                      <RotateCcw className="h-4 w-4" />
                    </button>
                  )}
                  <button type="button" onClick={() => setIsOpen(false)} aria-label="Close assistant" className="rounded-full p-1.5 hover:bg-white/15">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            <div ref={scrollRef} className="h-[min(420px,60vh)] min-h-0 shrink overflow-y-auto p-4">
              {messages.length === 0 ? (
                <div className="space-y-4">
                  <div className="bb-chat-bubble rounded-2xl rounded-tl-md px-3.5 py-2.5 text-sm">
                    {greetingForNow()}{firstName ? `, ${firstName}` : ''} 👋 I can help with leave, payslips, policies, reviews and other HR questions. What would you like to know?
                  </div>
                  {user?.role !== 'developer' && user?.role !== 'customer_care' && (
                    <button type="button" onClick={() => { setIsOpen(false); navigate('/support-requests?new=1'); }} className="bb-chat-muted flex items-center gap-1.5 text-xs underline-offset-2 hover:underline">
                      <LifeBuoy className="h-3.5 w-3.5" /> Need a person? Contact Blumebyte support
                    </button>
                  )}
                  {info && !info.available && (
                    <p className="bb-chat-muted text-xs">The assistant isn’t connected yet. An admin can connect Claude or ChatGPT under Settings → AI plugins.</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {SUGGESTIONS.map(q => (
                      <button key={q} type="button" onClick={() => sendMessage(q)} className="bb-chat-chip rounded-full px-3 py-1.5 text-left text-xs font-medium">{q}</button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {messages.map(message => (
                    <div key={message.id} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${message.role === 'user' ? 'bb-chat-accent rounded-tr-md' : message.isError ? 'bb-chat-error rounded-tl-md' : 'bb-chat-bubble rounded-tl-md'}`}>
                        <div className="whitespace-pre-wrap text-sm">
                          {message.role === 'assistant' && !message.isError
                            ? <RenderMessageContent content={message.content} onNavigate={handleInAppNavigate} />
                            : message.content}
                        </div>
                        <p className="mt-1 text-[11px] opacity-70">
                          {message.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    </div>
                  ))}
                  {isLoading && (
                    <div className="flex justify-start">
                      <div className="bb-chat-bubble rounded-2xl rounded-tl-md p-3">
                        <Loader2 className="h-4 w-4 animate-spin" />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="bb-chat-footer p-3">
              <div className="flex gap-2">
                <input
                  ref={inputRef}
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask an HR question..."
                  disabled={isLoading}
                  aria-label="Your question"
                  className="bb-chat-input min-w-0 flex-1 rounded-full px-4 py-2 text-sm outline-none"
                />
                <button
                  type="button"
                  onClick={() => sendMessage()}
                  disabled={!input.trim() || isLoading}
                  aria-label="Send"
                  className="bb-chat-accent flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                >
                  {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </div>
              <p className="bb-chat-muted mt-2 text-center text-[11px]">AI answers can be wrong. Check important details with HR.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
