import fs from 'node:fs/promises';
import express from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { APP_ENV } from '../config/env.js';
import {
  authenticate,
  authorizeDepartmentAccess,
  authorizeRoles,
  userHasDepartmentAccess,
} from '../middleware/auth.js';
import { CsvUpload } from '../models/CsvUpload.js';
import { Department } from '../models/Department.js';
import { DepartmentRecord } from '../models/DepartmentRecord.js';
import { recordAudit } from '../services/auditService.js';
import {
  buildCanonicalFields,
  computeRowHash,
  isAllowedSpreadsheetFile,
  parseSpreadsheetBuffer,
  preserveUploadedCsvFile,
  suggestMapping,
  validateCsvMappingAgainstHeaders,
} from '../services/csvService.js';

const router = express.Router();

// Exclusive to Inventory and Imports: new CSV uploads completely replace existing department records.
const REPLACE_ON_UPLOAD_DEPARTMENTS = new Set(['inventory', 'import-procurement']);

function supportsMongoTransactions() {
  const topologyType =
    mongoose.connection?.client?.topology?.description?.type || '';
  return (
    topologyType === 'ReplicaSetWithPrimary' ||
    topologyType === 'ReplicaSetNoPrimary' ||
    topologyType === 'Sharded'
  );
}

function isTransactionUnsupportedError(txErr) {
  return (
    txErr?.code === 20 ||
    txErr?.codeName === 'IllegalOperation' ||
    /Transaction numbers are only allowed|does not support retryable writes|replica set/i.test(
      txErr?.message || '',
    )
  );
}

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15 MB max
  },
  fileFilter(_req, file, cb) {
    if (!isAllowedSpreadsheetFile(file.originalname, file.mimetype)) {
      cb(new Error('Only .csv, .xlsx, and .xls files are allowed.'));
      return;
    }
    cb(null, true);
  },
});

function parseMappingFromBody(rawMapping) {
  if (!rawMapping) return null;
  if (typeof rawMapping === 'object') return rawMapping;
  try {
    return JSON.parse(String(rawMapping));
  } catch {
    return null;
  }
}

router.use(authenticate);

