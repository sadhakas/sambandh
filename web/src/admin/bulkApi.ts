import { addBatchReport, addBulkResult, emptyReport, type BulkChange, type BulkRequest, type BulkResult, type ImportReport, type ImportRequest } from '@/bulk';
import { AdminError } from './errors';
import type { Rpc } from './settingsApi';

/** CSV import and bulk changes (§5.3–§5.5): editors and admins of the pools concerned. */
export interface ContactBulkApi {
  /** Sends the batches in order; a batch sent before returns its first report (§5.5). */
  importContacts(request: ImportRequest): Promise<ImportReport>;
  bulkChange(change: BulkChange, request: BulkRequest): Promise<BulkResult>;
}

export function contactBulkApi(rpc: Rpc): ContactBulkApi {
  return {
    async importContacts(req) {
      let report = emptyReport();
      for (const batch of req.batches) {
        const data = await rpc('import_contacts', {
          p_batch_id: batch.id,
          p_pool_id: req.poolId,
          p_rows: batch.rows,
          p_add_existing: req.addExisting,
        });
        const next = addBatchReport(report, batch, data);
        if (!next) throw new AdminError('server');
        report = next;
      }
      return report;
    },
    async bulkChange(change, req) {
      let total: BulkResult = { applied: 0, skipped: 0, kept: 0 };
      for (const part of req.parts) {
        // Replacing tags is the overwrite; adding them never replaces anything.
        const overwrite = change.kind === 'tags' ? change.replace : req.overwrite;
        const base = { p_operation_id: part.id, p_contact_ids: part.contactIds, p_overwrite: overwrite };
        const data =
          change.kind === 'level'
            ? await rpc('bulk_set_level', { ...base, p_level_id: change.levelId })
            : change.kind === 'tags'
              ? await rpc('bulk_set_tags', { ...base, p_tags: change.tags })
              : await rpc('bulk_set_field', { ...base, p_field_id: change.fieldId, p_value: change.value });
        const next = addBulkResult(total, data);
        if (!next) throw new AdminError('server');
        total = next;
      }
      return total;
    },
  };
}
