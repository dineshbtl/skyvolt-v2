import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

type ListPageShellProps = {
  children: ReactNode
  className?: string
}

/** Shared padding and safe-area bottom for paginated list routes (single scroll via layout main). */
export function ListPageShell({ children, className }: ListPageShellProps) {
  return <div className={cn('list-page-content', className)}>{children}</div>
}