router.post(
  '/preview',
  authorizeRoles('super_admin', 'department_staff'),
  uploadMiddleware.single('file'),
  authorizeDepartmentAccess('write'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'Please select a CSV or Excel file (.csv, .xlsx, .xls) to preview.' });
      }

      const { departmentId } = req.body;
      const dept = await Department.findOne({ id: departmentId });
      if (!dept) {
        return res.status(404).json({ error: 'Selected department was not found.' });
      }

      const { headers, rows } = parseSpreadsheetBuffer(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
      );
      const savedMapping = dept.csvMapping?.toObject ? dept.csvMapping.toObject() : {};
      const customMapping = parseMappingFromBody(req.body.mapping);
      const effectiveMapping = customMapping
        ? { ...suggestMapping(headers, savedMapping), ...customMapping }
        : suggestMapping(headers, savedMapping);

      const latestUpload = await CsvUpload.findOne({
        departmentId,
        environment: APP_ENV,
      })
        .sort({ createdAt: -1 })
        .select('headers');
      const schemaValidation = validateCsvMappingAgainstHeaders({
        headers,
        mapping: effectiveMapping,
        savedMapping,
        previousHeaders: latestUpload?.headers || [],
      });

      if (customMapping && schemaValidation.invalidMappedColumns.length > 0) {
        const invalidList = schemaValidation.invalidMappedColumns
          .map((c) => `${c.field} ("${c.column}")`)
          .join(', ');
        return res.status(400).json({
          error: `Column mapping references unknown CSV column(s): ${invalidList}.`,
          schemaValidation,
        });
      }

      const dupKeyCols = effectiveMapping.duplicateKeyColumns || [];
      const rowHashes = rows.map((r) => computeRowHash(r.raw, dupKeyCols));
      const replaceExistingOnConfirm = REPLACE_ON_UPLOAD_DEPARTMENTS.has(departmentId);

      const [existingRecords, existingDepartmentCount] = replaceExistingOnConfirm
        ? [[], await DepartmentRecord.countDocuments({ departmentId, environment: APP_ENV })]
        : [
            await DepartmentRecord.find({
              departmentId,
              environment: APP_ENV,
              rowHash: { $in: rowHashes },
            }).select('rowHash'),
            0,
          ];

      const existingHashSet = new Set(existingRecords.map((r) => r.rowHash));
      const seenInFile = new Set();

      let newRowsCount = 0;
      let inFileDuplicatesCount = 0;
      let inDbDuplicatesCount = 0;
      let warningCount = 0;

      const evaluatedRows = rows.map((r, idx) => {
        const rowHash = rowHashes[idx];
        const isDuplicateInDb = existingHashSet.has(rowHash);
        const isDuplicateInFile = seenInFile.has(rowHash);
        seenInFile.add(rowHash);

        if (isDuplicateInDb) inDbDuplicatesCount += 1;
        else if (isDuplicateInFile) inFileDuplicatesCount += 1;
        else newRowsCount += 1;

        const { recordDate, canonical, warnings } = buildCanonicalFields(
          r.raw,
          effectiveMapping,
        );
        if (warnings.length > 0) warningCount += 1;

        return {
          rowNumber: r.rowNumber,
          raw: r.raw,
          canonical,
          recordDate,
          rowHash,
          isDuplicateInDb,
          isDuplicateInFile,
          warnings,
        };
      });

      return res.json({
        department: {
          id: dept.id,
          name: dept.name,
          csvFormatName: dept.csvFormatName,
        },
        file: {
          originalFilename: req.file.originalname,
          sizeBytes: req.file.size,
        },
        headers,
        mapping: effectiveMapping,
        schemaValidation,
        replaceExistingOnConfirm,
        existingRecordCount: existingDepartmentCount,
        summary: {
          totalRows: rows.length,
          newRowsCount,
          inFileDuplicatesCount,
          inDbDuplicatesCount,
          totalDuplicatesCount: inFileDuplicatesCount + inDbDuplicatesCount,
          warningCount,
        },
        previewRows: evaluatedRows.slice(0, 100),
      });
    } catch (err) {
      return res.status(400).json({ error: err.message || 'File validation failed.' });
    }
  },
);

