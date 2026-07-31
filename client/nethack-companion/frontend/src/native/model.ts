import {MAX_MESSAGES} from '../constants'
import type {NativeEvent, NativeGameModel, NativeGlyph, NativeMenuItem} from '../types'

export const emptyNativeGame: NativeGameModel = {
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

function cleanStatusText(value = '') {
  return value.replace(/\\G[0-9a-f]{8}:/gi, () => '$:').trim()
}

function glyphFromEvent(event: NativeEvent): NativeGlyph {
  return {
    glyph: Number(event.glyph ?? -1), ttyChar: Number(event.ttyChar ?? 32), color: Number(event.color || 0),
    customColor: Number(event.customColor || 0), tile: Number(event.tile ?? -1), flags: Number(event.flags || 0), frameColor: Number(event.frameColor || 0),
  }
}

export function applyNativeEvent(current: NativeGameModel, event: NativeEvent): NativeGameModel {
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
    next.cells = {...current.cells, [`${x},${y}`]: glyphFromEvent(event)}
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
    if (text) next.messages = [...current.messages, text].slice(-MAX_MESSAGES)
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
    if (window === current.messageWindow) next.messages = [...current.messages, text].filter(Boolean).slice(-MAX_MESSAGES)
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

/**
 * 批量应用一帧内的多个事件。相邻的 glyph 事件共享同一份 cells 快照，
 * 避免每个格子都做一次整表拷贝。
 */
export function applyNativeEvents(current: NativeGameModel, events: NativeEvent[]) {
  let next = current
  let cells: Record<string, NativeGlyph> | null = null
  for (const event of events) {
    if (String(event.type || '') === 'glyph') {
      if (!cells) cells = {...next.cells}
      const x = Number(event.x || 0)
      const y = Number(event.y || 0)
      cells[`${x},${y}`] = glyphFromEvent(event)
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
