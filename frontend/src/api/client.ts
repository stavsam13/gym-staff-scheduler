import { apiHref } from '../config'

/** An error response from the API: `message` is safe to show to the manager. */
export class ApiError extends Error {
  readonly status: number
  readonly details: { loc: string[]; message: string }[]

  constructor(status: number, message: string, details: ApiError['details'] = []) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.details = details
  }
}

type TokenGetter = () => Promise<string | null>
let tokenGetter: TokenGetter = async () => null

/** The auth layer registers how to get the current JWT (Cognito ID token). */
export function setTokenGetter(getter: TokenGetter): void {
  tokenGetter = getter
}

export interface RequestOptions {
  body?: unknown
  /** Send raw bytes (e.g. an .xlsx upload) instead of JSON. */
  raw?: Blob
  signal?: AbortSignal
}

export async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  { body, raw, signal }: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {}
  const token = await tokenGetter()
  if (token) headers.Authorization = `Bearer ${token}`
  let payload: BodyInit | undefined
  if (raw) {
    payload = raw
    headers['Content-Type'] = 'application/octet-stream'
  } else if (body !== undefined) {
    payload = JSON.stringify(body)
    headers['Content-Type'] = 'application/json'
  }

  let response: Response
  try {
    response = await fetch(apiHref(path), { method, headers, body: payload, signal })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError(0, 'Can’t reach the server. Check your connection and try again.')
  }

  if (response.status === 204) return undefined as T
  const type = response.headers.get('content-type') ?? ''
  const data: unknown = type.includes('json') ? await response.json() : await response.text()
  if (!response.ok) {
    const info = (typeof data === 'object' && data !== null ? data : {}) as {
      message?: string
      details?: ApiError['details']
    }
    throw new ApiError(response.status, info.message ?? fallbackMessage(response.status), info.details)
  }
  return data as T
}

function fallbackMessage(status: number): string {
  if (status === 401 || status === 403) return 'Your session has expired. Please sign in again.'
  if (status === 404) return 'Not found.'
  if (status >= 500) return 'Something went wrong on the server. Please try again.'
  return `Request failed (${status}).`
}
