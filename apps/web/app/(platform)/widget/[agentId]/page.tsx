'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams } from 'next/navigation';
import Script from 'next/script';
import { Send, X, MessageCircle, Paperclip, Mic, Square, FileText, AlertTriangle, Users } from 'lucide-react';
import styles from './widget.module.css';
import {
  aiNotice,
  handoffCardText,
  poweredByUrl,
  showAiNotice,
  teamSenderLabel,
  WIDGET_TEXT,
  widgetLanguage,
  widgetSystemLines,
  type WidgetLang,
  type WidgetTeamSender,
  type WidgetTextKey,
} from '@/lib/widget-text';

const API_BASE = process.env['NEXT_PUBLIC_API_URL'] ?? '';

interface WidgetConfig {
  agentId: string;
  name: string;
  avatar_url: string | null;
  avatar_initials: string;
  primary_color: string;
  welcome_message: string;
  bubble_text: string;
  position: string;
  // web-62 (absent on an old cached config: the page behaves as before)
  on_primary?: string;
  bubble_text_color?: string;
  show_powered_by?: boolean;
  org_slug?: string;
  accepts?: { images: boolean; voice: boolean };
  // web-70: aviso de IA (absent on an old cached config: the notice still shows, without the company)
  org_name?: string;
  privacy_url?: string;
  privacy_contact?: string;
  // web-75: false = the client hid the notice (absent on an old cached config: it still shows)
  show_ai_notice?: boolean;
  // web-77: language of the agent (or its organization); absent on an old cached config → browser language
  language?: 'es' | 'en';
}

/** web-62: what to resend when a message did not go through (kept in memory, never in localStorage). */
interface OutgoingPayload {
  message?: string;
  image?: string;
  imageMimeType?: string;
  audio?: string;
  audioMimeType?: string;
}

type SendState = 'sending' | 'failed' | 'rate_limited';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_RECORDING_SECONDS = 120;
const DARK_TEXT = '#0c1014';

function newClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // RFC 4122 v4 from getRandomValues (crypto.randomUUID needs a secure context)
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

interface ChatMessage {
  id: string;
  // 'notice': local line in the log (web-62: "We got your message"), never sent to the server
  role: 'user' | 'assistant' | 'human' | 'notice';
  content: string;
  created_at?: string;
  imagePreview?: string;  // data URI for local image preview
  voice?: boolean;        // web-62: the visitor's voice message (shown with a microphone icon)
  clientMessageId?: string;
  sendState?: SendState;
  // web-77: who on the team wrote a 'human' message (first name and initials only)
  team?: WidgetTeamSender;
  metadata?: {
    media?: {
      type: 'image' | 'video' | 'document';
      url: string;
      caption?: string | null;
    };
    handoff?: {
      url: string;
      buttonText: string;
    };
  };
}

const HANDOFF_URL_PREFIX = 'https://wa.me/';

// On the web channel the stored text ends with the raw handoff URL on its own line;
// the button replaces it, so hide that line.
function stripHandoffUrl(msg: ChatMessage): ChatMessage {
  const url = msg.metadata?.handoff?.url;
  if (url && url.startsWith(HANDOFF_URL_PREFIX) && msg.content.endsWith(`\n${url}`)) {
    return { ...msg, content: msg.content.slice(0, -(url.length + 1)) };
  }
  return msg;
}

const SESSION_KEY_PREFIX = 'gs_widget_session_';
const MESSAGES_KEY_PREFIX = 'gs_widget_msgs_';

// Cloudflare Turnstile, once per session: required by the server to confirm Dropi orders on the web.
// Never blocks the chat (fail-open): if it does not load, fails or is not solved, messages still work.
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '';
const TURNSTILE_ACTION = 'widget_session';
const TURNSTILE_MAX_RETRIES = 2;

