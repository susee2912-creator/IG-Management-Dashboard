import mongoose from 'mongoose';

const canonicalSchema = new mongoose.Schema(
  {
    primaryId: { type: String, default: null },
    category: { type: String, default: null },
    status: { type: String, default: null },
    location: { type: String, default: null },
    quantity: { type: Number, default: null },
    amount: { type: Number, default: null },
    secondaryMetric: { type: Number, default: null },
  },
  { _id: false },
);

const departmentRecordSchema = new mongoose.Schema(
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
    uploadId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CsvUpload',
      default: null,
      index: true,
    },
    recordDate: {
      type: Date,
      default: null,
      index: true,
    },
    canonical: {
      type: canonicalSchema,
      default: () => ({}),
    },
    data: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    rowHash: {
      type: String,
      required: true,
    },
    sourceType: {
      type: String,
      enum: ['csv', 'manual'],
      default: 'csv',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    createdByName: {
      type: String,
      required: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedByName: {
      type: String,
      default: null,
    },
  },
  { timestamps: true },
);

departmentRecordSchema.index(
  { departmentId: 1, environment: 1, rowHash: 1 },
  { unique: true },
);

departmentRecordSchema.index({
  departmentId: 1,
  environment: 1,
  recordDate: -1,
  createdAt: -1,
});

export const DepartmentRecord = mongoose.model(
  'DepartmentRecord',
  departmentRecordSchema,
);
