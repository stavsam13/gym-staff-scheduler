import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/endpoints'
import { keys } from '../../api/queries'
import type { GenerateRequest, Job } from '../../api/types.gen'

type Status = NonNullable<Job['status']>
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Generate or re-plan a month or some of its weeks (FR-16, FR-22, FR-22a): queue the job, poll it every second, and
 * when it is done refresh the plan and report the new version.
 */
export function useGeneration(
  month: string,
  onDone: (job: Job, baseVersion: number | null, request: GenerateRequest | null) => void,
) {
  const client = useQueryClient()
  const [running, setRunning] = useState<{
    month: string
    status: Status
    weeks: string[] | null
  } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const run = async (
    request: () => Promise<{ jobId: string }>,
    baseVersion: number | null,
    body: GenerateRequest | null = null,
  ) => {
    setError(null)
    try {
      const { jobId } = await request()
      setRunning({ month, status: 'queued', weeks: body?.weeks ?? null })
      for (let delay = 0; alive.current; delay = 1000) {
        await wait(delay)
        const job = await api.jobs.get(jobId)
        if (job.status === 'succeeded' || job.status === 'failed') {
          if (job.status === 'succeeded')
            await client.invalidateQueries({ queryKey: [...keys.plans, month], exact: true })
          setRunning(null)
          onDone(job, baseVersion, body)
          return
        }
        setRunning({ month, status: job.status ?? 'queued', weeks: body?.weeks ?? null })
      }
    } catch (e) {
      setRunning(null)
      setError(e)
    }
  }

  const current = running?.month === month ? running : null
  return {
    status: current?.status ?? null,
    /** The weeks being planned, or null for the whole month. */
    weeks: current?.weeks ?? null,
    busy: running !== null,
    error,
    /** The whole month, or only ``weeks`` of it, maybe starting from last week. */
    generate: (body: GenerateRequest = {}) =>
      run(() => api.plans.generate(month, body), body.baseVersion ?? null, body),
    replan: (baseVersion: number, fromDate: string) =>
      run(() => api.plans.replan(month, { baseVersion, fromDate }), baseVersion),
  }
}