interface TurnstileApi {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

function getTurnstile(): TurnstileApi | null {
  const t = (window as unknown as { turnstile?: Partial<TurnstileApi> }).turnstile;
  return t && typeof t.render === 'function' && typeof t.reset === 'function' && typeof t.remove === 'function'
    ? (t as TurnstileApi)
    : null;
}

function renderMarkdown(text: string): string {
  // Escape HTML first to prevent XSS
  let html = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  // Headings: ### or ## at start of line
  html = html.replace(/^#{2,3}\s+(.+)$/gm, '<strong style="display:block;margin:8px 0 4px">$1</strong>');

  // Bold: **text**
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  // Italic: *text* (but not inside bold which is already converted)
  html = html.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>');

  // Inline code: `code`
  html = html.replace(/`([^`]+)`/g, '<code style="background:rgba(0,0,0,.06);padding:1px 4px;border-radius:3px;font-size:0.9em">$1</code>');

  // Line breaks
  html = html.replace(/\n/g, '<br/>');

  return html;
}

export default function WidgetPage() {
  const params = useParams();
  const agentId = params['agentId'] as string;

  const [config, setConfig] = useState<WidgetConfig | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [pendingCount, setPendingCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  // web-62: config said the chat cannot answer (or could not be loaded): calm state, no input
  const [unavailable, setUnavailable] = useState(false);
  const [lang, setLang] = useState<WidgetLang>('en');
  const t = useCallback((key: WidgetTextKey): string => WIDGET_TEXT[lang][key], [lang]);
  // One line next to the input (file type/size, microphone), instead of alert()
  const [inlineError, setInlineError] = useState<WidgetTextKey | null>(null);
  const payloadsRef = useRef(new Map<string, OutgoingPayload>());
  const [lastMessageTime, setLastMessageTime] = useState<string>(new Date(0).toISOString());

  const [pendingImage, setPendingImage] = useState<{
    data: string;
    mimeType: string;
    preview: string;
    fileName: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  // web-62: a stopped recording waits for "Send" or "Discard"
  const [pendingVoice, setPendingVoice] = useState<{ data: string; mimeType: string; duration: number } | null>(null);
  const recordingDurationRef = useRef(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pollingRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [humanVerified, setHumanVerified] = useState(false);
  const [turnstileReady, setTurnstileReady] = useState(false);
  const [challengeVisible, setChallengeVisible] = useState(false);
  const turnstileContainerRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, pendingCount, scrollToBottom]);

  // web-62: the visitor's browser language (es* → Spanish, anything else → English), also on <html lang>.
  // Runs after LanguageProvider's layout effects, so the widget's language wins inside the iframe.
  useEffect(() => {
    setLang(widgetLanguage(navigator.language));
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // web-62: focus the input when the chat opens (widget.js posts gensmart:open) and once it is ready
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== window.parent) return;
      const data = event.data as { type?: string } | null;
      if (data && typeof data === 'object' && data.type === 'gensmart:open') inputRef.current?.focus();
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // web-71: once the chat (or its "unavailable" screen) is rendered, its X works: widget.js may then hide
  // its floating bubble on phones. While loading there is no X, so nothing is posted yet.
  useEffect(() => {
    if (isLoading || window.parent === window) return;
    window.parent.postMessage({ type: 'gensmart:ready' }, '*');
  }, [isLoading]);

  // Load config and init session
  useEffect(() => {
    if (!agentId) return;

    async function init() {
      setIsLoading(true);
      try {
        // Fetch config
        const cfgRes = await fetch(`${API_BASE}/api/widget/${agentId}/config`);
        // web-62: 404/403 come with { available: false } and never say why
        if (!cfgRes.ok) {
          setUnavailable(true);
          setIsLoading(false);
          return;
        }
        const cfg = await cfgRes.json() as WidgetConfig & { available?: boolean };
        if (cfg.available === false) {
          setUnavailable(true);
          setIsLoading(false);
          return;
        }
        setConfig(cfg);
        // web-77: the frame speaks the agent's language (its own or the organization's), not the phone's
        setLang(widgetLanguage(navigator.language, cfg.language));

        // Apply primary color as CSS variable
        document.documentElement.style.setProperty('--widget-primary', cfg.primary_color);

        // Try to resume existing session from localStorage
        const storedSession = localStorage.getItem(SESSION_KEY_PREFIX + agentId);
        const storedMessages = localStorage.getItem(MESSAGES_KEY_PREFIX + agentId);

        if (storedSession) {
          // Validate that the session still exists in the backend before resuming
          let sessionValid = false;
          try {
            const validateRes = await fetch(
              `${API_BASE}/api/widget/${agentId}/session/${storedSession}`,
              { signal: AbortSignal.timeout(5000) }
            );
            sessionValid = validateRes.status !== 404;
            if (validateRes.ok) {
              const info = await validateRes.json() as { verified?: boolean };
              setHumanVerified(info.verified === true);
            }
          } catch {
            // Network error — assume valid to avoid losing session on transient failures
            sessionValid = true;
          }

          if (sessionValid) {
            setSessionId(storedSession);
            if (storedMessages) {
              const parsed = JSON.parse(storedMessages) as ChatMessage[];
              setMessages(parsed);
              if (parsed.length > 0) {
                const last = parsed[parsed.length - 1];
                setLastMessageTime(last.created_at ?? new Date().toISOString());
              }
            } else {
              // Add welcome message for resumed session
              setMessages([{
                id: 'welcome',
                role: 'assistant',
                content: cfg.welcome_message,
                created_at: new Date(0).toISOString(),
              }]);
            }
          } else {
            // Session was deleted — clear stale data and start fresh
            localStorage.removeItem(SESSION_KEY_PREFIX + agentId);
            localStorage.removeItem(MESSAGES_KEY_PREFIX + agentId);
            const welcomeMsg: ChatMessage = {
              id: 'welcome',
              role: 'assistant',
              content: cfg.welcome_message,
              created_at: new Date(0).toISOString(),
            };
            setMessages([welcomeMsg]);
          }
        } else {
          // No session yet — show welcome message from config, defer session creation to first message
          const welcomeMsg: ChatMessage = {
            id: 'welcome',
            role: 'assistant',
            content: cfg.welcome_message,
            created_at: new Date(0).toISOString(),
          };
          setMessages([welcomeMsg]);
        }
      } catch {
        setUnavailable(true);
      } finally {
        setIsLoading(false);
      }
    }

    init();
  }, [agentId]);

  // Persist messages to localStorage (web-62: without local notices or send states)
  useEffect(() => {
    if (messages.length > 1 && agentId) {
      const stored = messages
        .filter((m) => m.role !== 'notice')
        .slice(-50)
        .map((m) => {
          const copy = { ...m };
          delete copy.sendState;
          return copy;
        });
      localStorage.setItem(MESSAGES_KEY_PREFIX + agentId, JSON.stringify(stored));
    }
  }, [messages, agentId]);

  // Turnstile for the current session (new, created by /message or resumed with verified: false).
  // Invisible unless Cloudflare asks for interaction; up to 2 retries, then it stops quietly.
  useEffect(() => {
    if (!sessionId || humanVerified || !turnstileReady || !TURNSTILE_SITE_KEY) return;
    const container = turnstileContainerRef.current;
    const turnstile = getTurnstile();
    if (!container || !turnstile) return;

    let cancelled = false;
    let retries = 0;
    let widgetId: string | null = null;
    const removeWidget = () => {
      if (widgetId) {
        try { turnstile.remove(widgetId); } catch { /* already gone */ }
        widgetId = null;
      }
      if (!cancelled) setChallengeVisible(false);
    };
    const retry = () => {
      if (cancelled || !widgetId) return;
      if (retries < TURNSTILE_MAX_RETRIES) {
        retries += 1;
        try { turnstile.reset(widgetId); } catch { removeWidget(); }
      } else {
        removeWidget(); // give up: the chat keeps working, only web orders need the check
      }
    };

    try {
      widgetId = turnstile.render(container, {
        sitekey: TURNSTILE_SITE_KEY,
        action: TURNSTILE_ACTION,
        appearance: 'interaction-only',
        size: 'flexible',
        retry: 'never',
        'refresh-expired': 'manual',
        callback: (token: string) => {
          void (async () => {
            let verified = false;
            try {
              const r = await fetch(`${API_BASE}/api/widget/${agentId}/session/${sessionId}/verify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token }),
              });
              if (r.ok) verified = ((await r.json()) as { verified?: boolean }).verified === true;
            } catch {
              // network error: counted as a failed attempt
            }
            if (cancelled) return;
            if (verified) {
              removeWidget();
              setHumanVerified(true);
            } else {
              retry();
            }
          })();
        },
        'error-callback': () => {
          retry();
          return true; // handled: no console noise from Turnstile
        },
        'expired-callback': retry,
        'before-interactive-callback': () => { if (!cancelled) setChallengeVisible(true); },
        'after-interactive-callback': () => { if (!cancelled) setChallengeVisible(false); },
      });
    } catch {
      widgetId = null; // Turnstile could not render: fail-open
    }

    return () => {
      cancelled = true;
      if (widgetId) {
        try { turnstile.remove(widgetId); } catch { /* already gone */ }
      }
    };
  }, [sessionId, humanVerified, turnstileReady, agentId]);

  // Reset stale session — clears localStorage and state so next message creates a fresh session
  const resetSession = useCallback((cfg?: WidgetConfig | null) => {
    localStorage.removeItem(SESSION_KEY_PREFIX + agentId);
    localStorage.removeItem(MESSAGES_KEY_PREFIX + agentId);
    setSessionId(null);
    setHumanVerified(false);
    setPendingCount(0);
    const welcome = cfg?.welcome_message ?? config?.welcome_message ?? WIDGET_TEXT[lang].defaultWelcome;
    setMessages([{
      id: 'welcome',
      role: 'assistant',
      content: welcome,
      created_at: new Date(0).toISOString(),
    }]);
    setLastMessageTime(new Date(0).toISOString());
  }, [agentId, config, lang]);

  // Poll for new assistant messages
  const pollMessages = useCallback(async (sid: string, after: string) => {
    try {
      const res = await fetch(
        `${API_BASE}/api/widget/${agentId}/messages?sessionId=${sid}&after=${encodeURIComponent(after)}`,
        { signal: AbortSignal.timeout(35000) }
      );

      // Unreachable by design: /messages returns 200 [] for unknown sessions
      // (never 404). Stale sessions are detected once in init() via
      // GET /session/:sessionId instead of on every poll.
      if (res.status === 404) {
        resetSession();
        return;
      }

      if (!res.ok) return;

      const data = await res.json() as { messages: ChatMessage[] };
      if (data.messages && data.messages.length > 0) {
        setMessages((prev) => {
          const ids = new Set(prev.map((m) => m.id));
          const newMsgs = data.messages.filter((m) => !ids.has(m.id));
          return newMsgs.length > 0 ? [...prev, ...newMsgs] : prev;
        });
        const last = data.messages[data.messages.length - 1];
        setLastMessageTime(last.created_at ?? new Date().toISOString());
        setPendingCount(0);
      }
    } catch {
      // Ignore poll errors — will retry
    }
  }, [agentId, resetSession]);

  // Start / stop polling based on whether there are pending (unanswered) messages
  const isPending = pendingCount > 0;
  useEffect(() => {
    if (!sessionId || !isPending) {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
      return;
    }

    const poll = () => pollMessages(sessionId, lastMessageTime);
    poll(); // immediate first poll
    pollingRef.current = setInterval(poll, 2500);

    return () => {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    };
  }, [sessionId, isPending, lastMessageTime, pollMessages]);

  // Background polling — catches human takeover messages and delayed responses
  useEffect(() => {
    if (!sessionId) return;

    const bgPoll = setInterval(() => {
      pollMessages(sessionId, lastMessageTime);
    }, 8000);

    return () => clearInterval(bgPoll);
  }, [sessionId, lastMessageTime, pollMessages]);

  // Cleanup MediaRecorder on unmount
  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
      }
    };
  }, []);

  function handleImageSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    e.target.value = '';
    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (!validTypes.includes(file.type)) {
      setInlineError('imageTypeError');
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      setInlineError('imageSizeError');
      return;
    }
    setInlineError(null);

    const reader = new FileReader();
    reader.onload = () => {
      const dataUri = reader.result as string;
      const base64Data = dataUri.split(',')[1] ?? '';
      setPendingImage({
        data: base64Data,
        mimeType: file.type,
        preview: dataUri,
        fileName: file.name,
      });
    };
    reader.readAsDataURL(file);
  }

  function handleRemoveImage() {
    setPendingImage(null);
  }

  async function handleStartRecording() {
    setInlineError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

      // Determine supported mimeType
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : 'audio/mp4'; // Safari fallback

      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        // Stop all tracks to release mic
        stream.getTracks().forEach((track) => track.stop());

        // Clear timer
        if (recordingTimerRef.current) {
          clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }

        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
        const duration = recordingDurationRef.current;
        setRecordingDuration(0);

        // Validate size (10MB max)
        if (audioBlob.size > MAX_AUDIO_BYTES) {
          setInlineError('voiceSizeError');
          return;
        }

        // web-62: keep it until the visitor taps "Send" (or "Discard")
        const reader = new FileReader();
        reader.onload = () => {
          const dataUri = reader.result as string;
          const base64Data = dataUri.split(',')[1] ?? '';
          setPendingVoice({ data: base64Data, mimeType, duration });
        };
        reader.readAsDataURL(audioBlob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);

      // Duration timer
      setRecordingDuration(0);
      recordingDurationRef.current = 0;
      recordingTimerRef.current = setInterval(() => {
        // Auto-stop after 2 minutes; the recording then waits for "Send"
        if (recordingDurationRef.current >= MAX_RECORDING_SECONDS) {
          handleStopRecording();
          return;
        }
        recordingDurationRef.current += 1;
        setRecordingDuration(recordingDurationRef.current);
      }, 1000);
    } catch {
      setInlineError('micDenied');
    }
  }

  function handleStopRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  }

  function handleSendVoice() {
    if (!pendingVoice) return;
    const voice = pendingVoice;
    setPendingVoice(null);
    addOutgoing(
      { content: t('voiceMessage'), voice: true },
      { audio: voice.data, audioMimeType: voice.mimeType }
    );
  }

  function handleDiscardVoice() {
    setPendingVoice(null);
  }

  function formatRecordingTime(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  async function ensureSession(): Promise<{ kind: 'ok'; sid: string } | { kind: 'failed' } | { kind: 'rate_limited' } | { kind: 'rejected' }> {
    if (sessionId) return { kind: 'ok', sid: sessionId };
    try {
      const sessRes = await fetch(`${API_BASE}/api/widget/${agentId}/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referrer: document.referrer.slice(0, 500),
          userAgent: navigator.userAgent.slice(0, 200),
        }),
      });
      if (sessRes.status === 429) return { kind: 'rate_limited' };
      if (sessRes.status >= 500) return { kind: 'failed' };
      if (!sessRes.ok) return { kind: 'rejected' };
      const sess = await sessRes.json() as { sessionId: string };
      setSessionId(sess.sessionId);
      localStorage.setItem(SESSION_KEY_PREFIX + agentId, sess.sessionId);
      return { kind: 'ok', sid: sess.sessionId };
    } catch {
      return { kind: 'failed' };
    }
  }

  const markMessage = useCallback((id: string, sendState: SendState | undefined) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, sendState } : m)));
  }, []);

  // web-62: "We got your message…" once after the visitor's latest messages (not repeated)
  const addDeferredNotice = useCallback(() => {
    setMessages((prev) => {
      for (let i = prev.length - 1; i >= 0; i--) {
        const role = prev[i]!.role;
        if (role === 'notice') return prev;
        if (role === 'assistant' || role === 'human') break;
      }
      return [...prev, { id: `notice-${Date.now()}`, role: 'notice', content: '', created_at: new Date().toISOString() }];
    });
  }, []);

  /**
   * web-62: sends (or resends) one message. Network errors and 5xx mark the bubble "Didn't send ·
   * Retry"; 429 "Wait a moment…". The same clientMessageId on a retry lets the API answer without
   * queueing it twice.
   */
  async function deliver(id: string, clientMessageId: string, payload: OutgoingPayload) {
    const sess = await ensureSession();
    if (sess.kind === 'failed' || sess.kind === 'rate_limited') {
      markMessage(id, sess.kind === 'failed' ? 'failed' : 'rate_limited');
      return;
    }
    if (sess.kind === 'rejected') {
      markMessage(id, undefined); // as before: nothing else to do
      return;
    }

    let r: Response;
    try {
      r = await fetch(`${API_BASE}/api/widget/${agentId}/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, sessionId: sess.sid, clientMessageId }),
      });
    } catch {
      markMessage(id, 'failed');
      return;
    }
    if (r.status === 429) {
      markMessage(id, 'rate_limited');
      return;
    }
    if (r.status >= 500) {
      markMessage(id, 'failed');
      return;
    }
    markMessage(id, undefined);
    payloadsRef.current.delete(id);
    if (!r.ok) return;

    let data: {
      conversationStatus?: string;
      sessionId?: string;
      deferred?: boolean;
      handoff?: boolean;
    };
    try {
      data = await r.json() as typeof data;
    } catch {
      return;
    }
    // Store sessionId if returned from backend (first message fallback)
    if (data.sessionId && !sessionId) {
      setSessionId(data.sessionId);
      localStorage.setItem(SESSION_KEY_PREFIX + agentId, data.sessionId);
    }
    // The AI will not answer now: no typing dots, a calm line instead
    if (data.deferred) {
      setPendingCount(0); // nor will it answer earlier messages still waiting
      addDeferredNotice();
      return;
    }
    // A person of the team answers: no dots and no notice
    if (data.handoff || data.conversationStatus === 'human_takeover') return;
    setPendingCount((n) => n + 1);
    setTimeout(() => {
      setPendingCount((n) => Math.max(0, n - 1));
    }, 30000);
  }

  function addOutgoing(display: Partial<ChatMessage>, payload: OutgoingPayload) {
    const clientMessageId = newClientMessageId();
    const id = `user-${clientMessageId}`;
    payloadsRef.current.set(id, payload);
    const now = new Date().toISOString();
    setMessages((prev) => [...prev, {
      content: '',
      ...display,
      id,
      role: 'user',
      created_at: now,
      clientMessageId,
      sendState: 'sending',
    }]);
    setLastMessageTime(now);
    void deliver(id, clientMessageId, payload);
  }

  function handleRetry(msg: ChatMessage) {
    const payload = payloadsRef.current.get(msg.id);
    if (!payload || !msg.clientMessageId) return;
    markMessage(msg.id, 'sending');
    void deliver(msg.id, msg.clientMessageId, payload);
  }

  function handleSend() {
    const text = input.trim();
    if (!text && !pendingImage) return;

    // 1. Show user message immediately (with image preview if present)
    const displayContent = pendingImage
      ? (text ? `[Image: ${pendingImage.fileName}]\n${text}` : `[Image: ${pendingImage.fileName}]`)
      : text;

    // 2. Clear input and image
    setInput('');
    const imageToSend = pendingImage;
    setPendingImage(null);
    setInlineError(null);
    inputRef.current?.focus();

    // 3. Send message (create session first if needed)
    const payload: OutgoingPayload = {};
    if (text) payload.message = text;
    if (imageToSend) {
      payload.image = imageToSend.data;
      payload.imageMimeType = imageToSend.mimeType;
    }
    addOutgoing({ content: displayContent, imagePreview: imageToSend?.preview }, payload);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  // web-77: «Ahora te atiende una persona del equipo» / «Te atiende de nuevo el asistente»
  const systemLines = widgetSystemLines(messages.map((m) => m.role));

  function handleClose() {
    window.parent.postMessage({ type: 'gensmart:close' }, '*');
  }

  function getInitialsAvatar(initials: string, color: string, textColor = '#fff') {
    return (
      <div
        className={styles.avatarInitials}
        style={{ backgroundColor: color, color: textColor }}
        aria-hidden="true"
      >
        {initials.slice(0, 2).toUpperCase()}
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className={styles.loadingScreen} lang={lang}>
        <div className={styles.loadingDots}>
          <span /><span /><span />
        </div>
      </div>
    );
  }

  // web-62: calm state, without the input or the typing dots, and without saying why
  if (unavailable || !config) {
    return (
      <div className={styles.errorScreen} lang={lang}>
        <button className={`${styles.closeBtn} ${styles.closeBtnFloating}`} onClick={handleClose} aria-label={t('closeChat')} type="button">
          <X size={20} />
        </button>
        <span className={styles.errorIcon} aria-hidden="true">
          <MessageCircle size={22} />
        </span>
        <p role="status">{t('unavailable')}</p>
      </div>
    );
  }

  // web-62: text and icons on the brand color are white or dark, whichever reads better (API: on_primary)
  const onPrimary = config.on_primary ?? '#fff';
  const brandText = config.bubble_text_color ?? DARK_TEXT;
  const acceptsImages = config.accepts?.images !== false;
  const acceptsVoice = config.accepts?.voice !== false;
  const showPoweredBy = config.show_powered_by !== false;

  return (
    <div
      className={styles.widget}
      lang={lang}
      style={{ '--widget-primary': config.primary_color, '--widget-on-primary': onPrimary } as React.CSSProperties}
    >
      {TURNSTILE_SITE_KEY && (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
          strategy="afterInteractive"
          onReady={() => setTurnstileReady(true)}
        />
      )}
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          {config.avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={config.avatar_url}
              alt=""
              className={styles.headerAvatar}
            />
          ) : (
            getInitialsAvatar(config.avatar_initials, 'rgba(255,255,255,0.25)', onPrimary)
          )}
          <div className={styles.headerMeta}>
            <span className={styles.headerName}>{config.name}</span>
            <span className={styles.headerStatus}>{t('virtualAssistant')}</span>
          </div>
        </div>
        <button
          className={styles.closeBtn}
          onClick={handleClose}
          aria-label={t('closeChat')}
          type="button"
        >
          <X size={20} />
        </button>
      </div>

      {/* Messages */}
      <div className={styles.messages} role="log" aria-live="polite" aria-label={t('messages')}>
        {/* web-70: aviso de IA. Arriba, antes de la bienvenida; no es un mensaje ni se guarda. web-75: el
            cliente lo puede ocultar (`show_ai_notice: false`). */}
        {showAiNotice(config) && (
          <div className={styles.aiNotice}>
            {aiNotice(lang, {
              orgName: config.org_name,
              voice: acceptsVoice,
              privacyUrl: config.privacy_url,
              privacyContact: config.privacy_contact,
            }).map((paragraph, i) => (
              <p key={i}>
                {paragraph.map((seg, j) =>
                  seg.href ? (
                    <a key={j} href={seg.href} target="_blank" rel="noopener noreferrer">
                      {seg.text}
                    </a>
                  ) : (
                    <span key={j}>{seg.text}</span>
                  )
                )}
              </p>
            ))}
          </div>
        )}
        {messages.map(stripHandoffUrl).map((msg, index) => msg.role === 'notice' ? (
          <p key={msg.id} className={styles.notice}>{t('deferred')}</p>
        ) : (
          <React.Fragment key={msg.id}>
          {systemLines.has(index) && (
            <p className={styles.systemLine}>{t(systemLines.get(index)!)}</p>
          )}
          <div
            className={[
              styles.messageRow,
              msg.role === 'user' ? styles.messageRowUser : styles.messageRowAssistant,
            ].join(' ')}
          >
            {msg.role === 'human' && (
              <div className={styles.msgAvatar}>
                {msg.team?.initials ? (
                  getInitialsAvatar(msg.team.initials, '#5b6670')
                ) : (
                  <div className={[styles.avatarInitials, styles.teamAvatar].join(' ')} aria-hidden="true">
                    <Users size={14} />
                  </div>
                )}
              </div>
            )}
            {msg.role === 'assistant' && (
              <div className={styles.msgAvatar}>
                {config.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={config.avatar_url} alt="" className={styles.msgAvatarImg} />
                ) : (
                  getInitialsAvatar(config.avatar_initials, config.primary_color, onPrimary)
                )}
              </div>
            )}
            <div className={msg.role === 'user' ? styles.userColumn : styles.assistantColumn}>
            {msg.role === 'human' && (
              <span className={styles.teamLabel}>{teamSenderLabel(lang, msg.team)}</span>
            )}
            <div
              className={[
                styles.bubble,
                msg.role === 'user' ? styles.bubbleUser : styles.bubbleAssistant,
              ].join(' ')}
            >
              {msg.imagePreview && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={msg.imagePreview}
                  alt={t('sentImage')}
                  className={styles.messageImage}
                  onClick={() => window.open(msg.imagePreview, '_blank')}
                />
              )}
              {msg.metadata?.media && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxWidth: '260px' }}>
                  {msg.metadata.media.type === 'image' && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={msg.metadata.media.url}
                      alt={msg.metadata.media.caption || t('image')}
                      style={{ borderRadius: '10px', maxWidth: '100%', height: 'auto', display: 'block' }}
                      onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                    />
                  )}
                  {msg.metadata.media.type === 'document' && (
                    <a
                      href={msg.metadata.media.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '10px 14px',
                        background: 'rgba(0,0,0,0.08)',
                        borderRadius: '10px',
                        color: 'inherit',
                        textDecoration: 'none',
                        fontSize: '0.8125rem',
                        fontWeight: 600,
                      }}
                    >
                      <FileText size={14} aria-hidden="true" />
                      {t('viewDocument')}
                    </a>
                  )}
                  {msg.metadata.media.type === 'video' && (
                    <video
                      src={msg.metadata.media.url}
                      controls
                      style={{ borderRadius: '10px', maxWidth: '100%', display: 'block', background: '#000' }}
                    />
                  )}
                  {msg.metadata.media.caption && (
                    <span style={{ fontSize: '0.8125rem', lineHeight: 1.4 }}>{msg.metadata.media.caption}</span>
                  )}
                </div>
              )}
              {msg.voice && <Mic size={14} aria-hidden="true" className={styles.voiceIcon} />}
              {msg.metadata?.handoff ? (
                // web-77: the handoff card speaks for the agent in the widget's language (never the model's
                // text, which sometimes repeated the customer's words)
                <span className={styles.handoffText}>
                  {handoffCardText(lang, !!msg.metadata.handoff.url?.startsWith(HANDOFF_URL_PREFIX)).map((line) => (
                    <span key={line}>{line}</span>
                  ))}
                </span>
              ) : msg.content && !msg.content.startsWith('[Image:') ? (
                msg.role === 'user' ? (
                  <span>{msg.content}</span>
                ) : (
                  <span dangerouslySetInnerHTML={{ __html: renderMarkdown(msg.content) }} />
                )
              ) : msg.content && msg.content.includes('\n') ? (
                msg.role === 'user' ? (
                  <span>{msg.content.split('\n').slice(1).join('\n')}</span>
                ) : (
                  <span dangerouslySetInnerHTML={{ __html: renderMarkdown(msg.content.split('\n').slice(1).join('\n')) }} />
                )
              ) : !msg.imagePreview ? (
                msg.role === 'user' ? (
                  <span>{msg.content}</span>
                ) : (
                  <span dangerouslySetInnerHTML={{ __html: renderMarkdown(msg.content) }} />
                )
              ) : null}
              {msg.metadata?.handoff?.url?.startsWith(HANDOFF_URL_PREFIX) && (
                <a
                  href={msg.metadata.handoff.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.handoffButton}
                  style={{ color: brandText, borderColor: config.primary_color }}
                >
                  {msg.metadata.handoff.buttonText}
                </a>
              )}
            </div>
            {(msg.sendState === 'failed' || msg.sendState === 'rate_limited') && (
              <span className={styles.sendError}>
                <AlertTriangle size={13} aria-hidden="true" />
                {msg.sendState === 'failed' ? t('notSent') : t('waitRetry')}
                <button type="button" className={styles.retryBtn} onClick={() => handleRetry(msg)}>
                  {t('retry')}
                </button>
              </span>
            )}
            </div>
          </div>
          </React.Fragment>
        ))}

        {pendingCount > 0 && (
          <div className={[styles.messageRow, styles.messageRowAssistant].join(' ')} aria-hidden="true">
            <div className={styles.msgAvatar}>
              {config.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={config.avatar_url} alt="" className={styles.msgAvatarImg} />
              ) : (
                getInitialsAvatar(config.avatar_initials, config.primary_color, onPrimary)
              )}
            </div>
            <div className={[styles.bubble, styles.bubbleAssistant, styles.typingBubble].join(' ')}>
              <span className={styles.typingDots}>
                <span /><span /><span />
              </span>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className={styles.inputArea}>
        {/* Turnstile (session check): empty unless Cloudflare asks for interaction */}
        <div
          ref={turnstileContainerRef}
          className={challengeVisible && !humanVerified ? `${styles.turnstile} ${styles.turnstileVisible}` : styles.turnstile}
        />
        {isRecording && (
          <div className={styles.recordingStrip}>
            <div className={styles.recordingDot} />
            <span className={styles.recordingTime}>{formatRecordingTime(recordingDuration)}</span>
            <span className={styles.recordingLabel}>{t('recording')}</span>
          </div>
        )}
        {pendingVoice && !isRecording && (
          <div className={styles.recordingStrip}>
            <Mic size={14} aria-hidden="true" className={styles.voiceReadyIcon} />
            <span className={styles.recordingTime}>{formatRecordingTime(pendingVoice.duration)}</span>
            <span className={styles.recordingLabel}>{t('voiceReady')}</span>
            <button type="button" className={styles.stripBtn} onClick={handleDiscardVoice}>
              {t('discard')}
            </button>
            <button type="button" className={`${styles.stripBtn} ${styles.stripBtnPrimary}`} onClick={handleSendVoice}>
              {t('send')}
            </button>
          </div>
        )}
        {pendingImage && (
          <div className={styles.imagePreviewStrip}>
            <div className={styles.imagePreviewThumb}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={pendingImage.preview} alt="" />
              <button
                className={styles.imagePreviewRemove}
                onClick={handleRemoveImage}
                type="button"
                aria-label={t('removeImage')}
              >
                <X size={12} />
              </button>
            </div>
          </div>
        )}
        {inlineError && (
          <p className={styles.inlineError} role="alert">{t(inlineError)}</p>
        )}
        <div className={styles.inputRow}>
          {acceptsImages && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={handleImageSelect}
                className={styles.hiddenFile}
                tabIndex={-1}
                aria-hidden="true"
              />
              <button
                className={styles.attachBtn}
                onClick={() => fileInputRef.current?.click()}
                disabled={!!pendingImage || isRecording || !!pendingVoice}
                aria-label={t('attachImage')}
                type="button"
              >
                <Paperclip size={18} />
              </button>
            </>
          )}
          {acceptsVoice && (
            <button
              className={`${styles.attachBtn} ${isRecording ? styles.recordingBtn : ''}`}
              onClick={isRecording ? handleStopRecording : handleStartRecording}
              disabled={!!pendingImage || !!pendingVoice}
              aria-label={isRecording ? t('stopRecording') : t('recordVoice')}
              type="button"
            >
              {isRecording ? <Square size={16} /> : <Mic size={18} />}
            </button>
          )}
          <input
            ref={inputRef}
            className={styles.input}
            type="text"
            placeholder={t('placeholder')}
            aria-label={t('messageLabel')}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            maxLength={4000}
            autoComplete="off"
            autoFocus
          />
          <button
            className={styles.sendBtn}
            onClick={handleSend}
            disabled={(!input.trim() && !pendingImage) || isRecording}
            aria-label={t('sendMessage')}
            type="button"
          >
            <Send size={16} />
          </button>
        </div>
        {showPoweredBy && (
          <a
            className={styles.footerLink}
            href={poweredByUrl(lang, config.org_slug)}
            target="_blank"
            rel="noopener"
          >
            {t('poweredBy')}{' '}
            <b className={styles.brand}>
              <span className={styles.brandGen}>Gen</span><span className={styles.brandSmart}>Smart</span>
            </b>
          </a>
        )}
      </div>

    </div>
  );
}
