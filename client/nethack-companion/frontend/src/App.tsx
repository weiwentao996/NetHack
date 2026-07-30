import {useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent} from 'react'
import {Events} from '@wailsio/runtime'
import {Terminal} from '@xterm/xterm'
import {FitAddon} from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import {
  AIService,
  GameService,
  type AIConfig,
  type ChatMessage,
  type GameCandidate,
  type GameConfig,
  type GameDiscovery,
  type GameStatus,
  type PublicAIConfig,
} from '../bindings/nethack/client'

type ConversationMessage = ChatMessage & {
  id: string
  createdAt: number
  model?: string
  tokens?: number
}

type NativeGlyph = {
  glyph: number
  ttyChar: number
  color: number
  customColor: number
  tile: number
  flags: number
  frameColor: number
}

type NativeMenuItem = {
  index: number
  selectable: boolean
  accelerator: number
  groupAccelerator: number
  attr: number
  color: number
  flags: number
  text: string
  selected?: boolean
}

type NativeInput = {kind: string; prompt: string; choices: string; defaultKey: number}

type NativeGameModel = {
  active: boolean
  mapWindow: number
  messageWindow: number
  textWindow: number
  cells: Record<string, NativeGlyph>
  status: Record<number, string>
  messages: string[]
  textLines: string[]
  menu: {window: number; prompt: string; items: NativeMenuItem[]; how?: number} | null
  input: NativeInput | null
  cursor: {x: number; y: number}
}

const emptyNativeGame: NativeGameModel = {
  active: false,
  mapWindow: 0,
  messageWindow: 0,
  textWindow: 0,
  cells: {},
  status: {},
  messages: [],
  textLines: [],
  menu: null,
  input: null,
  cursor: {x: 0, y: 0},
}

const NETHACK_COLORS = ['#778078', '#ef8c79', '#9ee27f', '#d9b96e', '#82a9d8', '#c79bd8', '#80c9bf', '#d8e0da', '#707973', '#ff9f8c', '#b3f28f', '#efd27e', '#91baf0', '#ddb0ef', '#91dfd3', '#ffffff']

function cleanStatusText(value = '') {
  return value.replace(/\\G[0-9a-f]{8}:/gi, '$').trim()
}

function applyNativeEvent(current: NativeGameModel, event: Record<string, unknown>): NativeGameModel {
  const next: NativeGameModel = {...current}
  const type = String(event.type || '')
  if (type === 'ready') return {...emptyNativeGame, active: true}
  if (type === 'window') {
    const window = Number(event.window || 0)
    const action = String(event.action || '')
    const windowType = Number(event.windowType || 0)
    if (action === 'create') {
      if (windowType === 1) next.messageWindow = window
      if (windowType === 3) next.mapWindow = window
      if (windowType === 4) next.textWindow = window
    } else if (action === 'clear') {
      if (window === next.mapWindow) next.cells = {}
      if (window === next.textWindow) next.textLines = []
    } else if (action === 'destroy') {
      if (window === next.textWindow) next.textLines = []
      if (next.menu?.window === window) next.menu = null
    }
    return next
  }
  if (type === 'glyph') {
    const x = Number(event.x || 0)
    const y = Number(event.y || 0)
    next.cells = {...current.cells, [`${x},${y}`]: {
      glyph: Number(event.glyph ?? -1), ttyChar: Number(event.ttyChar ?? 32), color: Number(event.color || 0),
      customColor: Number(event.customColor || 0), tile: Number(event.tile ?? -1), flags: Number(event.flags || 0), frameColor: Number(event.frameColor || 0),
    }}
    return next
  }
  if (type === 'cursor') {
    next.cursor = {x: Number(event.x || 0), y: Number(event.y || 0)}
    return next
  }
  if (type === 'status' && String(event.action || '') === 'update') {
    const field = Number(event.field)
    if (field >= 0 && field !== 22) next.status = {...current.status, [field]: cleanStatusText(String(event.text || ''))}
    return next
  }
  if (type === 'raw') {
    const text = String(event.text || '').trimEnd()
    if (text) next.messages = [...current.messages, text].slice(-4)
    return next
  }
  if (type === 'document') {
    next.textLines = String(event.action || '') === 'show' ? ((event.lines as string[]) || []) : []
    return next
  }
  if (type === 'text') {
    const text = String(event.text || '')
    const window = Number(event.window || 0)
    if (window === current.messageWindow) next.messages = [...current.messages, text].filter(Boolean).slice(-4)
    else next.textLines = [...current.textLines, text]
    return next
  }
  if (type === 'menu' && String(event.action || '') === 'end') {
    next.menu = {window: Number(event.window || 0), prompt: String(event.prompt || ''), items: (event.items as NativeMenuItem[]) || []}
    return next
  }
  if (type === 'menu' && String(event.action || '') === 'toggle' && current.menu) {
    const target = Number(event.index)
    next.menu = {...current.menu, items: current.menu.items.map(item => item.index === target ? {...item, selected: Boolean(event.selected)} : item)}
    return next
  }
  if (type === 'menu' && String(event.action || '') === 'select' && current.menu) {
    next.menu = {...current.menu, how: Number(event.how || 0)}
    return next
  }
  if (type === 'input') {
    next.input = {kind: String(event.kind || 'key'), prompt: String(event.prompt || ''), choices: String(event.choices || ''), defaultKey: Number(event.defaultKey || 0)}
    return next
  }
  return next
}

function nativeStatusLines(model: NativeGameModel) {
  const value = (field: number) => model.status[field] || ''
  const line1 = [value(0), `St:${value(1)}`, `Dx:${value(2)}`, `Co:${value(3)}`, `In:${value(4)}`, `Wi:${value(5)}`, `Ch:${value(6)}`, value(7)].filter(Boolean).join('  ')
  const line2 = [value(20), value(10) && `$:${value(10)}`, value(18) && `HP:${value(18)}(${value(19)})`, value(11) && `Pw:${value(11)}(${value(12)})`, value(14) && `AC:${value(14)}`, value(13) && `Exp:${value(13)}`, value(16) && `T:${value(16)}`, value(17)].filter(Boolean).join('  ')
  return [line1, line2]
}

