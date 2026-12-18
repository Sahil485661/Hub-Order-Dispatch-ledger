import mongoose from 'mongoose';

const cityMasterSchema = new mongoose.Schema(
  {
    city: {
      type: String,
      required: true,
      trim: true,
      unique: true,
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
    district: {
      type: String,
      required: true,
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

cityMasterSchema.index({ aliases: 1 });

export const CityMaster = mongoose.model('CityMaster', cityMasterSchema);
