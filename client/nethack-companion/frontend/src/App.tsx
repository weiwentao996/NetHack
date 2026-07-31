import {useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode} from 'react'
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
  glyph?: number
  ttyChar?: number
  glyphColor?: number
  glyphCustomColor?: number
  glyphTile?: number
  glyphFlags?: number
  selected?: boolean
  count?: number
}

type NativeInput = {kind: string; prompt: string; choices: string; defaultKey: number; value: string}
type NativeTextLine = {text: string; attr: number; color: number}
type NativeStatusField = {name: string; format: string; enabled: boolean}

type NativeStatusValue = {
  text: string
  change: number
  percentage: number
  color: number
}

type NativeGameModel = {
  active: boolean
  mapWindow: number
  messageWindow: number
  textWindow: number
  cells: Record<string, NativeGlyph>
  status: Record<number, NativeStatusValue>
  conditions: number
  conditionStyles: number[]
  messages: string[]
  liveMessage: string
  textLines: NativeTextLine[]
  statusFields: Record<number, NativeStatusField>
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
  conditions: 0,
  conditionStyles: [],
  messages: [],
  liveMessage: '',
  textLines: [],
  statusFields: {},
  menu: null,
  input: null,
  cursor: {x: -1, y: -1},
}

const NETHACK_COLORS = ['#778078', '#ef8c79', '#9ee27f', '#d9b96e', '#82a9d8', '#c79bd8', '#80c9bf', '#d8e0da', '#707973', '#ff9f8c', '#b3f28f', '#efd27e', '#91baf0', '#ddb0ef', '#91dfd3', '#ffffff']

function cleanStatusText(value = '') {
  return value.replace(/\\G[0-9a-f]{8}:/gi, () => '$:').trim()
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
      if (window === next.messageWindow) next.liveMessage = ''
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
    if (field === 22) {
      next.conditions = Number(event.conditionMask || 0)
      next.conditionStyles = Array.isArray(event.conditionStyles) ? event.conditionStyles.map(Number) : []
    }
    else if (field >= 0) next.status = {...current.status, [field]: {
      text: cleanStatusText(String(event.text || '')),
      change: Number(event.change || 0),
      percentage: Number(event.percentage || 0),
      color: Number(event.color || 0),
    }}
    return next
  }
  if (type === 'status' && String(event.action || '') === 'init') {
    return {...next, status: {}, statusFields: {}, conditions: 0, conditionStyles: []}
  }
  if (type === 'status' && String(event.action || '') === 'enable') {
    const field = Number(event.field)
    const enabled = Boolean(event.enabled)
    next.statusFields = {...current.statusFields, [field]: {
      name: String(event.label || ''), format: String(event.format || '%s'), enabled,
    }}
    if (!enabled && current.status[field]) {
      next.status = {...current.status}
      delete next.status[field]
    }
    return next
  }
  if (type === 'message') {
    next.liveMessage = String(event.text || '')
    return next
  }
  if (type === 'raw') {
    const text = String(event.text || '').trimEnd()
    if (text) next.messages = [...current.messages, text].slice(-200)
    return next
  }
  if (type === 'document') {
    next.textLines = String(event.action || '') === 'show'
      ? ((event.lines as string[]) || []).map(text => ({text, attr: 0, color: 8}))
      : []
    return next
  }
  if (type === 'text') {
    const text = String(event.text || '')
    const window = Number(event.window || 0)
    if (window === current.messageWindow) next.messages = [...current.messages, text].filter(Boolean).slice(-200)
    else next.textLines = [...current.textLines, {text, attr: Number(event.attr || 0), color: Number(event.color ?? 8)}]
    return next
  }
  if (type === 'menu' && String(event.action || '') === 'end') {
    next.menu = {window: Number(event.window || 0), prompt: String(event.prompt || ''), items: (event.items as NativeMenuItem[]) || []}
    return next
  }
  if (type === 'menu' && String(event.action || '') === 'toggle' && current.menu) {
    const target = Number(event.index)
    next.menu = {...current.menu, items: current.menu.items.map(item => item.index === target ? {...item, selected: Boolean(event.selected), count: Number(event.count || 0)} : item)}
    return next
  }
  if (type === 'menu' && String(event.action || '') === 'select' && current.menu) {
    next.menu = {...current.menu, how: Number(event.how || 0)}
    return next
  }
  if (type === 'input') {
    const action = String(event.action || 'open')
    if (action === 'close') next.input = null
    else if (action === 'update' && current.input) next.input = {...current.input, value: String(event.value || '')}
    else next.input = {kind: String(event.kind || 'key'), prompt: String(event.prompt || ''), choices: String(event.choices || ''), defaultKey: Number(event.defaultKey || 0), value: ''}
    return next
  }
  return next
}

function applyNativeEvents(current: NativeGameModel, events: Record<string, unknown>[]) {
  let next = current
  let cells: Record<string, NativeGlyph> | null = null
  for (const event of events) {
    if (String(event.type || '') === 'glyph') {
      if (!cells) cells = {...next.cells}
      const x = Number(event.x || 0)
      const y = Number(event.y || 0)
      cells[`${x},${y}`] = {
        glyph: Number(event.glyph ?? -1), ttyChar: Number(event.ttyChar ?? 32), color: Number(event.color || 0),
        customColor: Number(event.customColor || 0), tile: Number(event.tile ?? -1), flags: Number(event.flags || 0), frameColor: Number(event.frameColor || 0),
      }
      continue
    }
    if (cells) {
      next = {...next, cells}
      cells = null
    }
    next = applyNativeEvent(next, event)
  }
  return cells ? {...next, cells} : next
}

