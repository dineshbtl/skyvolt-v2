/** Pure helpers for installation ID allocation (shared by server + tests). */

const PURE_INST_ID = /^INST-(\d+)$/

export function maxPureInstallationSequence(ids: Iterable<string>): number {
  let max = 0
  for (const id of ids) {
    const m = PURE_INST_ID.exec(id)
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n)) max = Math.max(max, n)
  }
  return max
}

export function formatPureInstallationId(sequence: number): string {
  return `INST-${String(sequence).padStart(3, '0')}`
}

/** Timestamp suffix matches legacy rows like INST-99_20260609-122846. */
export function formatInstallationIdWithTimestampSuffix(sequence: number, now = new Date()): string {
  const y = now.getUTCFullYear()
  const mo = String(now.getUTCMonth() + 1).padStart(2, '0')
  const d = String(now.getUTCDate()).padStart(2, '0')
  const h = String(now.getUTCHours()).padStart(2, '0')
  const mi = String(now.getUTCMinutes()).padStart(2, '0')
  const s = String(now.getUTCSeconds()).padStart(2, '0')
  return `INST-${String(sequence).padStart(2, '0')}_${y}${mo}${d}-${h}${mi}${s}`
}

export function nextPureInstallationIdFromExisting(ids: Iterable<string>): string {
  return formatPureInstallationId(maxPureInstallationSequence(ids) + 1)
}

export function installationIdForInsertAttempt(baseId: string, attempt: number, now = new Date()): string {
  if (attempt <= 0) return baseId
  const m = PURE_INST_ID.exec(baseId)
  const seq = m ? Number(m[1]) : 99
  return formatInstallationIdWithTimestampSuffix(Number.isFinite(seq) ? seq : 99, now)
}

export function supabaseErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object') {
    const row = error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown }
    const parts = [row.message, row.details, row.hint, row.code].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    )
    if (parts.length > 0) return parts.join(' | ')
  }
  return 'Unknown database error'
}
