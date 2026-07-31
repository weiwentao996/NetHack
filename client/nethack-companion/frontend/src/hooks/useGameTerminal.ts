import {useEffect, useRef, type MutableRefObject, type RefObject} from 'react'
import {FitAddon} from '@xterm/addon-fit'
import {Terminal} from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import {Events} from '@wailsio/runtime'
import {GameService, type GameStatus} from '../../bindings/nethack/client'
import {DEMO_GAME} from '../demo'
import {applyNativeEvents} from '../native/model'
import type {NativeEvent, NativeGameModel} from '../types'
import {getErrorMessage} from '../utils'
import {terminalScreen} from '../terminal/alignment'

export type GameTerminalApi = {
  terminalRef: RefObject<Terminal | null>
  translatedTerminalRef: RefObject<Terminal | null>
  fitAddonRef: RefObject<FitAddon | null>
}

/**
 * 初始化主游戏终端与镜像翻译终端，订阅 Wails 事件（输出/原生事件/状态），
 * 并在卸载时完整清理。与原 App 内单一 effect 行为一致，仅在挂载时运行一次。
 */
export function useGameTerminal(options: {
  hostRef: RefObject<HTMLDivElement | null>
  translatedHostRef: RefObject<HTMLDivElement | null>
  gameStatusRef: MutableRefObject<GameStatus>
  onGameContent: (content: string) => void
  onDimensions: (dimensions: {columns: number; rows: number}) => void
  onNativeGame: (updater: (current: NativeGameModel) => NativeGameModel) => void
  onGameHistoryOpen: (open: boolean) => void
  onStatus: (status: GameStatus) => void
  onNotice: (message: string) => void
}): GameTerminalApi {
  const {hostRef, translatedHostRef, gameStatusRef} = options
  const terminalRef = useRef<Terminal | null>(null)
  const translatedTerminalRef = useRef<Terminal | null>(null)
  const fitAddonRef = useRef<FitAddon | null>(null)
  const snapshotTimerRef = useRef<number | undefined>(undefined)
  const gameResizeTimerRef = useRef<number | undefined>(undefined)
  const wheelGuardUntilRef = useRef(0)
  const nativeEventQueueRef = useRef<NativeEvent[]>([])
  const nativeFrameRef = useRef(0)

  useEffect(() => {
    const host = hostRef.current
    const translatedHost = translatedHostRef.current
    if (!host || !translatedHost) return

    const terminalOptions = {
      allowTransparency: true,
      convertEol: false,
      fontFamily: '"SFMono-Regular", Consolas, "Liberation Mono", monospace',
      fontSize: 12,
      lineHeight: 1.2,
      scrollback: 0,
    } as const
    const terminal = new Terminal({...terminalOptions, cursorBlink: true, cursorStyle: 'block', theme: {
      background: '#0a0f0c', foreground: '#c6d2c8', cursor: '#9ee27f', cursorAccent: '#0a0f0c', selectionBackground: '#39533b88',
      black: '#101512', red: '#ef8c79', green: '#9ee27f', yellow: '#d9b96e', blue: '#82a9d8', magenta: '#c79bd8', cyan: '#80c9bf', white: '#d8e0da',
    }})
    const translatedTerminal = new Terminal({...terminalOptions, cursorBlink: false, disableStdin: true, scrollback: 0, theme: {
      background: '#0b110d', foreground: '#b8d9b4', cursor: '#0b110d', cursorAccent: '#0b110d', selectionBackground: '#39533b88',
    }})
    const fitAddon = new FitAddon()
    terminal.loadAddon(fitAddon)
    terminal.open(host)
    translatedTerminal.open(translatedHost)
    terminalRef.current = terminal
    translatedTerminalRef.current = translatedTerminal
    fitAddonRef.current = fitAddon

    const updateSnapshot = () => {
      window.clearTimeout(snapshotTimerRef.current)
      snapshotTimerRef.current = window.setTimeout(() => {
        const current = terminalScreen(terminal)
        if (current) options.onGameContent(current)
      }, 80)
    }

    const fit = () => {
      try {
        const preferredSize = host.clientWidth <= 520 ? 8 : 12
        let fontSize = preferredSize
        for (;;) {
          terminal.options.fontSize = fontSize
          fitAddon.fit()
          if ((terminal.cols >= 80 && terminal.rows >= 24) || fontSize <= 6) break
          const columnRatio = terminal.cols / 80
          const rowRatio = terminal.rows / 24
          const nextSize = Math.max(6, Math.floor(fontSize * Math.min(columnRatio, rowRatio) * 10) / 10)
          fontSize = nextSize >= fontSize ? Math.max(6, fontSize - 0.5) : nextSize
        }
        if (terminal.cols < 80 || terminal.rows < 24) terminal.resize(80, 24)
        translatedTerminal.options.fontSize = terminal.options.fontSize
        translatedTerminal.resize(terminal.cols, terminal.rows)
        options.onDimensions({columns: terminal.cols, rows: terminal.rows})
      } catch {
        return
      }
    }
    const resizeObserver = new ResizeObserver(fit)
    resizeObserver.observe(host)
    fit()
    terminal.write(DEMO_GAME.replace(/\n/g, '\r\n'), updateSnapshot)

    const inputDisposable = terminal.onData(data => {
      if (!gameStatusRef.current.running) return
      if (Date.now() < wheelGuardUntilRef.current && (/^\x1b\[[ABCD]/.test(data) || /^\x1b\[</.test(data))) return
      GameService.SendInput(data).catch(error => options.onNotice(getErrorMessage(error)))
    })

    const handleTerminalWheel = (event: WheelEvent) => {
      wheelGuardUntilRef.current = Date.now() + 120
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.deltaY !== 0) {
        const direction = event.deltaY > 0 ? 1 : -1
        const lines = Math.min(6, Math.max(1, Math.ceil(Math.abs(event.deltaY) / 40)))
        terminal.scrollLines(direction * lines)
      }
    }
    host.addEventListener('wheel', handleTerminalWheel, {capture: true, passive: false})
    const resizeDisposable = terminal.onResize(({cols, rows}) => {
      if (gameStatusRef.current.running) {
        window.clearTimeout(gameResizeTimerRef.current)
        gameResizeTimerRef.current = window.setTimeout(() => {
          GameService.ResizeGame(cols, rows).catch(() => undefined)
        }, 120)
      }
    })
    const offOutput = Events.On('game:output', event => {
      const output = typeof event.data === 'string' ? event.data : ''
      terminal.write(output, updateSnapshot)
    })
    const offNative = Events.On('game:native-event', event => {
      if (typeof event.data !== 'string') return
      try {
        const parsed = JSON.parse(event.data) as NativeEvent
        if (String(parsed.type || '') === 'history' && String(parsed.action || '') === 'show') {
          options.onGameHistoryOpen(true)
          return
        }
        nativeEventQueueRef.current.push(parsed)
        if (!nativeFrameRef.current) {
          nativeFrameRef.current = window.requestAnimationFrame(() => {
            nativeFrameRef.current = 0
            const queued = nativeEventQueueRef.current.splice(0)
            if (queued.length) options.onNativeGame(current => applyNativeEvents(current, queued))
          })
        }
      } catch {
        terminal.write(`\r\n[客户端] 忽略了无效的原生事件\r\n`)
      }
    })
    const offStatus = Events.On('game:status', event => {
      options.onStatus(event.data as GameStatus)
      updateSnapshot()
    })

    return () => {
      window.clearTimeout(snapshotTimerRef.current)
      window.clearTimeout(gameResizeTimerRef.current)
      window.cancelAnimationFrame(nativeFrameRef.current)
      nativeFrameRef.current = 0
      nativeEventQueueRef.current = []
      offOutput()
      offNative()
      offStatus()
      inputDisposable.dispose()
      resizeDisposable.dispose()
      host.removeEventListener('wheel', handleTerminalWheel, {capture: true})
      resizeObserver.disconnect()
      terminal.dispose()
      translatedTerminal.dispose()
      terminalRef.current = null
      translatedTerminalRef.current = null
      fitAddonRef.current = null
    }
    // 与原单文件 effect 一致：仅在挂载时建立终端与订阅。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return {terminalRef, translatedTerminalRef, fitAddonRef}
}
