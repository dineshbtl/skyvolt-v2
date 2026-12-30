"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ClipboardList, Loader2, Search } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useUsers } from "@/lib/data/hooks"
import { refreshSupabaseSession } from "@/lib/data/auth-headers"
import { ActivityChangeLines } from "@/components/activity/activity-change-lines"
import { listActivityLogsPaginated } from "@/lib/data/activity-logs"
import type { ActivityLogListItem } from "@/lib/data/activity-logs"
import { useRole } from "@/contexts/role-context"
import { ROLE_LABEL } from "@/lib/rbac"
import type { Role } from "@/lib/rbac"

const PAGE_SIZE = 20
const SEARCH_DEBOUNCE_MS = 300

type DatePreset = "today" | "7d" | "30d" | "custom" | "all"

function presetRange(preset: DatePreset): { from?: string; to?: string } {
  if (preset === "all") return {}
  const to = new Date().toISOString()
  if (preset === "today") {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return { from: d.toISOString(), to }
  }
  if (preset === "7d") {
    const d = new Date()
    d.setDate(d.getDate() - 7)
    return { from: d.toISOString(), to }
  }
  if (preset === "30d") {
    const d = new Date()
    d.setDate(d.getDate() - 30)
    return { from: d.toISOString(), to }
  }
  return {}
}

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return iso
  }
}

function entityTypeLabel(t: string): string {
  if (t === "survey") return "Survey"
  if (t === "installation") return "Installation"
  if (t.startsWith("warehouse_")) return "Warehouse"
  return t
}

