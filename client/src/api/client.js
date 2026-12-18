const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const TOKEN_STORAGE_KEY = 'huborder_auth_token';

let onUnauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  onUnauthorizedHandler = fn;
}

export function getStoredToken() {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

async function request(path, options = {}) {
  const token = getStoredToken();
  const isFormData = options.body instanceof FormData;
  const headers = {
    ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !options.skipAuthRedirect && onUnauthorizedHandler) {
    setStoredToken('');
    onUnauthorizedHandler();
  }

  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.validationErrors = data.validationErrors || [];
    err.conflictingSerials = data.conflictingSerials || [];
    err.existingOrderId = data.existingOrderId || null;
    throw err;
  }
  return data;
}

export const api = {
  getHealth: () => request('/api/health', { skipAuthRedirect: true }),

  // Auth
  login: async (payload) => {
    const data = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuthRedirect: true,
    });
    if (data.token) setStoredToken(data.token);
    return data;
  },
  logout: async () => {
    try {
      await request('/api/auth/logout', { method: 'POST', skipAuthRedirect: true });
    } finally {
      setStoredToken('');
    }
  },
  getMe: () => request('/api/auth/me', { skipAuthRedirect: true }),

  // Orders & Hand-Off
  listOrders: (status = 'ALL') => {
    const query = status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : '';
    return request(`/api/orders${query}`);
  },
  getOrder: (id) => request(`/api/orders/${id}`),
  parseOrder: (payload) =>
    request('/api/orders/parse', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateOrder: (id, payload) =>
    request(`/api/orders/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  markOrderReady: (id) =>
    request(`/api/orders/${id}/ready`, { method: 'POST' }),
  reopenOrderDraft: (id) =>
    request(`/api/orders/${id}/draft`, { method: 'POST' }),
  deleteOrder: (id) =>
    request(`/api/orders/${id}`, { method: 'DELETE' }),
  getExportPayload: (raNoCMode = 'all') =>
    request(`/api/orders/export-payload?raNoCMode=${encodeURIComponent(raNoCMode)}`),
  getSheetRows: (status = 'ALL') => {
    const query = status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : '';
    return request(`/api/orders/sheet-rows${query}`);
  },
  downloadMasterExcel: async ({ includePasted = true, includeDrafts = true } = {}) => {
    const token = getStoredToken();
    const res = await fetch(
      `${API_BASE}/api/orders/export.xlsx?includePasted=${includePasted ? 'true' : 'false'}&includeDrafts=${includeDrafts ? 'true' : 'false'}`,
      {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Download failed (${res.status})`);
    }
    const blob = await res.blob();
    const rowIds = (res.headers.get('X-Row-Ids') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const appendedCount = Number(res.headers.get('X-Appended-Count') || 0);
    const totalCount = Number(res.headers.get('X-Total-Count') || 0);
    const disp = res.headers.get('Content-Disposition') || '';
    const match = disp.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : 'amil_master.xlsx';
    return { blob, filename, rowIds, appendedCount, totalCount };
  },
  appendMasterExcel: async (file, { includeDrafts = true } = {}) => {
    const token = getStoredToken();
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(
      `${API_BASE}/api/orders/append-excel?includeDrafts=${includeDrafts ? 'true' : 'false'}`,
      {
        method: 'POST',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      }
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Append failed (${res.status})`);
    }
    const blob = await res.blob();
    const rowIds = (res.headers.get('X-Row-Ids') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const appendedCount = Number(res.headers.get('X-Appended-Count') || 0);
    const startRow = res.headers.get('X-Start-Row');
    const endRow = res.headers.get('X-End-Row');
    const disp = res.headers.get('Content-Disposition') || '';
    const match = disp.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : 'amil_updated.xlsx';
    return { blob, filename, rowIds, appendedCount, startRow, endRow };
  },
  getLastPasted: () => request('/api/orders/last-pasted'),
  confirmPaste: (payload) =>
    request('/api/orders/paste-confirm', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  undoLastPaste: () =>
    request('/api/orders/undo-paste', {
      method: 'POST',
    }),

  // Master mappings
  listItems: () => request('/api/masters/items'),
  upsertItem: (payload) =>
    request('/api/masters/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateItem: (id, payload) =>
    request(`/api/masters/items/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteItem: (id) =>
    request(`/api/masters/items/${id}`, { method: 'DELETE' }),

  listCities: () => request('/api/masters/cities'),
  upsertCity: (payload) =>
    request('/api/masters/cities', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCity: (id, payload) =>
    request(`/api/masters/cities/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteCity: (id) =>
    request(`/api/masters/cities/${id}`, { method: 'DELETE' }),

  // Serial history import
  listHistory: () => request('/api/history'),
  importHistoryFile: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return request('/api/history/import', {
      method: 'POST',
      body: formData,
    });
  },
};
