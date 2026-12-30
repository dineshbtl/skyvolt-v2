"use client"

import { useEffect, useState } from "react"
import { Package } from "lucide-react"
import { buildAuthHeaders } from "@/lib/data/auth-headers"

export type InstallerStockBalance = {
  materialName: string
  unit: string
  availableQty: number
  availableSerials: string[]
}

/**
 * Hybrid mode: shows unused materials/serials issued directly to the installer
 * by their Block / Village Coordinator. Clicking a chip auto-fills or adds a
 * material line in Step 2 of the installation wizard.
 */
export function InstallerStockPicker({
  enabled,
  usedSerials,
  onPick,
}: {
  enabled: boolean
  usedSerials: Set<string>
  onPick: (materialName: string, unit: string, serialNo?: string) => void
}) {
  const [balances, setBalances] = useState<InstallerStockBalance[]>([])

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void (async () => {
      try {
        const headers = await buildAuthHeaders(false)
        const res = await fetch("/api/material-flow/installer-stock", {
          headers,
          cache: "no-store",
        })
        if (!res.ok) return
        const json = (await res.json()) as { items?: InstallerStockBalance[] }
        if (!cancelled) setBalances(Array.isArray(json.items) ? json.items : [])
      } catch {
        // Non-blocking
      }
    })()
    return () => {
      cancelled = true
    }
  }, [enabled])

  if (!enabled || balances.length === 0) return null

  return (
    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <Package className="h-3.5 w-3.5 text-primary" />
        From My Issued Stock (tap to add to this installation)
      </div>
      <div className="space-y-2">
        {balances.map((b) => (
          <div key={b.materialName} className="space-y-1">
            <div className="text-xs text-muted-foreground">
              <strong className="text-foreground">{b.materialName}</strong> · {b.availableQty} {b.unit} available
            </div>
            {b.availableSerials.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {b.availableSerials.map((sn) => {
                  const selected = usedSerials.has(sn.trim().toLowerCase())
                  return (
                    <button
                      key={`${b.materialName}-${sn}`}
                      type="button"
                      disabled={selected}
                      onClick={() => onPick(b.materialName, b.unit, sn)}
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] transition ${
                        selected
                          ? "border-emerald-300 bg-emerald-100 text-emerald-800 cursor-default"
                          : "border-border bg-background hover:bg-muted text-foreground"
                      }`}
                    >
                      {sn}
                      {selected ? " ✓" : ""}
                    </button>
                  )
                })}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onPick(b.materialName, b.unit)}
                className="rounded border border-border bg-background px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
              >
                + Add {b.materialName} ({b.availableQty} {b.unit})
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
