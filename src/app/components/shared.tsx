'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { Check, Info, ShieldAlert, X } from 'lucide-react';
import { io } from 'socket.io-client';

/* ========================================================================
   CONFIG + HELPERS
   ======================================================================== */

// Set NEXT_PUBLIC_SOCKET_URL in Vercel to your deployed socket server URL
export const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3001';

// Shape of the server's acknowledgement replies
export interface Ack {
  ok: boolean;
  error?: string;
  expiresAt?: number;
  serverNow?: number;
  isCreator?: boolean;
  count?: number;
}

// A random id kept only in memory. It lasts while the app stays open (home -> room navigation)
// but a page refresh creates a new one, so a refreshed creator is no longer the creator.
// The server uses it to know who created a room.
let clientId: string | null = null;

export function getClientId(): string {
  if (!clientId) {
    clientId =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  return clientId;
}

// One-shot request: connect, emit, wait for the server's reply, disconnect
export function socketRequest(event: string, payload: unknown, timeoutMs = 5000): Promise<Ack> {
  return new Promise((resolve) => {
    const socket = io(SOCKET_URL, { reconnection: false, timeout: timeoutMs });
    let done = false;
    let timer: ReturnType<typeof setTimeout>;

    const finish = (result: Ack) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.disconnect();
      resolve(result);
    };

    timer = setTimeout(() => finish({ ok: false, error: 'network' }), timeoutMs);
    socket.on('connect_error', () => finish({ ok: false, error: 'network' }));
    socket.on('connect', () => socket.emit(event, payload, (res: Ack) => finish(res)));
  });
}

/* ========================================================================
   PAGE TRANSITION: fades the page out, then navigates
   Usage: const { leaving, go } = usePageTransition();
          <main className={leaving ? 'bl-page-leave' : 'bl-page-enter'}>
   ======================================================================== */
export function usePageTransition() {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);

  const go = useCallback(
    (path: string) => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      setLeaving(true);
      setTimeout(() => router.push(path), 250);
    },
    [router]
  );

  return { leaving, go };
}

/* ========================================================================
   TOASTS
   Usage: toast.success('Done'), toast.error('Oops'), toast.info('FYI')
   Lives outside React so a toast survives a page change.
   ======================================================================== */
type ToastType = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  closing?: boolean;
}

let toasts: ToastItem[] = [];
let nextToastId = 1;
const listeners = new Set<() => void>();
const EMPTY_TOASTS: ToastItem[] = [];

const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const getSnapshot = () => toasts;
const getServerSnapshot = () => EMPTY_TOASTS;

function dismissToast(id: number) {
  toasts = toasts.map((t) => (t.id === id ? { ...t, closing: true } : t));
  notify();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    notify();
  }, 200);
}

function pushToast(type: ToastType, message: string, duration = 3500) {
  const id = nextToastId++;
  toasts = [...toasts, { id, type, message }].slice(-3); // never stack more than 3
  notify();
  setTimeout(() => dismissToast(id), duration);
}

export const toast = {
  success: (message: string) => pushToast('success', message),
  error: (message: string) => pushToast('error', message, 4500),
  info: (message: string) => pushToast('info', message),
};

const TOAST_STYLES: Record<ToastType, { box: string; icon: string; node: ReactNode }> = {
  success: {
    box: 'border-emerald-500/30',
    icon: 'bg-emerald-500/15 text-emerald-400',
    node: <Check className="w-3.5 h-3.5" />,
  },
  error: {
    box: 'border-red-500/30',
    icon: 'bg-red-500/15 text-red-400',
    node: <ShieldAlert className="w-3.5 h-3.5" />,
  },
  info: {
    box: 'border-orange-500/30',
    icon: 'bg-orange-500/15 text-orange-400',
    node: <Info className="w-3.5 h-3.5" />,
  },
};

