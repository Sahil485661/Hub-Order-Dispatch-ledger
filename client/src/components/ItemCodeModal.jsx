import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Pencil, Plus, Search, Tag, X } from 'lucide-react';
import { api } from '../api/client.js';

const EMPTY_FORM = {
  _id: null,
  canonicalDescription: '',
  itemCode: '',
  aliases: '',
  defaultSerial: '',
  category: 'Hardware',
};

/**
 * Reusable modal to add a new Item + Item Code or edit/configure existing ItemMaster entries.
 */
export function ItemCodeModal({
  isOpen,
  onClose,
  initialRow = null,
  onItemSaved,
  onApplyToRow,
}) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState('');

  const descInputRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current = document.activeElement;
    const focusTimer = setTimeout(() => {
      descInputRef.current?.focus();
    }, 10);

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      if (previousFocusRef.current instanceof HTMLElement) {
        previousFocusRef.current.focus();
      }
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoading(true);
    setError('');

    api
      .listItems()
      .then((data) => {
        if (!active) return;
        const list = data.items || [];
        setItems(list);

        if (initialRow) {
          const code = String(initialRow.itemCode || '').trim().toUpperCase();
          const desc = String(initialRow.itemDescription || '').trim();
          const raw = String(initialRow.rawItemText || '').trim();
          const matched = list.find(
            (m) =>
              (code && String(m.itemCode || '').toUpperCase() === code) ||
              (desc &&
                m.canonicalDescription.toLowerCase() === desc.toLowerCase())
          );

          if (matched) {
            const extraAlias =
              raw &&
              !matched.aliases?.includes(raw.toLowerCase()) &&
              raw.toLowerCase() !== matched.canonicalDescription.toLowerCase()
                ? [...(matched.aliases || []), raw.toLowerCase()]
                : matched.aliases || [];
            setForm({
              _id: matched._id,
              canonicalDescription: matched.canonicalDescription,
              itemCode: matched.itemCode,
              aliases: extraAlias.join(', '),
              defaultSerial: matched.defaultSerial || '',
              category: matched.category || 'Hardware',
            });
          } else {
            const initialAliases = Array.from(
              new Set([desc.toLowerCase(), raw.toLowerCase()].filter(Boolean))
            );
            setForm({
              _id: null,
              canonicalDescription: desc || raw,
              itemCode: code,
              aliases: initialAliases.join(', '),
              defaultSerial:
                String(initialRow.serialNo || '').trim().toUpperCase() === 'NA'
                  ? 'NA'
                  : '',
              category: 'Hardware',
            });
          }
        } else {
          setForm(EMPTY_FORM);
        }
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, initialRow]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) =>
      [item.canonicalDescription, item.itemCode, ...(item.aliases || [])]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [items, search]);

  if (!isOpen) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        canonicalDescription: form.canonicalDescription,
        itemCode: form.itemCode,
        aliases: form.aliases,
        defaultSerial: form.defaultSerial,
        category: form.category,
      };

      const res = form._id
        ? await api.updateItem(form._id, payload)
        : await api.upsertItem(payload);

      const savedItem = res.item;
      setItems((prev) => {
        const filtered = prev.filter((i) => i._id !== savedItem._id);
        return [...filtered, savedItem].sort((a, b) =>
          a.canonicalDescription.localeCompare(b.canonicalDescription)
        );
      });

      if (onItemSaved) onItemSaved(savedItem);
      if (onApplyToRow && initialRow) {
        onApplyToRow(savedItem);
        onClose();
        return;
      }

      setForm(EMPTY_FORM);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="item-code-modal-title"
    >
      <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-sm border border-[#1C1B18] bg-[#FFFDF9]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#D6D1C4] bg-[#EFECE4] px-4 py-3">
          <div className="flex items-center gap-2">
            <Tag aria-hidden="true" className="size-4 text-[#1D4D3E]" />
            <h2
              id="item-code-modal-title"
              className="text-balance text-sm font-bold text-[#1C1B18]"
            >
              {initialRow
                ? 'Edit / Configure Item & Item Code'
                : 'Add or Configure Item Codes'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-sm border border-transparent p-1 text-[#4B473F] hover:border-[#B8B1A2] hover:bg-[#FFFDF9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            aria-label="Close item code dialog"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-sm border border-[#B91C1C] bg-[#FDF2F2] px-3 py-2 text-xs font-semibold text-[#7F1D1D]"
            >
              {error}
            </div>
          )}

          {/* Add / Edit Item Form */}
          <form
            onSubmit={handleSubmit}
            className="rounded-sm border border-[#B8B1A2] bg-[#F6F4EE] p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#1C1B18]">
                {form._id ? 'Editing Existing Master Item' : 'Add New Item & Code'}
              </span>
              {form._id && (
                <button
                  type="button"
                  onClick={() => setForm(EMPTY_FORM)}
                  className="text-xs font-semibold text-[#1D4D3E] underline hover:text-[#153A2E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                >
                  Switch to New Item
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="modal-item-desc"
                  className="block text-xs font-semibold text-[#3F3C35]"
                >
                  Item Description *
                </label>
                <input
                  ref={descInputRef}
                  id="modal-item-desc"
                  type="text"
                  required
                  value={form.canonicalDescription}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, canonicalDescription: e.target.value }))
                  }
                  placeholder="e.g. Cambium F 300"
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
              </div>

              <div>
                <label
                  htmlFor="modal-item-code"
                  className="block text-xs font-semibold text-[#3F3C35]"
                >
                  Item Code *
                </label>
                <input
                  id="modal-item-code"
                  type="text"
                  required
                  value={form.itemCode}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      itemCode: e.target.value.toUpperCase(),
                    }))
                  }
                  placeholder="e.g. B2B009504"
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 font-mono text-sm uppercase tabular-nums text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
              </div>

              <div>
                <label
                  htmlFor="modal-item-aliases"
                  className="block text-xs font-semibold text-[#3F3C35]"
                >
                  Aliases (comma-separated)
                </label>
                <input
                  id="modal-item-aliases"
                  type="text"
                  value={form.aliases}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, aliases: e.target.value }))
                  }
                  placeholder="e.g. cam 200l, f300"
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
              </div>

              <div>
                <label
                  htmlFor="modal-item-serial"
                  className="block text-xs font-semibold text-[#3F3C35]"
                >
                  Default Serial
                </label>
                <select
                  id="modal-item-serial"
                  value={form.defaultSerial}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, defaultSerial: e.target.value }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                >
                  <option value="">Blank (Serial Required)</option>
                  <option value="NA">NA (Cables / Poles / Clamps / PoE)</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-3.5 py-1.5 text-xs font-bold text-[#FFFDF9] hover:bg-[#153A2E] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                {saving ? (
                  <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                ) : (
                  <Plus aria-hidden="true" className="size-3.5" />
                )}
                {initialRow && onApplyToRow
                  ? form._id
                    ? 'Update Master & Apply to Row'
                    : 'Save New Item & Apply to Row'
                  : form._id
                    ? 'Update Item Code'
                    : 'Save New Item'}
              </button>
            </div>
          </form>

          {/* Existing Items Quick Selector / Editor */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-[#3F3C35] tabular-nums">
                Existing Item Codes ({items.length})
              </h3>
              <div className="relative w-full sm:w-64">
                <label htmlFor="modal-item-search" className="sr-only">
                  Filter items or codes
                </label>
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-[#5C584F]"
                />
                <input
                  id="modal-item-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter items or codes..."
                  className="w-full rounded-sm border border-[#B8B1A2] bg-white py-1.5 pl-8 pr-3 text-xs text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
              </div>
            </div>

            <div className="max-h-60 overflow-y-auto rounded-sm border border-[#B8B1A2]">
              {loading ? (
                <div
                  role="status"
                  aria-busy="true"
                  className="flex items-center justify-center gap-2 py-8 text-xs text-[#5C584F]"
                >
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  Loading items...
                </div>
              ) : (
                <table className="min-w-full divide-y divide-[#D6D1C4] text-xs">
                  <thead className="sticky top-0 bg-[#EFECE4] text-left font-semibold text-[#1C1B18]">
                    <tr>
                      <th scope="col" className="px-3 py-2">
                        Item Description
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Item Code
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Default Serial
                      </th>
                      <th scope="col" className="px-3 py-2 text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D6D1C4] bg-[#FFFDF9]">
                    {filteredItems.map((item) => (
                      <tr key={item._id} className="hover:bg-[#F6F4EE]">
                        <td className="px-3 py-2 font-medium text-[#1C1B18]">
                          {item.canonicalDescription}
                          {item.aliases?.length > 0 && (
                            <p className="truncate max-w-[240px] text-[11px] text-[#5C584F]">
                              {item.aliases.join(', ')}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono font-bold tabular-nums text-[#1D4D3E]">
                          {item.itemCode}
                        </td>
                        <td className="px-3 py-2 font-mono tabular-nums text-[#3F3C35]">
                          {item.defaultSerial || '—'}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                          <button
                            type="button"
                            onClick={() =>
                              setForm({
                                _id: item._id,
                                canonicalDescription: item.canonicalDescription,
                                itemCode: item.itemCode,
                                aliases: (item.aliases || []).join(', '),
                                defaultSerial: item.defaultSerial || '',
                                category: item.category || 'Hardware',
                              })
                            }
                            aria-label={`Edit ${item.canonicalDescription}`}
                            className="inline-flex items-center gap-1 rounded-sm border border-[#B8B1A2] bg-white px-2 py-1 text-[11px] font-semibold text-[#1C1B18] hover:bg-[#EFECE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                          >
                            <Pencil aria-hidden="true" className="size-3" />
                            Edit
                          </button>
                          {initialRow && onApplyToRow && (
                            <button
                              type="button"
                              onClick={() => {
                                onApplyToRow(item);
                                onClose();
                              }}
                              className="inline-flex items-center rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-2 py-1 text-[11px] font-semibold text-[#FFFDF9] hover:bg-[#153A2E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                            >
                              Use
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
