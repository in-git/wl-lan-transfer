import { useEffect, useRef, useState } from 'react'
import { FilePreviewTile } from '../../../components/file/FilePreview'
import FileTypeIcon from '../../../components/file/FileTypeIcon'

export default function LazyPreview({
  path,
  fileName,
  onPreview,
}: {
  path: string
  fileName?: string | null
  onPreview: () => void
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [active, setActive] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setActive(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setActive(true)
        observer.disconnect()
      },
      { rootMargin: '400px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [path])

  return (
    <span ref={ref} className="file-group-lazy-preview">
      {active ? (
        <FilePreviewTile
          path={path}
          fileName={fileName}
          className="file-group-preview file-preview-card"
          onPreview={onPreview}
          compact
        />
      ) : (
        <span className="file-group-preview-fallback">
          <span className="file-type-icon"><FileTypeIcon fileName={fileName} size={36} /></span>
        </span>
      )}
    </span>
  )
}
