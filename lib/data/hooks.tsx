'use client'

import { toast } from '@/hooks/use-toast'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { waitForSessionReady } from '@/lib/supabase/auth'
import { isSupabaseConfigured } from '@/lib/supabase/config'
import * as projectsData from './projects'
import * as usersData from './users'
import * as surveysData from './surveys'
import * as installationsData from './installations'
import * as surveyAssignmentKpiData from './survey-assignment-kpi'
import * as inspectionsData from './inspections'
import * as dashboardData from './dashboard'
import type { Project, CreateProjectInput, UpdateProjectInput, ProjectAssignments } from './projects'
import type { User, CreateUserInput, UpdateUserInput } from './users'
import type { Survey, CreateSurveyInput, SurveyUploadKeys, FileMeta } from './surveys'
import type { Installation, CreateInstallationInput, Material, InstallationPhotoMeta, InstallationListItem } from './installations'
import type { Inspection, InspectionStatus, InspectionListItem } from './inspections'
import type { DashboardData } from './dashboard'
import { SYNC_EVENT } from '@/lib/sync/types'

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine
}

// Dashboard (lightweight: counts + limited items in a single parallel fetch)
export function useDashboard() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const isInitialLoadRef = useRef(true)
  const refetch = useCallback(async () => {
    setLoading(isInitialLoadRef.current)
    setError(null)
    try {
      await ensureSessionReady()
      const result = await Promise.race([
        dashboardData.fetchDashboardData(),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error('Dashboard is taking too long to load. Check your connection and refresh.')),
            DASHBOARD_FETCH_TIMEOUT_MS,
          ),
        ),
      ])
      setData(result)
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      isInitialLoadRef.current = false
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

