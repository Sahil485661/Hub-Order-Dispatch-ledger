import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { api, setUnauthorizedHandler } from './api/client.js';
import { ToastProvider, useToast } from './context/ToastContext.jsx';
import { Layout } from './components/Layout.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { OrdersQueuePage } from './pages/OrdersQueuePage.jsx';
import { OrderDetailPage } from './pages/OrderDetailPage.jsx';
import { MappingsPage } from './pages/MappingsPage.jsx';

function AppShell() {
  const { showToast } = useToast();
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      showToast({
        type: 'warning',
        message: 'Session expired. Please sign in again.',
      });
    });

    api
      .getMe()
      .then((data) => {
        setUser(data.user || null);
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => {
        setCheckingAuth(false);
      });
  }, [showToast]);

  async function handleLogout() {
    await api.logout();
    setUser(null);
    showToast({ type: 'info', message: 'Signed out.' });
  }

  if (checkingAuth) {
    return (
      <div
        role="status"
        aria-busy="true"
        className="min-h-dvh flex items-center justify-center bg-[#F6F4EE] text-sm text-[#5C584F]"
      >
        <Loader2 aria-hidden="true" className="mr-2 size-4 animate-spin" />
        Checking session...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onSuccess={(u) => {
          setUser(u);
          showToast({
            type: 'success',
            message: `Signed in as ${u.email}.`,
          });
        }}
      />
    );
  }

  return (
    <BrowserRouter>
      <Layout user={user} onLogout={handleLogout}>
        <Routes>
          <Route path="/" element={<OrdersQueuePage />} />
          <Route path="/orders/:id" element={<OrderDetailPage />} />
          <Route path="/mappings" element={<MappingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
    </BrowserRouter>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