// This is NetHack's cond_idx order: severity ranking first, option name second.
const CONDITION_LABELS: Array<[number, string, string, string]> = [
  [0x00000200, 'Grab', 'Grb', 'Gr'], [0x00200000, 'Strngl', 'Stngl', 'Str'],
  [0x00000080, 'FoodPois', 'Fpois', 'Poi'], [0x00040000, 'Slime', 'Slim', 'Slm'], [0x00100000, 'Stone', 'Ston', 'Sto'], [0x01000000, 'TermIll', 'Ill', 'Ill'],
  [0x00002000, 'InLava', 'Lav', 'La'],
  [0x00000002, 'Blind', 'Blnd', 'Bl'], [0x00000008, 'Conf', 'Cnf', 'Cf'], [0x00000010, 'Deaf', 'Def', 'Df'], [0x00000040, 'Fly', 'Fly', 'Fl'],
  [0x00000400, 'Hallu', 'Hal', 'Hl'], [0x00004000, 'Lev', 'Lev', 'Lv'], [0x00010000, 'Ride', 'Rid', 'Rd'], [0x00400000, 'Stun', 'Stun', 'St'],
  [0x00000020, 'Iron', 'Irn', 'Fe'], [0x00800000, 'Submrg', 'Subm', 'Sm'],
  [0x00000001, 'Bare', 'Bar', 'Bh'], [0x00000004, 'Busy', 'Bsy', 'By'], [0x00000100, 'Glow', 'Glo', 'Gl'], [0x00000800, 'Held', 'Hld', 'Hd'],
  [0x20000000, 'UHold', 'UHld', 'UHd'], [0x00001000, 'Icy', 'Icy', 'Ic'], [0x00008000, 'Parlyz', 'Para', 'Par'], [0x00020000, 'Zzz', 'Zzz', 'Zz'],
  [0x00080000, 'Slip', 'Slp', 'Sl'], [0x02000000, 'Teth', 'Tth', 'Te'], [0x04000000, 'Trap', 'Trp', 'Tr'], [0x08000000, 'Out', 'Out', 'KO'],
  [0x10000000, 'WLegs', 'Leg', 'Lg'],
]

function nativeConditions(model: NativeGameModel, shrink = 0) {
  return CONDITION_LABELS.filter(([mask]) => (model.conditions & mask) !== 0).map(condition => ({mask: condition[0], label: condition[Math.max(1, Math.min(3, shrink + 1))]}))
}

const STATUS_FORMATS: Record<number, string> = {
  0: '%s', 1: ' St:%s', 2: ' Dx:%s', 3: ' Co:%s', 4: ' In:%s', 5: ' Wi:%s', 6: ' Ch:%s', 7: ' %s',
  8: ' S:%s', 9: ' %s', 10: ' %s', 11: ' Pw:%s', 12: '(%s)', 13: ' Xp:%s', 14: ' AC:%s', 15: ' HD:%s',
  16: ' T:%s', 17: ' %s', 18: ' HP:%s', 19: '(%s)', 20: '%s', 21: '/%s', 22: '%s', 23: ' %s', 24: ' %s', 25: ' %s', 26: ' %s',
}
const STATUS_LINE_ONE = [0, 1, 2, 3, 4, 5, 6, 7, 8]
const STATUS_LINE_TWO = [20, 10, 18, 19, 11, 12, 14, 13, 21, 15, 16, 17, 9, 22, 23, 24, 25, 26]
const ENCUMBRANCE_LABELS: Record<string, [string, string]> = {
  Burdened: ['Burden', 'Brd'], Stressed: ['Stress', 'Strs'], Strained: ['Strain', 'Strn'],
  Overtaxed: ['Overtax', 'Ovtx'], Overloaded: ['Overload', 'Ovld'],
}

function formatStatusValue(model: NativeGameModel, field: number) {
  const status = model.status[field]
  const metadata = model.statusFields[field]
  if (!status || metadata?.enabled === false || !status.text) return ''
  const format = metadata?.format || STATUS_FORMATS[field] || '%s'
  const match = format.match(/%(-)?(\d+)?(?:\.(\d+))?s/)
  if (!match) return status.text
  const max = match[3] ? Number(match[3]) : 0
  const width = match[2] ? Number(match[2]) : 0
  let value = max ? status.text.slice(0, max) : status.text
  if (width > value.length) value = match[1] ? value.padEnd(width) : value.padStart(width)
  const formatted = format.replace(match[0], value)
  return field === 0 && format.includes('-30.30s') ? `[${formatted}]` : formatted
}

type NativeStatusSegment = {field: number; text: string; mask?: number}

function nativeStatusSegments(model: NativeGameModel): [NativeStatusSegment[], NativeStatusSegment[]] {
  const segments = (fields: number[], conditionShrink = 0, encumbranceShrink = 0, dungeonLevelShrink = false) => fields.flatMap(field => {
    if (field === 22) return nativeConditions(model, conditionShrink).map(condition => ({field, text: ` ${condition.label}`, mask: condition.mask}))
    const text = formatStatusValue(model, field)
    if (!text) return []
    if (field === 9 && encumbranceShrink) {
      const compact = ENCUMBRANCE_LABELS[model.status[field]?.text]
      if (compact) return [{field, text: ` ${compact[encumbranceShrink - 1]}`}]
    }
    if (field === 20 && dungeonLevelShrink) return [{field, text: text.replace(/^Dlvl:/, 'Dl:')}]
    return [{field, text}]
  })
  const line1 = segments(STATUS_LINE_ONE)
  let line2 = segments(STATUS_LINE_TWO)
  const overflows = () => line2.reduce((length, segment) => length + segment.text.length, 0) > 80
  if (overflows()) line2 = segments(STATUS_LINE_TWO, 1)
  if (overflows()) line2 = segments(STATUS_LINE_TWO, 2)
  if (overflows()) line2 = segments(STATUS_LINE_TWO, 2, 1)
  if (overflows()) line2 = segments(STATUS_LINE_TWO, 2, 2)
  if (overflows()) line2 = segments(STATUS_LINE_TWO, 2, 2, true)
  return [line1, line2]
}

