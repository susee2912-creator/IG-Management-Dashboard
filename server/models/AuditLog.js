import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema(
  {
    environment: {
      type: String,
      enum: ['test', 'production'],
      required: true,
      index: true,
    },
    action: {
      type: String,
      required: true,
      index: true,
    },
    departmentId: {
      type: String,
      default: null,
      index: true,
    },
    targetType: {
      type: String,
      default: null,
    },
    targetId: {
      type: String,
      default: null,
    },
    summary: {
      type: String,
      required: true,
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    performedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    performedByName: {
      type: String,
      required: true,
    },
    performedByEmail: {
      type: String,
      default: '',
    },
    performedByRole: {
      type: String,
      default: '',
    },
  },
  { timestamps: true },
);

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
