import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  FileSpreadsheet,
  LayoutList,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  Table,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api/client.js';
import { ItemCodeModal } from '../components/ItemCodeModal.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { analyzeOrderIssues } from '../utils/validation.js';

const SAMPLE_MESSAGE = `3293772 ADANI INFRASTRUCTURE MANAGEMENT SERVICES LIMITED
Cambium F300 - 2
POE - 2
Cat6 cable - 1
Pole - 2
Eng: Rajesh Patel
City: Adipur`;

const TABS = [
  { key: 'DRAFT', label: 'Drafts' },
  { key: 'READY', label: 'Ready to Copy' },
  { key: 'PASTED', label: 'Pasted' },
  { key: 'ALL', label: 'All' },
];

export function OrdersQueuePage() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const appendFileRef = useRef(null);
  const tsvPreviewTextareaRef = useRef(null);

  const [orders, setOrders] = useState([]);
  const [sheetRows, setSheetRows] = useState([]);
  const [viewMode, setViewMode] = useState('cards'); // 'cards' (ledger table) | 'sheet' (A-T grid)
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('DRAFT');
  const [search, setSearch] = useState('');
  const [rawText, setRawText] = useState('');
  const [parsing, setParsing] = useState(false);

  const setToast = showToast;

  // Hand-off & TSV preview state
  const [lastBatch, setLastBatch] = useState(null);
  const [pendingCopyBatch, setPendingCopyBatch] = useState(null);
  const [tsvPreview, setTsvPreview] = useState({ tsv: '', rowCount: 0, raNos: [] });
  const [showTsvPreview, setShowTsvPreview] = useState(true);
  const [clipboardBlocked, setClipboardBlocked] = useState(false);
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [includeDraftsInExcel, setIncludeDraftsInExcel] = useState(true);
  const [itemModalOpen, setItemModalOpen] = useState(false);

  async function loadAll() {
    setLoading(true);
    try {
      const [ordersData, sheetData, lastPastedData, exportData] =
        await Promise.all([
          api.listOrders('ALL'),
          api.getSheetRows('ALL'),
          api.getLastPasted().catch(() => ({ lastBatch: null })),
          api.getExportPayload('all').catch(() => ({
            tsv: '',
            rowCount: 0,
            raNos: [],
          })),
        ]);
      setOrders(ordersData.orders || []);
      setSheetRows(sheetData.rows || []);
      setLastBatch(lastPastedData.lastBatch || null);
      setTsvPreview({
        tsv: exportData.tsv || '',
        rowCount: exportData.rowCount || 0,
        raNos: exportData.raNos || [],
      });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleParse(e) {
    e.preventDefault();
    if (!rawText.trim()) {
      setToast({
        type: 'warning',
        message: 'Paste a Telegram dispatch message first.',
      });
      return;
    }

    setParsing(true);
    try {
      const data = await api.parseOrder({ text: rawText });
      const created = data.order;
      setRawText('');
      showToast({
        type:
          data.summary?.needsReview ||
          data.summary?.unmappedItems ||
          data.summary?.needsCityMapping
            ? 'warning'
            : 'success',
        message: `Parsed RA ${created.raNo || '(missing RA)'} into ${created.rows.length} unit row(s).`,
        details: data.summary?.warnings || [],
      });
      navigate(`/orders/${created._id}`, {
        state: {
          suggestions: data.suggestions,
        },
      });
    } catch (err) {
      setToast({
        type: 'error',
        message: err.message,
        details: err.existingOrderId
          ? [`Existing order ID: ${err.existingOrderId}`]
          : [],
      });
    } finally {
      setParsing(false);
    }
  }

  async function handleDelete(order) {
    if (!window.confirm(`Delete order RA ${order.raNo || 'Draft'}?`)) return;
    try {
      await api.deleteOrder(order._id);
      setOrders((prev) => prev.filter((o) => o._id !== order._id));
      setSheetRows((prev) =>
        prev.filter((r) => r.orderId !== String(order._id))
      );
      setToast({
        type: 'success',
        message: `Deleted order RA ${order.raNo || 'Draft'}.`,
      });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    }
  }

  async function writeClipboard(plainText, htmlText) {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      window.ClipboardItem &&
      htmlText
    ) {
      try {
        const item = new ClipboardItem({
          'text/plain': new Blob([plainText], { type: 'text/plain' }),
          'text/html': new Blob([htmlText], { type: 'text/html' }),
        });
        await navigator.clipboard.write([item]);
        return true;
      } catch {
        // Fallback to writeText below
      }
    }

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(plainText);
      return true;
    }

    throw new Error('Clipboard access blocked');
  }

  async function handleCopyRows(mode = 'full') {
    setHandoffBusy(true);
    setToast(null);
    setClipboardBlocked(false);
    try {
      const payload = await api.getExportPayload('all');
      if (!payload.rowCount) {
        setToast({
          type: 'warning',
          message: 'No READY unpasted rows available to copy.',
        });
        return;
      }

      const textToCopy =
        mode === 'ar'
          ? payload.tsvAR
          : mode === 't'
            ? payload.tsvT
            : payload.tsv;

      const batchId =
        pendingCopyBatch?.pasteBatchId ||
        (crypto.randomUUID ? crypto.randomUUID() : `batch-${Date.now()}`);

      setPendingCopyBatch({
        rowIds: payload.rowIds,
        pasteBatchId: batchId,
        rowCount: payload.rowCount,
        raNos: payload.raNos,
        tsv: textToCopy,
      });
      setTsvPreview({
        tsv: textToCopy,
        rowCount: payload.rowCount,
        raNos: payload.raNos,
      });

      try {
        await writeClipboard(textToCopy, mode === 'full' ? payload.html : '');
        setToast({
          type: 'success',
          message: `Copied ${payload.rowCount} row(s) (${
            mode === 'ar'
              ? 'Columns A–R'
              : mode === 't'
                ? 'Column T'
                : 'Columns A–T'
          }) for RA ${payload.raNos.join(', ')}. Paste in Excel, then click "I pasted these".`,
        });
      } catch {
        setClipboardBlocked(true);
        setShowTsvPreview(true);
        setTimeout(() => {
          tsvPreviewTextareaRef.current?.focus();
          tsvPreviewTextareaRef.current?.select();
        }, 20);
        setToast({
          type: 'warning',
          message:
            'Browser blocked clipboard access. Copy directly from the inline TSV Preview box below.',
        });
      }
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setHandoffBusy(false);
    }
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleDownloadMasterExcel() {
    setHandoffBusy(true);
    setToast(null);
    try {
      const res = await api.downloadMasterExcel({
        includePasted: true,
        includeDrafts: includeDraftsInExcel,
      });
      triggerBlobDownload(res.blob, res.filename);
      if (res.rowIds.length > 0) {
        const batchId =
          pendingCopyBatch?.pasteBatchId ||
          (crypto.randomUUID ? crypto.randomUUID() : `batch-${Date.now()}`);
        setPendingCopyBatch({
          rowIds: res.rowIds,
          pasteBatchId: batchId,
          rowCount: res.appendedCount,
          raNos: [],
          tsv: '',
        });
      }
      setToast({
        type: res.totalCount > 0 ? 'success' : 'warning',
        message:
          res.totalCount > 0
            ? `Downloaded ${res.filename} (${res.totalCount} total row(s); ${res.appendedCount} new row(s) highlighted in yellow).`
            : `Downloaded ${res.filename} with 0 rows (no orders available for the current filter).`,
      });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setHandoffBusy(false);
    }
  }

  async function handleAppendUploadedMaster(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setHandoffBusy(true);
    setToast(null);
    try {
      const res = await api.appendMasterExcel(file, {
        includeDrafts: includeDraftsInExcel,
      });
      triggerBlobDownload(res.blob, res.filename);
      if (res.rowIds.length > 0) {
        const batchId =
          pendingCopyBatch?.pasteBatchId ||
          (crypto.randomUUID ? crypto.randomUUID() : `batch-${Date.now()}`);
        setPendingCopyBatch({
          rowIds: res.rowIds,
          pasteBatchId: batchId,
          rowCount: res.appendedCount,
          raNos: [],
          tsv: '',
        });
      }
      setToast({
        type: 'success',
        message: `Appended ${res.appendedCount} highlighted row(s) at Excel rows ${res.startRow}–${res.endRow} into ${res.filename}. Click "I pasted these" to confirm.`,
      });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setHandoffBusy(false);
      if (appendFileRef.current) appendFileRef.current.value = '';
    }
  }

  async function handleConfirmPasted() {
    setHandoffBusy(true);
    setToast(null);
    try {
      const rowIds = pendingCopyBatch?.rowIds || [];
      const pasteBatchId = pendingCopyBatch?.pasteBatchId || undefined;
      const res = await api.confirmPaste({ rowIds, pasteBatchId });
      setPendingCopyBatch(null);
      setClipboardBlocked(false);
      await loadAll();
      setToast({
        type: 'success',
        message: `Marked ${res.markedCount} row(s) as Pasted (Batch ${res.pasteBatchId}).`,
      });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setHandoffBusy(false);
    }
  }

  async function handleUndoLastPaste() {
    setHandoffBusy(true);
    setToast(null);
    try {
      const res = await api.undoLastPaste();
      await loadAll();
      setToast({
        type: 'warning',
        message: `Reverted ${res.revertedCount} row(s) (RA ${res.raNos.join(', ')}) back to Ready to Copy.`,
      });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setHandoffBusy(false);
    }
  }

  const counts = useMemo(() => {
    const map = { DRAFT: 0, READY: 0, PASTED: 0, ALL: orders.length };
    for (const o of orders) {
      if (map[o.status] !== undefined) map[o.status] += 1;
    }
    return map;
  }, [orders]);

  const readyRowCount = useMemo(() => {
    let total = 0;
    for (const o of orders) {
      if (o.status === 'READY' || o.approved) {
        total += (o.rows || []).filter((r) => !r.pastedToExcel).length;
      }
    }
    return total;
  }, [orders]);

  const draftRowCount = useMemo(() => {
    let total = 0;
    for (const o of orders) {
      if (o.status === 'DRAFT') {
        total += (o.rows || []).filter((r) => !r.pastedToExcel).length;
      }
    }
    return total;
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((order) => {
      if (activeTab !== 'ALL' && order.status !== activeTab) return false;
      if (!q) return true;
      return [
        order.raNo,
        order.customerName,
        order.engineerName,
        order.city,
        order.district,
        order.consignmentNo,
      ]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q));
    });
  }, [orders, activeTab, search]);

  const filteredSheetRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sheetRows.filter((row) => {
      if (activeTab !== 'ALL' && row.orderStatus !== activeTab) return false;
      if (!q) return true;
      return [
        row.raNo1,
        row.customerName,
        row.itemCode,
        row.itemDescription,
        row.serialNo,
        row.engineerName,
        row.city,
        row.district,
        row.consignmentNo,
      ]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q));
    });
  }, [sheetRows, activeTab, search]);

  const tsvLines = useMemo(
    () => (tsvPreview.tsv ? tsvPreview.tsv.split('\n') : []),
    [tsvPreview.tsv]
  );

  return (
    <div className="space-y-4">
      {/* 1. Telegram Order Intake */}
      <section
        aria-labelledby="ingest-heading"
        className="rounded-sm border border-[#B8B1A2] bg-[#FFFDF9]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D6D1C4] bg-[#EFECE4] px-4 py-2.5">
          <div>
            <h2
              id="ingest-heading"
              className="text-balance text-sm font-bold text-[#1C1B18]"
            >
              1. Ingest Telegram Order
            </h2>
            <p className="text-pretty text-xs text-[#5C584F]">
              Parses order messages, maps quantities, and matches items and
              cities automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setRawText(SAMPLE_MESSAGE);
              showToast({ type: 'info', message: 'Loaded sample Telegram message.' });
            }}
            className="rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-3 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#F6F4EE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
          >
            Load Sample Message
          </button>
        </div>

        <form onSubmit={handleParse} className="p-3.5 space-y-2.5">
          <label htmlFor="telegram-order-input" className="sr-only">
            Raw Telegram order message
          </label>
          <textarea
            id="telegram-order-input"
            rows={3}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="Paste Telegram message here (e.g. 3293772 ADANI INFRASTRUCTURE MANAGEMENT SERVICES LIMITED...)"
            className="w-full rounded-sm border border-[#B8B1A2] bg-white px-3 py-2 font-mono text-xs text-[#1C1B18] placeholder:text-[#5C584F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            {rawText && (
              <button
                type="button"
                onClick={() => {
                  setRawText('');
                  showToast({ type: 'info', message: 'Cleared message input.' });
                }}
                className="rounded-sm border border-transparent px-3 py-1.5 text-xs font-semibold text-[#4B473F] hover:border-[#B8B1A2] hover:bg-[#EFECE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                Clear
              </button>
            )}
            <button
              type="submit"
              disabled={parsing}
              className="inline-flex items-center gap-1.5 rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-4 py-1.5 text-xs font-bold text-[#FFFDF9] hover:bg-[#153A2E] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            >
              {parsing ? (
                <>
                  <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                  Parsing...
                </>
              ) : (
                <>
                  <Sparkles aria-hidden="true" className="size-3.5" />
                  Parse &amp; Create Draft
                </>
              )}
            </button>
          </div>
        </form>
      </section>

      {/* 2. Excel & TSV Hand-Off Desk (Always Reachable, Inline TSV Preview) */}
      <section
        aria-labelledby="handoff-heading"
        className="rounded-sm border border-[#B8B1A2] bg-[#FFFDF9]"
      >
        <div className="flex flex-col gap-3 border-b border-[#D6D1C4] bg-[#EFECE4] px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <h2
              id="handoff-heading"
              className="text-balance text-sm font-bold text-[#1C1B18] tabular-nums"
            >
              2. Excel Hand-Off &amp; TSV Desk ({readyRowCount} Ready,{' '}
              {draftRowCount} Draft row(s))
            </h2>
            <p className="text-pretty text-xs text-[#4B473F]">
              Keep Consignment/Serial columns in Text format in Excel; check the
              first pasted row.
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs">
              <label className="inline-flex items-center gap-1.5 font-medium text-[#1C1B18]">
                <input
                  type="checkbox"
                  checked={includeDraftsInExcel}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setIncludeDraftsInExcel(checked);
                    showToast({
                      type: 'info',
                      message: checked
                        ? 'Draft orders included in .xlsx download & append.'
                        : 'Only Ready/Pasted orders included in .xlsx download & append.',
                    });
                  }}
                  className="size-3.5 accent-[#1D4D3E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                />
                Include Draft orders in .xlsx download &amp; append
              </label>
              {lastBatch && (
                <span className="text-[#4B473F] tabular-nums">
                  Last pasted RA:{' '}
                  <strong className="font-mono text-[#1C1B18]">
                    {lastBatch.raNos.join(', ') || '—'}
                  </strong>{' '}
                  ({lastBatch.rowCount} rows)
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Group 1: Clipboard Operations */}
            <div
              role="group"
              aria-label="Clipboard operations"
              className="flex flex-wrap items-center gap-1.5 rounded-sm border border-[#D6D1C4] bg-[#F6F4EE] p-1"
            >
              <button
                type="button"
                disabled={handoffBusy || readyRowCount === 0}
                title={
                  readyRowCount === 0
                    ? 'Mark at least one Draft Ready to enable TSV copy'
                    : 'Copy A-T tab-separated rows'
                }
                onClick={() => handleCopyRows('full')}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-3 py-1.5 text-xs font-bold text-[#FFFDF9] hover:bg-[#153A2E] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <ClipboardCopy aria-hidden="true" className="size-3.5" />
                Copy TSV
              </button>

              <button
                type="button"
                disabled={handoffBusy || readyRowCount === 0}
                title="Copy Columns A through R only (skips S)"
                onClick={() => handleCopyRows('ar')}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#EFECE4] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                Copy A–R
              </button>

              <button
                type="button"
                disabled={handoffBusy || readyRowCount === 0}
                title="Copy Column T (Partner) only"
                onClick={() => handleCopyRows('t')}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#EFECE4] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                Copy T
              </button>

              <button
                type="button"
                disabled={handoffBusy || readyRowCount === 0}
                title={
                  readyRowCount === 0
                    ? 'No unpasted Ready rows to confirm'
                    : 'Mark copied Ready rows as Pasted'
                }
                onClick={handleConfirmPasted}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#EFECE4] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <Check aria-hidden="true" className="size-3.5" />
                Mark as Pasted
              </button>

              <button
                type="button"
                disabled={handoffBusy || !lastBatch}
                title={
                  lastBatch
                    ? `Undo latest paste batch (${lastBatch.rowCount} rows)`
                    : 'No pasted batch to undo'
                }
                onClick={handleUndoLastPaste}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#EFECE4] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <RotateCcw aria-hidden="true" className="size-3.5" />
                Undo last paste
              </button>
            </div>

            {/* Group 2: File Export & Catalog */}
            <div
              role="group"
              aria-label="File export"
              className="flex flex-wrap items-center gap-1.5 rounded-sm border border-[#D6D1C4] bg-[#F6F4EE] p-1"
            >
              <button
                type="button"
                disabled={handoffBusy}
                onClick={handleDownloadMasterExcel}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#EFECE4] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <FileSpreadsheet aria-hidden="true" className="size-3.5" />
                Download .xlsx
              </button>

              <input
                ref={appendFileRef}
                id="append-master-file"
                type="file"
                accept=".xlsx"
                aria-label="Append to master file (.xlsx)"
                onChange={handleAppendUploadedMaster}
                className="sr-only"
              />
              <button
                type="button"
                disabled={
                  handoffBusy ||
                  (readyRowCount === 0 && (!includeDraftsInExcel || draftRowCount === 0))
                }
                onClick={() => appendFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#EFECE4] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <Upload aria-hidden="true" className="size-3.5" />
                Append to .xlsx
              </button>

              <button
                type="button"
                onClick={() => setItemModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#B8B1A2] bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-semibold text-[#1C1B18] hover:bg-[#EFECE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                <Tag aria-hidden="true" className="size-3.5" />
                Edit Item Codes
              </button>
            </div>
          </div>
        </div>

        {/* Inline TSV Preview Strip (No Modal Clutter) */}
        <div className="px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              aria-expanded={showTsvPreview}
              aria-controls="inline-tsv-preview-panel"
              onClick={() => setShowTsvPreview((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1C1B18] hover:text-[#1D4D3E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
            >
              {showTsvPreview ? (
                <ChevronUp aria-hidden="true" className="size-3.5" />
              ) : (
                <ChevronDown aria-hidden="true" className="size-3.5" />
              )}
              TSV Output Preview (Columns A–T, Ready &amp; Unpasted:{' '}
              <span className="font-mono tabular-nums">{tsvPreview.rowCount}</span>{' '}
              row(s))
            </button>
            {tsvPreview.raNos.length > 0 && (
              <span className="font-mono text-xs tabular-nums text-[#5C584F]">
                RA: {tsvPreview.raNos.join(', ')}
              </span>
            )}
          </div>

          {showTsvPreview && (
            <div id="inline-tsv-preview-panel" className="mt-2">
              {tsvLines.length === 0 ? (
                <p className="rounded-sm border border-dashed border-[#C7C1B2] bg-[#F6F4EE] px-3 py-2 text-xs text-[#5C584F]">
                  No READY unpasted rows queued for TSV copy yet. Open a Draft,
                  enter serials/NA, and click <strong>Mark Ready</strong>.
                </p>
              ) : clipboardBlocked ? (
                <div className="space-y-1.5">
                  <label
                    htmlFor="tsv-manual-copy"
                    className="block text-xs font-semibold text-[#78350F]"
                  >
                    Manual TSV Fallback (Ctrl+A, Ctrl+C):
                  </label>
                  <textarea
                    ref={tsvPreviewTextareaRef}
                    id="tsv-manual-copy"
                    readOnly
                    rows={Math.min(6, tsvLines.length + 1)}
                    value={tsvPreview.tsv}
                    onFocus={(e) => e.target.select()}
                    className="w-full rounded-sm border border-[#B45309] bg-[#FEF8E6] p-2 font-mono text-xs tabular-nums text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                  />
                </div>
              ) : (
                <div className="max-h-44 overflow-auto rounded-sm border border-[#D6D1C4] bg-white">
                  <table className="min-w-full border-collapse font-mono text-[11px] tabular-nums">
                    <thead className="sticky top-0 border-b border-[#D6D1C4] bg-[#EFECE4] text-left text-[#3F3C35]">
                      <tr>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          #
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          A: Date
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          B: COUN
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          C/D: RA
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          E: Customer
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          F: Code
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          G: Item
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          H: Serial
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          I: QTY
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          K/L: Dist/City
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          N: Consignment
                        </th>
                        <th scope="col" className="border-r border-[#D6D1C4] px-2 py-1">
                          P–S
                        </th>
                        <th scope="col" className="px-2 py-1">
                          T: Partner
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {tsvLines.map((line, i) => {
                        const cols = line.split('\t');
                        return (
                          <tr key={i} className="hover:bg-[#F6F4EE]">
                            <td className="border-r border-[#E5E0D5] px-2 py-1 text-[#5C584F]">
                              {i + 1}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1 whitespace-nowrap">
                              {cols[0]}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1">
                              {cols[1]}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1 font-semibold">
                              {cols[2]}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1 max-w-[180px] truncate">
                              {cols[4]}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1 font-semibold text-[#1D4D3E]">
                              {cols[5]}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1 whitespace-nowrap">
                              {cols[6]}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1">
                              {cols[7]}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1">
                              {cols[8]}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1 whitespace-nowrap">
                              {cols[10]} / {cols[11]}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1">
                              {cols[13] || '—'}
                            </td>
                            <td className="border-r border-[#E5E0D5] px-2 py-1 text-[#5C584F]">
                              [blank]
                            </td>
                            <td className="px-2 py-1">{cols[19]}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 3. Orders / Drafts Ledger & Master Sheet (A-T) */}
      <section
        aria-label="Dispatch Orders Ledger"
        className="rounded-sm border border-[#B8B1A2] bg-[#FFFDF9]"
      >
        <div className="flex flex-col gap-3 border-b border-[#D6D1C4] bg-[#EFECE4] px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Order status filter">
            {TABS.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.key)}
                  className={`inline-flex items-center gap-2 rounded-sm border px-3 py-1 text-xs font-bold tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                    active
                      ? 'border-[#1C1B18] bg-[#1C1B18] text-[#FFFDF9]'
                      : 'border-[#B8B1A2] bg-[#FFFDF9] text-[#1C1B18] hover:bg-[#F6F4EE]'
                  }`}
                >
                  {tab.label}
                  <span
                    className={`rounded-sm px-1.5 py-0.5 text-[11px] ${
                      active
                        ? 'bg-white/20 text-[#FFFDF9]'
                        : 'bg-[#EFECE4] text-[#3F3C35]'
                    }`}
                  >
                    {counts[tab.key] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-sm border border-[#B8B1A2] bg-[#F6F4EE] p-0.5">
              <button
                type="button"
                aria-pressed={viewMode === 'cards'}
                onClick={() => setViewMode('cards')}
                className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                  viewMode === 'cards'
                    ? 'bg-[#1C1B18] text-[#FFFDF9]'
                    : 'text-[#3F3C35] hover:text-[#1C1B18]'
                }`}
              >
                <LayoutList aria-hidden="true" className="size-3.5" />
                Order Ledger
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'sheet'}
                onClick={() => setViewMode('sheet')}
                className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E] ${
                  viewMode === 'sheet'
                    ? 'bg-[#1C1B18] text-[#FFFDF9]'
                    : 'text-[#3F3C35] hover:text-[#1C1B18]'
                }`}
              >
                <Table aria-hidden="true" className="size-3.5" />
                Master Sheet (A–T)
              </button>
            </div>

            <div className="relative w-full sm:w-64">
              <label htmlFor="orders-search" className="sr-only">
                Search orders by RA number, customer, city, or engineer
              </label>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-[#5C584F]"
              />
              <input
                id="orders-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search RA NO., customer, city..."
                className="w-full rounded-sm border border-[#B8B1A2] bg-white py-1.5 pl-8 pr-3 text-xs text-[#1C1B18] placeholder:text-[#5C584F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div
            role="status"
            aria-busy="true"
            className="flex items-center justify-center gap-2 py-12 text-xs text-[#5C584F]"
          >
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            Loading dispatch ledger...
          </div>
        ) : viewMode === 'sheet' ? (
          /* Exact amil.xlsx 20-Column A-T Master Grid */
          filteredSheetRows.length === 0 ? (
            <div className="space-y-2 py-10 text-center text-xs text-[#5C584F]">
              <p>No sheet rows match this filter.</p>
              {activeTab !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('ALL')}
                  className="rounded-sm border border-[#B8B1A2] bg-white px-3 py-1.5 font-semibold text-[#1C1B18] hover:bg-[#EFECE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                >
                  Show All Orders
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#B8B1A2] text-left font-bold text-[#1C1B18]">
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#FFFF00] px-2.5 py-2 whitespace-nowrap">A: Dispatch Date</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#FFFF00] px-2.5 py-2 whitespace-nowrap">B: COUN</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#92D050] px-2.5 py-2 whitespace-nowrap">C: RA NO.1</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#92D050] px-2.5 py-2 whitespace-nowrap">D: RA NO. Send</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#92D050] px-2.5 py-2 whitespace-nowrap">E: Customer Name</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#92D050] px-2.5 py-2 whitespace-nowrap">F: Item Code</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#92D050] px-2.5 py-2 whitespace-nowrap">G: Item Description</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#92D050] px-2.5 py-2 whitespace-nowrap">H: Serial NO.</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#92D050] px-2.5 py-2 whitespace-nowrap">I: QTY</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#FFD966] px-2.5 py-2 whitespace-nowrap">J: Engineer Name</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#FFD966] px-2.5 py-2 whitespace-nowrap">K: District</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#FFD966] px-2.5 py-2 whitespace-nowrap">L: Co.Add /CITY</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#FFD966] px-2.5 py-2 whitespace-nowrap">M: Coordinator</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#FFD966] px-2.5 py-2 whitespace-nowrap">N: Consignment No.</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#FFD966] px-2.5 py-2 whitespace-nowrap">O: Remarks if Any</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#00B0F0] px-2.5 py-2 whitespace-nowrap">P: i360 ID FE ADD MAR.</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#00B0F0] px-2.5 py-2 whitespace-nowrap">Q: FE SITE VISIT</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#00B0F0] px-2.5 py-2 whitespace-nowrap">R: RA</th>
                    <th scope="col" className="border-r border-[#B8B1A2] bg-[#00B0F0] px-2.5 py-2 whitespace-nowrap">S: LOC Ready</th>
                    <th scope="col" className="bg-[#A6C9EC] px-2.5 py-2 whitespace-nowrap">T: Partner</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D6D1C4]">
                  {filteredSheetRows.map((r) => (
                    <tr
                      key={r.rowId}
                      className={
                        r.isNew
                          ? 'bg-[#FEF3C7] hover:bg-[#FDE68A]'
                          : r.orderStatus === 'DRAFT' && includeDraftsInExcel
                            ? 'bg-[#FFFBEB] hover:bg-[#FEF3C7]'
                            : 'bg-[#FFFDF9] hover:bg-[#F6F4EE]'
                      }
                    >
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap font-mono">
                        {r.isNew && (
                          <span className="mr-1.5 inline-block rounded-sm border border-[#B45309] bg-[#F59E0B] px-1 py-0.5 text-[10px] font-bold text-[#1C1B18]">
                            NEW
                          </span>
                        )}
                        {!r.isNew && r.orderStatus === 'DRAFT' && (
                          <span className="mr-1.5 inline-block rounded-sm border border-[#B8B1A2] bg-[#EFECE4] px-1 py-0.5 text-[10px] font-bold text-[#3F3C35]">
                            DRAFT
                          </span>
                        )}
                        {r.dispatchDate}
                      </td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 font-mono">{r.coun}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 font-mono font-semibold">
                        <Link
                          to={`/orders/${r.orderId}`}
                          className="text-[#1D4D3E] underline hover:text-[#153A2E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        >
                          {r.raNo1 || 'Open Draft'}
                        </Link>
                      </td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 font-mono">{r.raNoSend || '—'}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 max-w-[240px] truncate">{r.customerName}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 font-mono font-semibold text-[#1D4D3E]">{r.itemCode || 'UNMAPPED'}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap">{r.itemDescription}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 font-mono">{r.serialNo || '—'}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 font-mono">{r.qty}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap">{r.engineerName}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap">{r.district}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap">{r.city}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap">{r.coordinator}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 font-mono">{r.consignmentNo}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap">{r.remarks}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap">{r.i360Id}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap">{r.feSiteVisit}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap">{r.raFlag}</td>
                      <td className="border-r border-[#D6D1C4] px-2.5 py-1.5 whitespace-nowrap text-[#5C584F]">{r.locReady || 'VLOOKUP'}</td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">{r.partner}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredOrders.length === 0 ? (
          <div className="space-y-2 py-10 text-center text-xs text-[#5C584F]">
            <p>No orders match this filter.</p>
            <div className="flex justify-center gap-2">
              <button
                type="button"
                onClick={() => setRawText(SAMPLE_MESSAGE)}
                className="rounded-sm border border-[#1D4D3E] bg-[#1D4D3E] px-3 py-1.5 font-semibold text-[#FFFDF9] hover:bg-[#153A2E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
              >
                Load Sample Message
              </button>
              {activeTab !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('ALL')}
                  className="rounded-sm border border-[#B8B1A2] bg-white px-3 py-1.5 font-semibold text-[#1C1B18] hover:bg-[#EFECE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                >
                  Show All Orders
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Dense Ledger Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#B8B1A2] bg-[#F6F4EE] text-left font-bold text-[#3F3C35]">
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">RA NO.</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">Status</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">COUN</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">Customer Name</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">City / District</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">Engineer</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">Consignment</th>
                    <th scope="col" className="border-r border-[#D6D1C4] px-3 py-2">Flags</th>
                    <th scope="col" className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D6D1C4]">
                  {filteredOrders.map((order) => {
                    const issues = analyzeOrderIssues(order);
                    const isHighlightedNew =
                      order.status === 'READY' &&
                      (order.rows || []).some((r) => !r.pastedToExcel);
                    return (
                      <tr
                        key={order._id}
                        className={
                          isHighlightedNew
                            ? 'bg-[#FEF3C7] hover:bg-[#FDE68A]'
                            : 'bg-[#FFFDF9] hover:bg-[#F6F4EE]'
                        }
                      >
                        <td className="border-r border-[#D6D1C4] px-3 py-2 font-mono font-bold whitespace-nowrap">
                          <Link
                            to={`/orders/${order._id}`}
                            className="text-[#1D4D3E] underline hover:text-[#153A2E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                          >
                            {order.raNo || 'RA MISSING'}
                          </Link>
                        </td>
                        <td className="border-r border-[#D6D1C4] px-3 py-2 whitespace-nowrap">
                          <StatusBadge status={order.status} />
                        </td>
                        <td className="border-r border-[#D6D1C4] px-3 py-2 font-mono font-bold text-[#1C1B18]">
                          {order.rows?.length || 0}
                        </td>
                        <td className="border-r border-[#D6D1C4] px-3 py-2 max-w-[260px] truncate font-medium text-[#1C1B18]">
                          {order.customerName || 'Missing Customer Name'}
                        </td>
                        <td className="border-r border-[#D6D1C4] px-3 py-2 whitespace-nowrap">
                          <span className="font-semibold text-[#1C1B18]">
                            {order.city || '—'}
                          </span>{' '}
                          <span className="text-[#5C584F]">
                            ({order.district || 'Unmapped'})
                          </span>
                        </td>
                        <td className="border-r border-[#D6D1C4] px-3 py-2 whitespace-nowrap text-[#3F3C35]">
                          {order.engineerName || '—'}
                        </td>
                        <td className="border-r border-[#D6D1C4] px-3 py-2 font-mono whitespace-nowrap text-[#3F3C35]">
                          {order.consignmentNo || '—'}
                        </td>
                        <td className="border-r border-[#D6D1C4] px-3 py-2 whitespace-nowrap">
                          {(() => {
                            const flags = [];
                            if (order.needsReview || order.parserMeta?.usedFallback) {
                              flags.push({
                                key: 'review',
                                label: 'Check carefully',
                                icon: false,
                                className:
                                  'rounded-sm border border-[#B45309] bg-[#FEF8E6] px-1.5 py-0.5 text-[11px] font-semibold text-[#78350F]',
                              });
                            }
                            if (issues.unmappedCity) {
                              flags.push({
                                key: 'city',
                                label: 'City Needed',
                                icon: true,
                                className:
                                  'inline-flex items-center gap-1 rounded-sm border border-[#B45309] bg-[#FEF8E6] px-1.5 py-0.5 text-[11px] font-semibold text-[#78350F]',
                              });
                            }
                            if (issues.unmappedRows > 0) {
                              flags.push({
                                key: 'unmapped',
                                label: `${issues.unmappedRows} Unmapped`,
                                icon: true,
                                className:
                                  'inline-flex items-center gap-1 rounded-sm border border-[#B45309] bg-[#FEF8E6] px-1.5 py-0.5 text-[11px] font-semibold text-[#78350F]',
                              });
                            }
                            if (issues.duplicateCount > 0) {
                              flags.push({
                                key: 'dup',
                                label: 'Dup Serial',
                                icon: true,
                                className:
                                  'inline-flex items-center gap-1 rounded-sm border border-[#B91C1C] bg-[#FDF2F2] px-1.5 py-0.5 text-[11px] font-semibold text-[#7F1D1D]',
                              });
                            }
                            if (issues.missingSerials > 0 && order.status === 'DRAFT') {
                              flags.push({
                                key: 'serials',
                                label: `${issues.missingSerials} Serial Pending`,
                                icon: false,
                                className:
                                  'rounded-sm border border-[#D6D1C4] bg-[#EFECE4] px-1.5 py-0.5 text-[11px] text-[#3F3C35]',
                              });
                            }

                            const visibleFlags = flags.slice(0, 2);
                            const overflowFlags = flags.slice(2);
                            const overflowText = overflowFlags
                              .map((f) => f.label)
                              .join(', ');

                            return (
                              <div className="flex items-center gap-1 whitespace-nowrap">
                                {visibleFlags.map((flag) => (
                                  <span key={flag.key} className={flag.className}>
                                    {flag.icon && (
                                      <AlertTriangle
                                        aria-hidden="true"
                                        className="size-3"
                                      />
                                    )}
                                    {flag.label}
                                  </span>
                                ))}
                                {overflowFlags.length > 0 && (
                                  <span className="group relative inline-flex">
                                    <button
                                      type="button"
                                      title={overflowText}
                                      aria-label={`${overflowFlags.length} more flags: ${overflowText}`}
                                      className="rounded-sm border border-[#B8B1A2] bg-[#F6F4EE] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#3F3C35] hover:bg-[#EFECE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                                    >
                                      +{overflowFlags.length} more
                                    </button>
                                    <span
                                      role="tooltip"
                                      className="pointer-events-none invisible absolute bottom-full left-0 z-20 mb-1 whitespace-nowrap rounded-sm border border-[#1C1B18] bg-[#FFFDF9] px-2 py-1 text-[11px] font-medium text-[#1C1B18] group-hover:visible group-focus-within:visible"
                                    >
                                      {overflowText}
                                    </span>
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {order.status !== 'PASTED' && (
                              <button
                                type="button"
                                onClick={() => handleDelete(order)}
                                aria-label={`Delete order ${order.raNo || 'Draft'}`}
                                className="rounded-sm border border-transparent p-1 text-[#5C584F] hover:border-[#B91C1C] hover:bg-[#FDF2F2] hover:text-[#B91C1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                              >
                                <Trash2 aria-hidden="true" className="size-3.5" />
                              </button>
                            )}
                            <Link
                              to={`/orders/${order._id}`}
                              className="inline-flex items-center gap-1 rounded-sm border border-[#B8B1A2] bg-white px-2.5 py-1 text-[11px] font-bold text-[#1C1B18] hover:bg-[#EFECE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                            >
                              Open
                              <ArrowRight aria-hidden="true" className="size-3" />
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Ruled Rows */}
            <div className="divide-y divide-[#D6D1C4] md:hidden">
              {filteredOrders.map((order) => {
                const issues = analyzeOrderIssues(order);
                const isHighlightedNew =
                  order.status === 'READY' &&
                  (order.rows || []).some((r) => !r.pastedToExcel);
                return (
                  <div
                    key={order._id}
                    className={`p-3.5 space-y-2 ${
                      isHighlightedNew ? 'bg-[#FEF3C7]' : 'bg-[#FFFDF9]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/orders/${order._id}`}
                          className="font-mono text-sm font-bold tabular-nums text-[#1D4D3E] underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        >
                          {order.raNo ? `RA ${order.raNo}` : 'RA MISSING'}
                        </Link>
                        <StatusBadge status={order.status} />
                        <span className="rounded-sm border border-[#D6D1C4] bg-[#EFECE4] px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-[#1C1B18]">
                          COUN: {order.rows?.length || 0}
                        </span>
                      </div>
                      {order.status !== 'PASTED' && (
                        <button
                          type="button"
                          onClick={() => handleDelete(order)}
                          aria-label={`Delete order ${order.raNo || 'Draft'}`}
                          className="rounded-sm p-1.5 text-[#5C584F] hover:bg-[#FDF2F2] hover:text-[#B91C1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4D3E]"
                        >
                          <Trash2 aria-hidden="true" className="size-4" />
                        </button>
                      )}
                    </div>
                    <p className="truncate text-sm font-semibold text-[#1C1B18]">
                      {order.customerName || 'Missing Customer Name'}
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#4B473F]">
                      <span>
                        City: <strong className="text-[#1C1B18]">{order.city || '—'}</strong> (
                        {order.district || 'Unmapped'})
                      </span>
                      <span>
                        Eng: <strong className="text-[#1C1B18]">{order.engineerName || '—'}</strong>
                      </span>
                      {issues.missingSerials > 0 && (
                        <span className="font-semibold text-[#78350F] tabular-nums">
                          {issues.missingSerials} serial(s) pending
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      <ItemCodeModal
        isOpen={itemModalOpen}
        onClose={() => setItemModalOpen(false)}
        onItemSaved={(saved) => {
          setToast({
            type: 'success',
            message: `Saved "${saved.canonicalDescription}" (${saved.itemCode}) in ItemMaster.`,
          });
        }}
      />
    </div>
  );
}
