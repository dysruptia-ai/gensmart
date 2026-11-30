'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useWebSocket, type WebSocketEvents } from '@/hooks/useWebSocket';
import { useTranslation } from '@/hooks/useTranslation';
import { useToast } from '@/components/ui/Toast';
import { getChannelMeta } from '@/components/conversations/channelMeta';
import { playHandoffChime, playMessageChime } from '@/lib/alertSound';

interface ConversationAlertsValue {
  /** Conversations with an unseen customer message plus those asking for a human. */
  count: number;
  /** True when at least one conversation is waiting for human help. */
  hasUrgent: boolean;
  /** Notification permission is still undecided, so the opt-in prompt should be shown. */
  canAskPermission: boolean;
  /** Must be called from a click: asks for notification permission and unlocks audio. */
  enableAlerts: () => Promise<void>;
  /** User preference for the alert sound (persisted in localStorage, on by default). */
  soundEnabled: boolean;
  /** Sound is on but the browser has not unlocked audio yet (needs a click or key press). */
  soundBlocked: boolean;
  /** Must be called from a click: turns the sound on (and plays a sample), unlocks it, or mutes it. */
  toggleSound: () => void;
}

const ConversationAlertsContext = createContext<ConversationAlertsValue | null>(null);

const CONVERSATION_PATH = /^\/dashboard\/conversations\/([^/?#]+)/;
const FAVICON_SIZE = 32;
const SOUND_STORAGE_KEY = 'gensmart.alertSound';
const MESSAGE_SOUND_GAP_MS = 2500;
const URGENT_SOUND_GAP_MS = 1000;

type WindowWithWebkitAudio = Window & { webkitAudioContext?: typeof AudioContext };

function audioContextCtor(): typeof AudioContext | undefined {
  return window.AudioContext ?? (window as WindowWithWebkitAudio).webkitAudioContext;
}

function readSoundPreference(): boolean {
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function writeSoundPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Storage unavailable: the preference lasts for this page only
  }
}

function conversationIdFromPath(pathname: string): string | null {
  return CONVERSATION_PATH.exec(pathname)?.[1] ?? null;
}

function withoutId(set: Set<string>, id: string): Set<string> {
  if (!set.has(id)) return set;
  const next = new Set(set);
  next.delete(id);
  return next;
}

function withId(set: Set<string>, id: string): Set<string> {
  if (set.has(id)) return set;
  return new Set(set).add(id);
}

type MessageNewPayload = Parameters<WebSocketEvents['message:new']>[0];
type NotificationPayload = Parameters<WebSocketEvents['notification:new']>[0];

function capitalizePlan(plan: string): string {
  return plan.charAt(0).toUpperCase() + plan.slice(1);
}

function customerMessage(data: MessageNewPayload): string | null {
  const fromArray = data.messages?.find((m) => m.role === 'user');
  if (fromArray) return fromArray.content;
  if (data.role === 'user') return data.content ?? '';
  return null;
}

export function ConversationAlertsProvider({ children }: { children: React.ReactNode }) {
  const { on, off } = useWebSocket();
  const { t } = useTranslation();
  const { warning } = useToast();
  const pathname = usePathname();
  const router = useRouter();

  const [unseen, setUnseen] = useState<Set<string>>(new Set());
  const [needsHelp, setNeedsHelp] = useState<Set<string>>(new Set());
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [audioRunning, setAudioRunning] = useState(false);

  // Handlers are registered once; they read the latest values through refs
  const viewingRef = useRef<string | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(true);
  const lastMessageSoundRef = useRef(0);
  const lastUrgentSoundRef = useRef(0);
  const tRef = useRef(t);
  const routerRef = useRef(router);
  const warningRef = useRef(warning);
  tRef.current = t;
  routerRef.current = router;
  warningRef.current = warning;

  useEffect(() => {
    if (typeof Notification !== 'undefined') setPermission(Notification.permission);
    const enabled = readSoundPreference();
    soundEnabledRef.current = enabled;
    setSoundEnabled(enabled);
  }, []);

  // Opening a conversation marks it as seen
  useEffect(() => {
    const id = conversationIdFromPath(pathname);
    viewingRef.current = id;
    if (!id) return;
    setUnseen((prev) => withoutId(prev, id));
    setNeedsHelp((prev) => withoutId(prev, id));
  }, [pathname]);

  // Lazily creates the AudioContext; its state changes keep `audioRunning` in sync
  const getAudio = useCallback((): AudioContext | null => {
    if (audioRef.current) return audioRef.current;
    const Ctor = audioContextCtor();
    if (!Ctor) return null;
    const ctx = new Ctor();
    ctx.onstatechange = () => setAudioRunning(ctx.state === 'running');
    audioRef.current = ctx;
    return ctx;
  }, []);

  /** Must run inside a user gesture for the browser to allow it. */
  const unlockAudio = useCallback(async (): Promise<AudioContext | null> => {
    try {
      const ctx = getAudio();
      if (!ctx) return null;
      if (ctx.state !== 'running') await ctx.resume();
      setAudioRunning(ctx.state === 'running');
      return ctx;
    } catch {
      return null; // Sound stays blocked
    }
  }, [getAudio]);

  const playSound = useCallback((urgent: boolean) => {
    const ctx = audioRef.current;
    if (!soundEnabledRef.current || !ctx || ctx.state !== 'running') return;
    const now = Date.now();
    if (urgent) {
      if (now - lastUrgentSoundRef.current < URGENT_SOUND_GAP_MS) return;
      lastUrgentSoundRef.current = now;
      // A handoff usually arrives together with its message: keep the message chime from overlapping
      lastMessageSoundRef.current = now;
      playHandoffChime(ctx);
    } else {
      if (now - lastMessageSoundRef.current < MESSAGE_SOUND_GAP_MS) return;
      lastMessageSoundRef.current = now;
      playMessageChime(ctx);
    }
  }, []);

  const showNotification = useCallback((conversationId: string, title: string, body: string) => {
    try {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      const notification = new Notification(title, { body, tag: conversationId, icon: '/apple-touch-icon.png' });
      notification.onclick = () => {
        window.focus();
        routerRef.current.push(`/dashboard/conversations/${conversationId}`);
        notification.close();
      };
    } catch {
      // Some browsers throw outside a secure context
    }
  }, []);

  useEffect(() => {
    const handleMessage: WebSocketEvents['message:new'] = (data) => {
      const content = customerMessage(data);
      if (content === null || data.conversationId === viewingRef.current) return;
      setUnseen((prev) => withId(prev, data.conversationId));
      showNotification(data.conversationId, tRef.current('conversations.alerts.newMessageTitle'), content.slice(0, 120));
      playSound(false);
    };

    const handleNotification = (data: NotificationPayload) => {
      if (data.type !== 'human_handoff') return;
      const conversationId = data.data?.['conversationId'];
      if (typeof conversationId !== 'string') return;
      const contactName = data.data?.['contactName'];
      setUnseen((prev) => withoutId(prev, conversationId));
      setNeedsHelp((prev) => withId(prev, conversationId));
      showNotification(
        conversationId,
        tRef.current('conversations.alerts.handoffTitle'),
        typeof contactName === 'string' ? contactName : data.title
      );
      playSound(true);
    };

    const handleTakeover: WebSocketEvents['takeover:status'] = (data) => {
      if (data.status === 'human_takeover') {
        setNeedsHelp((prev) => withoutId(prev, data.conversationId));
      }
    };

    const handleChannelRestricted: WebSocketEvents['channel:restricted'] = (data) => {
      const channelLabel = getChannelMeta(data.channel).label;
      const planLabel = data.requiredPlan
        ? capitalizePlan(data.requiredPlan)
        : tRef.current('conversations.alerts.channelRestrictedFallbackPlan');
      warningRef.current(
        tRef.current('conversations.alerts.channelRestrictedTitle'),
        tRef.current('conversations.alerts.channelRestrictedMessage', { channel: channelLabel, plan: planLabel })
      );
    };

    const handleToolRestricted: WebSocketEvents['tool:restricted'] = (data) => {
      const toolLabel = tRef.current(`conversations.alerts.toolType.${data.toolType}`);
      const planLabel = data.requiredPlan
        ? capitalizePlan(data.requiredPlan)
        : tRef.current('conversations.alerts.channelRestrictedFallbackPlan');
      warningRef.current(
        tRef.current('conversations.alerts.toolRestrictedTitle'),
        tRef.current('conversations.alerts.toolRestrictedMessage', { tool: toolLabel, plan: planLabel })
      );
    };

    on('message:new', handleMessage);
    on('notification:new', handleNotification);
    on('takeover:status', handleTakeover);
    on('channel:restricted', handleChannelRestricted);
    on('tool:restricted', handleToolRestricted);
    return () => {
      off('message:new', handleMessage);
      off('notification:new', handleNotification);
      off('takeover:status', handleTakeover);
      off('channel:restricted', handleChannelRestricted);
      off('tool:restricted', handleToolRestricted);
    };
  }, [on, off, playSound, showNotification]);

  const enableAlerts = useCallback(async () => {
    await unlockAudio();
    try {
      if (typeof Notification !== 'undefined') setPermission(await Notification.requestPermission());
    } catch {
      // Permission prompt unavailable
    }
  }, [unlockAudio]);

  // Browsers only start audio after a user gesture: while sound is on but blocked, unlock on any click or key press.
  // When the context is suspended again (Safari, sleep), onstatechange flips audioRunning and re-arms these listeners.
  useEffect(() => {
    if (!soundEnabled || audioRunning) return;
    const unlock = (e: Event) => {
      // The sound controls unlock (and play a sample) through toggleSound; unlocking here first would make that
      // click see a running context and mute instead
      if (e.target instanceof Element && e.target.closest('[data-alert-sound-control]')) return;
      void unlockAudio();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [soundEnabled, audioRunning, unlockAudio]);

  // Some browsers suspend audio in background tabs without a reliable statechange: re-check on return
  useEffect(() => {
    const handleVisibility = () => {
      const ctx = audioRef.current;
      if (document.visibilityState !== 'visible' || !ctx) return;
      setAudioRunning(ctx.state === 'running');
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const soundBlocked = soundEnabled && !audioRunning;

  const toggleSound = useCallback(() => {
    if (soundEnabled && !soundBlocked) {
      soundEnabledRef.current = false;
      setSoundEnabled(false);
      writeSoundPreference(false);
      return;
    }
    soundEnabledRef.current = true;
    setSoundEnabled(true);
    writeSoundPreference(true);
    void unlockAudio().then((ctx) => {
      if (ctx && ctx.state === 'running') playMessageChime(ctx);
    });
  }, [soundEnabled, soundBlocked, unlockAudio]);

  const count = unseen.size + needsHelp.size;
  const hasUrgent = needsHelp.size > 0;

  // Favicon with a counter (best effort). Next.js renders several <link rel="icon"> (ico + PNG sizes) and the
  // browser may show any of them, so every one is redrawn. Each keeps its own original in data-original-href.
  useEffect(() => {
    const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'));
    let cancelled = false;
    for (const link of links) {
      link.dataset['originalHref'] ??= link.href;
      const originalHref = link.dataset['originalHref'];
      if (count === 0) {
        link.href = originalHref;
        continue;
      }
      const img = new Image();
      img.onload = () => {
        try {
          if (cancelled) return;
          const size = img.naturalWidth || FAVICON_SIZE;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, size, size);
          // 16px (or smaller) icons get a plain dot: a digit is unreadable there
          const dotOnly = size <= 16;
          const margin = Math.max(1, size * 0.05);
          const ring = Math.max(1, size * 0.06);
          const radius = size * (dotOnly ? 0.28 : 0.3);
          const cx = size - margin - ring - radius;
          const cy = margin + ring + radius;
          ctx.beginPath();
          ctx.arc(cx, cy, radius + ring, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.fillStyle = hasUrgent ? '#EF4444' : '#128C7E';
          ctx.fill();
          if (!dotOnly) {
            const label = count > 9 ? '9+' : String(count);
            ctx.fillStyle = '#FFFFFF';
            ctx.font = `900 ${Math.round(radius * (label.length > 1 ? 1.15 : 1.4))}px Inter, Arial, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, cx, cy + radius * 0.06);
          }
          const dataUrl = canvas.toDataURL('image/png');
          link.type = 'image/png';
          link.href = dataUrl;
        } catch {
          // Tainted canvas or unsupported image: leave this icon untouched
        }
      };
      img.src = originalHref;
    }
    return () => {
      cancelled = true;
    };
  }, [count, hasUrgent]);

  const value = useMemo<ConversationAlertsValue>(
    () => ({
      count,
      hasUrgent,
      canAskPermission: permission === 'default',
      enableAlerts,
      soundEnabled,
      soundBlocked,
      toggleSound,
    }),
    [count, hasUrgent, permission, enableAlerts, soundEnabled, soundBlocked, toggleSound]
  );

  return <ConversationAlertsContext.Provider value={value}>{children}</ConversationAlertsContext.Provider>;
}

export function useConversationAlerts(): ConversationAlertsValue {
  const ctx = useContext(ConversationAlertsContext);
  if (!ctx) throw new Error('useConversationAlerts must be used within ConversationAlertsProvider');
  return ctx;
}