function nativeSnapshot(model: NativeGameModel) {
  const map = Array.from({length: 21}, (_, y) => Array.from({length: 80}, (_, x) => String.fromCodePoint(model.cells[`${x},${y}`]?.ttyChar || 32)).join('').trimEnd())
  const [status1, status2] = nativeStatusLines(model)
  const message = model.input?.prompt || model.messages[model.messages.length - 1] || ''
  return [...map, status1, status2, message].join('\n').replace(/\s+$/, '')
}

function nativeTranslationText(model: NativeGameModel) {
  const [status1, status2] = nativeStatusLines(model)
  const lines = [status1, status2, model.input?.prompt || model.messages[model.messages.length - 1] || '']
  if (model.textLines.length) lines.push(...model.textLines)
  else if (model.menu) lines.push(model.menu.prompt, ...model.menu.items.map(item => item.text))
  return lines.join('\n')
}

function NativeGameSurface({model, translatedGrid, onInput}: {model: NativeGameModel; translatedGrid?: string[]; onInput: (value: string) => void}) {
  const [status1, status2] = nativeStatusLines(model)
  const footer = translatedGrid ? translatedGrid.slice(0, 3) : [status1, status2, model.input?.prompt || model.messages[model.messages.length - 1] || '']
  const overlayLines = model.textLines.length ? (translatedGrid?.slice(3, 3 + model.textLines.length) || model.textLines) : null
  const translatedMenuOffset = 4
  return (
    <div className="native-game-surface">
      <div className="native-map" aria-label="NetHack 固定 80×21 地图">
        {Array.from({length: 21}, (_, y) => <div className="native-map-row" key={y}>{Array.from({length: 80}, (_, x) => {
          const glyph = model.cells[`${x},${y}`]
          const char = String.fromCodePoint(glyph?.ttyChar || 32)
          const isCursor = model.cursor.x === x && model.cursor.y === y
          return <span key={x} className={isCursor ? 'native-cell cursor' : 'native-cell'} style={{color: NETHACK_COLORS[glyph?.color || 0] || NETHACK_COLORS[7]}}>{char}</span>
        })}</div>)}
      </div>
      <div className="native-status"><div>{footer[0] || '\u00a0'}</div><div>{footer[1] || '\u00a0'}</div><div className="native-message">{footer[2] || '\u00a0'}</div></div>
      {(overlayLines || (model.menu && model.input?.kind === 'menu')) && <div className="native-overlay">
        {overlayLines ? <div className="native-document">{overlayLines.map((line, index) => <div key={index}>{line || '\u00a0'}</div>)}</div> : <div className="native-menu">
          <strong>{translatedGrid?.[3] || model.menu?.prompt}</strong>
          {model.menu?.items.map(item => item.selectable
            ? <button key={item.index} className={item.selected ? 'selected' : ''} onKeyDown={event => event.stopPropagation()} onClick={() => onInput(String.fromCodePoint(item.accelerator))}><kbd>{item.accelerator ? String.fromCodePoint(item.accelerator) : '↵'}</kbd>{translatedGrid?.[translatedMenuOffset + item.index] || item.text}</button>
            : <div className="native-menu-note" key={item.index}>{translatedGrid?.[translatedMenuOffset + item.index] || item.text || '\u00a0'}</div>)}
          {model.menu?.how === 2 && <div className="native-menu-actions"><button onClick={() => onInput('\x1b')}>取消</button><button className="selected" onClick={() => onInput('\n')}>确认选择</button></div>}
        </div>}
      </div>}
    </div>
  )
}

const DEMO_GAME = `NetHack 3.7.0                                     Turn 184

                     --------
                     |......|
                     |..@f..+
                     |......|
                     ----.---
                         #
                        ###

Wei the Evoker          St:10 Dx:13 Co:12 In:18 Wi:9 Ch:10
Dlvl:2  $:21  HP:12(12) Pw:8(8) AC:8  Exp:1  T:184

You see here a scroll labeled READ ME.`

const DEMO_TRANSLATION = `NetHack 3.7.0                                     回合 184

                     --------
                     |......|
                     |..@f..+
                     |......|
                     ----.---
                         #
                        ###

Wei，唤魔师             力:10 敏:13 体:12 智:18 感:9 魅:10
地牢层:2  金币:21  生命:12(12) 法力:8(8) 护甲:8  经验:1  回合:184

你看到这里有一张标签为“READ ME”的卷轴。`

const LANGUAGES = ['简体中文', '繁體中文', '日本語', '한국어', 'English', 'Español', 'Deutsch', 'Français']

const defaultConfig: PublicAIConfig = {
  provider: 'deepseek',
  baseURL: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  targetLanguage: '简体中文',
  hasAPIKey: false,
}

const defaultGameConfig: GameConfig = {executable: '', arguments: '', workingDirectory: ''}
const defaultGameDiscovery: GameDiscovery = {
  candidates: [],
  sourceRoot: '',
  managedDirectory: '',
  buildRequired: false,
  message: '正在查找 NetHack…',
}
const defaultGameStatus: GameStatus = {
  running: false,
  pid: 0,
  executable: '',
  startedAt: '',
  exitCode: -1,
  message: '尚未启动游戏',
}

function uid() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return '操作失败，请稍后重试'
}

function terminalScreen(terminal: Terminal) {
  const buffer = terminal.buffer.active
  const firstLine = Math.max(0, buffer.baseY)
  const lastLine = Math.min(buffer.length, firstLine + terminal.rows)
  const lines: string[] = []
  for (let index = firstLine; index < lastLine; index += 1) {
    lines.push(buffer.getLine(index)?.translateToString(true) || '')
  }
  return lines.join('\n').replace(/\s+$/, '')
}

function runeCellWidth(character: string) {
  const code = character.codePointAt(0) || 0
  if (code === 0 || code < 32 || (code >= 0x7f && code < 0xa0)) return 0
  if ((code >= 0x0300 && code <= 0x036f) || (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0x1f3fb && code <= 0x1f3ff)) return 0
  if (
    code >= 0x1100 && (
      code <= 0x115f || code === 0x2329 || code === 0x232a ||
      (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe19) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1faff) ||
      (code >= 0x20000 && code <= 0x3fffd)
    )
  ) return 2
  return 1
}

