import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/endpoints'
import { keys } from '../../api/queries'

/** Two versions of a month to compare, with an optional heading. */
export type Compare = { from: number; to: number; title?: string }

export const useDiff = (month: string, compare: Compare | null) =>
  useQuery({
    queryKey: [...keys.plans, month, 'diff', compare?.from, compare?.to],
    queryFn: () => api.plans.diff(month, compare!.to, compare!.from),
    enabled: compare !== null,
    staleTime: Infinity,
  })
