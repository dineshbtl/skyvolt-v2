"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Check, ChevronsUpDown, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  readCachedInstallationWorkflowMode,
  writeCachedInstallationWorkflowMode,
} from "@/lib/client/workflow-offline"
import { filterSelfServiceSurveysLocally } from "@/lib/client/self-service-survey-picker"
import { useRole } from "@/contexts/role-context"
import { offlineDB } from "@/lib/data/offline-db"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { isSelfServiceInstallationMode } from "@/lib/installation-workflow"
import type { Installation } from "@/lib/store/installations"
import type { Survey } from "@/lib/store/surveys"

const SEARCH_DEBOUNCE_MS = 280
const PAGE_SIZE = 50

type SurveyListItem = {
  id: string
  beneficiaryName: string
  serviceNo: string
  aadharNo?: string
  mobile?: string
  status?: Survey["status"]
  district?: string
}

export function SurveySelect({
  value,
  onSelect,
  selectedSurvey,
  placeholder = "Select survey",
  className,
  assignedTotalLabel,
}: {
  value: string
  onSelect: (survey: Survey | null) => void
  selectedSurvey?: Survey | null
  placeholder?: string
  className?: string
  /** Shown in popover for installers, e.g. "551 assigned households" */
  assignedTotalLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [surveys, setSurveys] = useState<SurveyListItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchRef = useRef("")
  const fetchSeqRef = useRef(0)
  const { role } = useRole()
  const isInstaller = role === "installer"

  const hasMore = surveys.length < total

  const loadSelfServiceSurveysOffline = useCallback(async (search: string, offset: number) => {
    const [surveyRows, installationRows] = await Promise.all([
      offlineDB.getAll<Survey>("surveys"),
      offlineDB.getAll<Installation>("installations"),
    ])
    return filterSelfServiceSurveysLocally(surveyRows, installationRows, {
      search,
      limit: PAGE_SIZE,
      offset,
    })
  }, [])

  const fetchSurveys = useCallback(
    async (search: string, offset: number, append: boolean) => {
      const seq = ++fetchSeqRef.current
      if (offset === 0) {
        setLoading(true)
      } else {
        setLoadingMore(true)
      }
      setError(null)

      const applyPage = (pageItems: SurveyListItem[], totalCount: number) => {
        if (seq !== fetchSeqRef.current) return
        setTotal(totalCount)
        setSurveys((prev) => {
          if (!append) return pageItems
          const seen = new Set(prev.map((s) => s.id))
          const merged = [...prev]
          for (const item of pageItems) {
            if (!seen.has(item.id)) {
              seen.add(item.id)
              merged.push(item)
            }
          }
          return merged
        })
      }

      try {
        const cachedMode = readCachedInstallationWorkflowMode()
        const selfServiceOffline =
          (typeof navigator !== "undefined" && !navigator.onLine) ||
          isSelfServiceInstallationMode(cachedMode ?? "self_service")

        if (selfServiceOffline && (typeof navigator === "undefined" || !navigator.onLine)) {
          const local = await loadSelfServiceSurveysOffline(search, offset)
          applyPage(local.items, local.total)
          return
        }

        const params = new URLSearchParams({
          limit: String(PAGE_SIZE),
          offset: String(offset),
        })
        if (search) params.set("search", search)
        const headers = await buildAuthHeaders()
        const res = await fetch(`/api/surveys/list?${params.toString()}`, { headers })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          const msg = typeof data?.error === "string" ? data.error : `Request failed (${res.status})`
          throw new Error(msg)
        }
        if (typeof data.installationWorkflowMode === "string") {
          writeCachedInstallationWorkflowMode(data.installationWorkflowMode)
        }
        const pageItems = (data.items ?? []) as SurveyListItem[]
        const totalCount = Number(data.total ?? pageItems.length)
        applyPage(pageItems, totalCount)
      } catch (e) {
        if (seq !== fetchSeqRef.current) return
        try {
          const local = await loadSelfServiceSurveysOffline(search, offset)
          if (local.total > 0 || local.items.length > 0) {
            applyPage(local.items, local.total)
            setError(null)
            return
          }
        } catch {
          // fall through
        }
        setError(e instanceof Error ? e : new Error(String(e)))
        if (!append) setSurveys([])
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [loadSelfServiceSurveysOffline],
  )

  const resetAndLoad = useCallback(
    (search: string) => {
      searchRef.current = search
      void fetchSurveys(search, 0, false)
    },
    [fetchSurveys],
  )

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return
    void fetchSurveys(searchRef.current, surveys.length, true)
  }, [fetchSurveys, hasMore, loading, loadingMore, surveys.length])

  const handleSearch = useCallback(
    (q: string) => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
      debounceRef.current = setTimeout(() => resetAndLoad(q), SEARCH_DEBOUNCE_MS)
    },
    [resetAndLoad],
  )

  useEffect(() => {
    if (open) resetAndLoad("")
  }, [open, resetAndLoad])

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [])

  const handleListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) loadMore()
  }

  const displayLabel = selectedSurvey
    ? `${selectedSurvey.beneficiaryName} · ${selectedSurvey.serviceNo} (${selectedSurvey.id})`
    : value
      ? `ID: ${value}`
      : null

  const totalLabel =
    assignedTotalLabel ??
    (isInstaller && total > 0 ? `${total} assigned household${total === 1 ? "" : "s"}` : null)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn("w-full justify-between border-solar bg-background font-normal", className)}
        >
          <span className="truncate">{displayLabel ?? placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[280px] p-0" align="start">
        <Command shouldFilter={false}>
          {totalLabel ? (
            <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">{totalLabel}</p>
          ) : null}
          <CommandInput
            placeholder="Search by name, phone, Aadhaar, service no..."
            onValueChange={handleSearch}
          />
          <CommandList className="max-h-[280px]" onScroll={handleListScroll}>
            <CommandEmpty>
              {loading
                ? "Loading..."
                : error
                  ? `Could not load households.${error.message ? ` ${error.message}` : " Check session and permissions."}`
                  : "No survey found. Type to search."}
            </CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__none__"
                onSelect={() => {
                  onSelect(null)
                  setOpen(false)
                }}
              >
                <Check className={cn("mr-2 h-4 w-4", !value ? "opacity-100" : "opacity-0")} />
                — None —
              </CommandItem>
              {surveys.map((s) => (
                <CommandItem
                  key={s.id}
                  value={s.id}
                  onSelect={() => {
                    onSelect({
                      id: s.id,
                      beneficiaryName: s.beneficiaryName,
                      serviceNo: s.serviceNo,
                      aadharNo: s.aadharNo ?? "",
                      mobile: s.mobile,
                      status: s.status ?? "pending",
                      siteLocation: {
                        district: s.district ?? "",
                        pinCode: "",
                      },
                    } as Survey)
                    setOpen(false)
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === s.id ? "opacity-100" : "opacity-0")} />
                  <span className="truncate">
                    {s.beneficiaryName} · {s.serviceNo} · {s.mobile ?? "No mobile"} ({s.id})
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
            {loadingMore ? (
              <div className="flex justify-center py-2">
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading more" />
              </div>
            ) : hasMore && surveys.length > 0 ? (
              <p className="py-2 text-center text-xs text-muted-foreground">
                Scroll for more ({surveys.length} of {total})
              </p>
            ) : surveys.length > 0 && total > 0 ? (
              <p className="py-2 text-center text-xs text-muted-foreground">
                Showing all {surveys.length} of {total}
              </p>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
