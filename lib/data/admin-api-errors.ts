/** User-facing messages for admin-only JSON API routes (activity log, assignment KPI). */
export function formatAdminApiError(status: number, serverMessage?: string): string {
  if (status === 401) {
    return "Session expired — sign out and sign in again."
  }
  if (status === 403) {
    return "Admin or manager role required."
  }
  const trimmed = (serverMessage ?? "").trim()
  if (trimmed) return trimmed
  return "Could not load data. Please try again."
}
