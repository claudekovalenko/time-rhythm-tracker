import { useEffect } from 'react'

export default function Toast({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const id = setTimeout(onDone, 4200)
    return () => clearTimeout(id)
  }, [message, onDone])

  return (
    <div className="toast" role="status" aria-live="polite" onClick={onDone}>
      {message}
    </div>
  )
}
