import { AlertCircle, CheckCircle2, AlertTriangle, X } from 'lucide-react';

export function ToastBanner({ toast, onClose }) {
  if (!toast) return null;

  const styles = {
    success: 'bg-[#EDF7F0] border-[#1D4D3E] text-[#13382C]',
    error: 'bg-[#FDF2F2] border-[#B91C1C] text-[#7F1D1D]',
    warning: 'bg-[#FEF8E6] border-[#B45309] text-[#78350F]',
  };

  const icons = {
    success: (
      <CheckCircle2
        aria-hidden="true"
        className="size-4 text-[#1D4D3E] shrink-0 mt-0.5"
      />
    ),
    error: (
      <AlertCircle
        aria-hidden="true"
        className="size-4 text-[#B91C1C] shrink-0 mt-0.5"
      />
    ),
    warning: (
      <AlertTriangle
        aria-hidden="true"
        className="size-4 text-[#B45309] shrink-0 mt-0.5"
      />
    ),
  };

  const variant = toast.type || 'success';

  return (
    <div
      role="alert"
      aria-live="polite"
      className={`mb-4 flex items-start justify-between gap-3 rounded-sm border px-3.5 py-2.5 text-sm ${
        styles[variant] || styles.success
      }`}
    >
      <div className="flex items-start gap-2.5">
        {icons[variant]}
        <div className="text-pretty">
          <p className="font-semibold">{toast.message}</p>
          {Array.isArray(toast.details) && toast.details.length > 0 && (
            <ul className="mt-1 list-disc pl-4 text-xs space-y-0.5">
              {toast.details.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="rounded-sm p-1 hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
          aria-label="Dismiss notification"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
    </div>
  );
}