function nativeStatusLines(model: NativeGameModel) {
  return nativeStatusSegments(model).map(line => line.map(segment => segment.text).join('')) as [string, string]
}

function statusAppearance(model: NativeGameModel, segment: NativeStatusSegment) {
  const hitpointTitle = segment.field === 0 && (model.statusFields[0]?.format || '').includes('-30.30s')
  let encoded = hitpointTitle ? (model.status[18]?.color ?? 8) : (model.status[segment.field]?.color ?? 8)
  if (segment.mask) {
    const color = model.conditionStyles.slice(0, 16).findIndex(mask => (mask & segment.mask!) !== 0)
    let attributes = 0
    if ((model.conditionStyles[18] || 0) & segment.mask) attributes |= 0x02
    if ((model.conditionStyles[19] || 0) & segment.mask) attributes |= 0x04
    if ((model.conditionStyles[20] || 0) & segment.mask) attributes |= 0x08
    if ((model.conditionStyles[21] || 0) & segment.mask) attributes |= 0x10
    if ((model.conditionStyles[22] || 0) & segment.mask) attributes |= 0x20
    if ((model.conditionStyles[23] || 0) & segment.mask) attributes |= 0x40
    encoded = (color >= 0 ? color : 8) | (attributes << 8)
  }
  const color = encoded & 0xff
  const attributes = (encoded >> 8) & 0xff
  const style: CSSProperties = hitpointTitle ? ({'--hp': `${Math.max(0, Math.min(100, model.status[18]?.percentage || 0))}%`} as CSSProperties) : {}
  if (color >= 0 && color < 16 && color !== 8) style.color = NETHACK_COLORS[color]
  if (attributes & 0x02) style.fontWeight = 700
  if (attributes & 0x04) style.opacity = .68
  if (attributes & 0x08) style.fontStyle = 'italic'
  if (attributes & 0x10) style.textDecoration = 'underline'
  if (attributes & 0x40) {
    style.color = '#0a0f0c'
    style.backgroundColor = color >= 0 && color < 16 && color !== 8 ? NETHACK_COLORS[color] : NETHACK_COLORS[7]
  }
  const change = model.status[segment.field]?.change || 0
  return {style, className: `native-status-field${change > 0 ? ' change-up' : change < 0 ? ' change-down' : ''}${attributes & 0x20 ? ' blink' : ''}${hitpointTitle ? ' hitpoint-title' : ''}`}
}

function renderNativeStatusLine(model: NativeGameModel, segments: NativeStatusSegment[]) {
  return segments.length ? segments.map((segment, index) => {
    const appearance = statusAppearance(model, segment)
    return <span key={`${segment.field}-${segment.mask || 0}-${index}`} {...appearance}>{segment.text}</span>
  }) : '\u00a0'
}

function nativeInputMessage(model: NativeGameModel) {
  const lastMessage = model.liveMessage || model.messages[model.messages.length - 1] || ''
  if (!model.input) return lastMessage
  if (model.input.kind === 'more') {
    const message = lastMessage || (model.input.prompt === '--More--' ? '' : model.input.prompt)
    return message.includes('--More--') ? message : `${message}${message ? '  ' : ''}--More--`
  }
  const prompt = model.input.prompt || lastMessage
  const choices = model.input.choices.split('\x1b', 1)[0]
  const hint = choices && !prompt.includes(`[${choices}]`) ? ` [${choices}]` : ''
  return `${prompt}${hint}${model.input.value ? ` ${model.input.value}` : ''}`
}

function nativeSnapshot(model: NativeGameModel) {
  const map = Array.from({length: 21}, (_, y) => Array.from({length: 80}, (_, x) => String.fromCodePoint(model.cells[`${x},${y}`]?.ttyChar || 32)).join('').trimEnd())
  const [status1, status2] = nativeStatusLines(model)
  const message = nativeInputMessage(model)
  return [message, ...map, status1, status2].join('\n').replace(/\s+$/, '')
}

function nativeTranslationText(model: NativeGameModel) {
  const [status1, status2] = nativeStatusLines(model)
  const lines = [nativeInputMessage(model), status1, status2]
  if (model.textLines.length) lines.push(...model.textLines.map(line => line.text))
  else if (model.menu) lines.push(model.menu.prompt, ...model.menu.items.map(item => item.text))
  return lines.join('\n')
}

function nativeChoiceLabel(choice: string) {
  if (choice.toLowerCase() === 'y') return '是'
  if (choice.toLowerCase() === 'n') return '否'
  if (choice.toLowerCase() === 'q') return '退出'
  return choice
}

function nativeColorValue(value: number, fallback = 7) {
  if (value === 8) return undefined
  if ((value & 0x1000000) !== 0) return NETHACK_COLORS[value & 0xffffff] || NETHACK_COLORS[fallback]
  if (value > 15) return `#${(value & 0xffffff).toString(16).padStart(6, '0')}`
  return NETHACK_COLORS[value] || NETHACK_COLORS[fallback]
}

