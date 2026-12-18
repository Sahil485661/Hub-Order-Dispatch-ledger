import mongoose from 'mongoose';

const itemMasterSchema = new mongoose.Schema(
  {
    canonicalDescription: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },
    itemCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    aliases: {
      type: [String],
      default: [],
      set: (values) =>
        Array.from(
          new Set(
            (values || [])
              .map((v) => String(v).trim().toLowerCase())
              .filter(Boolean)
          )
        ),
    },
    defaultSerial: {
      type: String,
      default: '',
      trim: true,
    },
    category: {
      type: String,
      default: 'Hardware',
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

itemMasterSchema.index({ aliases: 1 });
itemMasterSchema.index({ itemCode: 1 });

export const ItemMaster = mongoose.model('ItemMaster', itemMasterSchema);