router.post(
  '/confirm',
  authorizeRoles('super_admin', 'department_staff'),
  uploadMiddleware.single('file'),
  authorizeDepartmentAccess('write'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'A CSV or Excel file (.csv, .xlsx, .xls) is required to confirm import.' });
      }

      const { departmentId, duplicateMode = 'skip', saveMapping = 'false' } = req.body;
      const dept = await Department.findOne({ id: departmentId });
      if (!dept) {
        return res.status(404).json({ error: 'Selected department was not found.' });
      }

      const { headers, rows } = parseSpreadsheetBuffer(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
      );
      const savedMapping = dept.csvMapping?.toObject ? dept.csvMapping.toObject() : {};
      const customMapping = parseMappingFromBody(req.body.mapping);
      const effectiveMapping = customMapping
        ? { ...suggestMapping(headers, savedMapping), ...customMapping }
        : suggestMapping(headers, savedMapping);

      const latestUpload = await CsvUpload.findOne({
        departmentId,
        environment: APP_ENV,
      })
        .sort({ createdAt: -1 })
        .select('headers');
      const schemaValidation = validateCsvMappingAgainstHeaders({
        headers,
        mapping: effectiveMapping,
        savedMapping,
        previousHeaders: latestUpload?.headers || [],
      });

      if (schemaValidation.invalidMappedColumns.length > 0) {
        const invalidList = schemaValidation.invalidMappedColumns
          .map((c) => `${c.field} ("${c.column}")`)
          .join(', ');
        return res.status(400).json({
          error: `Column mapping references unknown CSV column(s): ${invalidList}. Please validate and update column mapping before importing.`,
          schemaValidation,
        });
      }

      if (!schemaValidation.hasMappedFields) {
        return res.status(400).json({
          error:
            'No recognized CSV columns were mapped. Please validate the CSV and map at least one column before confirming import.',
          schemaValidation,
        });
      }

      if (
        !customMapping &&
        (!schemaValidation.matchesPreviousSchema ||
          schemaValidation.missingSavedColumns.length > 0)
      ) {
        return res.status(400).json({
          error:
            'Uploaded CSV schema differs from the department configuration or previous upload. Please run validation/preview and confirm the column mapping explicitly.',
          schemaValidation,
        });
      }

      const dupKeyCols = effectiveMapping.duplicateKeyColumns || [];
      const rowHashes = rows.map((r) => computeRowHash(r.raw, dupKeyCols));
      const replaceExistingOnConfirm = REPLACE_ON_UPLOAD_DEPARTMENTS.has(departmentId);

      const existingRecords = replaceExistingOnConfirm
        ? []
        : await DepartmentRecord.find({
            departmentId,
            environment: APP_ENV,
            rowHash: { $in: rowHashes },
          }).select('rowHash');

      const existingHashSet = new Set(existingRecords.map((r) => r.rowHash));
      const seenInFile = new Set();

      const rowsToInsert = [];
      let skippedDuplicates = 0;
      let warningRows = 0;

      for (let idx = 0; idx < rows.length; idx += 1) {
        const r = rows[idx];
        const rowHash = rowHashes[idx];

        if (existingHashSet.has(rowHash) || seenInFile.has(rowHash)) {
          skippedDuplicates += 1;
          continue;
        }
        seenInFile.add(rowHash);

        const { recordDate, canonical, warnings } = buildCanonicalFields(
          r.raw,
          effectiveMapping,
        );
        if (warnings.length > 0) warningRows += 1;

        rowsToInsert.push({
          departmentId,
          environment: APP_ENV,
          recordDate,
          canonical,
          data: r.raw,
          rowHash,
          sourceType: 'csv',
          createdBy: req.user._id,
          createdByName: req.user.name,
        });
      }

      if (duplicateMode === 'abort' && skippedDuplicates > 0) {
        return res.status(409).json({
          error: `Import aborted: ${skippedDuplicates} duplicate row(s) detected. Existing records were not modified.`,
          skippedDuplicates,
        });
      }

      if (replaceExistingOnConfirm && rowsToInsert.length === 0) {
        return res.status(400).json({
          error:
            'No valid rows found in the uploaded file. Existing records were not modified.',
        });
      }

      // Preserve the original uploaded CSV file unmodified
      const preserved = await preserveUploadedCsvFile(
        departmentId,
        req.file.originalname,
        req.file.buffer,
      );

      let uploadDoc;
      let insertedCount = 0;
      let replacedPreviousRecordsCount = 0;

      if (replaceExistingOnConfirm) {
        const uploadPayload = {
          departmentId,
          environment: APP_ENV,
          originalFilename: req.file.originalname,
          storedFilename: preserved.storedFilename,
          storedPath: preserved.storedPath,
          fileHash: preserved.fileHash,
          sizeBytes: req.file.size,
          mimeType: req.file.mimetype || 'text/csv',
          headers,
          mappingUsed: effectiveMapping,
          totalRows: rows.length,
          insertedRows: rowsToInsert.length,
          skippedDuplicates,
          invalidRows: warningRows,
          status:
            rowsToInsert.length === 0 && skippedDuplicates > 0
              ? 'partial'
              : 'completed',
          uploadedBy: req.user._id,
          uploadedByName: req.user.name,
          uploadedByEmail: req.user.email,
        };

        let usedTransaction = false;
        if (supportsMongoTransactions()) {
          const session = await mongoose.startSession();
          try {
            await session.withTransaction(async () => {
              const [createdUpload] = await CsvUpload.create([uploadPayload], {
                session,
              });
              const delRes = await DepartmentRecord.deleteMany(
                { departmentId, environment: APP_ENV },
                { session },
              );
              replacedPreviousRecordsCount = delRes.deletedCount || 0;
              const docsWithUpload = rowsToInsert.map((doc) => ({
                ...doc,
                uploadId: createdUpload._id,
              }));
              const inserted = await DepartmentRecord.insertMany(docsWithUpload, {
                ordered: true,
                session,
              });
              insertedCount = inserted.length;
              createdUpload.insertedRows = insertedCount;
              await createdUpload.save({ session });
              uploadDoc = createdUpload;
            });
            usedTransaction = true;
          } catch (txErr) {
            if (!isTransactionUnsupportedError(txErr)) {
              await fs.rm(preserved.storedPath, { force: true }).catch(() => {});
              throw txErr;
            }
          } finally {
            await session.endSession();
          }
        }

        if (!usedTransaction) {
          const previousRecords = await DepartmentRecord.find({
            departmentId,
            environment: APP_ENV,
          }).lean();
          uploadDoc = await CsvUpload.create(uploadPayload);
          try {
            const delRes = await DepartmentRecord.deleteMany({
              departmentId,
              environment: APP_ENV,
            });
            replacedPreviousRecordsCount = delRes.deletedCount || 0;
            const docsWithUpload = rowsToInsert.map((doc) => ({
              ...doc,
              uploadId: uploadDoc._id,
            }));
            const inserted = await DepartmentRecord.insertMany(docsWithUpload, {
              ordered: true,
            });
            insertedCount = inserted.length;
            uploadDoc.insertedRows = insertedCount;
            await uploadDoc.save();
          } catch (replaceErr) {
            // Roll back partial replacement cleanly so the previous dataset is fully retained.
            await DepartmentRecord.deleteMany({
              departmentId,
              environment: APP_ENV,
              uploadId: uploadDoc._id,
            }).catch(() => {});
            if (previousRecords.length > 0) {
              await DepartmentRecord.insertMany(previousRecords, {
                ordered: false,
              }).catch(() => {});
            }
            await CsvUpload.deleteOne({ _id: uploadDoc._id }).catch(() => {});
            await fs.rm(preserved.storedPath, { force: true }).catch(() => {});
            throw replaceErr;
          }
        }

        if (String(saveMapping) === 'true') {
          dept.csvMapping = effectiveMapping;
          await dept.save();
        }

        await recordAudit({
          action: 'UPLOAD_CSV',
          departmentId,
          targetType: 'CsvUpload',
          targetId: uploadDoc._id,
          summary: `Replaced ${replacedPreviousRecordsCount} existing record(s) with ${insertedCount} record(s) from "${req.file.originalname}" in ${dept.name}`,
          details: {
            uploadId: uploadDoc._id,
            originalFilename: req.file.originalname,
            replaceMode: true,
            replacedPreviousRecordsCount,
            totalRows: rows.length,
            insertedRows: insertedCount,
            skippedDuplicates,
          },
          user: req.user,
        });

        return res.status(201).json({
          message: `Successfully replaced ${replacedPreviousRecordsCount} existing record(s) with ${insertedCount} record(s) in ${dept.name}.`,
          replaceMode: true,
          replacedPreviousRecordsCount,
          upload: uploadDoc,
        });
      }

      uploadDoc = await CsvUpload.create({
        departmentId,
        environment: APP_ENV,
        originalFilename: req.file.originalname,
        storedFilename: preserved.storedFilename,
        storedPath: preserved.storedPath,
        fileHash: preserved.fileHash,
        sizeBytes: req.file.size,
        mimeType: req.file.mimetype || 'text/csv',
        headers,
        mappingUsed: effectiveMapping,
        totalRows: rows.length,
        insertedRows: 0,
        skippedDuplicates,
        invalidRows: warningRows,
        status: 'completed',
        uploadedBy: req.user._id,
        uploadedByName: req.user.name,
        uploadedByEmail: req.user.email,
      });

      if (rowsToInsert.length > 0) {
        const docsWithUpload = rowsToInsert.map((doc) => ({
          ...doc,
          uploadId: uploadDoc._id,
        }));
        const inserted = await DepartmentRecord.insertMany(docsWithUpload, {
          ordered: true,
        });
        insertedCount = inserted.length;
      }

      uploadDoc.insertedRows = insertedCount;
      uploadDoc.status =
        insertedCount === 0 && skippedDuplicates > 0 ? 'partial' : 'completed';
      await uploadDoc.save();

      if (String(saveMapping) === 'true') {
        dept.csvMapping = effectiveMapping;
        await dept.save();
      }

      await recordAudit({
        action: 'UPLOAD_CSV',
        departmentId,
        targetType: 'CsvUpload',
        targetId: uploadDoc._id,
        summary: `Uploaded "${req.file.originalname}" to ${dept.name}: ${insertedCount} inserted, ${skippedDuplicates} duplicates skipped`,
        details: {
          uploadId: uploadDoc._id,
          originalFilename: req.file.originalname,
          totalRows: rows.length,
          insertedRows: insertedCount,
          skippedDuplicates,
        },
        user: req.user,
      });

      return res.status(201).json({
        message: `Successfully imported ${insertedCount} record(s) into ${dept.name}.`,
        upload: uploadDoc,
      });
    } catch (err) {
      return next(err);
    }
  },
);