function nativeGlyphAppearance(glyph?: NativeGlyph) {
  if (!glyph) return undefined
  const color = glyph.customColor ? nativeColorValue(glyph.customColor, glyph.color) : nativeColorValue(glyph.color)
  const backgroundColor = nativeColorValue(glyph.frameColor, 0)
  const inverse = !backgroundColor && (glyph.flags & (0x00008 | 0x00080 | 0x00100 | 0x00200)) !== 0
  return inverse ? {color: '#1e1e1e', backgroundColor: color || NETHACK_COLORS[7]} : {color, backgroundColor}
}

function nativeTextAppearance(attr: number, color: number) {
  const style: CSSProperties = {}
  const classNames = ['native-attribute']
  const resolvedColor = nativeColorValue(color)
  if (resolvedColor) style.color = resolvedColor
  if (attr === 1) style.fontWeight = 700
  if (attr === 2) style.opacity = .68
  if (attr === 3) style.fontStyle = 'italic'
  if (attr === 4) style.textDecoration = 'underline'
  if (attr === 5) classNames.push('blink')
  if (attr === 7) classNames.push('inverse')
  return {style, className: classNames.join(' ')}
}

function NativeGameSurface({model, translatedGrid, onInput, onPointer}: {model: NativeGameModel; translatedGrid?: string[]; onInput: (value: string) => void; onPointer: (x: number, y: number) => void}) {
  const [status1, status2] = nativeStatusLines(model)
  const statusSegments = nativeStatusSegments(model)
  const inputMessage = nativeInputMessage(model)
  const frame = translatedGrid
    ? {message: translatedGrid[0], status1: translatedGrid[1], status2: translatedGrid[2]}
    : {message: inputMessage, status1, status2}
  const overlayLines = model.textLines.length ? (translatedGrid?.slice(3, 3 + model.textLines.length) || model.textLines) : null
  const choiceInput = model.input?.kind === 'choice' && model.input.choices ? model.input : null
  const choicePrompt = translatedGrid?.[0] || inputMessage
  const translatedMenuOffset = 4
  return (
    <div className="native-game-surface">
      <div className="native-message">{frame.message || '\u00a0'}</div>
      <div className="native-map" aria-label="NetHack 固定 80×21 地图">
        {Array.from({length: 21}, (_, y) => <div className="native-map-row" key={y}>{Array.from({length: 80}, (_, x) => {
          const glyph = model.cells[`${x},${y}`]
          const char = String.fromCodePoint(glyph?.ttyChar || 32)
          const isCursor = model.cursor.x === x && model.cursor.y === y
          return <span key={x} className={`${isCursor ? 'native-cell cursor' : 'native-cell'}${model.input?.kind === 'position' ? ' pointer-ready' : ''}`} onClick={() => model.input?.kind === 'position' && onPointer(x, y)} style={nativeGlyphAppearance(glyph)} title={glyph ? `glyph ${glyph.glyph} · tile ${glyph.tile}` : undefined}>{char}</span>
        })}</div>)}
      </div>
      <div className="native-status"><div>{translatedGrid ? frame.status1 || '\u00a0' : renderNativeStatusLine(model, statusSegments[0])}</div><div>{translatedGrid ? frame.status2 || '\u00a0' : renderNativeStatusLine(model, statusSegments[1])}</div></div>
      {(overlayLines || choiceInput || (model.menu && model.input?.kind === 'menu')) && <div className="native-overlay" onClick={() => overlayLines && onInput('\x1b')}>
        {overlayLines ? <div className="native-document" role="dialog" aria-label="NetHack 提示" onClick={event => event.stopPropagation()}><button className="native-document-close" type="button" aria-label="关闭提示" title="关闭" onClick={() => onInput('\x1b')}>×</button>{overlayLines.map((line, index) => {
          const sourceLine = model.textLines[index]
          return <div key={index} {...nativeTextAppearance(sourceLine?.attr || 0, sourceLine?.color ?? 8)}>{typeof line === 'string' ? line || '\u00a0' : line.text || '\u00a0'}</div>
        })}</div> : choiceInput ? <div className="native-choice" role="dialog" aria-label={choicePrompt}>
          <strong>{choicePrompt}</strong>
          <div>{Array.from(choiceInput.choices.split('\x1b', 1)[0]).filter(choice => choice >= ' ').map(choice => {
            const isDefault = choice.codePointAt(0) === choiceInput.defaultKey
            return <button key={choice} className={isDefault ? 'selected' : ''} onKeyDown={event => event.stopPropagation()} onClick={() => onInput(choice)}><kbd>{choice}</kbd><span>{nativeChoiceLabel(choice)}</span>{isDefault && <em>回车默认</em>}</button>
          })}</div>
        </div> : <div className="native-menu">
          <strong>{translatedGrid?.[3] || model.menu?.prompt}</strong>
          {model.menu?.items.map(item => {
            const appearance = nativeTextAppearance(item.attr, item.color)
            const glyph = item.ttyChar ? String.fromCodePoint(item.ttyChar) : ''
            return item.selectable
              ? <button key={item.index} className={`${item.selected ? 'selected ' : ''}${appearance.className}`} style={appearance.style} onKeyDown={event => event.stopPropagation()} onClick={() => onInput(String.fromCodePoint(item.accelerator))} title={item.groupAccelerator ? `组快捷键 ${String.fromCodePoint(item.groupAccelerator)}` : undefined}><kbd>{String.fromCodePoint(item.accelerator)}</kbd>{glyph && <span className="native-menu-glyph" style={{color: nativeColorValue(item.glyphCustomColor ? item.glyphCustomColor : (item.glyphColor ?? 8))}}>{glyph}</span>}<span>{translatedGrid?.[translatedMenuOffset + item.index] || item.text}</span>{item.selected && <em>{item.count && item.count > 0 ? item.count : '✓'}</em>}</button>
              : <div className={`native-menu-note ${appearance.className}`} style={appearance.style} key={item.index}>{translatedGrid?.[translatedMenuOffset + item.index] || item.text || '\u00a0'}</div>
          })}
          {model.menu?.how === 2 && <div className="native-menu-actions"><button title="全选" onClick={() => onInput('.')}>全选</button><button title="全部取消" onClick={() => onInput('-')}>不选</button><button title="反选" onClick={() => onInput('@')}>反选</button><button title="搜索" onClick={() => onInput(':')}>搜索</button><button onClick={() => onInput('\x1b')}>取消</button><button className="selected" onClick={() => onInput('\n')}>确认</button></div>}
        </div>}
      </div>}
    </div>
  )
}

