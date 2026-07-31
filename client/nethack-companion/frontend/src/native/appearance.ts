import type {CSSProperties} from 'react'
import {NETHACK_COLORS} from '../constants'
import type {NativeGlyph} from '../types'

export function nativeColorValue(value: number, fallback = 7) {
  if (value === 8) return undefined
  if ((value & 0x1000000) !== 0) return NETHACK_COLORS[value & 0xffffff] || NETHACK_COLORS[fallback]
  if (value > 15) return `#${(value & 0xffffff).toString(16).padStart(6, '0')}`
  return NETHACK_COLORS[value] || NETHACK_COLORS[fallback]
}

export function nativeGlyphAppearance(glyph?: NativeGlyph) {
  if (!glyph) return undefined
  const color = glyph.customColor ? nativeColorValue(glyph.customColor, glyph.color) : nativeColorValue(glyph.color)
  const backgroundColor = nativeColorValue(glyph.frameColor, 0)
  const inverse = !backgroundColor && (glyph.flags & (0x00008 | 0x00080 | 0x00100 | 0x00200)) !== 0
  return inverse ? {color: '#1e1e1e', backgroundColor: color || NETHACK_COLORS[7]} : {color, backgroundColor}
}

export function nativeTextAppearance(attr: number, color: number) {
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
