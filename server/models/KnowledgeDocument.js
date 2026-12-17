import mongoose from 'mongoose';

export const KNOWLEDGE_FILE_TYPES = ['pdf', 'docx', 'txt', 'csv'];
export const KNOWLEDGE_STATUSES = ['processing', 'ready', 'failed'];

const knowledgeDocumentSchema = new mongoose.Schema(
  {
    environment: {
      type: String,
      enum: ['test', 'production'],
      required: true,
      index: true,
    },
    departmentId: {
      type: String,
      default: 'general',
      trim: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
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
    fileType: {
      type: String,
      enum: KNOWLEDGE_FILE_TYPES,
      required: true,
      index: true,
    },
    mimeType: {
      type: String,
      default: 'application/octet-stream',
    },
    sizeBytes: {
      type: Number,
      required: true,
    },
    status: {
      type: String,
      enum: KNOWLEDGE_STATUSES,
      default: 'processing',
      index: true,
    },
    errorMessage: {
      type: String,
      default: '',
    },
    extractedText: {
      type: String,
      default: '',
    },
    textTruncatedInDoc: {
      type: Boolean,
      default: false,
    },
    pageCount: {
      type: Number,
      default: null,
    },
    sectionCount: {
      type: Number,
      default: 0,
    },
    chunkCount: {
      type: Number,
      default: 0,
    },
    embeddingModel: {
      type: String,
      default: '',
    },
    embeddingsGenerated: {
      type: Boolean,
      default: false,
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
    uploadedByRole: {
      type: String,
      default: '',
    },
    processedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

knowledgeDocumentSchema.index({ environment: 1, departmentId: 1, createdAt: -1 });

export const KnowledgeDocument = mongoose.model(
  'KnowledgeDocument',
  knowledgeDocumentSchema,
);
