import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
} from 'lucide-react';

const ToastContext = createContext(null);

const DEFAULT_DURATIONS = {
  success: 3500,
  info: 3500,
  warning: 5000,
  error: 6000,
};

function ToastItem({ toast, onDismiss }) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(toast.duration);
  const startedAtRef = useRef(Date.now());

  useEffect(() => {
    if (paused) return undefined;

    startedAtRef.current = Date.now();
    const timer = setTimeout(() => {
      onDismiss(toast.id);
    }, remainingRef.current);

    return () => {
      clearTimeout(timer);
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    };
  }, [paused, toast.id, onDismiss]);

  const variant = toast.type || 'info';
  const styles = {
    success: {
      box: 'border-[#1D4D3E] bg-[#EDF7F0] text-[#13382C]',
      bar: 'bg-[#1D4D3E]',
      icon: <CheckCircle2 aria-hidden="true" className="size-4 text-[#1D4D3E] shrink-0 mt-0.5" />,
    },
    info: {
      box: 'border-[#1C1B18] bg-[#FFFDF9] text-[#1C1B18]',
      bar: 'bg-[#1C1B18]',
      icon: <Info aria-hidden="true" className="size-4 text-[#1C1B18] shrink-0 mt-0.5" />,
    },
    warning: {
      box: 'border-[#B45309] bg-[#FEF8E6] text-[#78350F]',
      bar: 'bg-[#B45309]',
      icon: <AlertTriangle aria-hidden="true" className="size-4 text-[#B45309] shrink-0 mt-0.5" />,
    },
    error: {
      box: 'border-[#B91C1C] bg-[#FDF2F2] text-[#7F1D1D]',
      bar: 'bg-[#B91C1C]',
      icon: <AlertCircle aria-hidden="true" className="size-4 text-[#B91C1C] shrink-0 mt-0.5" />,
    },
  };

  const theme = styles[variant] || styles.info;
  const isError = variant === 'error';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={`relative overflow-hidden rounded-sm border ${theme.box}`}
    >
      <div className="flex items-start justify-between gap-2.5 px-3.5 py-2.5 text-xs">
        <div className="flex items-start gap-2">
          {theme.icon}
          <div className="text-pretty">
            <p className="font-semibold leading-snug">{toast.message}</p>
            {Array.isArray(toast.details) && toast.details.length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-[11px] space-y-0.5">
                {toast.details.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          aria-label="Dismiss notification"
          className="rounded-sm p-0.5 hover:bg-black/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>

      {/* Countdown progress line shrinking along bottom as timer decreases */}
      <div aria-hidden="true" className="h-[3px] w-full bg-black/10">
        <div
          className={`h-full w-full origin-left ${theme.bar}`}
          style={{
            animationName: 'toast-countdown',
            animationDuration: `${toast.duration}ms`,
            animationTimingFunction: 'linear',
            animationFillMode: 'forwards',
            animationPlayState: paused ? 'paused' : 'running',
          }}
        />
      </div>
    </div>
  );
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback((input) => {
    if (!input || !input.message) return null;
    const type = input.type || 'info';
    const duration = input.duration || DEFAULT_DURATIONS[type] || 3500;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    setToasts((prev) => [
      ...prev.slice(-3), // keep max 4 stacked toasts
      {
        id,
        type,
        message: input.message,
        details: input.details || [],
        duration,
      },
    ]);
    return id;
  }, []);

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}

      {/* Floating ledger toast stack */}
      {toasts.length > 0 && (
        <div
          aria-label="Notifications"
          className="pointer-events-none fixed right-4 top-16 z-30 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2"
        >
          {toasts.map((toast) => (
            <div key={toast.id} className="pointer-events-auto">
              <ToastItem toast={toast} onDismiss={dismissToast} />
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
