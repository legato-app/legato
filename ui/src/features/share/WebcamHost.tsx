import { WebcamScan } from '../../app/pages'
import { PageBoundary } from '../../app/PageBoundary'
import { useWebcam } from './webcam'

/** Mounted once in App: the webcam's window wherever `scanWebcam` opened it from, loaded then. */
export function WebcamHost() {
  const open = useWebcam((s) => s.open)
  return (
    open && (
      <PageBoundary key={open.id} fallback={null}>
        <WebcamScan done={open.done} />
      </PageBoundary>
    )
  )
}
