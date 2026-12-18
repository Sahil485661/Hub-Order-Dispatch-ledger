import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ClipboardList, Database, LogOut } from 'lucide-react';
import { api } from '../api/client.js';

export function Layout({ user, onLogout, children }) {
  const [health, setHealth] = useState(null);

  useEffect(() => {
    let active = true;
    api
      .getHealth()
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch(() => {
        if (active) setHealth({ ok: false, dbConnected: false });
      });
    return () => {
      active = false;
    };
  }, []);

  const navClass = ({ isActive }) =>
    `inline-flex items-center gap-1.5 rounded-sm border px-3 py-1.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
      isActive
        ? 'border-[#1C1B18] bg-[#1C1B18] text-[#FFFDF9]'
        : 'border-transparent text-[#4B473F] hover:border-[#D6D1C4] hover:bg-[#EFECE4] hover:text-[#1C1B18]'
    }`;

  return (
    <div className="min-h-dvh flex flex-col bg-[#F6F4EE] text-[#1C1B18]">
      <header className="sticky top-0 z-20 border-b border-[#D6D1C4] bg-[#FFFDF9]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <img
              src="/logo.png"
              alt="Multi Hub logo"
              className="size-10 shrink-0 rounded-full border border-[#B8B1A2] bg-white object-contain p-0.5"
            />
            <div>
              <h1 className="text-balance text-sm font-bold leading-tight text-[#1C1B18]">
                HubOrder Dispatch Ledger
              </h1>
              <p className="text-pretty text-xs text-[#5C584F]">
                Airtel Hub &middot; amil.xlsx Operations Desk
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1.5" aria-label="Primary">
            <NavLink to="/" end className={navClass}>
              <ClipboardList aria-hidden="true" className="size-4" />
              Orders Ledger
            </NavLink>
            <NavLink to="/mappings" className={navClass}>
              <Database aria-hidden="true" className="size-4" />
              Master Mappings
            </NavLink>
          </nav>

          <div className="flex items-center gap-2 text-xs">
            <span
              role="status"
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 font-medium tabular-nums ${
                health?.ok && health?.dbConnected
                  ? 'border-[#1D4D3E] bg-[#EDF7F0] text-[#13382C]'
                  : 'border-[#B45309] bg-[#FEF8E6] text-[#78350F]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${
                  health?.ok && health?.dbConnected
                    ? 'bg-[#1D4D3E]'
                    : 'bg-[#B45309]'
                }`}
              />
              {health?.ok
                ? health.dbConnected
                  ? 'API + MongoDB Online'
                  : 'API Online (DB Offline)'
                : 'API Offline'}
            </span>

            {user && (
              <button
                type="button"
                onClick={onLogout}
                aria-label={`Sign out (${user.email})`}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-2.5 py-1.5 font-semibold text-[#1C1B18] hover:bg-[#EFECE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                title={`Signed in as ${user.email}`}
              >
                <LogOut aria-hidden="true" className="size-3.5" />
                <span className="hidden md:inline">Sign Out</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-4 sm:px-6">
        {children}
      </main>
    </div>
  );
}