router.get('/history', async (req, res, next) => {
  try {
    const { departmentId, limit = 50 } = req.query;
    const query = { environment: APP_ENV };

    if (departmentId && departmentId !== 'all') {
      if (!userHasDepartmentAccess(req.user, departmentId, 'read')) {
        return res.status(403).json({ error: 'Access denied for this department.' });
      }
      query.departmentId = departmentId;
    } else if (req.user.role !== 'super_admin') {
      const assigned = req.user.assignedDepartments || [];
      if (!assigned.includes('*')) {
        query.departmentId = { $in: assigned };
      }
    }

    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const uploads = await CsvUpload.find(query)
      .sort({ createdAt: -1 })
      .limit(safeLimit);

    return res.json({ uploads });
  } catch (err) {
    return next(err);
  }
});

router.get('/:uploadId/download', async (req, res, next) => {
  try {
    const uploadDoc = await CsvUpload.findOne({
      _id: req.params.uploadId,
      environment: APP_ENV,
    });
    if (!uploadDoc) {
      return res.status(404).json({ error: 'Upload record not found.' });
    }

    if (!userHasDepartmentAccess(req.user, uploadDoc.departmentId, 'read')) {
      return res.status(403).json({ error: 'Access denied for this department file.' });
    }

    try {
      await fs.access(uploadDoc.storedPath);
    } catch {
      return res.status(404).json({ error: 'Original preserved CSV file is missing on disk.' });
    }

    return res.download(uploadDoc.storedPath, uploadDoc.originalFilename);
  } catch (err) {
    return next(err);
  }
});