const DEMO_MAP = Array.from({length: 21}, (_, row) => ({
  7: '                     --------',
  8: '                     |......|',
  9: '                     |..@f..+',
  10: '                     |......|',
  11: '                     ----.---',
  12: '                         #',
  13: '                        ###',
}[row] || ''))

const DEMO_GAME = [
  'You see here a scroll labeled READ ME.',
  ...DEMO_MAP,
  'Wei the Evoker          St:10 Dx:13 Co:12 In:18 Wi:9 Ch:10',
  'Dlvl:2  $:21  HP:12(12) Pw:8(8) AC:8  Xp:1  T:184',
].join('\n')

const DEMO_TRANSLATION = [
  '你看到这里有一张标签为“READ ME”的卷轴。',
  ...DEMO_MAP,
  'Wei，唤魔师             力:10 敏:13 体:12 智:18 感:9 魅:10',
  '地牢层:2  金币:21  生命:12(12) 法力:8(8) 护甲:8  经验:1  回合:184',
].join('\n')

const SESSION_CONTROLLER_SOURCE = `import {EventEmitter} from 'node:events'
import type {Logger} from './logging'
import type {SessionStore} from './session_store'

export type SessionState = 'starting' | 'ready' | 'stopping' | 'closed'

export interface SessionSnapshot {
  id: string
  processId: number
  state: SessionState
  connectedAt: number
  lastActivityAt: number
}

interface RuntimeSession {
  processId: number
  state: SessionState
  connectedAt: number
  lastActivityAt: number
}

export class SessionController extends EventEmitter {
  private readonly sessions = new Map<string, RuntimeSession>()

  public constructor(
    private readonly store: SessionStore,
    private readonly logger: Logger,
  ) {
    super()
  }

  public async attach(sessionId: string): Promise<SessionSnapshot> {
    const persisted = await this.store.load(sessionId)
    if (!persisted) {
      throw new Error('Unknown session: ' + sessionId)
    }

    const now = Date.now()
    const session: RuntimeSession = {
      processId: persisted.processId,
      state: 'ready',
      connectedAt: now,
      lastActivityAt: now,
    }

    this.sessions.set(sessionId, session)
    this.logger.info('session attached', {sessionId, pid: session.processId})
    this.emit('session:ready', sessionId)
    return this.snapshot(sessionId, session)
  }

  public receive(sessionId: string, payload: Uint8Array): void {
    const session = this.sessions.get(sessionId)
    if (!session || session.state !== 'ready') return

    session.lastActivityAt = Date.now()
    this.emit('session:data', sessionId, payload)
  }

  public list(): SessionSnapshot[] {
    return [...this.sessions.entries()].map(([id, session]) =>
      this.snapshot(id, session),
    )
  }

  private snapshot(id: string, session: RuntimeSession): SessionSnapshot {
    return {id, ...session}
  }
}`

