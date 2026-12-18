import { useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { api } from '../api/client.js';
import { ToastBanner } from '../components/ToastBanner.jsx';
import { useToast } from '../context/ToastContext.jsx';

export function LoginPage({ onSuccess }) {
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const data = await api.login({ email, password });
      onSuccess(data.user);
    } catch (err) {
      setError(err.message);
      showToast({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-dvh flex items-center justify-center bg-[#F6F4EE] px-4">
      <div className="w-full max-w-md rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] p-6 sm:p-8">
        <div className="mb-6 flex items-center gap-3 border-b border-[#D6D1C4] pb-4">
          <img
            src="/logo.png"
            alt="Multi Hub logo"
            className="size-12 shrink-0 rounded-full border border-[#B8B1A2] bg-white object-contain p-0.5"
          />
          <div>
            <h1 className="text-balance text-lg font-bold text-[#1C1B18]">
              HubOrder Dispatch Ledger
            </h1>
            <p className="text-pretty text-xs text-[#5C584F]">
              Operator sign in required
            </p>
          </div>
        </div>

        {error && (
          <ToastBanner
            toast={{ type: 'error', message: error }}
            onClose={() => setError('')}
          />
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-semibold text-[#3F3C35]"
            >
              Operator Email (optional if using default)
            </label>
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="amil@hub.local"
              autoComplete="username"
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-3 py-2 text-sm text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold text-[#3F3C35]"
            >
              Operator Password *
            </label>
            <input
              id="login-password"
              type="password"
              required
              aria-required="true"
              aria-invalid={Boolean(error)}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              autoComplete="current-password"
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-3 py-2 text-sm text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full items-center justify-center gap-2 rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-4 py-2.5 text-sm font-semibold text-[#FFFDF9] hover:bg-[#153A2E] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
          >
            {loading ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <Lock aria-hidden="true" className="size-4" />
            )}
            Sign In
          </button>
        </form>
      </div>
    </div>
  );
}
