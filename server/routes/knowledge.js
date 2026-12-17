import express from 'express';
import multer from 'multer';
import { authenticate } from '../middleware/auth.js';
import {
  deleteKnowledgeDocument,
  detectKnowledgeFileType,
  getKnowledgeDocumentDetail,
  getKnowledgeDocumentDownload,
  listKnowledgeDocuments,
  retryKnowledgeDocument,
  searchKnowledgeBase,
  uploadKnowledgeDocument,
} from '../services/ragService.js';

const router = express.Router();

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024, // 20 MB max
  },
  fileFilter(_req, file, cb) {
    const fileType = detectKnowledgeFileType(file.originalname, file.mimetype);
    if (!fileType) {
      cb(
        new Error(
          'Unsupported file format. Only PDF, DOCX, TXT, and CSV files are allowed.',
        ),
      );
      return;
    }
    cb(null, true);
  },
});

function handleDocumentUpload(req, res, next) {
  uploadMiddleware.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res
          .status(400)
          .json({ error: 'Document file exceeds the 20 MB limit.' });
      }
      return res.status(400).json({ error: err.message });
    }
    return res.status(400).json({ error: err.message || 'Invalid file upload.' });
  });
}

router.use(authenticate);

router.get('/', async (req, res, next) => {
  try {
    const documents = await listKnowledgeDocuments({
      user: req.user,
      search: req.query.search,
      fileType: req.query.fileType,
      status: req.query.status,
      departmentId: req.query.departmentId,
      limit: req.query.limit,
    });
    return res.json({ documents });
  } catch (err) {
    return next(err);
  }
});

router.get('/search', async (req, res, next) => {
  try {
    const result = await searchKnowledgeBase({
      query: req.query.q ?? req.query.query,
      user: req.user,
      departmentId: req.query.departmentId,
      documentId: req.query.documentId,
      limit: req.query.limit,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.post('/', handleDocumentUpload, async (req, res, next) => {
  try {
    const doc = await uploadKnowledgeDocument({
      file: req.file,
      departmentId: req.body?.departmentId,
      title: req.body?.title,
      user: req.user,
    });
    const statusCode = doc.status === 'failed' ? 201 : 201;
    return res.status(statusCode).json({
      message:
        doc.status === 'ready'
          ? `Uploaded and indexed "${doc.originalFilename}" (${doc.chunkCount} searchable chunks).`
          : `Uploaded "${doc.originalFilename}", but processing failed: ${doc.errorMessage}`,
      document: doc,
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const detail = await getKnowledgeDocumentDetail({
      documentId: req.params.id,
      user: req.user,
      includeChunks: req.query.includeChunks !== 'false',
    });
    return res.json(detail);
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/download', async (req, res, next) => {
  try {
    const doc = await getKnowledgeDocumentDownload({
      documentId: req.params.id,
      user: req.user,
    });
    return res.download(doc.storedPath, doc.originalFilename);
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/retry', async (req, res, next) => {
  try {
    const doc = await retryKnowledgeDocument({
      documentId: req.params.id,
      user: req.user,
    });
    return res.json({
      message:
        doc.status === 'ready'
          ? `Reprocessed "${doc.originalFilename}" successfully (${doc.chunkCount} chunks).`
          : `Reprocessing failed for "${doc.originalFilename}": ${doc.errorMessage}`,
      document: doc,
    });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await deleteKnowledgeDocument({
      documentId: req.params.id,
      user: req.user,
    });
    return res.json({
      message: `Deleted "${deleted.originalFilename}" and ${deleted.deletedChunksCount} indexed chunk(s).`,
      ...deleted,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