const TYPESCRIPT_TOKEN_PATTERN = /(\/\/.*$)|(`[^`]*`|'[^']*'|"[^"]*")|\b(import|from|export|type|interface|class|private|readonly|async|await|return|if|else|const|let|new|throw|extends|implements|public|void|boolean|string|number)\b|\b([A-Z][A-Za-z0-9_]*)\b|\b(\d+)\b/g

function highlightTypeScriptLine(line: string) {
  const output: ReactNode[] = []
  let cursor = 0
  for (const match of line.matchAll(TYPESCRIPT_TOKEN_PATTERN)) {
    const index = match.index || 0
    if (index > cursor) output.push(line.slice(cursor, index))
    const tokenClass = match[1] ? 'comment' : match[2] ? 'string' : match[3] ? 'keyword' : match[4] ? 'type' : 'number'
    output.push(<span className={`token-${tokenClass}`} key={`${index}-${match[0]}`}>{match[0]}</span>)
    cursor = index + match[0].length
  }
  if (cursor < line.length) output.push(line.slice(cursor))
  return output.length ? output : '\u00a0'
}

const LANGUAGES = ['简体中文', '繁體中文', '日本語', '한국어', 'English', 'Español', 'Deutsch', 'Français']
const ROLES = ['Archeologist', 'Barbarian', 'Caveman', 'Healer', 'Knight', 'Monk', 'Priest', 'Ranger', 'Rogue', 'Samurai', 'Tourist', 'Valkyrie', 'Wizard']
const RACES = ['human', 'elf', 'dwarf', 'gnome', 'orc']
const GENDERS = ['male', 'female']
const ALIGNMENTS = ['lawful', 'neutral', 'chaotic']

const defaultConfig: PublicAIConfig = {
  provider: 'deepseek',
  baseURL: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  targetLanguage: '简体中文',
  hasAPIKey: false,
}

const defaultGameConfig: GameConfig = {
  executable: '', arguments: '', workingDirectory: '', playerName: '', role: '', race: '', gender: '', alignment: '',
}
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
  const [activeEditor, setActiveEditor] = useState<'game' | 'source'>('game')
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
  const [gameHistoryOpen, setGameHistoryOpen] = useState(false)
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
  const nativeEventQueueRef = useRef<Record<string, unknown>[]>([])
  const nativeFrameRef = useRef(0)
  const chatListRef = useRef<HTMLDivElement>(null)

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
        if (String(parsed.type || '') === 'history' && String(parsed.action || '') === 'show') {
          setGameHistoryOpen(true)
          return
        }
        nativeEventQueueRef.current.push(parsed)
        if (!nativeFrameRef.current) {
          nativeFrameRef.current = window.requestAnimationFrame(() => {
            nativeFrameRef.current = 0
            const queued = nativeEventQueueRef.current.splice(0)
            if (queued.length) setNativeGame(current => applyNativeEvents(current, queued))
          })
        }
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
    chatListRef.current?.scrollTo({top: chatListRef.current.scrollHeight, behavior: 'smooth'})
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

  const sendNativePointer = (x: number, y: number) => {
    if (!gameStatusRef.current.running || nativeGame.input?.kind !== 'position') return
    GameService.SendInput(`\x1f${x},${y},1\n`).catch(error => setNotice(getErrorMessage(error)))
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
    const choiceInput = nativeGame.input?.kind === 'choice' ? nativeGame.input : null
    if (choiceInput) {
      const lowerKey = event.key.toLowerCase()
      if (!choiceInput.choices) {
        if (event.key === 'Escape') value = '\x1b'
        else if (event.key === 'Enter') value = '\n'
        else if (event.key === 'Backspace') value = '\b'
        else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) value = event.key
        event.preventDefault()
        event.stopPropagation()
        if (value) sendNativeInput(value)
        return
      }
      const directChoice = event.key.length === 1 && (choiceInput.choices.includes(event.key) || choiceInput.choices.includes(lowerKey))
      const numericChoice = choiceInput.choices.includes('#') && (event.key === '#' || event.key === 'Backspace' || /^[0-9]$/.test(event.key))
      if (event.key === 'Enter' && choiceInput.defaultKey) value = '\n'
      else if (event.key === ' ' && choiceInput.defaultKey) value = ' '
      else if (event.key === 'Escape') value = '\x1b'
      else if (numericChoice && event.key === 'Backspace') value = '\b'
      else if (directChoice || numericChoice) value = event.key
      event.preventDefault()
      event.stopPropagation()
      if (value) sendNativeInput(value)
      return
    }
    if (nativeGame.input?.kind === 'line') {
      if (event.key === 'Enter') value = '\n'
      else if (event.key === 'Escape') value = '\x1b'
      else if (event.key === 'Backspace') value = '\b'
      else if (event.key === 'Delete' || (event.ctrlKey && event.key.toLowerCase() === 'u')) value = '\x7f'
      else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) value = event.key
      event.preventDefault()
      event.stopPropagation()
      if (value) sendNativeInput(value)
      return
    }
    if (nativeGame.input?.kind === 'more') {
      if (event.key === 'Escape') value = '\x1b'
      else if (event.key === 'Enter') value = '\n'
      else if (event.key.length === 1) value = event.key
      else value = ' '
      event.preventDefault()
      event.stopPropagation()
      sendNativeInput(value)
      return
    }
    if (event.ctrlKey && event.key.length === 1) value = String.fromCharCode(event.key.toUpperCase().charCodeAt(0) & 31)
    else if (event.key === 'ArrowUp') value = 'k'
    else if (event.key === 'ArrowDown') value = 'j'
    else if (event.key === 'ArrowLeft') value = 'h'
    else if (event.key === 'ArrowRight') value = 'l'
    else if (event.key === 'Enter') value = '\n'
    else if (event.key === 'Escape') value = '\x1b'
    else if (event.key === 'Backspace') value = '\b'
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
      const status = await GameService.GetGameStatus()
      gameStatusRef.current = status
      setGameStatus(status)
      setNativeGame(emptyNativeGame)
      setNotice('NetHack 已停止，可以重新启动')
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

  const openGameEditor = () => {
    setActiveEditor('game')
    window.requestAnimationFrame(() => nativeHostRef.current?.focus())
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <nav className="app-menu" aria-label="应用菜单">
          <span className="app-mark">N</span>
          <span>文件</span><span>编辑</span><span>选择</span><span>查看</span><span>运行</span><span>终端</span><span>帮助</span>
        </nav>
        <div className="window-title">
          <span className={gameStatus.running ? 'title-run-dot running' : 'title-run-dot'} />
          {activeEditor === 'source' ? 'session_controller.ts - dungeon-workspace' : 'dungeon-workspace'}
        </div>
        <div className="top-actions">
          <span className={`connection ${config.hasAPIKey ? 'ready' : ''}`}><i />{config.hasAPIKey ? `${config.model} 已配置` : 'DeepSeek 未配置'}</span>
          <button className="title-icon-button" onClick={() => setControlsOpen(true)} aria-label="打开终端操作" title="终端操作">&gt;_</button>
          <button className="title-icon-button" onClick={() => setSettingsOpen(true)} aria-label="打开设置" title="设置">⚙</button>
        </div>
      </header>

      <div className="workbench">
        <aside className="activity-bar" aria-label="活动栏">
          <div className="activity-main">
            <button className="active" onClick={() => nativeHostRef.current?.focus()} aria-label="资源管理器" title="资源管理器">▱</button>
            <button onClick={() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus()} aria-label="搜索和提问" title="搜索和提问">⌕</button>
            <button onClick={() => setGameHistoryOpen(true)} disabled={nativeGame.messages.length === 0} aria-label="消息记录" title="消息记录">⑂</button>
            <button onClick={() => setControlsOpen(true)} aria-label="终端" title="终端">&gt;_</button>
          </div>
          <div className="activity-bottom">
            <button onClick={() => setSettingsOpen(true)} aria-label="AI 设置" title="AI 设置">⚙</button>
          </div>
        </aside>

        <aside className="explorer" aria-label="资源管理器">
          <div className="sidebar-heading"><span>资源管理器</span><button title="更多操作" aria-label="更多操作">…</button></div>
          <div className="workspace-name"><span>⌄</span><strong>NETHACK WORKSPACE</strong></div>
          <div className="file-tree">
            <button className={activeEditor === 'game' ? 'selected' : ''} onClick={openGameEditor}><span className="file-icon nh-file">@</span><span>game.nh</span><i>{gameStatus.running ? 'M' : ''}</i></button>
            <button className={activeEditor === 'source' ? 'selected' : ''} onClick={() => setActiveEditor('source')}><span className="file-icon ts-file">TS</span><span>session_controller.ts</span></button>
            <button onClick={() => { openGameEditor(); window.requestAnimationFrame(() => document.querySelector<HTMLElement>('.translation-panel')?.scrollIntoView({block: 'nearest'})) }}><span className="file-icon md-file">M↓</span><span>translation.md</span><i>{translating ? '●' : ''}</i></button>
            <button onClick={() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus()}><span className="file-icon chat-file">AI</span><span>assistant.chat</span><i>{messages.length || ''}</i></button>
            <button onClick={() => setGameSettingsOpen(true)}><span className="file-icon config-file">{ }</span><span>launch.json</span></button>
          </div>
          <div className="sidebar-section"><span>›</span><strong>大纲</strong></div>
          <div className="sidebar-section"><span>›</span><strong>时间线</strong></div>
          <div className="explorer-runtime">
            <span>运行环境</span>
            <strong>{activeEditor === 'source' ? 'TypeScript 5.7' : nativeGame.active ? 'Native UI' : 'Terminal'}</strong>
            <small>{activeEditor === 'source' ? 'workspace indexed' : gameStatus.running ? `process ${gameStatus.pid}` : 'no active process'}</small>
          </div>
        </aside>

        <main className="workspace">
        <section className={`panel original-panel${activeEditor === 'source' ? ' workspace-panel-hidden' : ''}`} aria-hidden={activeEditor === 'source'}>
          <div className="panel-header">
            <div className="panel-title"><span className="tab-file-icon nh-file">@</span><div><strong>game.nh</strong><small>src / session / {gameStatus.message}</small></div></div>
            <div className="panel-tools game-tools">
              <span className={gameStatus.running ? 'live-dot' : 'idle-dot'}>{gameStatus.running ? `PID ${gameStatus.pid}` : '未运行'}</span>
              {nativeGame.active && <button onClick={() => setGameHistoryOpen(true)} disabled={nativeGame.messages.length === 0} title="查看完整消息历史">日志</button>}
              <button onClick={() => setGameSettingsOpen(true)} disabled={gameStatus.running} title="运行配置">配置</button>
              {!gameStatus.running && <button className="demo-button" onClick={loadDemo} title="打开示例内容">示例</button>}
              {gameStatus.running
                ? <button className="danger-button" onClick={stopGame} disabled={gameBusy !== ''}>{gameBusy === 'stop' ? '停止中…' : '停止'}</button>
                : <button className="accent-button" onClick={() => void startGame()} disabled={gameBusy !== ''}>{gameBusy === 'start' ? '启动中…' : '▷ 运行'}</button>}
            </div>
          </div>
          <div className="game-stage" ref={nativeHostRef} tabIndex={0} onKeyDown={handleNativeKey} onWheel={event => { if (nativeGame.active) event.preventDefault() }}>
            <div ref={terminalHostRef} className={`game-terminal ${nativeGame.active ? 'terminal-hidden' : ''}`} aria-label="NetHack 游戏终端" />
            {nativeGame.active && <NativeGameSurface model={nativeGame} onInput={sendNativeInput} onPointer={sendNativePointer} />}
          </div>
        </section>

        <section className={`panel translation-panel${activeEditor === 'source' ? ' workspace-panel-hidden' : ''}`} aria-hidden={activeEditor === 'source'}>
          <div className="panel-header">
            <div className="panel-title"><span className="tab-file-icon md-file">M↓</span><div><strong>translation.md</strong><small>{translationMeta} · cache {cacheEntries}</small></div></div>
            <div className="panel-tools translation-tools">
              <label className={`auto-toggle ${autoTranslate ? 'enabled' : ''}`} title="画面稳定 0.45 秒后自动翻译"><input type="checkbox" checked={autoTranslate} onChange={event => setAutoTranslate(event.target.checked)} /><i /><span>自动</span></label>
              <select value={targetLanguage} onChange={event => setTargetLanguage(event.target.value)} aria-label="目的语言">
                {LANGUAGES.map(language => <option key={language}>{language}</option>)}
              </select>
              <button className="clear-cache-button" onClick={requestClearCache} disabled={cacheEntries === 0 || translating || busy !== ''} title="清除全部翻译缓存">{busy === 'cache' ? '清理中…' : '清缓存'}</button>
              <button className="accent-button" onClick={translate} disabled={translating}>{translating ? '翻译中…' : '立即翻译'}</button>
            </div>
          </div>
          <div className="game-stage translation-stage">
            <div ref={translatedTerminalHostRef} className={`game-terminal translated-terminal ${nativeGame.active ? 'terminal-hidden' : ''}`} aria-label="NetHack 对齐翻译终端" />
            {nativeGame.active && <NativeGameSurface model={nativeGame} translatedGrid={translatedNativeGrid} onInput={sendNativeInput} onPointer={sendNativePointer} />}
          </div>
        </section>

        <section className="panel chat-panel">
          <div className="panel-header">
            <div className="panel-title chat-title"><span className="copilot-mark">✦</span><div><strong>COPILOT</strong><small>assistant.chat · current context</small></div></div>
            <button className="icon-button" onClick={resetConversation} disabled={messages.length === 0} title="新建会话">＋</button>
          </div>
          <div className="message-list" ref={chatListRef}>
            {messages.length === 0 ? (
              <div className="empty-chat">
                <span className="empty-rune">✦</span><strong>询问当前上下文</strong>
                <p>助手会读取当前终端内容，并标记有风险的操作。</p>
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
          </div>
          <div className="composer-wrap">
            <div className="composer">
              <textarea value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendQuestion() }
              }} placeholder="在当前上下文中提问…" aria-label="攻略问题输入框" />
              <div className="composer-footer"><span>Enter 发送 · Shift+Enter 换行</span><button onClick={sendQuestion} disabled={!question.trim() || busy !== ''}>↑</button></div>
            </div>
          </div>
        </section>

        {activeEditor === 'source' && <section className="panel code-panel" aria-label="session_controller.ts 代码编辑器">
          <div className="panel-header code-tabbar">
            <div className="panel-title"><span className="tab-file-icon ts-file">TS</span><div><strong>session_controller.ts</strong><small>src / runtime / session_controller.ts</small></div></div>
            <div className="code-actions"><span>TypeScript</span><button title="拆分编辑器" aria-label="拆分编辑器">▥</button><button title="更多操作" aria-label="更多操作">…</button></div>
          </div>
          <div className="code-breadcrumbs"><span>src</span><b>›</b><span>runtime</span><b>›</b><span className="ts-file">TS</span><span>session_controller.ts</span><b>›</b><span>SessionController</span></div>
          <div className="code-editor" tabIndex={0}>
            <div className="code-lines">{SESSION_CONTROLLER_SOURCE.split('\n').map((line, index) => <div className="code-line" key={index}><span className="line-number">{index + 1}</span><code>{highlightTypeScriptLine(line)}</code></div>)}</div>
            <aside className="code-minimap" aria-hidden="true">{SESSION_CONTROLLER_SOURCE.split('\n').slice(0, 44).map((line, index) => <i key={index} style={{width: `${Math.max(8, Math.min(92, line.trim().length * 1.4))}%`}} />)}</aside>
          </div>
        </section>}
        </main>
      </div>

      <footer className="statusbar">
        <div><span className="status-branch">⑂ main*</span><span>↻</span><span className={gameStatus.running ? 'status-running' : ''}>{gameStatus.running ? '● 运行中' : '○ 已停止'}</span></div>
        <div><span>{activeEditor === 'source' ? 'Ln 32, Col 18' : 'Ln 1, Col 1'}</span><span>UTF-8</span><span>LF</span><span>{activeEditor === 'source' ? 'TypeScript' : 'NetHack'}</span><span>{config.hasAPIKey ? 'AI Ready' : 'AI Offline'}</span></div>
      </footer>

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
              <label><span>角色名称</span><input value={gameDraft.playerName} onChange={event => setGameDraft({...gameDraft, playerName: event.target.value})} placeholder="Companion" /></label>
              <label><span>职业</span><select value={gameDraft.role} onChange={event => setGameDraft({...gameDraft, role: event.target.value})}><option value="">Wizard</option>{ROLES.map(role => <option key={role}>{role}</option>)}</select></label>
              <label><span>种族</span><select value={gameDraft.race} onChange={event => setGameDraft({...gameDraft, race: event.target.value})}><option value="">human</option>{RACES.map(race => <option key={race}>{race}</option>)}</select></label>
              <label><span>性别</span><select value={gameDraft.gender} onChange={event => setGameDraft({...gameDraft, gender: event.target.value})}><option value="">male</option>{GENDERS.map(gender => <option key={gender}>{gender}</option>)}</select></label>
              <label><span>阵营</span><select value={gameDraft.alignment} onChange={event => setGameDraft({...gameDraft, alignment: event.target.value})}><option value="">neutral</option>{ALIGNMENTS.map(alignment => <option key={alignment}>{alignment}</option>)}</select></label>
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

      {gameHistoryOpen && (
        <div className="modal-backdrop" onMouseDown={event => event.target === event.currentTarget && setGameHistoryOpen(false)}>
          <section className="settings-modal history-modal" role="dialog" aria-modal="true" aria-label="NetHack 消息历史">
            <div className="modal-header"><div><strong>消息历史</strong><span>最近 {nativeGame.messages.length} 条游戏消息</span></div><button onClick={() => setGameHistoryOpen(false)} aria-label="关闭">×</button></div>
            <div className="history-list">{nativeGame.messages.length
              ? nativeGame.messages.map((message, index) => <div key={`${index}-${message}`}><span>{String(index + 1).padStart(3, '0')}</span><p>{message}</p></div>)
              : <p className="history-empty">还没有游戏消息</p>}</div>
            <div className="modal-actions"><button className="accent-button" onClick={() => setGameHistoryOpen(false)}>关闭</button></div>
          </section>
        </div>
      )}

      {notice && <div className="notice" role="status">{notice}</div>}
    </div>
  )
}

export default App
