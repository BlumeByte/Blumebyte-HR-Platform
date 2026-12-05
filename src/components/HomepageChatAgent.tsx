import React, { useState, useRef, useEffect } from 'react';
import { MessageCircle, X, Send, Loader2, Bot, ExternalLink } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router';
import { useLanguage } from '../lib/language-context';
import { LANDING_CONTACT_URL, LANDING_PRICING_ANNUAL_PRICE, LANDING_PRICING_MONTHLY_PRICE } from '../lib/developer-config';

interface ChatMessage {
  id: string;
  isBot: boolean;
  message: string;
  timestamp: Date;
  links?: { text: string; url: string }[];
}

const FAQ_RESPONSES: Record<string, { answer: string; links?: { text: string; url: string }[] }> = {
  pricing: {
    answer: `Blumebyte is priced per employee: ${LANDING_PRICING_MONTHLY_PRICE} per employee a month on the monthly plan, or ${LANDING_PRICING_ANNUAL_PRICE} per employee a month when billed yearly. Every plan includes every module.`,
    links: [
      { text: "View Pricing Details", url: "/pricing" },
      { text: "Get Started", url: "/company-signup" }
    ]
  },
  features: {
    answer: "Blumebyte covers employee records, leave and attendance, payroll and compensation, hiring and onboarding, performance reviews and 360° feedback, training, announcements and HR reports, all in one place.",
    links: [
      { text: "View All Features", url: "/features" },
      { text: "Get Started", url: "/company-signup" }
    ]
  },
  signup: {
    answer: "Getting started is easy! Click 'Sign Up' to create your company account. You can add team members and start managing your HR in minutes.",
    links: [
      { text: "Create Account", url: "/company-signup" },
      { text: "Contact Sales", url: LANDING_CONTACT_URL }
    ]
  },
  support: {
    answer: "We're here to help! Our support team is available via email and our contact form. Get in touch and we'll respond promptly to assist you.",
    links: [
      { text: "Contact Support", url: LANDING_CONTACT_URL },
      { text: "Sign In", url: "/login" }
    ]
  },
  trial: {
    answer: "Get started with Blumebyte today! Create your company account and start managing your HR operations with our comprehensive platform.",
    links: [
      { text: "Create Account", url: "/company-signup" },
      { text: "View Pricing", url: "/pricing" }
    ]
  },
  security: {
    answer: "Blumebyte uses role-based access, two-factor authentication, audit logs and encrypted connections, and your data is backed up regularly. The security page has the details.",
    links: [
      { text: "Security Details", url: "/security-policy" },
      { text: "Privacy Policy", url: "/privacy-policy" }
    ]
  },
  integrations: {
    answer: "Blumebyte includes Google sign-in, email notifications, Paystack billing and CSV/PDF export. Admins can also connect their own Claude or ChatGPT account to power the in-app HR assistant.",
    links: [
      { text: "See integrations", url: "/integrations" },
      { text: "Contact Us", url: LANDING_CONTACT_URL }
    ]
  },
  demo: {
    answer: "Interested in seeing Blumebyte in action? Create your account to explore all features, or contact our team for a personalized walkthrough.",
    links: [
      { text: "Get Started", url: "/company-signup" },
      { text: "Contact Sales", url: LANDING_CONTACT_URL }
    ]
  }
};

const TEASER_KEY = 'bbChatTeaserSeen';

function timeOfDayGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function buildGreeting(): string {
  return `${timeOfDayGreeting()} 👋 Welcome to Blumebyte.\n\nI can answer questions about pricing, features, getting started, security and support. Pick a question below or type your own.`;
}

const QUICK_QUESTIONS = [
  "What are your pricing plans?",
  "What features do you offer?",
  "How do I sign up?",
  "How does onboarding work?",
  "Tell me about security"
];

