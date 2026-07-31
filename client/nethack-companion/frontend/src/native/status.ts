import type {CSSProperties} from 'react'
import {
  CONDITION_LABELS, ENCUMBRANCE_LABELS, MAP_HEIGHT, MAP_WIDTH, NETHACK_COLORS,
  STATUS_FORMATS, STATUS_LINE_ONE, STATUS_LINE_TWO,
} from '../constants'
import type {NativeGameModel, NativeStatusSegment} from '../types'

export function nativeConditions(model: NativeGameModel, shrink = 0) {
  return CONDITION_LABELS.filter(([mask]) => (model.conditions & mask) !== 0).map(condition => ({mask: condition[0], label: condition[Math.max(1, Math.min(3, shrink + 1))]}))
}

export function formatStatusValue(model: NativeGameModel, field: number) {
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

export function nativeStatusSegments(model: NativeGameModel): [NativeStatusSegment[], NativeStatusSegment[]] {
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
  const overflows = () => line2.reduce((length, segment) => length + segment.text.length, 0) > MAP_WIDTH
  if (overflows()) line2 = segments(STATUS_LINE_TWO, 1)
  if (overflows()) line2 = segments(STATUS_LINE_TWO, 2)
  if (overflows()) line2 = segments(STATUS_LINE_TWO, 2, 1)
  if (overflows()) line2 = segments(STATUS_LINE_TWO, 2, 2)
  if (overflows()) line2 = segments(STATUS_LINE_TWO, 2, 2, true)
  return [line1, line2]
}

export function nativeStatusLines(model: NativeGameModel) {
  return nativeStatusSegments(model).map(line => line.map(segment => segment.text).join('')) as [string, string]
}

export function statusAppearance(model: NativeGameModel, segment: NativeStatusSegment) {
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

export function nativeInputMessage(model: NativeGameModel) {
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

export function nativeSnapshot(model: NativeGameModel) {
  const map = Array.from({length: MAP_HEIGHT}, (_, y) => Array.from({length: MAP_WIDTH}, (_, x) => String.fromCodePoint(model.cells[`${x},${y}`]?.ttyChar || 32)).join('').trimEnd())
  const [status1, status2] = nativeStatusLines(model)
  const message = nativeInputMessage(model)
  return [message, ...map, status1, status2].join('\n').replace(/\s+$/, '')
}

export function nativeTranslationText(model: NativeGameModel) {
  const [status1, status2] = nativeStatusLines(model)
  const lines = [nativeInputMessage(model), status1, status2]
  if (model.textLines.length) lines.push(...model.textLines.map(line => line.text))
  else if (model.menu) lines.push(model.menu.prompt, ...model.menu.items.map(item => item.text))
  return lines.join('\n')
}
