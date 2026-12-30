/** Who is acting and why; stamped on created rows and audit entries. */
export interface ServiceCtx {
  userId: string | null;
  ip: string | null;
  requestId: string | null;
  /** Set while committing an import, so inserted rows carry `import_batch_id`. */
  importBatchId?: string | null;
}

/** For seeds, bootstrap and maintenance jobs. */
export function systemCtx(userId: string | null = null): ServiceCtx {
  return { userId, ip: null, requestId: null };
}
