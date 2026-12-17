import mongoose from 'mongoose';

const csvUploadSchema = new mongoose.Schema(
  {
    departmentId: {
      type: String,
      required: true,
      index: true,
    },
    environment: {
      type: String,
      enum: ['test', 'production'],
      required: true,
      index: true,
    },
    originalFilename: {
      type: String,
      required: true,
    },
    storedFilename: {
      type: String,
      required: true,
    },
    storedPath: {
      type: String,
      required: true,
    },
    fileHash: {
      type: String,
      required: true,
      index: true,
    },
    sizeBytes: {
      type: Number,
      required: true,
    },
    mimeType: {
      type: String,
      default: 'text/csv',
    },
    headers: {
      type: [String],
      default: [],
    },
    mappingUsed: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    totalRows: {
      type: Number,
      default: 0,
    },
    insertedRows: {
      type: Number,
      default: 0,
    },
    skippedDuplicates: {
      type: Number,
      default: 0,
    },
    invalidRows: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ['completed', 'partial', 'failed'],
      default: 'completed',
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    uploadedByName: {
      type: String,
      required: true,
    },
    uploadedByEmail: {
      type: String,
      required: true,
    },
  },
  { timestamps: true },
);

export const CsvUpload = mongoose.model('CsvUpload', csvUploadSchema);
