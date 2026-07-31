import type {Terminal} from '@xterm/xterm'

/** 从 xterm 缓冲区提取当前可见屏幕文本。 */
export function terminalScreen(terminal: Terminal) {
  const buffer = terminal.buffer.active
  const firstLine = Math.max(0, buffer.baseY)
  const lastLine = Math.min(buffer.length, firstLine + terminal.rows)
  const lines: string[] = []
  for (let index = firstLine; index < lastLine; index += 1) {
    lines.push(buffer.getLine(index)?.translateToString(true) || '')
  }
  return lines.join('\n').replace(/\s+$/, '')
}

export function runeCellWidth(character: string) {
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

export function cellWidth(value: string) {
  return Array.from(value).reduce((width, character) => width + runeCellWidth(character), 0)
}

export function fitToCells(value: string, width: number) {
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

export function alignTranslationToGrid(source: string, translated: string, columns: number, rows: number) {
  const sourceLines = source.replace(/\r/g, '').split('\n')
  const translatedLines = translated.replace(/\r/g, '').split('\n')
  return Array.from({length: rows}, (_, row) => alignTranslatedLine(sourceLines[row] || '', translatedLines[row] || '', columns))
}