export function ActivityLogPanel() {
  const router = useRouter()
  const { role, roleReady, currentUser, hasSession } = useRole()
  const { data: users = [] } = useUsers({ defer: true })

  const [datePreset, setDatePreset] = useState<DatePreset>("all")
  const [customFrom, setCustomFrom] = useState("")
  const [customTo, setCustomTo] = useState("")
  const [actorId, setActorId] = useState("__all__")
  const [entityType, setEntityType] = useState("")
  const [entityId, setEntityId] = useState("")
  const [searchInput, setSearchInput] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [page, setPage] = useState(1)
  const [items, setItems] = useState<ActivityLogListItem[]>([])
  const [total, setTotal] = useState(0)
  const [summary, setSummary] = useState<{ installationsCreatedToday: number } | undefined>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)

  const effectiveRole = currentUser?.role ?? role
  const allowed = effectiveRole === "admin" || effectiveRole === "manager"

  console.log("items", items)

  useEffect(() => {
    if (roleReady && !allowed) {
      router.replace("/settings")
    }
  }, [roleReady, allowed, router])

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [searchInput])

  const userOptions = useMemo(
    () => [
      { value: "__all__", label: "All users" },
      ...users.map((u) => ({
        value: u.id,
        label: `${u.name || u.email} (${ROLE_LABEL[u.role as Role] ?? u.role})`,
      })),
    ],
    [users],
  )

  const range = useMemo(() => {
    if (datePreset === "custom") {
      const from = customFrom ? new Date(customFrom).toISOString() : undefined
      const to = customTo ? new Date(`${customTo}T23:59:59`).toISOString() : undefined
      return { from, to }
    }
    return presetRange(datePreset)
  }, [datePreset, customFrom, customTo])

  const load = useCallback(async () => {
    if (!roleReady || !allowed || hasSession !== true) {
      if (hasSession === false) setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const offset = (page - 1) * PAGE_SIZE
      const surveyFilter = entityId.trim().startsWith("SUR-") ? entityId.trim() : undefined
      const instFilter = entityId.trim().startsWith("INST-") ? entityId.trim() : undefined
      const result = await listActivityLogsPaginated({
        actorId: actorId && actorId !== "__all__" ? actorId : undefined,
        from: range.from,
        to: range.to,
        entityType: entityType || undefined,
        entityId: instFilter || (surveyFilter ? undefined : entityId.trim() || undefined),
        surveyId: surveyFilter,
        search: debouncedSearch || undefined,
        limit: PAGE_SIZE,
        offset,
      })
      setItems(result.items)
      setTotal(result.total)
      setSummary(result.summary)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load activity log")
      setItems([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [roleReady, allowed, hasSession, page, actorId, range, entityType, entityId, debouncedSearch])

  const retryLoad = useCallback(async () => {
    setRetrying(true)
    await refreshSupabaseSession()
    await load()
    setRetrying(false)
  }, [load])

  useEffect(() => {
    void load()
  }, [load])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  if (!roleReady || !allowed) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <div className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-gradient-green">Activity log</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Audit trail for surveys, installations, and warehouse actions. Filter by user, date, or entity.
        </p>
      </div>

      <Card className="mb-6 border-border shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <ClipboardList className="h-4 w-4" />
            Filters
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-2">
            <Label>User</Label>
            <SearchableSelect
              options={userOptions}
              value={actorId}
              onValueChange={(v) => {
                setActorId(v)
                setPage(1)
              }}
              placeholder="All users"
              searchPlaceholder="Search users…"
            />
          </div>
          <div className="space-y-2">
            <Label>Date range</Label>
            <Select
              value={datePreset}
              onValueChange={(v) => {
                setDatePreset(v as DatePreset)
                setPage(1)
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="7d">Last 7 days</SelectItem>
                <SelectItem value="30d">Last 30 days</SelectItem>
                <SelectItem value="all">All time</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Entity type</Label>
            <Select
              value={entityType || "all"}
              onValueChange={(v) => {
                setEntityType(v === "all" ? "" : v)
                setPage(1)
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                <SelectItem value="survey">Survey</SelectItem>
                <SelectItem value="installation">Installation</SelectItem>
                <SelectItem value="warehouse">Warehouse</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {datePreset === "custom" ? (
            <>
              <div className="space-y-2">
                <Label>From</Label>
                <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>To</Label>
                <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
              </div>
            </>
          ) : null}
          <div className="space-y-2 sm:col-span-2">
            <Label>Survey or installation ID</Label>
            <Input
              placeholder="SUR-xxx or INST-xxx"
              value={entityId}
              onChange={(e) => {
                setEntityId(e.target.value)
                setPage(1)
              }}
            />
          </div>
          <div className="space-y-2 sm:col-span-2 lg:col-span-1">
            <Label>Search message</Label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Search in message…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {summary?.installationsCreatedToday != null && actorId && actorId !== "__all__" && datePreset === "today" ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Installations created today by this user:{" "}
          <span className="font-medium text-foreground">{summary.installationsCreatedToday}</span>
        </p>
      ) : null}

      <Card className="border-border shadow-sm">
        <CardContent className="pt-6">
          {error ? (
            <div className="py-8 text-center">
              <p className="text-sm text-destructive">{error}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4"
                disabled={retrying}
                onClick={() => void retryLoad()}
              >
                {retrying ? "Retrying…" : "Retry"}
              </Button>
            </div>
          ) : loading && items.length === 0 ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : items.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              <p>
                {datePreset !== "all"
                  ? "No activity in this date range."
                  : "No activity found for these filters."}
              </p>
              {datePreset !== "all" ? (
                <Button
                  type="button"
                  variant="link"
                  className="mt-2 text-green-700"
                  onClick={() => {
                    setDatePreset("all")
                    setPage(1)
                  }}
                >
                  Show all time
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date & time</TableHead>
                    <TableHead>User</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Message</TableHead>
                    <TableHead>Entity</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap text-sm">{formatWhen(row.createdAt)}</TableCell>
                      <TableCell className="text-sm">{row.actorName ?? row.actorId ?? "—"}</TableCell>
                      <TableCell className="text-sm capitalize">
                        {row.actorRole ? ROLE_LABEL[row.actorRole as Role] ?? row.actorRole : "—"}
                      </TableCell>
                      <TableCell className="text-sm font-mono">{row.action}</TableCell>
                      <TableCell className="max-w-[320px] text-sm">
                        <p title={row.message}>{row.message}</p>
                        <ActivityChangeLines meta={row.meta} />
                      </TableCell>
                      <TableCell className="text-sm">
                        {row.href ? (
                          <Link href={row.href} className="text-green-700 underline underline-offset-2">
                            {entityTypeLabel(row.entityType)} {row.entityId}
                          </Link>
                        ) : (
                          <>
                            {entityTypeLabel(row.entityType)} {row.entityId}
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {total > 0 ? (
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
                {loading ? " (refreshing…)" : ""}
              </p>
              <Pagination className="justify-end">
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious
                      href="#"
                      onClick={(e) => {
                        e.preventDefault()
                        setPage(Math.max(1, page - 1))
                      }}
                      className={page === 1 ? "pointer-events-none opacity-50" : ""}
                    />
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationLink href="#" isActive>
                      {page}
                    </PaginationLink>
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationNext
                      href="#"
                      onClick={(e) => {
                        e.preventDefault()
                        setPage(Math.min(totalPages, page + 1))
                      }}
                      className={page >= totalPages ? "pointer-events-none opacity-50" : ""}
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}
