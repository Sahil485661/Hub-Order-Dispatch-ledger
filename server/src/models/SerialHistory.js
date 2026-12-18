import mongoose from 'mongoose';

const serialHistorySchema = new mongoose.Schema(
  {
    raNo: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    serialNo: {
      type: String,
      required: true,
      trim: true,
    },
    serialNoUpper: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      index: true,
    },
    itemCode: {
      type: String,
      default: '',
      trim: true,
      uppercase: true,
    },
    itemDescription: {
      type: String,
      default: '',
      trim: true,
    },
    source: {
      type: String,
      enum: ['app', 'excel-import'],
      default: 'excel-import',
    },
    importedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

serialHistorySchema.index({ raNo: 1, serialNoUpper: 1 }, { unique: true });

export const SerialHistory = mongoose.model('SerialHistory', serialHistorySchema);