// Projects
export function useProjects() {
  const [data, setData] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const isInitialLoadRef = useRef(true)
  const refetch = useCallback(async () => {
    setLoading(isInitialLoadRef.current)
    setError(null)
    try {
      if (isBrowserOffline()) {
        const local = await projectsData.listProjects()
        setData(local)
        return
      }
      await ensureSessionReady()
      const list = await projectsData.listProjects()
      setData(list)
    } catch (e) {
      const local = await projectsData.listProjects().catch(() => [] as Project[])
      if (local.length > 0) {
        setData(local)
        setError(null)
      } else {
        setError(e instanceof Error ? e : new Error(String(e)))
      }
    } finally {
      isInitialLoadRef.current = false
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

export function useProject(id: string | null) {
  const [data, setData] = useState<Project | undefined>(undefined)
  const [loading, setLoading] = useState(!!id)
  const [error, setError] = useState<Error | null>(null)
  const refetch = useCallback(async () => {
    if (!id) {
      setData(undefined)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      await ensureSessionReady()
      const one = await projectsData.getProjectById(id)
      setData(one)
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      setLoading(false)
    }
  }, [id])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

// Users
export function useUsers(options?: { defer?: boolean }) {
  const defer = options?.defer ?? false
  const [fetchEnabled, setFetchEnabled] = useState(!defer)
  const [data, setData] = useState<User[]>([])
  const [loading, setLoading] = useState(!defer)
  const [error, setError] = useState<Error | null>(null)
  const isInitialLoadRef = useRef(true)

  useEffect(() => {
    if (!defer) return
    const enable = () => setFetchEnabled(true)
    if (typeof requestIdleCallback !== 'undefined') {
      const id = requestIdleCallback(enable, { timeout: 4000 })
      return () => cancelIdleCallback(id)
    }
    const t = setTimeout(enable, 1200)
    return () => clearTimeout(t)
  }, [defer])

  const refetch = useCallback(async () => {
    setLoading(isInitialLoadRef.current)
    setError(null)
    let hadLocalData = false
    try {
      const local = await usersData.listUsersLocally()
      if (local?.length) {
        hadLocalData = true
        setData(local)
        if (isInitialLoadRef.current) {
          setLoading(false)
        }
      }

      if (isBrowserOffline()) {
        if (!local?.length) {
          setError(new Error('No cached users. Connect once while online to download the list.'))
        }
        return
      }

      await ensureSessionReady()
      const list = await usersData.listUsers()
      setData(list)
      setError(null)
    } catch (e) {
      const retryLocal = await usersData.listUsersLocally()
      if (retryLocal?.length) {
        setData(retryLocal)
        setError(null)
      } else if (!hadLocalData) {
        setError(e instanceof Error ? e : new Error(String(e)))
      }
    } finally {
      isInitialLoadRef.current = false
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    if (!fetchEnabled) return
    refetch()
  }, [fetchEnabled, refetch])
  return { data, loading: fetchEnabled ? loading : false, error, refetch }
}

export function useUser(id: string | null) {
  const [data, setData] = useState<User | undefined>(undefined)
  const [loading, setLoading] = useState(!!id)
  const [error, setError] = useState<Error | null>(null)
  const prevIdRef = useRef<string | null | undefined>(undefined)
  const refetch = useCallback(async () => {
    if (!id) {
      setData(undefined)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      if (isSupabaseConfigured() && typeof window !== 'undefined') {
        await waitForSessionReady()
      }
      const one = await usersData.getUserById(id)
      setData(one)
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      setLoading(false)
    }
  }, [id])

  // Before paint: when navigating between profiles, clear stale row so we never render user A's role while URL is user B.
  useLayoutEffect(() => {
    if (prevIdRef.current === id) return
    prevIdRef.current = id ?? null
    if (!id) {
      setData(undefined)
      setLoading(false)
      setError(null)
      return
    }
    setData(undefined)
    setLoading(true)
    setError(null)
  }, [id])

  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

// Surveys
export function useSurveys() {
  const [data, setData] = useState<Survey[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const isInitialLoadRef = useRef(true)
  const refetch = useCallback(async () => {
    setLoading(isInitialLoadRef.current)
    setError(null)
    try {
      await ensureSessionReady()
      const list = await surveysData.listSurveys()
      setData(list)
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      isInitialLoadRef.current = false
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

const DEFAULT_PAGE_SIZE = 20

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException) return error.name === 'AbortError'
  if (error instanceof Error) {
    return error.name === 'AbortError' || /aborted without reason/i.test(error.message)
  }
  return false
}

const SESSION_WAIT_MS = 4_000
const DASHBOARD_FETCH_TIMEOUT_MS = 25_000

async function ensureSessionReady() {
  if (isSupabaseConfigured() && typeof window !== 'undefined') {
    await Promise.race([
      waitForSessionReady(2_000),
      new Promise<void>((resolve) => setTimeout(resolve, SESSION_WAIT_MS)),
    ])
  }
}

export function useSurveysPaginated(
  options: {
    pageSize?: number
    listSource?: 'surveys' | 'assignment'
    /** When set, list is always scoped to this installer profile id. */
    fixedInstallerFilter?: string
  } = {},
) {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  const listSource = options.listSource ?? 'surveys'
  const fixedInstallerFilter = options.fixedInstallerFilter?.trim() ?? ''
  const [items, setItems] = useState<Survey[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPageState] = useState(1)
  const [search, setSearchState] = useState('')
  const [sectionFilter, setSectionFilterState] = useState('')
  const [subDivisionFilter, setSubDivisionFilterState] = useState('')
  const [statusFilter, setStatusFilterState] = useState('')
  const [feasibilityFilter, setFeasibilityFilterState] = useState('')
  /** '' = all; '__unassigned__' = no installer; else installer profile id */
  const [installerFilter, setInstallerFilterState] = useState(fixedInstallerFilter)
  /** Assignment list: filter by latest installation_status on view (or sentinel for none). */
  const [installationStatusFilter, setInstallationStatusFilterState] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)

  const buildParams = useCallback(
    (
      offset: number,
      searchTerm: string,
      section: string,
      subDivision: string,
      status: string,
      feasibility: string,
      installer: string,
      installationStatus: string,
    ) => ({
      limit: pageSize,
      offset,
      search: searchTerm || undefined,
      section: section || undefined,
      subDivision: subDivision || undefined,
      status: status || undefined,
      feasibility: feasibility || undefined,
      installerFilter: (fixedInstallerFilter || installer) || undefined,
      listSource,
      installationStatus:
        listSource === 'assignment' && installationStatus.trim() ? installationStatus.trim() : undefined,
    }),
    [pageSize, listSource, fixedInstallerFilter],
  )

  /** Phase B UX (optional): persist last page in sessionStorage or TanStack Query keepPreviousData to avoid empty-state skeleton on route remount. */
  const loadPage = useCallback(
    async (
      offset: number,
      searchTerm: string,
      section: string,
      subDivision: string,
      status: string,
      feasibility: string,
      installer: string,
      installationStatus: string,
    ) => {
      setLoading(true)
      setError(null)
      
      const params = buildParams(offset, searchTerm, section, subDivision, status, feasibility, installer, installationStatus)

      let hadLocalData = false
      try {
        const local = await surveysData.listSurveysLocallyPaginated(params)
        if (local) {
          hadLocalData = local.items.length > 0
          setTotal(local.total)
          setItems(local.items)
          setLoading(false)
        }

        if (isBrowserOffline()) {
          if (!local) {
            setError(new Error('No cached surveys. Connect once while online to download your list.'))
          }
          return
        }

        await ensureSessionReady()
        const { items: pageItems, total: totalCount } = await surveysData.listSurveysPaginated(params)
        setItems(pageItems)
        if (totalCount > 0) setTotal(totalCount)
        else if (offset === 0) setTotal(pageItems.length)
        setError(null)
      } catch (e) {
        if (isAbortError(e)) return
        const retryLocal = await surveysData.listSurveysLocallyPaginated(params)
        if (retryLocal && (retryLocal.items.length > 0 || retryLocal.total > 0)) {
          setTotal(retryLocal.total)
          setItems(retryLocal.items)
          setError(null)
        } else if (!hadLocalData) {
          setError(e instanceof Error ? e : new Error(String(e)))
        }
      } finally {
        setLoading(false)
      }
    },
    [buildParams],
  )

  const refetch = useCallback(() => {
    loadPage(
      (page - 1) * pageSize,
      search,
      sectionFilter,
      subDivisionFilter,
      statusFilter,
      feasibilityFilter,
      installerFilter,
      installationStatusFilter,
    )
  }, [
    loadPage,
    page,
    pageSize,
    search,
    sectionFilter,
    subDivisionFilter,
    statusFilter,
    feasibilityFilter,
    installerFilter,
    installationStatusFilter,
  ])

  const fetchFirstPage = useCallback(
    (
      searchTerm: string,
      section: string,
      subDivision: string,
      status: string,
      feasibility: string,
      installer: string,
      installationStatus: string,
    ) => {
      setPageState(1)
      loadPage(0, searchTerm, section, subDivision, status, feasibility, installer, installationStatus)
    },
    [loadPage],
  )

  const setPage = useCallback((nextPage: number) => {
    setPageState(nextPage)
  }, [])

  useEffect(() => {
    loadPage(0, '', '', '', '', '', fixedInstallerFilter, '')
  }, [fixedInstallerFilter]) // eslint-disable-line react-hooks/exhaustive-deps -- initial load only

  useEffect(() => {
    const onSync = () => {
      loadPage(
        (page - 1) * pageSize,
        search,
        sectionFilter,
        subDivisionFilter,
        statusFilter,
        feasibilityFilter,
        installerFilter,
        installationStatusFilter,
      )
    }
    window.addEventListener(SYNC_EVENT, onSync)
    return () => window.removeEventListener(SYNC_EVENT, onSync)
  }, [
    loadPage,
    page,
    pageSize,
    search,
    sectionFilter,
    subDivisionFilter,
    statusFilter,
    feasibilityFilter,
    installerFilter,
    installationStatusFilter,
  ])

  useEffect(() => {
    loadPage(
      (page - 1) * pageSize,
      search,
      sectionFilter,
      subDivisionFilter,
      statusFilter,
      feasibilityFilter,
      installerFilter,
      installationStatusFilter,
    )
  }, [page, pageSize]) // eslint-disable-line react-hooks/exhaustive-deps -- search/filters use fetchFirstPage to avoid duplicate fetches

  const setSearch = useCallback(
    (q: string) => {
      setSearchState(q)
      fetchFirstPage(
        q,
        sectionFilter,
        subDivisionFilter,
        statusFilter,
        feasibilityFilter,
        installerFilter,
        installationStatusFilter,
      )
    },
    [
      fetchFirstPage,
      sectionFilter,
      subDivisionFilter,
      statusFilter,
      feasibilityFilter,
      installerFilter,
      installationStatusFilter,
    ],
  )

  const setSectionFilter = useCallback(
    (v: string) => {
      setSectionFilterState(v)
      fetchFirstPage(
        search,
        v,
        subDivisionFilter,
        statusFilter,
        feasibilityFilter,
        installerFilter,
        installationStatusFilter,
      )
    },
    [
      fetchFirstPage,
      search,
      subDivisionFilter,
      statusFilter,
      feasibilityFilter,
      installerFilter,
      installationStatusFilter,
    ],
  )

  const setSubDivisionFilter = useCallback(
    (v: string) => {
      setSubDivisionFilterState(v)
      fetchFirstPage(
        search,
        sectionFilter,
        v,
        statusFilter,
        feasibilityFilter,
        installerFilter,
        installationStatusFilter,
      )
    },
    [
      fetchFirstPage,
      search,
      sectionFilter,
      statusFilter,
      feasibilityFilter,
      installerFilter,
      installationStatusFilter,
    ],
  )

  const setStatusFilter = useCallback(
    (v: string) => {
      setStatusFilterState(v)
      fetchFirstPage(
        search,
        sectionFilter,
        subDivisionFilter,
        v,
        feasibilityFilter,
        installerFilter,
        installationStatusFilter,
      )
    },
    [
      fetchFirstPage,
      search,
      sectionFilter,
      subDivisionFilter,
      feasibilityFilter,
      installerFilter,
      installationStatusFilter,
    ],
  )

  const setFeasibilityFilter = useCallback(
    (v: string) => {
      setFeasibilityFilterState(v)
      fetchFirstPage(
        search,
        sectionFilter,
        subDivisionFilter,
        statusFilter,
        v,
        installerFilter,
        installationStatusFilter,
      )
    },
    [
      fetchFirstPage,
      search,
      sectionFilter,
      subDivisionFilter,
      statusFilter,
      installerFilter,
      installationStatusFilter,
    ],
  )

  const setInstallerFilter = useCallback(
    (v: string) => {
      setInstallerFilterState(v)
      fetchFirstPage(
        search,
        sectionFilter,
        subDivisionFilter,
        statusFilter,
        feasibilityFilter,
        v,
        installationStatusFilter,
      )
    },
    [
      fetchFirstPage,
      search,
      sectionFilter,
      subDivisionFilter,
      statusFilter,
      feasibilityFilter,
      installationStatusFilter,
    ],
  )

  const setInstallationStatusFilter = useCallback(
    (v: string) => {
      setInstallationStatusFilterState(v)
      fetchFirstPage(search, sectionFilter, subDivisionFilter, statusFilter, feasibilityFilter, installerFilter, v)
    },
    [
      fetchFirstPage,
      search,
      sectionFilter,
      subDivisionFilter,
      statusFilter,
      feasibilityFilter,
      installerFilter,
    ],
  )

  return {
    data: items,
    total,
    page,
    pageSize,
    loading,
    error,
    setPage,
    setSearch,
    search,
    refetch,
    sectionFilter,
    subDivisionFilter,
    statusFilter,
    feasibilityFilter,
    installerFilter,
    installationStatusFilter,
    setInstallerFilter,
    setInstallationStatusFilter,
    setSectionFilter,
    setSubDivisionFilter,
    setStatusFilter,
    setFeasibilityFilter,
  }
}

/** Back-compat alias: surveys list now uses real pagination. */
export const useSurveysLazy = useSurveysPaginated

const emptyInstallerKpi = (): installationsData.InstallationsKpi => ({
  total: 0,
  pending: 0,
  inProgress: 0,
  completed: 0,
  inspectionPending: 0,
  surveyAssignment: undefined,
})

/** Installer Installations page: KPI from bundled installations/list (scoped to assigned surveys). */
export function useInstallerPortfolioKpi() {
  const [kpi, setKpi] = useState<installationsData.InstallationsKpi>(emptyInstallerKpi)
  const [loading, setLoading] = useState(true)

  const refetch = useCallback(async () => {
    setLoading(true)
    try {
      if (isBrowserOffline()) {
        const cached = await installationsData.peekInstallationsPaginated({
          limit: 1,
          offset: 0,
          includeKpi: true,
        })
        if (cached?.kpi) setKpi(cached.kpi)
        return
      }
      await ensureSessionReady()
      const { kpi: bundled } = await installationsData.listInstallationsPaginated({
        limit: 1,
        offset: 0,
        includeKpi: true,
      })
      if (bundled) setKpi(bundled)
    } catch {
      setKpi(emptyInstallerKpi())
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refetch()
  }, [refetch])

  return { kpi, kpiLoading: loading, refetch }
}

export function useSurveyAssignmentKpi(options?: { enabled?: boolean; sessionReady?: boolean }) {
  const enabled = options?.enabled ?? true
  const sessionReady = options?.sessionReady ?? true
  const [kpi, setKpi] = useState<surveyAssignmentKpiData.SurveyAssignmentKpi>(
    surveyAssignmentKpiData.emptySurveyAssignmentKpi,
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Error | null>(null)

  const refetch = useCallback(async () => {
    if (!enabled || !sessionReady) {
      setLoading(false)
      setError(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      if (isBrowserOffline()) {
        setKpi(surveyAssignmentKpiData.emptySurveyAssignmentKpi)
        return
      }
      await ensureSessionReady()
      const result = await surveyAssignmentKpiData.fetchSurveyAssignmentKpi()
      setKpi(result)
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)))
      setKpi(surveyAssignmentKpiData.emptySurveyAssignmentKpi)
    } finally {
      setLoading(false)
    }
  }, [enabled, sessionReady])

  useEffect(() => {
    void refetch()
  }, [refetch])

  return { kpi, loading, error, refetch }
}

export type UseSurveysInfiniteScrollOptions = {
  pageSize?: number
  listSource?: 'surveys' | 'assignment'
  /** When set, only surveys assigned to this installer profile id. */
  installerProfileId?: string
  /** Initial installation status filter (assignment list). */
  initialInstallationStatus?: string
}

/** Append-mode survey list for installer portfolio / assignment views. */
export function useSurveysInfiniteScroll(options: UseSurveysInfiniteScrollOptions = {}) {
  const pageSize = options.pageSize ?? 10
  const listSource = options.listSource ?? 'assignment'
  const installerProfileId = options.installerProfileId

  const [items, setItems] = useState<Survey[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const [search, setSearchState] = useState('')
  const [installationStatusFilter, setInstallationStatusFilterState] = useState(
    options.initialInstallationStatus ?? '',
  )

  const resetSeqRef = useRef(0)
  const loadMoreSeqRef = useRef(0)
  const itemsLengthRef = useRef(0)
  itemsLengthRef.current = items.length

  const hasMore = items.length < total

  const buildParams = useCallback(
    (offset: number) => ({
      limit: pageSize,
      offset,
      search: search.trim() || undefined,
      listSource,
      installerFilter: installerProfileId,
      installationStatus: installationStatusFilter.trim() || undefined,
    }),
    [pageSize, listSource, search, installerProfileId, installationStatusFilter],
  )

  const resetAndLoad = useCallback(async () => {
    const seq = ++resetSeqRef.current
    setLoading(true)
    setLoadingMore(false)
    setError(null)
    setItems([])
    try {
      const local = await surveysData.listSurveysLocallyPaginated(buildParams(0))
      if (local && local.items.length > 0) {
        if (seq !== resetSeqRef.current) return
        setItems(local.items)
        setTotal(local.total)
        setLoading(false)
      }

      if (isBrowserOffline()) {
        if (!local || local.items.length === 0) {
          setTotal(0)
        }
        return
      }

      await ensureSessionReady()
      const { items: pageItems, total: totalCount } = await surveysData.listSurveysPaginated(buildParams(0))
      if (seq !== resetSeqRef.current) return
      setItems(pageItems)
      setTotal(totalCount)
      setError(null)
    } catch (e) {
      if (seq !== resetSeqRef.current) return
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      if (seq === resetSeqRef.current) setLoading(false)
    }
  }, [buildParams])

  const loadMore = useCallback(async () => {
    if (loading || loadingMore) return
    const offset = itemsLengthRef.current
    if (offset >= total) return

    const seq = ++loadMoreSeqRef.current
    setLoadingMore(true)
    try {
      if (isBrowserOffline()) {
        const local = await surveysData.listSurveysLocallyPaginated(buildParams(offset))
        if (seq !== loadMoreSeqRef.current) return
        if (local?.items.length) {
          setItems((prev) => [...prev, ...local.items])
          setTotal(local.total)
        }
        return
      }

      await ensureSessionReady()
      const { items: pageItems, total: totalCount } = await surveysData.listSurveysPaginated(buildParams(offset))
      if (seq !== loadMoreSeqRef.current) return
      setItems((prev) => [...prev, ...pageItems])
      setTotal(totalCount)
    } catch (e) {
      if (seq !== loadMoreSeqRef.current) return
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      if (seq === loadMoreSeqRef.current) setLoadingMore(false)
    }
  }, [buildParams, loading, loadingMore, total])

  useEffect(() => {
    void resetAndLoad()
  }, [resetAndLoad])

  const setSearch = useCallback((value: string) => {
    setSearchState(value)
  }, [])

  const setInstallationStatusFilter = useCallback((value: string) => {
    setInstallationStatusFilterState(value)
  }, [])

  return {
    data: items,
    total,
    hasMore,
    loading,
    loadingMore,
    error,
    search,
    setSearch,
    installationStatusFilter,
    setInstallationStatusFilter,
    loadMore,
    refetch: resetAndLoad,
  }
}

export function useSurvey(id: string | null) {
  const [data, setData] = useState<Survey | undefined>(undefined)
  const [loading, setLoading] = useState(!!id)
  const [error, setError] = useState<Error | null>(null)
  const refetch = useCallback(async () => {
    if (!id) {
      setData(undefined)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      await ensureSessionReady()
      const one = await surveysData.getSurveyById(id)
      setData(one)
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      setLoading(false)
    }
  }, [id])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

// Paginated installations (server-side search + filter + pagination)
export function useInstallationsPaginated(options: { pageSize?: number } = {}) {
  const initialPageSize = options.pageSize ?? 10
  const [items, setItems] = useState<InstallationListItem[]>([])
  const [total, setTotal] = useState(0)
  const [kpi, setKpi] = useState<installationsData.InstallationsKpi>({
    total: 0,
    pending: 0,
    inProgress: 0,
    completed: 0,
    inspectionPending: 0,
    surveyAssignment: undefined,
  })
  const [kpiLoading, setKpiLoading] = useState(true)
  const [page, setPageState] = useState(1)
  const [pageSize, setPageSizeState] = useState(initialPageSize)
  const [search, setSearchState] = useState('')
  const [statusFilter, setStatusFilterState] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingExactTotal, setLoadingExactTotal] = useState(false)
  const exactTotalReqIdRef = useRef(0)
  const installationsFetchSeqRef = useRef(0)
  const [error, setError] = useState<Error | null>(null)
  const initialPageRequestedRef = useRef(false)

  const emptyInstallationsKpi = useMemo(
    (): installationsData.InstallationsKpi => ({
      total: 0,
      pending: 0,
      inProgress: 0,
      completed: 0,
      inspectionPending: 0,
      surveyAssignment: undefined,
    }),
    [],
  )

  const fetchPage = useCallback(
    async (pg: number, ps: number, q: string, status: string) => {
      const seq = ++installationsFetchSeqRef.current
      setLoading(true)
      setError(null)
      setKpiLoading(true)
      const includeKpi = (pg - 1) * ps === 0 && !q && !status
      let hadLocalData = false
      try {
        const cached = await installationsData.peekInstallationsPaginated({
          limit: ps,
          offset: (pg - 1) * ps,
          search: q || undefined,
          status: status || undefined,
          includeKpi,
        })
        if (cached) {
          hadLocalData = cached.items.length > 0
          if (seq !== installationsFetchSeqRef.current) return
          setItems(cached.items)
          if (includeKpi) setKpi(cached.kpi ?? emptyInstallationsKpi)
          setTotal(cached.total)
          setLoading(false)
          setKpiLoading(false)
        }

        if (isBrowserOffline()) {
          if (!cached || cached.items.length === 0) {
            setItems([])
            setTotal(0)
            if (includeKpi) setKpi(emptyInstallationsKpi)
          }
          return
        }

        const { items: rows, total: totalCount, totalIsEstimate, kpi: bundledKpi } =
          await installationsData.listInstallationsPaginated({
            limit: ps,
            offset: (pg - 1) * ps,
            search: q || undefined,
            status: status || undefined,
            includeKpi,
          })
        if (seq !== installationsFetchSeqRef.current) return
        setItems(rows)
        if (includeKpi) {
          setKpi(bundledKpi ?? emptyInstallationsKpi)
        }
        setTotal(totalCount)
        if (totalIsEstimate) {
          const reqId = ++exactTotalReqIdRef.current
          const resolveExactTotal = () => {
            setLoadingExactTotal(true)
            installationsData
              .getInstallationsExactTotal({
                search: q || undefined,
                status: status || undefined,
              })
              .then((exactTotal) => {
                if (seq !== installationsFetchSeqRef.current) return
                if (exactTotalReqIdRef.current !== reqId) return
                setTotal(exactTotal)
              })
              .finally(() => {
                if (seq !== installationsFetchSeqRef.current) return
                if (exactTotalReqIdRef.current === reqId) setLoadingExactTotal(false)
              })
          }
          if (pg > 1) {
            resolveExactTotal()
          } else if (typeof requestIdleCallback !== 'undefined') {
            requestIdleCallback(resolveExactTotal, { timeout: 5000 })
          } else {
            setTimeout(resolveExactTotal, 2000)
          }
        } else {
          setLoadingExactTotal(false)
        }
      } catch (e) {
        if (seq !== installationsFetchSeqRef.current) return
        const fallback = await installationsData.peekInstallationsPaginated({
          limit: ps,
          offset: (pg - 1) * ps,
          search: q || undefined,
          status: status || undefined,
          includeKpi,
        })
        if (fallback && fallback.items.length > 0) {
          setItems(fallback.items)
          if (includeKpi) setKpi(fallback.kpi ?? emptyInstallationsKpi)
          setTotal(fallback.total)
          setError(null)
        } else if (!hadLocalData) {
          const err = e instanceof Error ? e : new Error(String(e))
          if (!isBrowserOffline()) {
            toast({
              title: 'Could not load installations',
              description: err.message,
              variant: 'destructive',
            })
          }
          setItems([])
          setTotal(0)
          setKpi(emptyInstallationsKpi)
          setError(null)
        }
      } finally {
        if (seq === installationsFetchSeqRef.current) {
          setLoading(false)
          setKpiLoading(false)
        }
      }
    },
    [emptyInstallationsKpi],
  )

  useEffect(() => {
    if (initialPageRequestedRef.current) return
    initialPageRequestedRef.current = true
    fetchPage(1, initialPageSize, '', '')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onSync = () => {
      fetchPage(page, pageSize, search, statusFilter)
    }
    window.addEventListener(SYNC_EVENT, onSync)
    return () => window.removeEventListener(SYNC_EVENT, onSync)
  }, [fetchPage, page, pageSize, search, statusFilter])

  const setPage = useCallback(
    (pg: number) => {
      setPageState(pg)
      fetchPage(pg, pageSize, search, statusFilter)
    },
    [fetchPage, pageSize, search, statusFilter]
  )

  const setPageSize = useCallback(
    (ps: number) => {
      setPageSizeState(ps)
      setPageState(1)
      fetchPage(1, ps, search, statusFilter)
    },
    [fetchPage, search, statusFilter]
  )

  const setSearch = useCallback(
    (q: string) => {
      setSearchState(q)
      setPageState(1)
      fetchPage(1, pageSize, q, statusFilter)
    },
    [fetchPage, pageSize, statusFilter]
  )

  const setStatusFilter = useCallback(
    (s: string) => {
      setStatusFilterState(s)
      setPageState(1)
      fetchPage(1, pageSize, search, s)
    },
    [fetchPage, pageSize, search]
  )

  const refetch = useCallback(() => {
    fetchPage(page, pageSize, search, statusFilter)
  }, [fetchPage, page, pageSize, search, statusFilter])

  return {
    data: items,
    total,
    loading,
    error,
    kpi,
    kpiLoading,
    loadingExactTotal,
    page,
    pageSize,
    search,
    statusFilter,
    setPage,
    setPageSize,
    setSearch,
    setStatusFilter,
    refetch,
  }
}

// Paginated inspections (server-side search + filter + pagination)
export function useInspectionsPaginated(options: { pageSize?: number } = {}) {
  const initialPageSize = options.pageSize ?? 10
  const [items, setItems] = useState<InspectionListItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPageState] = useState(1)
  const [pageSize, setPageSizeState] = useState(initialPageSize)
  const [search, setSearchState] = useState('')
  const [statusFilter, setStatusFilterState] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const inspectionsFetchSeqRef = useRef(0)

  const fetchPage = useCallback(
    async (pg: number, ps: number, q: string, status: string) => {
      const seq = ++inspectionsFetchSeqRef.current
      setLoading(true)
      setError(null)
      let hadLocalData = false
      try {
        const cached = await inspectionsData.peekInspectionsPaginated({
          limit: ps,
          offset: (pg - 1) * ps,
          search: q || undefined,
          status: status || undefined,
        })
        if (cached) {
          hadLocalData = cached.items.length > 0
          if (seq !== inspectionsFetchSeqRef.current) return
          setItems(cached.items)
          setTotal(cached.total)
          setLoading(false)
        }

        if (isBrowserOffline()) {
          if (!cached || cached.items.length === 0) {
            setItems([])
            setTotal(0)
          }
          return
        }

        await ensureSessionReady()
        const { items: rows, total: totalCount } = await inspectionsData.listInspectionsPaginated({
          limit: ps,
          offset: (pg - 1) * ps,
          search: q || undefined,
          status: status || undefined,
        })
        if (seq !== inspectionsFetchSeqRef.current) return
        setItems(rows)
        setTotal(totalCount)
        setError(null)
      } catch (e) {
        if (seq !== inspectionsFetchSeqRef.current) return
        const fallback = await inspectionsData.peekInspectionsPaginated({
          limit: ps,
          offset: (pg - 1) * ps,
          search: q || undefined,
          status: status || undefined,
        })
        if (fallback && fallback.items.length > 0) {
          setItems(fallback.items)
          setTotal(fallback.total)
          setError(null)
        } else if (!hadLocalData) {
          setError(e instanceof Error ? e : new Error(String(e)))
        }
      } finally {
        if (seq === inspectionsFetchSeqRef.current) {
          setLoading(false)
        }
      }
    },
    []
  )

  useEffect(() => {
    fetchPage(1, initialPageSize, '', '')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const setPage = useCallback(
    (pg: number) => {
      setPageState(pg)
      fetchPage(pg, pageSize, search, statusFilter)
    },
    [fetchPage, pageSize, search, statusFilter]
  )

  const setPageSize = useCallback(
    (ps: number) => {
      setPageSizeState(ps)
      setPageState(1)
      fetchPage(1, ps, search, statusFilter)
    },
    [fetchPage, search, statusFilter]
  )

  const setSearch = useCallback(
    (q: string) => {
      setSearchState(q)
      setPageState(1)
      fetchPage(1, pageSize, q, statusFilter)
    },
    [fetchPage, pageSize, statusFilter]
  )

  const setStatusFilter = useCallback(
    (s: string) => {
      setStatusFilterState(s)
      setPageState(1)
      fetchPage(1, pageSize, search, s)
    },
    [fetchPage, pageSize, search]
  )

  const refetch = useCallback(() => {
    fetchPage(page, pageSize, search, statusFilter)
  }, [fetchPage, page, pageSize, search, statusFilter])

  return {
    data: items,
    total,
    loading,
    error,
    page,
    pageSize,
    search,
    statusFilter,
    setPage,
    setPageSize,
    setSearch,
    setStatusFilter,
    refetch,
  }
}

// Installations
export function useInstallations() {
  const [data, setData] = useState<Installation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const isInitialLoadRef = useRef(true)
  const refetch = useCallback(async () => {
    setLoading(isInitialLoadRef.current)
    setError(null)
    try {
      if (isBrowserOffline()) {
        const list = await installationsData.listInstallations()
        setData(list)
        return
      }
      await ensureSessionReady()
      const list = await installationsData.listInstallations()
      setData(list)
    } catch (e) {
      try {
        const list = await installationsData.listInstallations()
        if (list.length > 0) {
          setData(list)
          setError(null)
          return
        }
      } catch {
        // fall through
      }
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      isInitialLoadRef.current = false
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

export function useInstallation(id: string | null) {
  const [data, setData] = useState<Installation | undefined>(undefined)
  const [loading, setLoading] = useState(!!id)
  const [error, setError] = useState<Error | null>(null)
  const refetch = useCallback(async () => {
    if (!id) {
      setData(undefined)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      if (isBrowserOffline()) {
        const { offlineDB } = await import('@/lib/data/offline-db')
        const local = await offlineDB.getOne<Installation>('installations', id)
        if (local) {
          setData(local)
          return
        }
      }
      await ensureSessionReady()
      const one = await installationsData.getInstallationById(id)
      setData(one)
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      setLoading(false)
    }
  }, [id])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

export function useInstallationBySurveyId(surveyId: string | null) {
  const [data, setData] = useState<Installation | undefined>(undefined)
  const [loading, setLoading] = useState(!!surveyId)
  const [error, setError] = useState<Error | null>(null)
  const refetch = useCallback(async () => {
    if (!surveyId) {
      setData(undefined)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      if (isBrowserOffline()) {
        const one = await installationsData.getInstallationBySurveyId(surveyId)
        setData(one)
        return
      }
      await ensureSessionReady()
      const one = await installationsData.getInstallationBySurveyId(surveyId)
      setData(one)
    } catch (e) {
      try {
        const one = await installationsData.getInstallationBySurveyId(surveyId)
        if (one) {
          setData(one)
          setError(null)
          return
        }
      } catch {
        // fall through
      }
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      setLoading(false)
    }
  }, [surveyId])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

// Inspections
export function useInspections() {
  const [data, setData] = useState<Inspection[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const isInitialLoadRef = useRef(true)
  const refetch = useCallback(async () => {
    setLoading(isInitialLoadRef.current)
    setError(null)
    try {
      await ensureSessionReady()
      const list = await inspectionsData.listInspections()
      setData(list)
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      isInitialLoadRef.current = false
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

export function useInspection(id: string | null) {
  const [data, setData] = useState<Inspection | undefined>(undefined)
  const [loading, setLoading] = useState(!!id)
  const [error, setError] = useState<Error | null>(null)
  const refetch = useCallback(async () => {
    if (!id) {
      setData(undefined)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      await ensureSessionReady()
      const one = await inspectionsData.getInspectionById(id)
      setData(one)
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      setLoading(false)
    }
  }, [id])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}

export function useInspectionByInstallationId(installationId: string | null) {
  const [data, setData] = useState<Inspection | undefined>(undefined)
  const [loading, setLoading] = useState(!!installationId)
  const [error, setError] = useState<Error | null>(null)
  const refetch = useCallback(async () => {
    if (!installationId) {
      setData(undefined)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      await ensureSessionReady()
      const one = await inspectionsData.getInspectionByInstallationId(installationId)
      setData(one)
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      setLoading(false)
    }
  }, [installationId])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { data, loading, error, refetch }
}
