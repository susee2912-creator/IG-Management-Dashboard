import mongoose from 'mongoose';

const csvMappingSchema = new mongoose.Schema(
  {
    dateColumn: { type: String, default: '' },
    primaryKeyColumn: { type: String, default: '' },
    categoryColumn: { type: String, default: '' },
    statusColumn: { type: String, default: '' },
    locationColumn: { type: String, default: '' },
    quantityColumn: { type: String, default: '' },
    amountColumn: { type: String, default: '' },
    secondaryMetricColumn: { type: String, default: '' },
    secondaryMetricLabel: { type: String, default: 'Secondary Metric' },
    duplicateKeyColumns: { type: [String], default: [] },
  },
  { _id: false },
);

const departmentSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    shortName: {
      type: String,
      required: true,
      trim: true,
    },
    code: {
      type: String,
      required: true,
      trim: true,
    },
    route: {
      type: String,
      required: true,
      trim: true,
    },
    icon: {
      type: String,
      default: 'Building2',
    },
    csvFormatName: {
      type: String,
      default: 'Department CSV',
    },
    description: {
      type: String,
      default: '',
    },
    enabled: {
      type: Boolean,
      default: true,
    },
    csvMapping: {
      type: csvMappingSchema,
      default: () => ({}),
    },
  },
  { timestamps: true },
);

export const Department = mongoose.model('Department', departmentSchema);
