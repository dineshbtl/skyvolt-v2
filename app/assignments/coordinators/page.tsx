"use client"

import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { SectionCoordinatorCard } from "@/components/assignments/section-coordinator-card"
import { useCoordinatorAssignmentMode } from "@/lib/data/project-settings"

export default function SectionCoordinatorsPage() {
  const { isSingle, loading } = useCoordinatorAssignmentMode()

  return (
    <div className="w-full max-w-5xl mx-auto px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
            <Link href="/assignments">
              <ArrowLeft className="h-4 w-4 mr-1" />
              Back to Assignments
            </Link>
          </Button>
          <h1 className="text-2xl sm:text-3xl font-bold text-foreground">Section → Coordinator</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Assign one Coordinator (Block / Village Supervisor) to each section. Every location in that section — and any newly imported Excel locations — automatically belongs to that coordinator.
          </p>
        </div>
      </div>

      {!loading && !isSingle ? (
        <Card className="border-amber-200 bg-amber-50/60">
          <CardContent className="py-4 text-sm text-amber-900">
            <strong>Multiple coordinators mode is active.</strong> You can split villages into blocks on{" "}
            <Link href="/assignments/blocks" className="font-medium underline underline-offset-2">
              Village Blocks
            </Link>{" "}
            or assign site-by-site on{" "}
            <Link href="/assignments/locations" className="font-medium underline underline-offset-2">
              Assign Locations
            </Link>
            . Switching to <em>Single coordinator per section</em> in{" "}
            <Link href="/settings" className="font-medium underline underline-offset-2">
              Settings
            </Link>{" "}
            enforces one coordinator per section.
          </CardContent>
        </Card>
      ) : null}

      <SectionCoordinatorCard nextAfterCreate="/assignments/coordinators" />
    </div>
  )
}