export function HomepageChatAgent() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [showTeaser, setShowTeaser] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { retranslate } = useLanguage();

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
    retranslate();
  }, [messages, retranslate]);

  useEffect(() => {
    if (isOpen && messages.length === 0) {
      // Show greeting when chat opens
      setMessages([{
        id: 'greeting',
        isBot: true,
        message: buildGreeting(),
        timestamp: new Date()
      }]);
    }
    if (isOpen) {
      setShowTeaser(false);
      sessionStorage.setItem(TEASER_KEY, '1');
      inputRef.current?.focus();
    }
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps -- greet once per open

  // A short, dismissible hello next to the launcher, once per browser session.
  useEffect(() => {
    if (sessionStorage.getItem(TEASER_KEY)) return;
    const timer = setTimeout(() => setShowTeaser(true), 4000);
    return () => clearTimeout(timer);
  }, []);

  const dismissTeaser = () => {
    setShowTeaser(false);
    sessionStorage.setItem(TEASER_KEY, '1');
  };

  const findBestResponse = (userMessage: string): { answer: string; links?: { text: string; url: string }[] } | null => {
    const msg = userMessage.toLowerCase();
    
    // Check for keyword matches
    if (msg.includes('price') || msg.includes('cost') || msg.includes('pricing') || msg.includes('plan')) {
      return FAQ_RESPONSES.pricing;
    }
    if (msg.includes('feature') || msg.includes('what can') || msg.includes('what do')) {
      return FAQ_RESPONSES.features;
    }
    if (msg.includes('sign up') || msg.includes('signup') || msg.includes('register') || msg.includes('create account') || msg.includes('get started')) {
      return FAQ_RESPONSES.signup;
    }
    if (msg.includes('support') || msg.includes('help') || msg.includes('contact')) {
      return FAQ_RESPONSES.support;
    }
    if (msg.includes('trial') || msg.includes('free') || msg.includes('demo')) {
      return FAQ_RESPONSES.trial;
    }
    if (msg.includes('security') || msg.includes('secure') || msg.includes('safe') || msg.includes('privacy') || msg.includes('data')) {
      return FAQ_RESPONSES.security;
    }
    if (msg.includes('integrat') || msg.includes('api') || msg.includes('connect')) {
      return FAQ_RESPONSES.integrations;
    }
    if (msg.includes('demo') || msg.includes('show me') || msg.includes('video')) {
      return FAQ_RESPONSES.demo;
    }
    
    return null;
  };

  const handleSendMessage = async (messageText?: string) => {
    const text = messageText || input.trim();
    if (!text) return;

    // Add user message
    const userMessage: ChatMessage = {
      id: Date.now().toString(),
      isBot: false,
      message: text,
      timestamp: new Date()
    };

    setMessages(prev => [...prev, userMessage]);
    setInput('');
    setIsTyping(true);

    // Simulate typing delay
    setTimeout(() => {
      const response = findBestResponse(text);
      
      const botMessage: ChatMessage = {
        id: (Date.now() + 1).toString(),
        isBot: true,
        message: response 
          ? response.answer 
          : "I'm not sure about that specific question. For detailed assistance, please visit our contact page or speak with our team directly.",
        timestamp: new Date(),
        links: response?.links || [
          { text: "Contact Us", url: LANDING_CONTACT_URL }
        ]
      };

      setMessages(prev => [...prev, botMessage]);
      setIsTyping(false);
    }, 800);
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const openLink = (url: string) => {
    if (url.includes('#')) {
      const [path, hash] = url.split('#');
      navigate(path || '/');
      setTimeout(() => document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } else {
      navigate(url);
    }
    setIsOpen(false);
  };

  return (
    <div className="bb-chat">
      <AnimatePresence>
        {!isOpen && (
          <motion.div
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed bottom-6 right-6 z-50 flex flex-col items-end gap-3"
          >
            <AnimatePresence>
              {showTeaser && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  className="bb-chat-teaser relative max-w-[16rem] rounded-2xl rounded-br-md px-4 py-3 pr-8 text-sm shadow-xl"
                >
                  <button type="button" onClick={() => setIsOpen(true)} className="text-left">
                    <span className="block font-semibold">{timeOfDayGreeting()} 👋</span>
                    <span className="bb-chat-muted">Questions about Blumebyte? I can help.</span>
                  </button>
                  <button type="button" onClick={dismissTeaser} aria-label="Dismiss" className="bb-chat-muted absolute right-2 top-2 rounded-full p-1 hover:opacity-80">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
            <button
              type="button"
              onClick={() => setIsOpen(true)}
              aria-label="Open chat assistant"
              className="bb-chat-accent flex h-14 w-14 items-center justify-center rounded-full shadow-lg transition-transform hover:scale-105"
            >
              <MessageCircle className="h-6 w-6" />
            </button>
          </motion.div>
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
            aria-label="Blumebyte assistant"
            className="bb-chat-panel fixed bottom-6 right-6 z-50 flex max-h-[calc(100dvh-3rem)] w-96 max-w-[calc(100vw-3rem)] flex-col overflow-hidden rounded-3xl shadow-2xl"
          >
            <div className="bb-chat-header px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15"><Bot className="h-5 w-5" /></span>
                  <div>
                    <p className="font-semibold leading-tight">Blumebyte Assistant</p>
                    <p className="text-xs opacity-80">Usually replies instantly</p>
                  </div>
                </div>
                <button type="button" onClick={() => setIsOpen(false)} aria-label="Close chat" className="rounded-full p-1.5 hover:bg-white/15">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="h-[min(450px,60vh)] min-h-0 shrink overflow-y-auto p-4">
              <div className="space-y-4">
                {messages.map((msg) => (
                  <div key={msg.id} className={`flex gap-2 ${msg.isBot ? 'flex-row' : 'flex-row-reverse'}`}>
                    {msg.isBot && (
                      <span className="bb-chat-accent mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full"><Bot className="h-4 w-4" /></span>
                    )}
                    <div className={`flex max-w-[80%] flex-col ${msg.isBot ? 'items-start' : 'items-end'}`}>
                      <div className={`rounded-2xl px-3.5 py-2.5 ${msg.isBot ? 'bb-chat-bubble rounded-tl-md' : 'bb-chat-accent rounded-tr-md'}`}>
                        <p className="whitespace-pre-wrap break-words text-sm">{msg.message}</p>
                        {msg.links && msg.links.length > 0 && (
                          <div className="mt-2 space-y-1">
                            {msg.links.map((link, idx) => link.url.startsWith('http') ? (
                              <a key={idx} href={link.url} target="_blank" rel="noopener noreferrer" className="bb-chat-link flex items-center gap-1 text-xs font-medium hover:underline">
                                <ExternalLink className="h-3 w-3" />{link.text}
                              </a>
                            ) : (
                              <button key={idx} type="button" onClick={() => openLink(link.url)} className="bb-chat-link flex items-center gap-1 text-xs font-medium hover:underline">
                                <ExternalLink className="h-3 w-3" />{link.text}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <p className="bb-chat-muted mt-1 text-xs">
                        {msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                  </div>
                ))}

                {isTyping && (
                  <div className="flex gap-2">
                    <span className="bb-chat-accent mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full"><Bot className="h-4 w-4" /></span>
                    <div className="bb-chat-bubble rounded-2xl rounded-tl-md p-3">
                      <div className="flex gap-1">
                        {[0, 150, 300].map(delay => (
                          <div key={delay} className="bb-chat-dot h-2 w-2 animate-bounce rounded-full" style={{ animationDelay: `${delay}ms` }} />
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {messages.length === 1 && (
                  <div className="mt-3">
                    <p className="bb-chat-muted mb-2 text-xs font-medium">Quick questions</p>
                    <div className="flex flex-wrap gap-2">
                      {QUICK_QUESTIONS.map((q) => (
                        <button key={q} type="button" onClick={() => handleSendMessage(q)} className="bb-chat-chip rounded-full px-3 py-1.5 text-left text-xs font-medium">
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>
            </div>

            <div className="bb-chat-footer p-3">
              <div className="flex gap-2">
                <input
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyPress}
                  placeholder="Ask a question..."
                  disabled={isTyping}
                  aria-label="Your question"
                  className="bb-chat-input min-w-0 flex-1 rounded-full px-4 py-2 text-sm outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleSendMessage()}
                  disabled={!input.trim() || isTyping}
                  aria-label="Send"
                  className="bb-chat-accent flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                >
                  {isTyping ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </div>
              <p className="bb-chat-muted mt-2 text-center text-xs">
                Need more help? <a href={LANDING_CONTACT_URL} target="_blank" rel="noopener noreferrer" className="bb-chat-link font-medium hover:underline">Contact our team</a>
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