// Animation CSS used by the toasts, dialogs and page transitions.
// Render <Toaster /> once on every page (it also injects these styles).
const ANIMATION_CSS = `
@keyframes bl-page-in{from{opacity:0;transform:scale(.985)}to{opacity:1;transform:none}}
@keyframes bl-page-out{from{opacity:1;transform:none}to{opacity:0;transform:scale(.985)}}
@keyframes bl-fade-in{from{opacity:0}to{opacity:1}}
@keyframes bl-pop-in{from{opacity:0;transform:translateY(8px) scale(.95)}to{opacity:1;transform:none}}
@keyframes bl-toast-in{from{opacity:0;transform:translateY(-14px) scale(.95)}to{opacity:1;transform:none}}
@keyframes bl-toast-out{from{opacity:1;transform:none}to{opacity:0;transform:translateY(-10px) scale(.95)}}
.bl-page-enter{animation:bl-page-in .4s cubic-bezier(.22,1,.36,1)}
.bl-page-leave{animation:bl-page-out .25s ease-in forwards;pointer-events:none}
.bl-fade-in{animation:bl-fade-in .2s ease-out}
.bl-pop-in{animation:bl-pop-in .25s cubic-bezier(.22,1,.36,1)}
.bl-toast-in{animation:bl-toast-in .3s cubic-bezier(.22,1,.36,1)}
.bl-toast-out{animation:bl-toast-out .2s ease-in forwards}
@media (prefers-reduced-motion:reduce){
  .bl-page-enter,.bl-page-leave,.bl-fade-in,.bl-pop-in,.bl-toast-in,.bl-toast-out{animation-duration:.01ms!important}
}
`;

export function Toaster() {
  const items = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  return (
    <>
      <style>{ANIMATION_CSS}</style>
      <div
        aria-live="polite"
        className="fixed top-4 inset-x-0 z-[100] flex flex-col items-center gap-2 px-4 pointer-events-none"
      >
        {items.map((t) => {
          const s = TOAST_STYLES[t.type];
          return (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-center space-x-3 max-w-sm w-full bg-zinc-900/95 backdrop-blur-md border ${s.box} text-zinc-100 text-xs font-medium pl-3 pr-2 py-2.5 rounded-xl shadow-2xl ${
                t.closing ? 'bl-toast-out' : 'bl-toast-in'
              }`}
            >
              <span className={`p-1.5 rounded-lg shrink-0 ${s.icon}`}>{s.node}</span>
              <span className="flex-1 leading-snug">{t.message}</span>
              <button
                onClick={() => dismissToast(t.id)}
                aria-label="Dismiss"
                className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ========================================================================
   CONFIRM DIALOG: replaces the browser's confirm() / alert()
   ======================================================================== */
interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  icon?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean; // red styling for destructive actions
  hideCancel?: boolean; // single-button "OK" style dialog
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  icon,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  hideCancel = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  // Escape key closes the dialog (unless it is a must-acknowledge dialog)
  useEffect(() => {
    if (!open || hideCancel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, hideCancel, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={hideCancel ? undefined : onCancel}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 bl-fade-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-zinc-900 border border-zinc-800 rounded-2xl p-6 text-center shadow-2xl bl-pop-in"
      >
        {icon && (
          <div
            className={`p-3 rounded-2xl border w-fit mx-auto mb-4 ${
              danger
                ? 'bg-red-500/10 border-red-500/20 text-red-400'
                : 'bg-orange-500/10 border-orange-500/20 text-orange-500'
            }`}
          >
            {icon}
          </div>
        )}
        <h2 className="text-lg font-bold text-zinc-100 mb-1">{title}</h2>
        <p className="text-xs text-zinc-400 leading-relaxed mb-6">{message}</p>

        <div className="flex space-x-2">
          {!hideCancel && (
            <button
              onClick={onCancel}
              autoFocus={danger}
              className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold py-3 rounded-xl border border-zinc-700 transition-all active:scale-[0.98] cursor-pointer"
            >
              {cancelLabel}
            </button>
          )}
          <button
            onClick={onConfirm}
            autoFocus={!danger}
            className={`flex-1 text-xs font-bold py-3 rounded-xl transition-all active:scale-[0.98] cursor-pointer ${
              danger
                ? 'bg-red-500 hover:bg-red-600 text-white shadow-lg shadow-red-500/20'
                : 'bg-orange-500 hover:bg-orange-600 text-zinc-950 shadow-lg shadow-orange-500/20'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}