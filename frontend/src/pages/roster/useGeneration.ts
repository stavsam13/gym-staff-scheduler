import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/endpoints'
import { keys } from '../../api/queries'
import type { Job } from '../../api/types.gen'

type Status = NonNullable<Job['status']>
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Generate or re-plan a month (FR-16, FR-22): queue the job, poll it every second, and
 * when it is done refresh the plan and report the new version.
 */
export function useGeneration(
  month: string,
  onDone: (job: Job, baseVersion: number | null) => void,
) {
  const client = useQueryClient()
  const [running, setRunning] = useState<{ month: string; status: Status } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const run = async (request: () => Promise<{ jobId: string }>, baseVersion: number | null) => {
    setError(null)
    try {
      const { jobId } = await request()
      setRunning({ month, status: 'queued' })
      for (let delay = 0; alive.current; delay = 1000) {
        await wait(delay)
        const job = await api.jobs.get(jobId)
        if (job.status === 'succeeded' || job.status === 'failed') {
          if (job.status === 'succeeded')
            await client.invalidateQueries({ queryKey: [...keys.plans, month], exact: true })
          setRunning(null)
          onDone(job, baseVersion)
          return
        }
        setRunning({ month, status: job.status ?? 'queued' })
      }
    } catch (e) {
      setRunning(null)
      setError(e)
    }
  }

  const current = running?.month === month ? running : null
  return {
    status: current?.status ?? null,
    busy: running !== null,
    error,
    generate: () => run(() => api.plans.generate(month, {}), null),
    replan: (baseVersion: number, fromDate: string) =>
      run(() => api.plans.replan(month, { baseVersion, fromDate }), baseVersion),
  }
}
