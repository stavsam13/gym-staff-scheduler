/** Getting a published week out of the app: download, the phone's share sheet, CSV. */
import { api } from '../api/endpoints'
import type { Publication } from '../api/types.gen'
import { fileName } from './publication'
import { rosterPng } from './rosterImage'

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const pngFile = async (pub: Publication) => {
  const blob = await rosterPng(pub)
  if (!blob) throw new Error('This browser can’t draw the picture.')
  return new File([blob], fileName(pub, 'png'), { type: 'image/png' })
}

/** True where the browser can hand a picture to another app (phones, some laptops). */
export const canShareFiles = () => {
  if (typeof navigator.canShare !== 'function') return false
  const probe = new File([''], 'roster.png', { type: 'image/png' })
  return navigator.canShare({ files: [probe] })
}

/** Open the share sheet with the picture (WhatsApp, Viber, mail…). */
export async function sharePicture(pub: Publication): Promise<'shared' | 'cancelled'> {
  const file = await pngFile(pub)
  try {
    await navigator.share({ files: [file], title: `Roster, week of ${pub.weekStart}` })
    return 'shared'
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled'
    throw e
  }
}

export async function downloadPicture(pub: Publication) {
  download(await pngFile(pub), fileName(pub, 'png'))
}

export async function downloadCsv(pub: Publication) {
  const text = await api.publications.csv(pub.weekStart, pub.version)
  download(new Blob([text], { type: 'text/csv;charset=utf-8' }), fileName(pub, 'csv'))
}