function cellWidth(value: string) {
  return Array.from(value).reduce((width, character) => width + runeCellWidth(character), 0)
}

function fitToCells(value: string, width: number) {
  if (width <= 0) return ''
  let result = ''
  let used = 0
  const characters = Array.from(value.replace(/[\r\n]/g, ' '))
  for (const character of characters) {
    const next = runeCellWidth(character)
    if (used + next > width) break
    result += character
    used += next
  }
  if (characters.length > Array.from(result).length && width >= 2) {
    while (result && used + 1 > width) {
      const removed = Array.from(result).pop() || ''
      result = Array.from(result).slice(0, -1).join('')
      used -= runeCellWidth(removed)
    }
    if (used < width) {
      result += '…'
      used += 1
    }
  }
  return result + ' '.repeat(Math.max(0, width - used))
}

type LineBlock = {start: number; text: string}

function lineBlocks(line: string): LineBlock[] {
  const matches = line.matchAll(/\S(?:.*?\S)?(?= {2,}|$)/g)
  return Array.from(matches, match => ({
    start: cellWidth(line.slice(0, match.index || 0)),
    text: match[0],
  }))
}

function isAsciiMapLine(line: string) {
  const trimmed = line.trim()
  if (!trimmed) return false
  const letters = (trimmed.match(/[A-Za-z]/g) || []).length
  const mapSymbols = (trimmed.match(/[|+\-#.@<>_^{}\[\]`]/g) || []).length
  return ((trimmed.startsWith('|') || trimmed.endsWith('|')) && mapSymbols >= 2) || (mapSymbols >= 3 && letters <= 4)
}

function alignTranslatedLine(source: string, translated: string, columns: number) {
  if (isAsciiMapLine(source)) return fitToCells(source, columns)
  const sourceBlocks = lineBlocks(source)
  if (sourceBlocks.length === 0) return ' '.repeat(columns)
  const translatedBlocks = lineBlocks(translated)
  const replacements = translatedBlocks.length === sourceBlocks.length
    ? translatedBlocks.map(block => block.text)
    : [translated.trim(), ...sourceBlocks.slice(1).map(block => block.text)]

  let output = ''
  let currentColumn = 0
  sourceBlocks.forEach((block, index) => {
    if (block.start > currentColumn) output += ' '.repeat(block.start - currentColumn)
    const nextStart = sourceBlocks[index + 1]?.start ?? columns
    const blockWidth = Math.max(0, nextStart - block.start - (index + 1 < sourceBlocks.length ? 1 : 0))
    output += fitToCells(replacements[index] || block.text, blockWidth)
    currentColumn = block.start + blockWidth
    if (index + 1 < sourceBlocks.length && currentColumn < nextStart) {
      output += ' '.repeat(nextStart - currentColumn)
      currentColumn = nextStart
    }
  })
  return fitToCells(output, columns)
}

function alignTranslationToGrid(source: string, translated: string, columns: number, rows: number) {
  const sourceLines = source.replace(/\r/g, '').split('\n')
  const translatedLines = translated.replace(/\r/g, '').split('\n')
  return Array.from({length: rows}, (_, row) => alignTranslatedLine(sourceLines[row] || '', translatedLines[row] || '', columns))
}

function App() {
  const [gameContent, setGameContent] = useState(DEMO_GAME)
  const [nativeGame, setNativeGame] = useState<NativeGameModel>(emptyNativeGame)
  const [translation, setTranslation] = useState(DEMO_TRANSLATION)
  const [translationSource, setTranslationSource] = useState(DEMO_GAME)
  const [messages, setMessages] = useState<ConversationMessage[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('nethack-conversation') || '[]')
    } catch {
      return []
    }
  })
  const [question, setQuestion] = useState('')
  const [config, setConfig] = useState<PublicAIConfig>(defaultConfig)
  const [draft, setDraft] = useState<AIConfig>({...defaultConfig, apiKey: ''})
  const [gameConfig, setGameConfig] = useState<GameConfig>(defaultGameConfig)
  const [gameDraft, setGameDraft] = useState<GameConfig>(defaultGameConfig)
  const [gameDiscovery, setGameDiscovery] = useState<GameDiscovery>(defaultGameDiscovery)
  const [gameStatus, setGameStatus] = useState<GameStatus>(defaultGameStatus)
  const [targetLanguage, setTargetLanguage] = useState(defaultConfig.targetLanguage)
  const [autoTranslate, setAutoTranslate] = useState(() => localStorage.getItem('nethack-auto-translate') !== 'false')
  const [translating, setTranslating] = useState(false)
  const [terminalDimensions, setTerminalDimensions] = useState({columns: 80, rows: 24})
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [controlsOpen, setControlsOpen] = useState(false)
  const [gameSettingsOpen, setGameSettingsOpen] = useState(false)
  const [cacheConfirmOpen, setCacheConfirmOpen] = useState(false)
  const [busy, setBusy] = useState<'chat' | 'translate' | 'test' | 'save' | 'cache' | ''>('')
  const [gameBusy, setGameBusy] = useState<'start' | 'stop' | 'save' | 'choose' | 'detect' | 'import' | ''>('')
  const [cacheEntries, setCacheEntries] = useState(0)
  const [translationMeta, setTranslationMeta] = useState('示例译文')
  const [notice, setNotice] = useState('')
  const terminalHostRef = useRef<HTMLDivElement>(null)
  const translatedTerminalHostRef = useRef<HTMLDivElement>(null)
  const nativeHostRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const translatedTerminalRef = useRef<Terminal | null>(null)
  const fitAddonRef = useRef<FitAddon | null>(null)
  const gameStatusRef = useRef(gameStatus)
  const snapshotTimerRef = useRef<number | undefined>(undefined)
  const gameResizeTimerRef = useRef<number | undefined>(undefined)
  const autoTranslateTimerRef = useRef<number | undefined>(undefined)
  const translationInFlightRef = useRef(false)
  const pendingTranslationRef = useRef<{content: string; language: string; manual: boolean} | null>(null)
  const lastTranslationKeyRef = useRef('')
  const autoTranslationPausedRef = useRef(false)
  const wheelGuardUntilRef = useRef(0)
  const chatEndRef = useRef<HTMLDivElement>(null)

  const contextSummary = useMemo(() => gameContent.trim().slice(-12000), [gameContent])
  const translatableContent = useMemo(() => nativeGame.active ? nativeTranslationText(nativeGame) : gameContent, [nativeGame, gameContent])
  const translatedNativeGrid = useMemo(() => {
    const visibleTranslation = translatableContent === translationSource ? translation : translatableContent
    return alignTranslationToGrid(translatableContent, visibleTranslation, 80, Math.max(3, translatableContent.split('\n').length))
  }, [translatableContent, translation, translationSource])

  useEffect(() => {
    gameStatusRef.current = gameStatus
  }, [gameStatus])

  useEffect(() => {
    Promise.all([AIService.GetConfig(), AIService.GetCacheStats()])
      .then(([loadedConfig, stats]) => {
        setConfig(loadedConfig)
        setDraft({...loadedConfig, apiKey: ''})
        setTargetLanguage(loadedConfig.targetLanguage)
        setCacheEntries(stats.entries)
      })
      .catch(() => {
        // Vite browser preview has no native Wails bridge.
      })

    Promise.all([GameService.GetGameConfig(), GameService.GetGameStatus(), GameService.DiscoverExecutables()])
      .then(([loadedGameConfig, loadedStatus, discovery]) => {
        setGameConfig(loadedGameConfig)
        setGameDraft(loadedGameConfig)
        setGameStatus(loadedStatus)
        setGameDiscovery(discovery)
      })
      .catch(() => {
        // Keep the demo terminal visible in browser preview.
      })
  }, [])

  useEffect(() => {
    if (!gameSettingsOpen) return
    GameService.DiscoverExecutables()
      .then(setGameDiscovery)
      .catch(() => undefined)
  }, [gameSettingsOpen])

  useEffect(() => {
    const host = terminalHostRef.current
    const translatedHost = translatedTerminalHostRef.current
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
        if (current) setGameContent(current)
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
        setTerminalDimensions({columns: terminal.cols, rows: terminal.rows})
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
      GameService.SendInput(data).catch(error => setNotice(getErrorMessage(error)))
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
        const parsed = JSON.parse(event.data) as Record<string, unknown>
        setNativeGame(current => applyNativeEvent(current, parsed))
      } catch {
        terminal.write(`\r\n[客户端] 忽略了无效的原生事件\r\n`)
      }
    })
    const offStatus = Events.On('game:status', event => {
      setGameStatus(event.data as GameStatus)
      updateSnapshot()
    })

    return () => {
      window.clearTimeout(snapshotTimerRef.current)
      window.clearTimeout(gameResizeTimerRef.current)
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
  }, [])

  useEffect(() => {
    const terminal = translatedTerminalRef.current
    if (!terminal) return
    const sourceMatches = gameContent === translationSource
    const visibleTranslation = sourceMatches ? translation : gameContent
    const lines = alignTranslationToGrid(gameContent, visibleTranslation, terminalDimensions.columns, terminalDimensions.rows)
    const output = lines.map((line, row) => `\x1b[${row + 1};1H${line}`).join('')
    terminal.write(`\x1b[2J\x1b[H${output}`)
  }, [gameContent, translation, translationSource, terminalDimensions])

  useEffect(() => {
    if (!nativeGame.active) return
    setTerminalDimensions({columns: 80, rows: 24})
    setGameContent(nativeSnapshot(nativeGame))
  }, [nativeGame])

  useEffect(() => {
    if (nativeGame.active) nativeHostRef.current?.focus()
  }, [nativeGame.active])

  useEffect(() => {
    localStorage.setItem('nethack-conversation', JSON.stringify(messages.slice(-80)))
    chatEndRef.current?.scrollIntoView({behavior: 'smooth'})
  }, [messages])

  useEffect(() => {
    localStorage.setItem('nethack-auto-translate', String(autoTranslate))
    autoTranslationPausedRef.current = false
  }, [autoTranslate, targetLanguage, config.baseURL, config.model])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3200)
    return () => window.clearTimeout(timer)
  }, [notice])

  const loadDemo = () => {
    const terminal = terminalRef.current
    if (!terminal || gameStatus.running) return
    setNativeGame(emptyNativeGame)
    terminal.reset()
    terminal.write(DEMO_GAME.replace(/\n/g, '\r\n'), () => setGameContent(terminalScreen(terminal)))
    setTranslation(DEMO_TRANSLATION)
    setTranslationSource(DEMO_GAME)
    setTranslationMeta('示例译文')
  }

  const startGame = async (launchConfig: GameConfig = gameDraft) => {
    if (gameBusy || gameStatus.running) return
    if (!launchConfig.executable && !gameConfig.executable) {
      setGameSettingsOpen(true)
      setNotice('请先选择 NetHack 可执行程序')
      return
    }
    setGameBusy('start')
    const terminal = terminalRef.current
    try {
      setNativeGame(emptyNativeGame)
      terminal?.reset()
      terminal?.write('\x1b[38;5;108m[客户端] 正在启动 NetHack…\x1b[0m\r\n')
      fitAddonRef.current?.fit()
      const status = await GameService.StartGame(launchConfig, terminal?.cols || 80, terminal?.rows || 25)
      setGameStatus(status)
      setGameConfig(launchConfig)
      setGameDraft(launchConfig)
      terminal?.focus()
      setNotice(`NetHack 已启动 · PID ${status.pid}`)
    } catch (error) {
      terminal?.write(`\r\n\x1b[31m[客户端] ${getErrorMessage(error)}\x1b[0m\r\n`)
      setNotice(getErrorMessage(error))
      setGameSettingsOpen(true)
    } finally {
      setGameBusy('')
    }
  }

  const sendNativeInput = (value: string) => {
    if (!gameStatusRef.current.running || !value) return
    GameService.SendInput(value).catch(error => setNotice(getErrorMessage(error)))
  }

  const sendControl = (value: string) => {
    if (!gameStatusRef.current.running) {
      setNotice('请先启动游戏')
      return
    }
    GameService.SendInput(value)
      .then(() => nativeHostRef.current?.focus())
      .catch(error => setNotice(getErrorMessage(error)))
  }

  const handleNativeKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!nativeGame.active || !gameStatus.running) return
    let value = ''
    if (event.ctrlKey && event.key.length === 1) value = String.fromCharCode(event.key.toUpperCase().charCodeAt(0) & 31)
    else if (event.key === 'ArrowUp') value = 'k'
    else if (event.key === 'ArrowDown') value = 'j'
    else if (event.key === 'ArrowLeft') value = 'h'
    else if (event.key === 'ArrowRight') value = 'l'
    else if (event.key === 'Enter') value = '\n'
    else if (event.key === 'Escape') value = '\x1b'
    else if (event.key === 'Backspace') value = '\x7f'
    else if (event.key === 'Tab') value = '\t'
    else if (!event.metaKey && !event.altKey && event.key.length === 1) value = event.key
    if (!value) return
    event.preventDefault()
    event.stopPropagation()
    sendNativeInput(value)
  }

  const stopGame = async () => {
    if (!gameStatus.running || gameBusy) return
    if (!window.confirm('强制停止可能丢失尚未保存的游戏进度。建议先在 NetHack 中正常保存并退出。仍要停止吗？')) return
    setGameBusy('stop')
    try {
      await GameService.StopGame()
      setNotice('已发送强制停止命令')
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setGameBusy('')
    }
  }

  const chooseExecutable = async () => {
    if (gameBusy) return
    setGameBusy('choose')
    try {
      const selected = await GameService.ChooseExecutable()
      if (selected) setGameDraft(current => ({...current, executable: selected}))
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setGameBusy('')
    }
  }

  const detectExecutable = async () => {
    if (gameBusy) return
    setGameBusy('detect')
    try {
      const discovery = await GameService.DiscoverExecutables()
      setGameDiscovery(discovery)
      const detected = discovery.candidates?.[0]
      if (!detected) throw new Error(discovery.message)
      setGameDraft(current => ({...current, executable: detected.path, workingDirectory: detected.workingDirectory}))
      setNotice('已找到 NetHack 可执行程序')
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setGameBusy('')
    }
  }

  const selectCandidate = (candidate: GameCandidate) => {
    setGameDraft(current => ({
      ...current,
      executable: candidate.path,
      workingDirectory: candidate.workingDirectory,
    }))
  }

  const importGame = async () => {
    if (gameBusy) return
    setGameBusy('import')
    try {
      const imported = await GameService.ImportGame()
      if (!imported.executable) return
      setGameConfig(imported)
      setGameDraft(imported)
      const discovery = await GameService.DiscoverExecutables()
      setGameDiscovery(discovery)
      setNotice('NetHack 已完整保存到客户端，之后会优先自动使用')
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setGameBusy('')
    }
  }

  const saveGameConfig = async () => {
    if (gameBusy) return undefined
    setGameBusy('save')
    try {
      const saved = await GameService.SaveGameConfig(gameDraft)
      setGameConfig(saved)
      setGameDraft(saved)
      setGameSettingsOpen(false)
      setNotice('游戏启动设置已保存')
      return saved
    } catch (error) {
      setNotice(getErrorMessage(error))
      return undefined
    } finally {
      setGameBusy('')
    }
  }

  const requestTranslation = async (content: string, language: string, manual: boolean) => {
    const key = `${config.baseURL}\u0000${config.model}\u0000${language}\u0000${terminalDimensions.columns}x${terminalDimensions.rows}\u0000${content}`
    if (!manual && key === lastTranslationKeyRef.current) return
    if (translationInFlightRef.current) {
      pendingTranslationRef.current = {content, language, manual}
      setTranslationMeta('画面已更新 · 等待当前翻译完成')
      return
    }

    translationInFlightRef.current = true
    setTranslating(true)
    let job: {content: string; language: string; manual: boolean} | null = {content, language, manual}
    try {
      while (job) {
        const currentJob = job
        pendingTranslationRef.current = null
        setTranslationMeta(currentJob.manual ? '正在翻译…' : '画面稳定 · 自动翻译中…')
        try {
          const response = await AIService.Translate({content: currentJob.content, targetLanguage: currentJob.language})
          if (!pendingTranslationRef.current) {
            setTranslation(response.content)
            setTranslationSource(currentJob.content)
            lastTranslationKeyRef.current = `${config.baseURL}\u0000${config.model}\u0000${currentJob.language}\u0000${terminalDimensions.columns}x${terminalDimensions.rows}\u0000${currentJob.content}`
            setTranslationMeta(response.cached ? `自动对齐 · 缓存命中 · ${response.model}` : `自动对齐 · ${response.model} · ${response.usage.totalTokens} tokens`)
            const stats = await AIService.GetCacheStats()
            setCacheEntries(stats.entries)
            if (currentJob.manual) setNotice(response.cached ? '已从缓存读取，未调用 API' : '翻译完成并已写入缓存')
          }
        } catch (error) {
          autoTranslationPausedRef.current = false
          setTranslationMeta(`自动翻译失败 · ${getErrorMessage(error)} · 画面变化后重试`)
          if (currentJob.manual) {
            setNotice(getErrorMessage(error))
            if (!config.hasAPIKey) setSettingsOpen(true)
          }
          pendingTranslationRef.current = null
        }
        job = pendingTranslationRef.current
      }
    } finally {
      translationInFlightRef.current = false
      setTranslating(false)
    }
  }

  const translate = async () => {
    autoTranslationPausedRef.current = false
    await requestTranslation(translatableContent, targetLanguage, true)
  }

  useEffect(() => {
    window.clearTimeout(autoTranslateTimerRef.current)
    if (!autoTranslate || !config.hasAPIKey || autoTranslationPausedRef.current || !translatableContent.trim()) return
    if (translatableContent !== translationSource) setTranslationMeta('文字变化 · 等待稳定后自动翻译')
    autoTranslateTimerRef.current = window.setTimeout(() => {
      void requestTranslation(translatableContent, targetLanguage, false)
    }, 450)
    return () => window.clearTimeout(autoTranslateTimerRef.current)
  }, [autoTranslate, config.hasAPIKey, config.baseURL, config.model, translatableContent, targetLanguage, terminalDimensions.columns, terminalDimensions.rows])

  const sendQuestion = async () => {
    const text = question.trim()
    if (!text || busy) return

    const userMessage: ConversationMessage = {id: uid(), role: 'user', content: text, createdAt: Date.now()}
    const history = messages.slice(-12).map(({role, content}) => ({role, content}))
    setMessages(current => [...current, userMessage])
    setQuestion('')
    setBusy('chat')
    try {
      const response = await AIService.Chat({question: text, gameContext: contextSummary, history})
      setMessages(current => [...current, {
        id: uid(),
        role: 'assistant',
        content: response.content,
        createdAt: Date.now(),
        model: response.model,
        tokens: response.usage.totalTokens,
      }])
    } catch (error) {
      setMessages(current => [...current, {
        id: uid(),
        role: 'assistant',
        content: `请求失败：${getErrorMessage(error)}`,
        createdAt: Date.now(),
      }])
      if (!config.hasAPIKey) setSettingsOpen(true)
    } finally {
      setBusy('')
    }
  }

  const saveConfig = async () => {
    if (busy) return
    setBusy('save')
    try {
      const saved = await AIService.SaveConfig(draft)
      setConfig(saved)
      setDraft({...saved, apiKey: ''})
      setTargetLanguage(saved.targetLanguage)
      autoTranslationPausedRef.current = false
      lastTranslationKeyRef.current = ''
      setSettingsOpen(false)
      setNotice('AI 设置已保存')
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setBusy('')
    }
  }

  const testConnection = async () => {
    if (busy) return
    setBusy('test')
    try {
      const result = await AIService.TestConnection(draft)
      setNotice(result)
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setBusy('')
    }
  }

  const requestClearCache = () => {
    if (busy || translating) return
    if (cacheEntries === 0) {
      setNotice('翻译缓存目前为空')
      return
    }
    setCacheConfirmOpen(true)
  }

  const clearCache = async () => {
    if (busy || translating || cacheEntries === 0) return
    setCacheConfirmOpen(false)
    setBusy('cache')
    setNotice('正在清除翻译缓存…')
    try {
      await AIService.ClearTranslationCache()
      setCacheEntries(0)
      lastTranslationKeyRef.current = ''
      setNotice('翻译缓存已清空')
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setBusy('')
    }
  }

  const resetConversation = () => {
    setMessages([])
    setNotice('对话记录已清空')
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-rune">@</span>
          <div><strong>NetHack Companion</strong><span>AI 攻略与镜像翻译</span></div>
        </div>
        <div className="top-actions">
          <span className={`connection ${config.hasAPIKey ? 'ready' : ''}`}><i />{config.hasAPIKey ? `${config.model} 已配置` : 'DeepSeek 未配置'}</span>
          <button className="ghost-button" onClick={() => setControlsOpen(true)} aria-label="打开游戏操作面板">⌨ 操作</button>
          <button className="ghost-button" onClick={() => setSettingsOpen(true)} aria-label="打开设置">⚙ 设置</button>
        </div>
      </header>

      <main className="workspace">
        <section className="panel original-panel">
          <div className="panel-header">
            <div className="panel-title"><span className="zone-label">A</span><div><strong>游戏原内容</strong><small>{gameStatus.message}</small></div></div>
            <div className="panel-tools game-tools">
              <span className={gameStatus.running ? 'live-dot' : 'idle-dot'}>{gameStatus.running ? `PID ${gameStatus.pid}` : '未运行'}</span>
              <button onClick={() => setGameSettingsOpen(true)} disabled={gameStatus.running}>游戏设置</button>
              {!gameStatus.running && <button onClick={loadDemo}>示例</button>}
              {gameStatus.running
                ? <button className="danger-button" onClick={stopGame} disabled={gameBusy !== ''}>{gameBusy === 'stop' ? '停止中…' : '停止'}</button>
                : <button className="accent-button" onClick={() => void startGame()} disabled={gameBusy !== ''}>{gameBusy === 'start' ? '启动中…' : '启动游戏'}</button>}
            </div>
          </div>
          <div className="game-stage" ref={nativeHostRef} tabIndex={0} onKeyDown={handleNativeKey} onWheel={event => { if (nativeGame.active) event.preventDefault() }}>
            <div ref={terminalHostRef} className={`game-terminal ${nativeGame.active ? 'terminal-hidden' : ''}`} aria-label="NetHack 游戏终端" />
            {nativeGame.active && <NativeGameSurface model={nativeGame} onInput={sendNativeInput} />}
          </div>
        </section>

        <section className="panel translation-panel">
          <div className="panel-header">
            <div className="panel-title"><span className="zone-label">B</span><div><strong>镜像翻译</strong><small>{translationMeta} · 缓存 {cacheEntries}</small></div></div>
            <div className="panel-tools translation-tools">
              <label className={`auto-toggle ${autoTranslate ? 'enabled' : ''}`} title="画面稳定 0.45 秒后自动翻译"><input type="checkbox" checked={autoTranslate} onChange={event => setAutoTranslate(event.target.checked)} /><i /><span>自动</span></label>
              <select value={targetLanguage} onChange={event => setTargetLanguage(event.target.value)} aria-label="目的语言">
                {LANGUAGES.map(language => <option key={language}>{language}</option>)}
              </select>
              <button onClick={requestClearCache} disabled={cacheEntries === 0 || translating || busy !== ''} title="清除全部翻译缓存">{busy === 'cache' ? '清理中…' : '清缓存'}</button>
              <button className="accent-button" onClick={translate} disabled={translating}>{translating ? '翻译中…' : '立即翻译'}</button>
            </div>
          </div>
          <div className="game-stage translation-stage">
            <div ref={translatedTerminalHostRef} className={`game-terminal translated-terminal ${nativeGame.active ? 'terminal-hidden' : ''}`} aria-label="NetHack 对齐翻译终端" />
            {nativeGame.active && <NativeGameSurface model={nativeGame} translatedGrid={translatedNativeGrid} onInput={sendNativeInput} />}
          </div>
        </section>

        <section className="panel chat-panel">
          <div className="panel-header">
            <div className="panel-title"><span className="zone-label">C</span><div><strong>攻略问答</strong><small>自动附带 A 区当前画面</small></div></div>
            <button className="icon-button" onClick={resetConversation} disabled={messages.length === 0} title="清空对话">清空</button>
          </div>
          <div className="message-list">
            {messages.length === 0 ? (
              <div className="empty-chat">
                <span className="empty-rune">?</span><strong>问问当前局面该怎么走</strong>
                <p>AI 会结合左侧游戏画面回答，也会标出高风险操作。</p>
                <div className="suggestions">{['这张卷轴能安全鉴定吗？', '分析当前角色状态', '下一步最稳妥的行动'].map(item => <button key={item} onClick={() => setQuestion(item)}>{item}</button>)}</div>
              </div>
            ) : messages.map(message => (
              <article key={message.id} className={`message ${message.role}`}>
                <div className="message-avatar">{message.role === 'user' ? '我' : '@'}</div>
                <div className="message-body">
                  <div className="message-meta"><strong>{message.role === 'user' ? '玩家' : '攻略助手'}</strong><span>{new Date(message.createdAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}</span></div>
                  <div className="message-content">{message.content}</div>
                  {message.model && <small>{message.model}{message.tokens ? ` · ${message.tokens} tokens` : ''}</small>}
                </div>
              </article>
            ))}
            {busy === 'chat' && <div className="thinking"><i /><i /><i /><span>正在分析当前局面</span></div>}
            <div ref={chatEndRef} />
          </div>
          <div className="composer-wrap">
            <div className="zone-label composer-label">D</div>
            <div className="composer">
              <textarea value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendQuestion() }
              }} placeholder="询问攻略、物品用途或下一步行动…" aria-label="攻略问题输入框" />
              <div className="composer-footer"><span>Enter 发送 · Shift+Enter 换行</span><button onClick={sendQuestion} disabled={!question.trim() || busy !== ''}>↑</button></div>
            </div>
          </div>
        </section>
      </main>

      <footer className="statusbar"><span>{nativeGame.active ? '内置结构化原生引擎 · 固定地图 · 窗口缩放不触碰游戏核心' : '兼容终端回退模式 · 游戏核心未修改'}</span><span>DeepSeek · Wails 3 · 本地缓存</span></footer>

      {controlsOpen && (
        <div className="modal-backdrop" onMouseDown={event => event.target === event.currentTarget && setControlsOpen(false)}>
          <section className="settings-modal controls-modal" role="dialog" aria-modal="true" aria-label="NetHack 游戏操作">
            <div className="modal-header"><div><strong>游戏操作</strong><span>点击按键可直接发送；键盘操作仍然有效</span></div><button onClick={() => setControlsOpen(false)}>×</button></div>
            <div className="controls-body">
              <div className="movement-card">
                <strong>移动</strong>
                <div className="movement-pad">
                  {[['y', '↖'], ['k', '↑'], ['u', '↗'], ['h', '←'], ['.', '等待'], ['l', '→'], ['b', '↙'], ['j', '↓'], ['n', '↘']].map(([key, label]) => (
                    <button key={key} onClick={() => sendControl(key)} disabled={!gameStatus.running}><span>{label}</span><kbd>{key}</kbd></button>
                  ))}
                </div>
              </div>
              <div className="control-groups">
                <div className="control-group"><strong>探索</strong><div>
                  {[['s', '搜索'], ['o', '开门'], ['c', '关门'], ['\x04', '踢门'], [',', '拾取'], [':', '观察']].map(([key, label]) => <button key={label} onClick={() => sendControl(key)} disabled={!gameStatus.running}><kbd>{key === '\x04' ? 'Ctrl+D' : key}</kbd>{label}</button>)}
                </div></div>
                <div className="control-group"><strong>物品</strong><div>
                  {[['i', '背包'], ['a', '使用'], ['e', '进食'], ['q', '饮用'], ['r', '阅读'], ['d', '丢弃'], ['w', '持有'], ['W', '穿戴']].map(([key, label]) => <button key={label} onClick={() => sendControl(key)} disabled={!gameStatus.running}><kbd>{key}</kbd>{label}</button>)}
                </div></div>
                <div className="control-group"><strong>战斗与魔法</strong><div>
                  {[['f', '发射'], ['t', '投掷'], ['z', '魔杖'], ['Z', '施法'], ['F', '强制战斗']].map(([key, label]) => <button key={label} onClick={() => sendControl(key)} disabled={!gameStatus.running}><kbd>{key}</kbd>{label}</button>)}
                </div></div>
                <div className="control-group"><strong>系统</strong><div>
                  {[['?', '帮助'], ['#', '扩展命令'], ['S', '保存'], ['\x1b', '取消']].map(([key, label]) => <button key={label} onClick={() => sendControl(key)} disabled={!gameStatus.running}><kbd>{key === '\x1b' ? 'Esc' : key}</kbd>{label}</button>)}
                </div></div>
              </div>
            </div>
            <div className="modal-actions"><span className="control-running-state">{gameStatus.running ? `已连接游戏 · PID ${gameStatus.pid}` : '游戏尚未启动，仅展示快捷键'}</span><button className="accent-button" onClick={() => setControlsOpen(false)}>完成</button></div>
          </section>
        </div>
      )}

      {settingsOpen && (
        <div className="modal-backdrop" onMouseDown={event => event.target === event.currentTarget && setSettingsOpen(false)}>
          <section className="settings-modal" role="dialog" aria-modal="true" aria-label="AI 设置">
            <div className="modal-header"><div><strong>AI 平台设置</strong><span>当前接入 DeepSeek，接口层可继续扩展其他平台</span></div><button onClick={() => setSettingsOpen(false)}>×</button></div>
            <div className="settings-grid">
              <label><span>平台</span><select value={draft.provider} onChange={event => setDraft({...draft, provider: event.target.value})}><option value="deepseek">DeepSeek</option></select></label>
              <label><span>模型</span><input value={draft.model} onChange={event => setDraft({...draft, model: event.target.value})} placeholder="deepseek-chat" /></label>
              <label className="wide"><span>API 地址</span><input value={draft.baseURL} onChange={event => setDraft({...draft, baseURL: event.target.value})} placeholder="https://api.deepseek.com" /></label>
              <label className="wide"><span>API Key</span><input type="password" value={draft.apiKey || ''} onChange={event => setDraft({...draft, apiKey: event.target.value})} placeholder={config.hasAPIKey ? '已保存；留空则保持不变' : 'sk-…'} /></label>
              <label><span>默认翻译语言</span><select value={draft.targetLanguage} onChange={event => setDraft({...draft, targetLanguage: event.target.value})}>{LANGUAGES.map(language => <option key={language}>{language}</option>)}</select></label>
              <div className="cache-card"><span>翻译缓存</span><strong>{cacheEntries} 条</strong><button onClick={requestClearCache} disabled={cacheEntries === 0 || translating || busy !== ''}>{busy === 'cache' ? '清理中…' : '清空'}</button></div>
            </div>
            <p className="security-note">API Key 仅保存在本机用户配置目录，文件权限限制为当前用户可读写；也可通过 DEEPSEEK_API_KEY 环境变量提供。</p>
            <div className="modal-actions"><button className="ghost-button" onClick={testConnection} disabled={busy !== ''}>{busy === 'test' ? '测试中…' : '测试连接'}</button><button className="accent-button" onClick={saveConfig} disabled={busy !== ''}>{busy === 'save' ? '保存中…' : '保存设置'}</button></div>
          </section>
        </div>
      )}

      {gameSettingsOpen && (
        <div className="modal-backdrop" onMouseDown={event => event.target === event.currentTarget && setGameSettingsOpen(false)}>
          <section className="settings-modal game-settings-modal" role="dialog" aria-modal="true" aria-label="游戏启动设置">
            <div className="modal-header"><div><strong>游戏启动设置</strong><span>可自动查找，也可将完整游戏目录保存到客户端</span></div><button onClick={() => setGameSettingsOpen(false)}>×</button></div>
            <div className="settings-grid game-settings-grid">
              <label className="wide"><span>NetHack 可执行程序</span><div className="path-row"><input value={gameDraft.executable} onChange={event => setGameDraft({...gameDraft, executable: event.target.value})} placeholder="/path/to/nethack" /><button onClick={chooseExecutable} disabled={gameBusy !== ''}>{gameBusy === 'choose' ? '选择中…' : '浏览'}</button></div></label>
              <label className="wide"><span>启动参数</span><input value={gameDraft.arguments} onChange={event => setGameDraft({...gameDraft, arguments: event.target.value})} placeholder="可选，以空格分隔" /></label>
              <label className="wide"><span>工作目录</span><input value={gameDraft.workingDirectory} onChange={event => setGameDraft({...gameDraft, workingDirectory: event.target.value})} placeholder="留空则使用可执行程序所在目录" /></label>
            </div>
            <div className="game-discovery">
              <div className="discovery-summary"><strong>{gameDiscovery.message}</strong><span>客户端目录：{gameDiscovery.managedDirectory || '自动选择本机配置目录'}</span></div>
              {!!gameDiscovery.candidates?.length && <div className="candidate-list">
                {gameDiscovery.candidates.map(candidate => (
                  <button key={candidate.path} className={candidate.path === gameDraft.executable ? 'selected' : ''} onClick={() => selectCandidate(candidate)}>
                    <span>{candidate.source}</span><code>{candidate.path}</code>
                  </button>
                ))}
              </div>}
            </div>
            <p className="security-note">“导入到客户端”会复制包含 nethack、nhdat、sysconf 和 save 的完整运行目录。再次导入用于更新游戏时，会保留客户端已有存档。</p>
            <div className="modal-actions game-modal-actions"><button className="ghost-button" onClick={importGame} disabled={gameBusy !== ''}>{gameBusy === 'import' ? '导入中…' : '导入到客户端'}</button><span className="action-spacer" /><button className="ghost-button" onClick={detectExecutable} disabled={gameBusy !== ''}>{gameBusy === 'detect' ? '查找中…' : '自动查找'}</button><button className="ghost-button" onClick={() => void saveGameConfig()} disabled={gameBusy !== ''}>{gameBusy === 'save' ? '保存中…' : '仅保存'}</button><button className="accent-button" onClick={async () => { const saved = await saveGameConfig(); if (saved) await startGame(saved) }} disabled={gameBusy !== ''}>保存并启动</button></div>
          </section>
        </div>
      )}

      {cacheConfirmOpen && (
        <div className="modal-backdrop cache-confirm-backdrop" onMouseDown={event => event.target === event.currentTarget && setCacheConfirmOpen(false)}>
          <section className="settings-modal cache-confirm-modal" role="dialog" aria-modal="true" aria-label="清除翻译缓存确认">
            <div className="modal-header"><div><strong>清除翻译缓存</strong><span>当前共有 {cacheEntries} 条缓存记录</span></div><button onClick={() => setCacheConfirmOpen(false)} aria-label="关闭">×</button></div>
            <p className="cache-confirm-copy">确定要清除全部翻译缓存吗？清除后，相同游戏内容需要重新调用 AI 翻译并消耗 Token。游戏存档、客户端设置和攻略对话不会受到影响。</p>
            <div className="modal-actions"><button className="ghost-button" onClick={() => setCacheConfirmOpen(false)}>取消</button><button className="danger-button" onClick={clearCache}>确认清除</button></div>
          </section>
        </div>
      )}

      {notice && <div className="notice" role="status">{notice}</div>}
    </div>
  )
}

export default App
