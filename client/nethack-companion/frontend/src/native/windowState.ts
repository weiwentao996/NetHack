import type {NativeEvent, NativeGameModel} from '../types'

export function applyNativeWindowEvent(current: NativeGameModel, event: NativeEvent) {
  const next: NativeGameModel = {...current}
  const window = Number(event.window || 0)
  const action = String(event.action || '')
  const windowType = Number(event.windowType || 0)
  if (action === 'create') {
    if (windowType === 1) next.messageWindow = window
    if (windowType === 3) next.mapWindow = window
    if (windowType === 5) next.textWindow = window
  } else if (action === 'clear') {
    if (window === next.mapWindow) next.cells = {}
    if (window === next.messageWindow) next.liveMessage = ''
    if (window === next.textWindow) next.textLines = []
  } else if (action === 'destroy') {
    if (window === next.textWindow) {
      next.textLines = []
      next.textWindow = 0
    }
    if (next.menu?.window === window) next.menu = null
  }
  return next
}
