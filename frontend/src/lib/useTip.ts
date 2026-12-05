import { useState } from 'react'

const read = (key: string) => {
  try {
    return window.localStorage.getItem(key) === 'seen'
  } catch {
    return false
  }
}

/** A tip shown until the manager dismisses it once, remembered on this device. */
export function useTip(name: string): [boolean, () => void] {
  const key = `tip.${name}`
  const [seen, setSeen] = useState(() => read(key))
  const dismiss = () => {
    try {
      window.localStorage.setItem(key, 'seen')
    } catch {
      // private mode: it just comes back next time
    }
    setSeen(true)
  }
  return [!seen, dismiss]
}
