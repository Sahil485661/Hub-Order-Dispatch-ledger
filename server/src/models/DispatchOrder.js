import mongoose from 'mongoose';
import { getISTDate } from '../utils/dateUtils.js';

const orderRowSchema = new mongoose.Schema(
  {
    itemCode: {
      type: String,
      default: '',
      trim: true,
    },
    itemDescription: {
      type: String,
      default: '',
      trim: true,
    },
    rawItemText: {
      type: String,
      default: '',
      trim: true,
    },
    serialNo: {
      type: String,
      default: '',
      trim: true,
    },
    qty: {
      type: Number,
      default: 1,
      min: 1,
    },
    count: {
      type: Number,
      default: 0,
      min: 0,
    },
    needsMapping: {
      type: Boolean,
      default: false,
    },
    isNonSerialized: {
      type: Boolean,
      default: false,
    },
    pastedToExcel: {
      type: Boolean,
      default: false,
      index: true,
    },
    pastedAt: {
      type: Date,
      default: null,
    },
    pasteBatchId: {
      type: String,
      default: '',
      trim: true,
      index: true,
    },
    remarks: {
      type: String,
      default: 'LOC Ready ',
    },
  },
  { _id: true }
);

const dispatchOrderSchema = new mongoose.Schema(
  {
    raNo: {
      type: String,
      default: '',
      trim: true,
      index: true,
    },
    raNoSend: {
      type: String,
      default: '',
      trim: true,
    },
    customerName: {
      type: String,
      default: '',
      trim: true,
    },
    engineerName: {
      type: String,
      default: '',
      trim: true,
    },
    city: {
      type: String,
      default: '',
      trim: true,
    },
    district: {
      type: String,
      default: '',
      trim: true,
    },
    needsCityMapping: {
      type: Boolean,
      default: false,
    },
    coordinator: {
      type: String,
      default: 'Yuvrajsinh.Vala',
      trim: true,
    },
    partner: {
      type: String,
      default: 'FabHr',
      trim: true,
    },
    remarks: {
      type: String,
      default: 'LOC Ready ',
    },
    consignmentNo: {
      type: String,
      default: '',
      trim: true,
    },
    i360Id: {
      type: String,
      default: '',
      trim: true,
    },
    feSiteVisit: {
      type: String,
      default: '',
      trim: true,
    },
    raFlag: {
      type: String,
      default: '',
      trim: true,
    },
    locReady: {
      type: String,
      default: '',
      trim: true,
    },
    dispatchDate: {
      type: Date,
      default: () => getISTDate(),
    },
    rawMessage: {
      type: String,
      default: '',
    },
    rawMessageHash: {
      type: String,
      default: '',
      index: true,
    },
    needsReview: {
      type: Boolean,
      default: false,
    },
    approved: {
      type: Boolean,
      default: false,
    },
    createdFrom: {
      source: { type: String, default: 'web' },
      chatId: { type: String, default: '' },
      messageId: { type: String, default: '' },
      updateId: { type: Number, default: null },
    },
    parserMeta: {
      provider: { type: String, default: 'rules' },
      model: { type: String, default: '' },
      usedFallback: { type: Boolean, default: false },
      warnings: { type: [String], default: [] },
    },
    status: {
      type: String,
      enum: ['DRAFT', 'READY', 'PASTED'],
      default: 'DRAFT',
      index: true,
    },
    rows: {
      type: [orderRowSchema],
      default: [],
    },
  },
  { timestamps: true }
);

export function deriveOrderStatus(order) {
  if (!order.approved) return 'DRAFT';
  const rows = Array.isArray(order.rows) ? order.rows : [];
  if (rows.length > 0 && rows.every((r) => Boolean(r.pastedToExcel))) {
    return 'PASTED';
  }
  return 'READY';
}

dispatchOrderSchema.pre('validate', function syncDerivedFields(next) {
  if (this.raNo) {
    this.raNoSend = this.raNo;
  }

  if (Array.isArray(this.rows)) {
    const totalUnits = this.rows.length;
    for (const row of this.rows) {
      row.qty = 1;
      row.count = totalUnits;
    }
  }

  if (this.status === 'READY' || this.status === 'PASTED') {
    this.approved = true;
  }
  this.status = deriveOrderStatus(this);
  next();
});

export const DispatchOrder = mongoose.model('DispatchOrder', dispatchOrderSchema);
