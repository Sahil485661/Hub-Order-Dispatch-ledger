import mongoose from 'mongoose';

const telegramUpdateSchema = new mongoose.Schema(
  {
    updateId: {
      type: Number,
      required: true,
      unique: true,
      index: true,
    },
    chatId: {
      type: String,
      required: true,
      trim: true,
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DispatchOrder',
      default: null,
    },
  },
  { timestamps: true }
);

export const TelegramUpdate = mongoose.model('TelegramUpdate', telegramUpdateSchema);
