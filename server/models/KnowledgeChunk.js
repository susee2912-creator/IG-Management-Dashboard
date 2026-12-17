import mongoose from 'mongoose';

const knowledgeChunkSchema = new mongoose.Schema(
  {
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'KnowledgeDocument',
      required: true,
      index: true,
    },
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
    documentTitle: {
      type: String,
      required: true,
    },
    fileType: {
      type: String,
      required: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
    },
    pageNumber: {
      type: Number,
      default: null,
    },
    sectionLabel: {
      type: String,
      default: '',
    },
    text: {
      type: String,
      required: true,
    },
    keywords: {
      type: [String],
      default: [],
      index: true,
    },
    embedding: {
      type: [Number],
      default: undefined,
    },
    tokenEstimate: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true },
);

knowledgeChunkSchema.index({ environment: 1, departmentId: 1, documentId: 1 });
knowledgeChunkSchema.index({ text: 'text', sectionLabel: 'text', documentTitle: 'text' });

export const KnowledgeChunk = mongoose.model(
  'KnowledgeChunk',
  knowledgeChunkSchema,
);
