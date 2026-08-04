import type {ChatMessage} from '../bindings/nethack/client'

export type ConversationMessage = ChatMessage & {
  id: string
  createdAt: number
  model?: string
  tokens?: number
}

export type NativeGlyph = {
  glyph: number
  ttyChar: number
  color: number
  customColor: number
  tile: number
  flags: number
  frameColor: number
}

export type NativeMenuItem = {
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

export type NativeInput = {kind: string; prompt: string; choices: string; defaultKey: number; value: string; numberPad: boolean; directionKeys: string}

export type NativeTextLine = {text: string; attr: number; color: number}

export type NativeStatusField = {name: string; format: string; enabled: boolean}

export type NativeStatusValue = {
  text: string
  change: number
  percentage: number
  color: number
}

export type NativeGameModel = {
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
  numberPad: boolean
  directionKeys: string
  menu: {window: number; prompt: string; items: NativeMenuItem[]; how?: number} | null
  input: NativeInput | null
  cursor: {x: number; y: number}
}

export type NativeStatusSegment = {field: number; text: string; mask?: number}

export type NativeEvent = Record<string, unknown>
