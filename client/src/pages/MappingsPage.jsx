import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';

const EMPTY_ITEM_FORM = {
  _id: null,
  canonicalDescription: '',
  itemCode: '',
  aliases: '',
  defaultSerial: '',
  category: 'Hardware',
};

const EMPTY_CITY_FORM = {
  _id: null,
  city: '',
  district: '',
  aliases: '',
};

export function MappingsPage() {
  const { showToast } = useToast();
  const fileInputRef = useRef(null);
  const [tab, setTab] = useState('items');
  const [items, setItems] = useState([]);
  const [cities, setCities] = useState([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [importSummary, setImportSummary] = useState(null);
  const [importing, setImporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [itemForm, setItemForm] = useState(EMPTY_ITEM_FORM);
  const [cityForm, setCityForm] = useState(EMPTY_CITY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const setToast = showToast;

  async function loadMasters() {
    setLoading(true);
    try {
      const [itemsData, citiesData, historyData] = await Promise.all([
        api.listItems(),
        api.listCities(),
        api.listHistory().catch(() => ({ total: 0 })),
      ]);
      setItems(itemsData.items || []);
      setCities(citiesData.cities || []);
      setHistoryTotal(historyData.total || 0);
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMasters();
  }, []);

  async function handleHistoryUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setToast(null);
    try {
      const res = await api.importHistoryFile(file);
      setImportSummary(res.summary);
      const historyData = await api.listHistory().catch(() => ({ total: 0 }));
      setHistoryTotal(historyData.total || 0);
      setToast({
        type: res.summary.conflicts?.length ? 'warning' : 'success',
        message: `Imported ${res.summary.inserted} new serial(s); ${res.summary.alreadyKnown} already known.`,
      });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleSaveItem(e) {
    e.preventDefault();
    setSubmitting(true);
    setToast(null);
    try {
      const payload = {
        canonicalDescription: itemForm.canonicalDescription,
        itemCode: itemForm.itemCode,
        aliases: itemForm.aliases,
        defaultSerial: itemForm.defaultSerial,
        category: itemForm.category,
      };
      if (itemForm._id) {
        const res = await api.updateItem(itemForm._id, payload);
        setItems((prev) =>
          prev
            .map((i) => (i._id === res.item._id ? res.item : i))
            .sort((a, b) =>
              a.canonicalDescription.localeCompare(b.canonicalDescription)
            )
        );
        setToast({
          type: 'success',
          message: `Updated item "${res.item.canonicalDescription}".`,
        });
      } else {
        const res = await api.upsertItem(payload);
        setItems((prev) => {
          const filtered = prev.filter((i) => i._id !== res.item._id);
          return [...filtered, res.item].sort((a, b) =>
            a.canonicalDescription.localeCompare(b.canonicalDescription)
          );
        });
        setToast({
          type: 'success',
          message: `Saved item "${res.item.canonicalDescription}" (${res.item.itemCode}).`,
        });
      }
      setItemForm(EMPTY_ITEM_FORM);
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteItem(item) {
    if (!window.confirm(`Delete item mapping "${item.canonicalDescription}"?`))
      return;
    try {
      await api.deleteItem(item._id);
      setItems((prev) => prev.filter((i) => i._id !== item._id));
      setToast({
        type: 'success',
        message: `Deleted "${item.canonicalDescription}".`,
      });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    }
  }

  async function handleSaveCity(e) {
    e.preventDefault();
    setSubmitting(true);
    setToast(null);
    try {
      const payload = {
        city: cityForm.city,
        district: cityForm.district,
        aliases: cityForm.aliases,
      };
      if (cityForm._id) {
        const res = await api.updateCity(cityForm._id, payload);
        setCities((prev) =>
          prev
            .map((c) => (c._id === res.city._id ? res.city : c))
            .sort((a, b) => a.city.localeCompare(b.city))
        );
        setToast({
          type: 'success',
          message: `Updated city "${res.city.city} -> ${res.city.district}".`,
        });
      } else {
        const res = await api.upsertCity(payload);
        setCities((prev) => {
          const filtered = prev.filter((c) => c._id !== res.city._id);
          return [...filtered, res.city].sort((a, b) =>
            a.city.localeCompare(b.city)
          );
        });
        setToast({
          type: 'success',
          message: `Saved city "${res.city.city} -> ${res.city.district}".`,
        });
      }
      setCityForm(EMPTY_CITY_FORM);
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteCity(entry) {
    if (!window.confirm(`Delete city mapping "${entry.city}"?`)) return;
    try {
      await api.deleteCity(entry._id);
      setCities((prev) => prev.filter((c) => c._id !== entry._id));
      setToast({ type: 'success', message: `Deleted "${entry.city}".` });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    }
  }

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

  const filteredCities = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cities;
    return cities.filter((entry) =>
      [entry.city, entry.district, ...(entry.aliases || [])]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [cities, search]);

  return (
    <div className="space-y-4">
      {/* Read-only Excel Serial History Import */}
      <section
        aria-labelledby="history-import-heading"
        className="rounded-sm border border-[#B8B1A2] bg-[#FFFDF9]"
      >
        <div className="flex flex-col gap-3 border-b border-[#D6D1C4] bg-[#EFECE4] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <FileSpreadsheet
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-[#1D4D3E]"
            />
            <div>
              <h2
                id="history-import-heading"
                className="text-balance text-sm font-bold text-[#1C1B18]"
              >
                Serial History Import (Read-only amil.xlsx)
              </h2>
              <p className="text-pretty text-xs tabular-nums text-[#4B473F]">
                Refresh duplicate-serial history ({historyTotal} tracked serials).
                Re-importing is idempotent and never modifies your file.
              </p>
            </div>
          </div>

          <div>
            <input
              ref={fileInputRef}
              id="import-history-file"
              type="file"
              accept=".xlsx"
              onChange={handleHistoryUpload}
              className="sr-only"
            />
            <button
              type="button"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-3 py-1.5 text-xs font-bold text-[#1C1B18] hover:bg-[#F6F4EE] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            >
              {importing ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <Upload aria-hidden="true" className="size-3.5" />
              )}
              Import history (.xlsx)
            </button>
          </div>
        </div>

        {importSummary && (
          <div className="px-4 py-2.5 text-xs tabular-nums text-[#3F3C35]">
            <div className="flex flex-wrap gap-4">
              <span>
                Rows scanned: <strong>{importSummary.totalRowsScanned}</strong>
              </span>
              <span>
                Added: <strong className="text-[#1D4D3E]">{importSummary.inserted}</strong>
              </span>
              <span>
                Already known: <strong>{importSummary.alreadyKnown}</strong>
              </span>
              <span>
                Skipped NA/blank: <strong>{importSummary.skippedNA}</strong>
              </span>
              <span>
                Cross-RA conflicts:{' '}
                <strong className="text-[#B91C1C]">
                  {importSummary.conflicts?.length || 0}
                </strong>
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Master Tabs & Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-1.5" role="tablist" aria-label="Master catalog">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'items'}
            onClick={() => setTab('items')}
            className={`rounded-sm border px-3.5 py-1.5 text-xs font-bold tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
              tab === 'items'
                ? 'border-[#1C1B18] bg-[#1C1B18] text-[#FFFDF9]'
                : 'border-[#B8B1A2] bg-[#FFFDF9] text-[#1C1B18] hover:bg-[#EFECE4]'
            }`}
          >
            Items ({items.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'cities'}
            onClick={() => setTab('cities')}
            className={`rounded-sm border px-3.5 py-1.5 text-xs font-bold tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
              tab === 'cities'
                ? 'border-[#1C1B18] bg-[#1C1B18] text-[#FFFDF9]'
                : 'border-[#B8B1A2] bg-[#FFFDF9] text-[#1C1B18] hover:bg-[#EFECE4]'
            }`}
          >
            Cities ({cities.length})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <label htmlFor="mappings-search" className="sr-only">
            {tab === 'items'
              ? 'Search items, codes, or aliases'
              : 'Search cities, districts, or aliases'}
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-[#5C584F]"
          />
          <input
            id="mappings-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              tab === 'items'
                ? 'Search item, code, alias...'
                : 'Search city, district, alias...'
            }
            className="w-full rounded-sm border border-[#B8B1A2] bg-white py-1.5 pl-8 pr-3 text-xs text-[#1C1B18] placeholder:text-[#5C584F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
          />
        </div>
      </div>

      {tab === 'items' ? (
        <div className="space-y-4">
          <form
            onSubmit={handleSaveItem}
            className="rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] p-4"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase text-[#3F3C35]">
                {itemForm._id ? 'Edit Item Mapping' : 'Add Item Mapping'}
              </h2>
              {itemForm._id && (
                <button
                  type="button"
                  onClick={() => setItemForm(EMPTY_ITEM_FORM)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#4B473F] hover:text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                >
                  <X aria-hidden="true" className="size-3.5" />
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label htmlFor="map-item-desc" className="block text-xs font-semibold text-[#3F3C35]">
                  Item Description *
                </label>
                <input
                  id="map-item-desc"
                  type="text"
                  required
                  value={itemForm.canonicalDescription}
                  onChange={(e) =>
                    setItemForm((f) => ({
                      ...f,
                      canonicalDescription: e.target.value,
                    }))
                  }
                  placeholder="Cambium F 300"
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
              </div>

              <div>
                <label htmlFor="map-item-code" className="block text-xs font-semibold text-[#3F3C35]">
                  Item Code *
                </label>
                <input
                  id="map-item-code"
                  type="text"
                  required
                  value={itemForm.itemCode}
                  onChange={(e) =>
                    setItemForm((f) => ({
                      ...f,
                      itemCode: e.target.value.toUpperCase(),
                    }))
                  }
                  placeholder="B2B009504"
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 font-mono text-sm uppercase tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
              </div>

              <div className="lg:col-span-2">
                <label htmlFor="map-item-aliases" className="block text-xs font-semibold text-[#3F3C35]">
                  Aliases (comma-separated)
                </label>
                <input
                  id="map-item-aliases"
                  type="text"
                  value={itemForm.aliases}
                  onChange={(e) =>
                    setItemForm((f) => ({ ...f, aliases: e.target.value }))
                  }
                  placeholder="cam 200l, cambium 200l, f300"
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
              </div>

              <div>
                <label htmlFor="map-item-serial" className="block text-xs font-semibold text-[#3F3C35]">
                  Default Serial
                </label>
                <select
                  id="map-item-serial"
                  value={itemForm.defaultSerial}
                  onChange={(e) =>
                    setItemForm((f) => ({
                      ...f,
                      defaultSerial: e.target.value,
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                >
                  <option value="">Blank (Serialized)</option>
                  <option value="NA">NA (Cables/Poles/Clamps)</option>
                </select>
              </div>
            </div>

            <div className="mt-3 flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-3.5 py-1.5 text-xs font-bold text-[#FFFDF9] hover:bg-[#153A2E] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <Plus aria-hidden="true" className="size-3.5" />
                {itemForm._id ? 'Update Item' : 'Save Item Mapping'}
              </button>
            </div>
          </form>

          <div className="overflow-x-auto rounded-sm border border-[#B8B1A2] bg-[#FFFDF9]">
            {loading ? (
              <div
                role="status"
                aria-busy="true"
                className="flex items-center justify-center gap-2 py-12 text-xs text-[#5C584F]"
              >
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                Loading items...
              </div>
            ) : (
              <table className="min-w-full border-collapse text-xs tabular-nums">
                <thead className="border-b border-[#B8B1A2] bg-[#EFECE4] text-left font-bold text-[#3F3C35]">
                  <tr>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">Item Description</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">Item Code</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">Aliases</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">Default Serial</th>
                    <th scope="col" className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D6D1C4]">
                  {filteredItems.map((item) => (
                    <tr key={item._id} className="hover:bg-[#F6F4EE]">
                      <td className="border-r border-[#D6D1C4] px-3 py-2 font-semibold text-[#1C1B18]">
                        {item.canonicalDescription}
                      </td>
                      <td className="border-r border-[#D6D1C4] px-3 py-2 font-mono font-bold text-[#1D4D3E]">
                        {item.itemCode}
                      </td>
                      <td className="border-r border-[#D6D1C4] px-3 py-2 text-[#4B473F]">
                        {(item.aliases || []).join(', ') || '—'}
                      </td>
                      <td className="border-r border-[#D6D1C4] px-3 py-2 font-mono">
                        {item.defaultSerial ? (
                          <span className="rounded-sm border border-[#D6D1C4] bg-[#EFECE4] px-1.5 py-0.5 font-semibold text-[#1C1B18]">
                            {item.defaultSerial}
                          </span>
                        ) : (
                          <span className="text-[#5C584F]">Required</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setItemForm({
                              _id: item._id,
                              canonicalDescription: item.canonicalDescription,
                              itemCode: item.itemCode,
                              aliases: (item.aliases || []).join(', '),
                              defaultSerial: item.defaultSerial || '',
                              category: item.category || 'Hardware',
                            })
                          }
                          aria-label={`Edit ${item.canonicalDescription}`}
                          className="rounded-sm p-1 text-[#4B473F] hover:bg-[#EFECE4] hover:text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        >
                          <Pencil aria-hidden="true" className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteItem(item)}
                          aria-label={`Delete ${item.canonicalDescription}`}
                          className="ml-1 rounded-sm p-1 text-[#5C584F] hover:bg-[#FDF2F2] hover:text-[#B91C1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        >
                          <Trash2 aria-hidden="true" className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <form
            onSubmit={handleSaveCity}
            className="rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] p-4"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase text-[#3F3C35]">
                {cityForm._id ? 'Edit City Mapping' : 'Add City Mapping'}
              </h2>
              {cityForm._id && (
                <button
                  type="button"
                  onClick={() => setCityForm(EMPTY_CITY_FORM)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#4B473F] hover:text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                >
                  <X aria-hidden="true" className="size-3.5" />
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="map-city-name" className="block text-xs font-semibold text-[#3F3C35]">
                  City (Co.Add / CITY) *
                </label>
                <input
                  id="map-city-name"
                  type="text"
                  required
                  value={cityForm.city}
                  onChange={(e) =>
                    setCityForm((f) => ({ ...f, city: e.target.value }))
                  }
                  placeholder="Makarpura"
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
              </div>

              <div>
                <label htmlFor="map-city-district" className="block text-xs font-semibold text-[#3F3C35]">
                  District *
                </label>
                <input
                  id="map-city-district"
                  type="text"
                  required
                  value={cityForm.district}
                  onChange={(e) =>
                    setCityForm((f) => ({ ...f, district: e.target.value }))
                  }
                  placeholder="Vadoadara"
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
              </div>

              <div>
                <label htmlFor="map-city-aliases" className="block text-xs font-semibold text-[#3F3C35]">
                  Aliases (comma-separated)
                </label>
                <input
                  id="map-city-aliases"
                  type="text"
                  value={cityForm.aliases}
                  onChange={(e) =>
                    setCityForm((f) => ({ ...f, aliases: e.target.value }))
                  }
                  placeholder="makarpura, makarpura gidc"
                  className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
              </div>
            </div>

            <div className="mt-3 flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-3.5 py-1.5 text-xs font-bold text-[#FFFDF9] hover:bg-[#153A2E] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <Plus aria-hidden="true" className="size-3.5" />
                {cityForm._id ? 'Update City' : 'Save City Mapping'}
              </button>
            </div>
          </form>

          <div className="overflow-x-auto rounded-sm border border-[#B8B1A2] bg-[#FFFDF9]">
            {loading ? (
              <div
                role="status"
                aria-busy="true"
                className="flex items-center justify-center gap-2 py-12 text-xs text-[#5C584F]"
              >
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                Loading cities...
              </div>
            ) : (
              <table className="min-w-full border-collapse text-xs">
                <thead className="border-b border-[#B8B1A2] bg-[#EFECE4] text-left font-bold text-[#3F3C35]">
                  <tr>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">City</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">District</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">Aliases</th>
                    <th scope="col" className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D6D1C4]">
                  {filteredCities.map((entry) => (
                    <tr key={entry._id} className="hover:bg-[#F6F4EE]">
                      <td className="border-r border-[#D6D1C4] px-3 py-2 font-semibold text-[#1C1B18]">
                        {entry.city}
                      </td>
                      <td className="border-r border-[#D6D1C4] px-3 py-2 text-[#1C1B18]">
                        {entry.district}
                      </td>
                      <td className="border-r border-[#D6D1C4] px-3 py-2 text-[#4B473F]">
                        {(entry.aliases || []).join(', ') || '—'}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setCityForm({
                              _id: entry._id,
                              city: entry.city,
                              district: entry.district,
                              aliases: (entry.aliases || []).join(', '),
                            })
                          }
                          aria-label={`Edit ${entry.city}`}
                          className="rounded-sm p-1 text-[#4B473F] hover:bg-[#EFECE4] hover:text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        >
                          <Pencil aria-hidden="true" className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCity(entry)}
                          aria-label={`Delete ${entry.city}`}
                          className="ml-1 rounded-sm p-1 text-[#5C584F] hover:bg-[#FDF2F2] hover:text-[#B91C1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        >
                          <Trash2 aria-hidden="true" className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
