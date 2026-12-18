import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CopyPlus,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Smartphone,
  Table2,
  Tag,
  Trash2,
  Wand2,
} from 'lucide-react';
import { api } from '../api/client.js';
import { ItemCodeModal } from '../components/ItemCodeModal.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useToast } from '../context/ToastContext.jsx';
import {
  analyzeOrderIssues,
  isNA,
  normalizeSerial,
  toDateInputValue,
} from '../utils/validation.js';

export function OrderDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const { showToast } = useToast();
  const serialInputRefs = useRef([]);

  const [order, setOrder] = useState(null);
  const [itemMasters, setItemMasters] = useState([]);
  const [cityMasters, setCityMasters] = useState([]);
  const [suggestions] = useState(location.state?.suggestions || null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [markingReady, setMarkingReady] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [serverConflicts, setServerConflicts] = useState([]);
  const setToast = showToast;
  const [saveToMasterCity, setSaveToMasterCity] = useState(true);
  const [saveToMasterItem, setSaveToMasterItem] = useState(true);
  const [headerOpen, setHeaderOpen] = useState(true);

  const [scanMode, setScanMode] = useState(false);
  const [scanIndex, setScanIndex] = useState(0);

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingRowIndex, setEditingRowIndex] = useState(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [orderData, itemsData, citiesData] = await Promise.all([
        api.getOrder(id),
        api.listItems(),
        api.listCities(),
      ]);
      setOrder(orderData.order);
      setItemMasters(itemsData.items || []);
      setCityMasters(citiesData.cities || []);
      setDirty(false);
    } catch (err) {
      setLoadError(err.message);
      showToast({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, [id]);

  const issues = useMemo(() => analyzeOrderIssues(order), [order]);
  const conflictBySerial = useMemo(() => {
    const map = new Map();
    for (const c of serverConflicts) {
      map.set(String(c.serialNo || '').trim().toUpperCase(), c);
    }
    return map;
  }, [serverConflicts]);

  const scanUnits = useMemo(() => {
    const rows = order?.rows || [];
    return rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => !isNA(row.serialNo));
  }, [order]);

  function updateHeader(field, value) {
    setDirty(true);
    setOrder((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'raNo') {
        next.raNoSend = value;
      }
      if (field === 'district') {
        next.needsCityMapping = !String(value || '').trim();
      }
      return next;
    });
  }

  function applyCityMaster(cityObj) {
    if (!cityObj) return;
    setDirty(true);
    setOrder((prev) => ({
      ...prev,
      city: cityObj.city,
      district: cityObj.district,
      needsCityMapping: false,
    }));
    showToast({
      type: 'success',
      message: `Mapped city ${cityObj.city} → ${cityObj.district}.`,
    });
  }

  async function saveCityToMaster() {
    if (!order?.city?.trim() || !order?.district?.trim()) {
      setToast({
        type: 'warning',
        message: 'Enter both City and District before saving to CityMaster.',
      });
      return;
    }
    try {
      const data = await api.upsertCity({
        city: order.city.trim(),
        district: order.district.trim(),
        aliases: [order.city.trim().toLowerCase()],
      });
      setCityMasters((prev) => {
        const filtered = prev.filter((c) => c._id !== data.city._id);
        return [...filtered, data.city].sort((a, b) =>
          a.city.localeCompare(b.city)
        );
      });
      updateHeader('needsCityMapping', false);
      setToast({
        type: 'success',
        message: `Saved "${data.city.city} -> ${data.city.district}" to CityMaster.`,
      });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    }
  }

  function updateRow(index, patch) {
    setDirty(true);
    setServerConflicts([]);
    setOrder((prev) => {
      const nextRows = prev.rows.map((row, idx) => {
        if (idx !== index) return row;
        const merged = { ...row, ...patch };
        merged.needsMapping = !String(merged.itemCode || '').trim();
        return merged;
      });
      return { ...prev, rows: nextRows };
    });
  }

  function applyItemMasterToRow(index, selected) {
    if (!selected) return;
    const currentRow = order.rows[index];
    const isPassive = selected.defaultSerial === 'NA';
    updateRow(index, {
      itemDescription: selected.canonicalDescription,
      itemCode: selected.itemCode,
      isNonSerialized: isPassive,
      serialNo:
        normalizeSerial(currentRow.serialNo) || selected.defaultSerial || '',
      needsMapping: false,
    });
    showToast({
      type: 'success',
      message: `Mapped unit #${index + 1} to ${selected.canonicalDescription} (${selected.itemCode}).`,
    });
  }

  async function saveRowMappingToItemMaster(index) {
    const row = order.rows[index];
    const desc = String(row.itemDescription || '').trim();
    const code = String(row.itemCode || '').trim().toUpperCase();
    const rawAlias = String(row.rawItemText || '').trim().toLowerCase();

    if (!desc || !code) {
      setToast({
        type: 'warning',
        message:
          'Enter both Item Description and Item Code before applying/saving.',
      });
      return;
    }

    if (!saveToMasterItem) {
      updateRow(index, {
        itemDescription: desc,
        itemCode: code,
        needsMapping: false,
      });
      setToast({
        type: 'success',
        message: `Applied "${desc}" (${code}) to this order only.`,
      });
      return;
    }

    try {
      const aliases = Array.from(
        new Set([desc.toLowerCase(), rawAlias].filter(Boolean))
      );
      const data = await api.upsertItem({
        canonicalDescription: desc,
        itemCode: code,
        aliases,
        defaultSerial: isNA(row.serialNo) ? 'NA' : '',
      });

      setItemMasters((prev) => {
        const filtered = prev.filter((m) => m._id !== data.item._id);
        return [...filtered, data.item].sort((a, b) =>
          a.canonicalDescription.localeCompare(b.canonicalDescription)
        );
      });

      setDirty(true);
      setOrder((prev) => ({
        ...prev,
        rows: prev.rows.map((r, idx) => {
          const sameRaw =
            rawAlias &&
            String(r.rawItemText || '').trim().toLowerCase() === rawAlias;
          if (idx === index || (sameRaw && !r.itemCode)) {
            return {
              ...r,
              itemDescription: data.item.canonicalDescription,
              itemCode: data.item.itemCode,
              isNonSerialized: data.item.defaultSerial === 'NA',
              serialNo:
                normalizeSerial(r.serialNo) || data.item.defaultSerial || '',
              needsMapping: false,
            };
          }
          return r;
        }),
      }));

      setToast({
        type: 'success',
        message: `Saved "${data.item.canonicalDescription}" (${data.item.itemCode}) to ItemMaster.`,
      });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    }
  }

  function setRowNA(index) {
    updateRow(index, { serialNo: 'NA' });
    showToast({
      type: 'info',
      message: `Marked unit #${index + 1} Serial NO. as NA.`,
    });
  }

  function fillRemainingNonSerializedNA() {
    const masterByCode = new Map(
      itemMasters.map((m) => [String(m.itemCode || '').toUpperCase(), m])
    );

    let filled = 0;
    setDirty(true);
    setOrder((prev) => ({
      ...prev,
      rows: prev.rows.map((row) => {
        if (normalizeSerial(row.serialNo)) return row;
        const master = masterByCode.get(String(row.itemCode || '').toUpperCase());
        const isPassive =
          Boolean(row.isNonSerialized) || master?.defaultSerial === 'NA';
        if (!isPassive) return row;
        filled += 1;
        return { ...row, serialNo: 'NA', isNonSerialized: true };
      }),
    }));

    setToast({
      type: filled > 0 ? 'success' : 'warning',
      message:
        filled > 0
          ? `Filled NA for ${filled} non-serialized unit(s). Hardware rows left untouched.`
          : 'No remaining blank non-serialized rows found.',
    });
  }

  function addBlankRow(cloneFromIndex = null) {
    setDirty(true);
    setOrder((prev) => {
      const source =
        cloneFromIndex !== null ? prev.rows[cloneFromIndex] : null;
      const newRow = {
        itemCode: source?.itemCode || '',
        itemDescription: source?.itemDescription || '',
        rawItemText: source?.rawItemText || '',
        serialNo: source && isNA(source.serialNo) ? 'NA' : '',
        qty: 1,
        count: prev.rows.length + 1,
        needsMapping: source ? !source.itemCode : true,
        isNonSerialized: Boolean(source?.isNonSerialized),
        pastedToExcel: false,
        remarks: prev.remarks || 'LOC Ready ',
      };
      const nextRows =
        cloneFromIndex !== null
          ? [
              ...prev.rows.slice(0, cloneFromIndex + 1),
              newRow,
              ...prev.rows.slice(cloneFromIndex + 1),
            ]
          : [...prev.rows, newRow];

      return {
        ...prev,
        rows: nextRows.map((r) => ({ ...r, count: nextRows.length, qty: 1 })),
      };
    });
    showToast({
      type: 'success',
      message:
        cloneFromIndex !== null
          ? `Duplicated unit row #${cloneFromIndex + 1} successfully.`
          : 'Added new unit row successfully.',
    });
  }

  function removeRow(index) {
    setDirty(true);
    setOrder((prev) => {
      const nextRows = prev.rows.filter((_, idx) => idx !== index);
      return {
        ...prev,
        rows: nextRows.map((r) => ({ ...r, count: nextRows.length, qty: 1 })),
      };
    });
    showToast({
      type: 'success',
      message: `Deleted unit row #${index + 1} successfully.`,
    });
  }

  function buildOrderPatchPayload() {
    return {
      raNo: order.raNo,
      raNoSend: order.raNo,
      customerName: order.customerName,
      engineerName: order.engineerName,
      city: order.city,
      district: order.district,
      coordinator: order.coordinator,
      partner: order.partner,
      remarks: order.remarks,
      consignmentNo: order.consignmentNo,
      i360Id: order.i360Id,
      feSiteVisit: order.feSiteVisit,
      raFlag: order.raFlag,
      locReady: order.locReady,
      dispatchDate: order.dispatchDate,
      rows: order.rows,
    };
  }

  async function handleSave() {
    setSaving(true);
    setToast(null);
    try {
      const data = await api.updateOrder(order._id, buildOrderPatchPayload());
      setOrder(data.order);
      setDirty(false);
      setToast({
        type: data.warning ? 'warning' : 'success',
        message: data.warning || 'Order changes saved.',
      });
    } catch (err) {
      setToast({
        type: 'error',
        message: err.message,
        details: err.validationErrors,
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleMarkReady() {
    setMarkingReady(true);
    setToast(null);
    setServerConflicts([]);
    try {
      const saved = await api.updateOrder(order._id, buildOrderPatchPayload());
      setOrder(saved.order);
      setDirty(false);

      const readyRes = await api.markOrderReady(order._id);
      setOrder(readyRes.order);
      setToast({
        type: 'success',
        message: `Order RA ${readyRes.order.raNo} is marked READY to Copy.`,
      });
    } catch (err) {
      setServerConflicts(err.conflictingSerials || []);
      setToast({
        type: 'error',
        message: err.message,
        details: err.validationErrors,
      });
    } finally {
      setMarkingReady(false);
    }
  }

  async function handleReopenDraft() {
    setSaving(true);
    try {
      const data = await api.reopenOrderDraft(order._id);
      setOrder(data.order);
      setToast({
        type: 'warning',
        message: `Order RA ${data.order.raNo} reopened as DRAFT.`,
      });
    } catch (err) {
      setLoadError(err.message);
      showToast({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  function handleSerialKeyDown(e, index) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (scanMode) {
        if (scanIndex + 1 < scanUnits.length) {
          setScanIndex((prev) => prev + 1);
        }
        return;
      }
      const nextInput = serialInputRefs.current[index + 1];
      if (nextInput) {
        nextInput.focus();
        nextInput.select();
      }
    }
  }

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        className="flex items-center justify-center gap-2 py-20 text-xs text-[#5C584F]"
      >
        <Loader2 aria-hidden="true" className="size-4 animate-spin" />
        Loading order details...
      </div>
    );
  }

  if (!order) {
    return (
      <div className="space-y-4">
        {loadError && (
          <div role="alert" className="rounded-sm border border-[#B91C1C] bg-[#FDF2F2] px-3.5 py-2.5 text-sm font-semibold text-[#7F1D1D]">
            {loadError}
          </div>
        )}
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1D4D3E] underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to Orders Ledger
        </Link>
      </div>
    );
  }

  const enteredSerialsCount = order.rows.filter((r) =>
    normalizeSerial(r.serialNo)
  ).length;
  const activeScanItem =
    scanUnits[Math.min(scanIndex, Math.max(0, scanUnits.length - 1))];

  return (
    <div className="space-y-4 pb-28">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-3 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#EFECE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            Ledger
          </Link>
          <h2 className="text-balance font-mono text-base font-bold tabular-nums text-[#1C1B18]">
            {order.raNo ? `RA ${order.raNo}` : 'RA MISSING'}
          </h2>
          <StatusBadge status={order.status} />
          <span className="rounded-sm border border-[#D6D1C4] bg-[#EFECE4] px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-[#1C1B18]">
            COUN: {order.rows.length}
          </span>
          {(order.needsReview || order.parserMeta?.usedFallback) && (
            <span className="rounded-sm border border-[#B45309] bg-[#FEF8E6] px-2 py-0.5 text-xs font-semibold text-[#78350F]">
              Check carefully (LLM fallback)
            </span>
          )}
          {dirty && (
            <span className="rounded-sm border border-[#1D4D3E] bg-[#EDF7F0] px-2 py-0.5 text-xs font-semibold text-[#13382C]">
              Unsaved changes
            </span>
          )}
        </div>

        <button
          type="button"
          aria-pressed={scanMode}
          onClick={() => {
            setScanMode((v) => {
              const next = !v;
              showToast({
                type: 'info',
                message: next
                  ? 'Switched to Phone Scan Mode.'
                  : 'Switched to Table View.',
              });
              return next;
            });
          }}
          className={`inline-flex items-center gap-1.5 rounded-sm border px-3 py-1.5 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
            scanMode
              ? 'border-[#1C1B18] bg-[#1C1B18] text-[#FFFDF9]'
              : 'border-[#B8B1A2] bg-[#FFFDF9] text-[#1C1B18] hover:bg-[#EFECE4]'
          }`}
        >
          {scanMode ? (
            <>
              <Table2 aria-hidden="true" className="size-3.5" />
              Table View
            </>
          ) : (
            <>
              <Smartphone aria-hidden="true" className="size-3.5" />
              Phone Scan Mode
            </>
          )}
        </button>
      </div>

      {/* Post-paste edit warning (STA-02) */}
      {order.status === 'PASTED' && (
        <div
          role="status"
          className="rounded-sm border border-[#B45309] bg-[#FEF8E6] px-3.5 py-2.5 text-xs text-[#78350F]"
        >
          <strong>Already Pasted:</strong> You can edit fields here if needed,
          but master Excel still holds the previous values until manually updated.
        </div>
      )}

      {/* Validation Alert Summary */}
      {issues.hasBlockers && order.status === 'DRAFT' && (
        <div
          role="region"
          aria-label="Readiness validation checklist"
          className="rounded-sm border border-[#B45309] bg-[#FEF8E6] px-3.5 py-2.5 text-xs text-[#78350F]"
        >
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle aria-hidden="true" className="size-4 text-[#B45309]" />
            Review required before marking Ready to Copy:
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-6 tabular-nums">
            {issues.missingRa && <li>RA NO. is missing.</li>}
            {issues.missingCustomer && <li>Customer Name is missing.</li>}
            {issues.unmappedCity && (
              <li>City &ldquo;{order.city || '—'}&rdquo; has no District mapped.</li>
            )}
            {issues.unmappedRows > 0 && (
              <li>{issues.unmappedRows} row(s) missing an Item Code mapping.</li>
            )}
            {issues.missingSerials > 0 && (
              <li>
                {issues.missingSerials} unit row(s) missing Serial NO. (scan/type
                serial or click <strong>NA</strong>).
              </li>
            )}
            {issues.duplicateCount > 0 && (
              <li className="font-semibold text-[#7F1D1D]">
                Duplicate Serial NO. detected:{' '}
                {Array.from(issues.duplicateMap.keys()).join(', ')}
              </li>
            )}
          </ul>
        </div>
      )}

      {/* Collapsible Order Header Bar */}
      <section
        aria-labelledby="order-header-heading"
        className="rounded-sm border border-[#B8B1A2] bg-[#FFFDF9]"
      >
        <div className="flex items-center justify-between border-b border-[#D6D1C4] bg-[#EFECE4] px-4 py-2.5">
          <h3
            id="order-header-heading"
            className="text-xs font-bold uppercase text-[#3F3C35]"
          >
            Order Header (Columns A–E, J–T)
          </h3>
          <button
            type="button"
            aria-expanded={headerOpen}
            aria-controls="order-header-fields"
            onClick={() => setHeaderOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#1C1B18] sm:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
          >
            {headerOpen ? (
              <>
                Hide <ChevronUp aria-hidden="true" className="size-4" />
              </>
            ) : (
              <>
                Show <ChevronDown aria-hidden="true" className="size-4" />
              </>
            )}
          </button>
        </div>

        <div
          id="order-header-fields"
          className={`p-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 ${
            headerOpen ? '' : 'hidden sm:grid'
          }`}
        >
          <div>
            <label htmlFor="hdr-rano" className="block text-xs font-semibold text-[#3F3C35]">
              RA NO. (Cols C &amp; D)
            </label>
            <input
              id="hdr-rano"
              type="text"
              aria-invalid={issues.missingRa}
              value={order.raNo || ''}
              onChange={(e) => updateHeader('raNo', e.target.value)}
              className={`mt-1 w-full rounded-sm border px-2.5 py-1.5 font-mono text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                issues.missingRa
                  ? 'border-[#B45309] bg-[#FEF8E6]'
                  : 'border-[#B8B1A2] bg-white'
              }`}
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="hdr-customer" className="block text-xs font-semibold text-[#3F3C35]">
              Customer Name (Col E)
            </label>
            <input
              id="hdr-customer"
              type="text"
              aria-invalid={issues.missingCustomer}
              value={order.customerName || ''}
              onChange={(e) => updateHeader('customerName', e.target.value)}
              className={`mt-1 w-full rounded-sm border px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                issues.missingCustomer
                  ? 'border-[#B45309] bg-[#FEF8E6]'
                  : 'border-[#B8B1A2] bg-white'
              }`}
            />
          </div>

          <div>
            <label htmlFor="hdr-date" className="block text-xs font-semibold text-[#3F3C35]">
              Dispatch Date IST (Col A)
            </label>
            <input
              id="hdr-date"
              type="date"
              value={toDateInputValue(order.dispatchDate)}
              onChange={(e) => updateHeader('dispatchDate', e.target.value)}
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <div>
            <label htmlFor="hdr-engineer" className="block text-xs font-semibold text-[#3F3C35]">
              Engineer Name (Col J)
            </label>
            <input
              id="hdr-engineer"
              type="text"
              value={order.engineerName || ''}
              onChange={(e) => updateHeader('engineerName', e.target.value)}
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <div>
            <label htmlFor="hdr-city" className="block text-xs font-semibold text-[#3F3C35]">
              Co.Add / CITY (Col L)
            </label>
            <input
              id="hdr-city"
              type="text"
              aria-invalid={issues.unmappedCity}
              value={order.city || ''}
              onChange={(e) => updateHeader('city', e.target.value)}
              className={`mt-1 w-full rounded-sm border px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                issues.unmappedCity
                  ? 'border-[#B45309] bg-[#FEF8E6]'
                  : 'border-[#B8B1A2] bg-white'
              }`}
            />
          </div>

          <div>
            <label htmlFor="hdr-district" className="block text-xs font-semibold text-[#3F3C35]">
              District (Col K)
            </label>
            <input
              id="hdr-district"
              type="text"
              aria-invalid={issues.unmappedCity}
              value={order.district || ''}
              onChange={(e) => updateHeader('district', e.target.value)}
              placeholder="e.g. Kutch, Vadoadara"
              className={`mt-1 w-full rounded-sm border px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                issues.unmappedCity
                  ? 'border-[#B45309] bg-[#FEF8E6]'
                  : 'border-[#B8B1A2] bg-white'
              }`}
            />
          </div>

          <div>
            <label htmlFor="hdr-consignment" className="block text-xs font-semibold text-[#3F3C35]">
              Consignment No. (Col N)
            </label>
            <input
              id="hdr-consignment"
              type="text"
              value={order.consignmentNo || ''}
              onChange={(e) => updateHeader('consignmentNo', e.target.value)}
              placeholder="Docket / AWB"
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <div>
            <label htmlFor="hdr-coord" className="block text-xs font-semibold text-[#3F3C35]">
              Coordinator (Col M)
            </label>
            <input
              id="hdr-coord"
              type="text"
              value={order.coordinator || ''}
              onChange={(e) => updateHeader('coordinator', e.target.value)}
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <div>
            <label htmlFor="hdr-partner" className="block text-xs font-semibold text-[#3F3C35]">
              Partner (Col T)
            </label>
            <input
              id="hdr-partner"
              type="text"
              value={order.partner || ''}
              onChange={(e) => updateHeader('partner', e.target.value)}
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="hdr-remarks" className="block text-xs font-semibold text-[#3F3C35]">
              Remarks if Any (Col O)
            </label>
            <input
              id="hdr-remarks"
              type="text"
              value={order.remarks || ''}
              onChange={(e) => updateHeader('remarks', e.target.value)}
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <div>
            <label htmlFor="hdr-i360" className="block text-xs font-semibold text-[#3F3C35]">
              i360 ID FE ADD MAR. (Col P)
            </label>
            <input
              id="hdr-i360"
              type="text"
              value={order.i360Id || ''}
              onChange={(e) => updateHeader('i360Id', e.target.value)}
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <div>
            <label htmlFor="hdr-fe" className="block text-xs font-semibold text-[#3F3C35]">
              FE SITE VISIT (Col Q)
            </label>
            <input
              id="hdr-fe"
              type="text"
              value={order.feSiteVisit || ''}
              onChange={(e) => updateHeader('feSiteVisit', e.target.value)}
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <div>
            <label htmlFor="hdr-raflag" className="block text-xs font-semibold text-[#3F3C35]">
              RA (Col R)
            </label>
            <input
              id="hdr-raflag"
              type="text"
              value={order.raFlag || ''}
              onChange={(e) => updateHeader('raFlag', e.target.value)}
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>

          <div>
            <label htmlFor="hdr-locready" className="block text-xs font-semibold text-[#3F3C35]">
              LOC Ready (Col S)
            </label>
            <input
              id="hdr-locready"
              type="text"
              value={order.locReady || ''}
              onChange={(e) => updateHeader('locReady', e.target.value)}
              placeholder="Formula in Excel"
              className="mt-1 w-full rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            />
          </div>
        </div>

        {/* Inline City Mapping Helper */}
        {issues.unmappedCity && (
          <div className="mx-4 mb-4 space-y-2 rounded-sm border border-[#B45309] bg-[#FEF8E6] p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="city-master-picker" className="font-semibold text-[#78350F]">
                Fix City Mapping:
              </label>
              <select
                id="city-master-picker"
                defaultValue=""
                onChange={(e) => {
                  const found = cityMasters.find((c) => c._id === e.target.value);
                  applyCityMaster(found);
                }}
                className="rounded-sm border border-[#B45309] bg-white px-2 py-1 text-xs text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <option value="" disabled>
                  Pick known city from CityMaster...
                </option>
                {cityMasters.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.city} ({c.district})
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-1.5 text-[#78350F]">
                <input
                  type="checkbox"
                  checked={saveToMasterCity}
                  onChange={(e) => setSaveToMasterCity(e.target.checked)}
                  className="accent-[#1D4D3E]"
                />
                Save to master
              </label>

              {saveToMasterCity && (
                <button
                  type="button"
                  onClick={saveCityToMaster}
                  className="inline-flex items-center gap-1 rounded-sm border border-[#78350F] bg-[#B45309] px-2.5 py-1 font-semibold text-white hover:bg-[#92400E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                >
                  <BookmarkPlus aria-hidden="true" className="size-3.5" />
                  Save &ldquo;{order.city || 'City'} &rarr;{' '}
                  {order.district || 'District'}&rdquo;
                </button>
              )}
            </div>

            {suggestions?.citySuggestions?.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[#78350F]">Fuzzy suggestions:</span>
                {suggestions.citySuggestions.map((s) => (
                  <button
                    key={s.city}
                    type="button"
                    onClick={() => applyCityMaster(s)}
                    className="rounded-sm border border-[#B45309] bg-white px-2 py-0.5 font-semibold text-[#78350F] hover:bg-[#FEF3C7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                  >
                    {s.city} ({s.district})
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Phone "One Unit Per Screen" Serial Entry Mode */}
      {scanMode ? (
        <section
          aria-label="Phone single-unit serial entry"
          className="rounded-sm border border-[#1D4D3E] bg-[#FFFDF9] p-4"
        >
          {scanUnits.length === 0 ? (
            <p className="text-center text-sm text-[#4B473F]">
              All units are marked <strong>NA</strong>. Switch to Table View to
              review.
            </p>
          ) : (
            (() => {
              const { row, idx } = activeScanItem;
              const serialVal = normalizeSerial(row.serialNo);
              const serverConflict = serialVal
                ? conflictBySerial.get(serialVal.toUpperCase())
                : null;
              const isDup =
                Boolean(serverConflict) ||
                (serialVal &&
                  !isNA(serialVal) &&
                  issues.duplicateMap.has(serialVal.toUpperCase()));

              return (
                <div className="space-y-4">
                  <div className="flex items-center justify-between text-xs font-semibold tabular-nums text-[#5C584F]">
                    <span>
                      Unit {Math.min(scanIndex + 1, scanUnits.length)} of{' '}
                      {scanUnits.length} (non-NA units)
                    </span>
                    <span className="font-mono">Row #{idx + 1}</span>
                  </div>

                  <div>
                    <p className="text-base font-bold text-[#1C1B18]">
                      {row.itemDescription || row.rawItemText || 'Unknown Item'}
                    </p>
                    <p className="font-mono text-xs tabular-nums text-[#1D4D3E]">
                      {row.itemCode || 'Missing Item Code'}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="scan-serial-input" className="block text-xs font-semibold text-[#3F3C35]">
                      Serial NO.
                    </label>
                    <input
                      id="scan-serial-input"
                      autoFocus
                      type="text"
                      aria-invalid={isDup}
                      aria-describedby={isDup ? 'scan-serial-err' : undefined}
                      value={row.serialNo || ''}
                      onChange={(e) =>
                        updateRow(idx, { serialNo: e.target.value })
                      }
                      onKeyDown={(e) => handleSerialKeyDown(e, idx)}
                      placeholder="Scan or enter Serial NO."
                      className={`w-full rounded-sm border px-3 py-3 font-mono text-base tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                        isDup
                          ? 'border-[#B91C1C] bg-[#FDF2F2]'
                          : 'border-[#B8B1A2] bg-white'
                      }`}
                    />
                    {isDup && (
                      <p id="scan-serial-err" className="text-xs font-semibold text-[#B91C1C]">
                        {serverConflict
                          ? `Conflicts with RA ${serverConflict.raNo}`
                          : 'Duplicate serial number in this order'}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={scanIndex === 0}
                      onClick={() => setScanIndex((i) => Math.max(0, i - 1))}
                      className="inline-flex items-center gap-1 rounded-sm border border-[#B8B1A2] bg-white px-3 py-2 text-xs font-semibold text-[#1C1B18] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                    >
                      <ChevronLeft aria-hidden="true" className="size-4" />
                      Prev
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRowNA(idx);
                        if (scanIndex + 1 < scanUnits.length) {
                          setScanIndex((i) => i + 1);
                        }
                      }}
                      className="rounded-sm border border-[#B8B1A2] bg-[#EFECE4] px-4 py-2 text-xs font-bold text-[#1C1B18] hover:bg-[#E5E0D5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                    >
                      Mark NA
                    </button>

                    <button
                      type="button"
                      disabled={scanIndex + 1 >= scanUnits.length}
                      onClick={() =>
                        setScanIndex((i) => Math.min(scanUnits.length - 1, i + 1))
                      }
                      className="inline-flex items-center gap-1 rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-4 py-2 text-xs font-semibold text-[#FFFDF9] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                    >
                      Next
                      <ChevronRight aria-hidden="true" className="size-4" />
                    </button>
                  </div>
                </div>
              );
            })()
          )}
        </section>
      ) : (
        /* Desktop / Full Unit Rows Table */
        <section
          aria-labelledby="unit-rows-heading"
          className="rounded-sm border border-[#B8B1A2] bg-[#FFFDF9]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D6D1C4] bg-[#EFECE4] px-4 py-2.5">
            <div>
              <h3
                id="unit-rows-heading"
                className="text-sm font-bold text-[#1C1B18]"
              >
                Unit Rows (QTY = 1 per row)
              </h3>
              <p className="text-pretty text-xs tabular-nums text-[#5C584F]">
                COUN ({order.rows.length}) is computed automatically on export.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditingRowIndex(null);
                  setItemModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#F6F4EE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <Tag aria-hidden="true" className="size-3.5 text-[#1D4D3E]" />
                Edit Item Codes
              </button>
              <button
                type="button"
                onClick={fillRemainingNonSerializedNA}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#F6F4EE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <Wand2 aria-hidden="true" className="size-3.5" />
                Fill NA for remaining non-serialized
              </button>
              <button
                type="button"
                onClick={() => addBlankRow(null)}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-2.5 py-1.5 text-xs font-semibold text-[#FFFDF9] hover:bg-[#153A2E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <Plus aria-hidden="true" className="size-3.5" />
                Add Unit Row
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-xs tabular-nums">
              <thead className="border-b border-[#B8B1A2] bg-[#F6F4EE] text-left font-bold text-[#3F3C35]">
                <tr>
                  <th scope="col" className="border-r border-[#D6D1C4] px-2.5 py-2">#</th>
                  <th scope="col" className="border-r border-[#D6D1C4] px-2.5 py-2">COUN</th>
                  <th scope="col" className="border-r border-[#D6D1C4] px-2.5 py-2">Item Description</th>
                  <th scope="col" className="border-r border-[#D6D1C4] px-2.5 py-2">Item Code</th>
                  <th scope="col" className="border-r border-[#D6D1C4] px-2.5 py-2">Serial NO.</th>
                  <th scope="col" className="border-r border-[#D6D1C4] px-2.5 py-2">Remarks</th>
                  <th scope="col" className="px-2.5 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D6D1C4] bg-[#FFFDF9]">
                {order.rows.map((row, idx) => {
                  const serialVal = normalizeSerial(row.serialNo);
                  const serverConflict = serialVal
                    ? conflictBySerial.get(serialVal.toUpperCase())
                    : null;
                  const isDup =
                    Boolean(serverConflict) ||
                    (serialVal &&
                      !isNA(serialVal) &&
                      issues.duplicateMap.has(serialVal.toUpperCase()));
                  const isMissingSerial = !serialVal;
                  const isUnmapped =
                    row.needsMapping || !String(row.itemCode || '').trim();
                  const rowSuggestions =
                    suggestions?.itemSuggestionsByRow?.[idx] || [];
                  const errId = `row-serial-err-${idx}`;

                  return (
                    <tr
                      key={row._id || `row-${idx}`}
                      className={
                        isDup
                          ? 'bg-[#FDF2F2]'
                          : isUnmapped
                            ? 'bg-[#FEF8E6]'
                            : ''
                      }
                    >
                      <td className="border-r border-[#D6D1C4] px-2.5 py-2 align-top font-mono text-[#5C584F]">
                        {idx + 1}
                      </td>

                      <td className="border-r border-[#D6D1C4] px-2.5 py-2 align-top font-mono font-bold text-[#1C1B18]">
                        {order.rows.length}
                      </td>

                      <td className="min-w-[230px] border-r border-[#D6D1C4] px-2.5 py-2 align-top">
                        <input
                          type="text"
                          aria-label={`Unit ${idx + 1} Item Description`}
                          value={row.itemDescription || ''}
                          onChange={(e) =>
                            updateRow(idx, { itemDescription: e.target.value })
                          }
                          className="w-full rounded-sm border border-[#B8B1A2] bg-white px-2 py-1 text-xs font-medium text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        />
                        {row.rawItemText &&
                          row.rawItemText !== row.itemDescription && (
                            <p className="mt-0.5 text-[11px] text-[#5C584F]">
                              Parsed: &ldquo;{row.rawItemText}&rdquo;
                            </p>
                          )}

                        {isUnmapped && (
                          <div className="mt-1.5 space-y-1.5 rounded-sm border border-[#B45309] bg-[#FEF8E6] p-2">
                            <select
                              aria-label={`Unit ${idx + 1} pick ItemMaster mapping`}
                              defaultValue=""
                              onChange={(e) => {
                                const selected = itemMasters.find(
                                  (m) => m._id === e.target.value
                                );
                                applyItemMasterToRow(idx, selected);
                              }}
                              className="w-full rounded-sm border border-[#B45309] bg-white px-2 py-1 text-xs text-[#1C1B18]"
                            >
                              <option value="" disabled>
                                Map to ItemMaster...
                              </option>
                              {itemMasters.map((item) => (
                                <option key={item._id} value={item._id}>
                                  {item.canonicalDescription} ({item.itemCode})
                                </option>
                              ))}
                            </select>

                            {rowSuggestions.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {rowSuggestions.map((s) => (
                                  <button
                                    key={s.itemCode}
                                    type="button"
                                    onClick={() => applyItemMasterToRow(idx, s)}
                                    className="rounded-sm border border-[#B45309] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#78350F] hover:bg-[#FEF3C7]"
                                  >
                                    {s.canonicalDescription}
                                  </button>
                                ))}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="inline-flex items-center gap-1 text-[11px] text-[#78350F]">
                                <input
                                  type="checkbox"
                                  checked={saveToMasterItem}
                                  onChange={(e) =>
                                    setSaveToMasterItem(e.target.checked)
                                  }
                                  className="accent-[#1D4D3E]"
                                />
                                Save to master
                              </label>
                              <button
                                type="button"
                                onClick={() => saveRowMappingToItemMaster(idx)}
                                className="inline-flex items-center gap-1 rounded-sm border border-[#78350F] bg-[#B45309] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#92400E]"
                              >
                                <BookmarkPlus aria-hidden="true" className="size-3" />
                                Apply Mapping
                              </button>
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="min-w-[165px] border-r border-[#D6D1C4] px-2.5 py-2 align-top">
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            aria-label={`Unit ${idx + 1} Item Code`}
                            aria-invalid={isUnmapped}
                            value={row.itemCode || ''}
                            onChange={(e) =>
                              updateRow(idx, {
                                itemCode: e.target.value.toUpperCase(),
                              })
                            }
                            placeholder="B2B..."
                            className={`w-full rounded-sm border px-2 py-1 font-mono text-xs font-semibold uppercase tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                              isUnmapped
                                ? 'border-[#B45309] bg-white'
                                : 'border-[#B8B1A2] bg-white'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRowIndex(idx);
                              setItemModalOpen(true);
                            }}
                            aria-label={`Edit Item Code for unit ${idx + 1}`}
                            className="shrink-0 rounded-sm border border-[#B8B1A2] bg-[#F6F4EE] p-1 text-[#3F3C35] hover:bg-[#EFECE4] hover:text-[#1D4D3E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                            title="Edit or configure Item & Item Code"
                          >
                            <Pencil aria-hidden="true" className="size-3.5" />
                          </button>
                        </div>
                      </td>

                      <td className="min-w-[230px] border-r border-[#D6D1C4] px-2.5 py-2 align-top">
                        <div className="flex items-center gap-1">
                          <input
                            ref={(el) => {
                              serialInputRefs.current[idx] = el;
                            }}
                            type="text"
                            aria-label={`Unit ${idx + 1} Serial Number`}
                            aria-invalid={isDup}
                            aria-describedby={isDup ? errId : undefined}
                            value={row.serialNo || ''}
                            onChange={(e) =>
                              updateRow(idx, { serialNo: e.target.value })
                            }
                            onKeyDown={(e) => handleSerialKeyDown(e, idx)}
                            placeholder="Scan serial or click NA"
                            className={`w-full rounded-sm border px-2 py-1 font-mono text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                              isDup
                                ? 'border-[#B91C1C] bg-[#FDF2F2]'
                                : isMissingSerial
                                  ? 'border-[#B45309] bg-[#FEF8E6]'
                                  : 'border-[#B8B1A2] bg-white'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setRowNA(idx)}
                            aria-label={`Mark unit ${idx + 1} Serial Number as NA`}
                            className={`shrink-0 rounded-sm border px-2 py-1 text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                              isNA(row.serialNo)
                                ? 'border-[#1C1B18] bg-[#1C1B18] text-[#FFFDF9]'
                                : 'border-[#B8B1A2] bg-[#EFECE4] text-[#1C1B18] hover:bg-[#E5E0D5]'
                            }`}
                          >
                            NA
                          </button>
                        </div>
                        {isDup && (
                          <p
                            id={errId}
                            className="mt-1 text-[11px] font-semibold text-[#B91C1C]"
                          >
                            {serverConflict
                              ? `Conflicts with RA ${serverConflict.raNo}${
                                  serverConflict.source === 'history'
                                    ? ' (Excel history)'
                                    : ''
                                }`
                              : 'Duplicate serial number in this order'}
                          </p>
                        )}
                      </td>

                      <td className="min-w-[130px] border-r border-[#D6D1C4] px-2.5 py-2 align-top">
                        <input
                          type="text"
                          aria-label={`Unit ${idx + 1} Remarks`}
                          value={row.remarks || ''}
                          onChange={(e) =>
                            updateRow(idx, { remarks: e.target.value })
                          }
                          className="w-full rounded-sm border border-[#B8B1A2] bg-white px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        />
                      </td>

                      <td className="px-2.5 py-2 align-top text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => addBlankRow(idx)}
                          aria-label={`Duplicate unit row ${idx + 1}`}
                          className="rounded-sm p-1 text-[#4B473F] hover:bg-[#EFECE4] hover:text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        >
                          <CopyPlus aria-hidden="true" className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeRow(idx)}
                          aria-label={`Remove unit row ${idx + 1}`}
                          className="ml-1 rounded-sm p-1 text-[#5C584F] hover:bg-[#FDF2F2] hover:text-[#B91C1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        >
                          <Trash2 aria-hidden="true" className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Raw Telegram Reference */}
      {order.rawMessage && (
        <details className="rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] p-3.5 text-xs text-[#4B473F]">
          <summary className="cursor-pointer font-semibold text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]">
            View Original Telegram Message
          </summary>
          <pre className="mt-2 whitespace-pre-wrap rounded-sm border border-[#D6D1C4] bg-[#F6F4EE] p-3 font-mono text-xs text-[#1C1B18]">
            {order.rawMessage}
          </pre>
        </details>
      )}

      {/* Sticky Footer Action Bar */}
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-[#B8B1A2] bg-[#EFECE4] pb-[max(0.65rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 pt-2.5 sm:px-6">
          <div role="status" className="text-xs text-[#3F3C35] tabular-nums">
            <span className="font-mono font-bold text-[#1C1B18]">
              {enteredSerialsCount}/{order.rows.length}
            </span>{' '}
            serials filled
            {issues.duplicateCount > 0 && (
              <span className="ml-3 font-semibold text-[#B91C1C]">
                &bull; {issues.duplicateCount} duplicate serial(s)
              </span>
            )}
            {issues.unmappedRows > 0 && (
              <span className="ml-3 font-semibold text-[#78350F]">
                &bull; {issues.unmappedRows} unmapped item(s)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || markingReady}
              className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-3.5 py-1.5 text-xs font-bold text-[#1C1B18] hover:bg-[#F6F4EE] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            >
              {saving ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-3.5" />
              )}
              Save Changes
            </button>

            {order.status === 'DRAFT' ? (
              <button
                type="button"
                onClick={handleMarkReady}
                disabled={saving || markingReady}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-4 py-1.5 text-xs font-bold text-[#FFFDF9] hover:bg-[#153A2E] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                {markingReady ? (
                  <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 aria-hidden="true" className="size-3.5" />
                )}
                Mark Ready
              </button>
            ) : (
              order.status === 'READY' && (
                <button
                  type="button"
                  onClick={handleReopenDraft}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-[#B45309] bg-[#FEF8E6] px-3.5 py-1.5 text-xs font-bold text-[#78350F] hover:bg-[#FDE68A] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                >
                  <RotateCcw aria-hidden="true" className="size-3.5" />
                  Reopen as Draft
                </button>
              )
            )}
          </div>
        </div>
      </div>

      <ItemCodeModal
        isOpen={itemModalOpen}
        onClose={() => {
          setItemModalOpen(false);
          setEditingRowIndex(null);
        }}
        initialRow={
          editingRowIndex !== null ? order.rows[editingRowIndex] : null
        }
        onItemSaved={(saved) => {
          setItemMasters((prev) => {
            const filtered = prev.filter((m) => m._id !== saved._id);
            return [...filtered, saved].sort((a, b) =>
              a.canonicalDescription.localeCompare(b.canonicalDescription)
            );
          });
          setToast({
            type: 'success',
            message: `Saved "${saved.canonicalDescription}" (${saved.itemCode}) in ItemMaster.`,
          });
        }}
        onApplyToRow={
          editingRowIndex !== null
            ? (saved) => {
                applyItemMasterToRow(editingRowIndex, saved);
              }
            : null
        }
      />
    </div>
  );
}
