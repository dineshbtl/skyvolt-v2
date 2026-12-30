"use client"

import { useEffect, useRef } from "react"
import { buildAuthHeaders } from "@/lib/data/auth-headers"

export type AssignedSiteMaterial = {
  deliveryId: string
  materialName: string
  qty: number
  unit: string
  serialNos: string[]
  status: string
  notes: string | null
}

/**
 * Headless loader that fetches materials mapped to the selected survey by the
 * Block / Village Supervisor and auto-populates the wizard's material lines
 * (no duplicate banner UI).
 */
export function AssignedMaterialsBanner({
  surveyId,
  onLoaded,
}: {
  surveyId: string
  onLoaded?: (items: AssignedSiteMaterial[]) => void
}) {
  const onLoadedRef = useRef(onLoaded)
  onLoadedRef.current = onLoaded

  useEffect(() => {
    const id = surveyId.trim()
    if (!id) return
    let cancelled = false
    void (async () => {
      try {
        const headers = await buildAuthHeaders(false)
        const res = await fetch(
          `/api/installations/assigned-materials?surveyId=${encodeURIComponent(id)}`,
          { headers },
        )
        if (!res.ok) return
        const json = (await res.json()) as { items?: AssignedSiteMaterial[] }
        if (cancelled) return
        onLoadedRef.current?.(json.items ?? [])
      } catch {
        // Non-blocking: legacy sites without mapped deliveries still work
      }
    })()
    return () => {
      cancelled = true
    }
  }, [surveyId])

  return null
}