async function executeUploadBatchDeletion(uploadDoc, session = null) {
  const sessionOpt = session ? { session } : {};
  const deleteRecordsRes = await DepartmentRecord.deleteMany(
    {
      environment: APP_ENV,
      departmentId: uploadDoc.departmentId,
      uploadId: uploadDoc._id,
    },
    sessionOpt,
  );

  const remainingForUpload = await DepartmentRecord.countDocuments(
    {
      environment: APP_ENV,
      uploadId: uploadDoc._id,
    },
    sessionOpt,
  );

  if (remainingForUpload > 0) {
    const err = new Error(
      `Deletion aborted safely: ${remainingForUpload} record(s) linked to this batch could not be removed.`,
    );
    err.status = 409;
    throw err;
  }

  await CsvUpload.deleteOne(
    {
      _id: uploadDoc._id,
      environment: APP_ENV,
    },
    sessionOpt,
  );

  return deleteRecordsRes.deletedCount || 0;
}

router.delete(
  '/:uploadId',
  authorizeRoles('super_admin'),
  async (req, res, next) => {
    try {
      const { uploadId } = req.params;
      if (!mongoose.isValidObjectId(uploadId)) {
        return res.status(400).json({
          error:
            'Unable to identify upload batch: invalid upload ID format.',
        });
      }

      const uploadDoc = await CsvUpload.findOne({
        _id: uploadId,
        environment: APP_ENV,
      });
      if (!uploadDoc) {
        return res.status(404).json({
          error: 'Upload batch could not be found in the active environment.',
        });
      }

      if (!uploadDoc.departmentId) {
        return res.status(409).json({
          error:
            'Upload batch cannot be deleted safely because its target department is missing.',
        });
      }

      const crossDeptCount = await DepartmentRecord.countDocuments({
        environment: APP_ENV,
        uploadId: uploadDoc._id,
        departmentId: { $ne: uploadDoc.departmentId },
      });
      if (crossDeptCount > 0) {
        return res.status(409).json({
          error: `Upload batch cannot be deleted safely because ${crossDeptCount} record(s) reference a different department.`,
        });
      }

      let deletedRecordsCount = 0;
      let usedTransaction = false;
      const topologyType =
        mongoose.connection?.client?.topology?.description?.type || '';
      const supportsTransactions =
        topologyType === 'ReplicaSetWithPrimary' ||
        topologyType === 'ReplicaSetNoPrimary' ||
        topologyType === 'Sharded';

      if (supportsTransactions) {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            deletedRecordsCount = await executeUploadBatchDeletion(
              uploadDoc,
              session,
            );
          });
          usedTransaction = true;
        } catch (txErr) {
          const isTxUnsupported =
            txErr?.code === 20 ||
            txErr?.codeName === 'IllegalOperation' ||
            /Transaction numbers are only allowed|does not support retryable writes|replica set/i.test(
              txErr?.message || '',
            );
          if (!isTxUnsupported) {
            throw txErr;
          }
        } finally {
          await session.endSession();
        }
      }

      if (!usedTransaction) {
        deletedRecordsCount = await executeUploadBatchDeletion(uploadDoc);
      }

      if (uploadDoc.storedPath) {
        await fs.rm(uploadDoc.storedPath, { force: true }).catch(() => {});
      }

      const dept = await Department.findOne({ id: uploadDoc.departmentId }).select(
        'name',
      );
      const deletedAt = new Date().toISOString();

      await recordAudit({
        action: 'DELETE_UPLOAD',
        departmentId: uploadDoc.departmentId,
        targetType: 'CsvUpload',
        targetId: uploadDoc._id,
        summary: `Deleted upload batch "${uploadDoc.originalFilename}" from ${dept?.name || uploadDoc.departmentId}: ${deletedRecordsCount} record(s) removed`,
        details: {
          uploadId: String(uploadDoc._id),
          originalFilename: uploadDoc.originalFilename,
          departmentId: uploadDoc.departmentId,
          departmentName: dept?.name || uploadDoc.departmentId,
          deletedRecordsCount,
          deletedAt,
        },
        user: req.user,
      });

      return res.json({
        message: `Deleted "${uploadDoc.originalFilename}" and ${deletedRecordsCount} associated record(s) from ${dept?.name || uploadDoc.departmentId}.`,
        deletedUploadId: String(uploadDoc._id),
        departmentId: uploadDoc.departmentId,
        originalFilename: uploadDoc.originalFilename,
        deletedRecordsCount,
      });
    } catch (err) {
      return next(err);
    }
  },
);

export default router;
