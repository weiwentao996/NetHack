import {memo, useMemo, type MouseEvent as ReactMouseEvent} from 'react'
import {MAP_HEIGHT, MAP_WIDTH} from '../constants'
import type {NativeGameModel, NativeGlyph, NativeStatusSegment} from '../types'
import {nativeColorValue, nativeGlyphAppearance, nativeTextAppearance} from './appearance'
import {nativeInputMessage, nativeStatusLines, nativeStatusSegments, statusAppearance} from './status'

/**
 * 单个地图格。memo 后只在地格内容/光标/指针状态变化时重渲染；
 * 未变化的格子复用引用，避免每帧重建 80×21 个 span。
 */
const NativeCell = memo(function NativeCell({x, y, glyph, char, isCursor, pointerReady}: {
  x: number
  y: number
  glyph?: NativeGlyph
  char: string
  isCursor: boolean
  pointerReady: boolean
}) {
  const style = useMemo(() => nativeGlyphAppearance(glyph), [glyph])
  const className = `native-cell${isCursor ? ' cursor' : ''}${pointerReady ? ' pointer-ready' : ''}`
  const title = glyph ? `glyph ${glyph.glyph} · tile ${glyph.tile}` : undefined
  return <span className={className} style={style} title={title} data-x={x} data-y={y}>{char}</span>
})

function renderNativeStatusLine(model: NativeGameModel, segments: NativeStatusSegment[]) {
  return segments.length ? segments.map((segment, index) => {
    const appearance = statusAppearance(model, segment)
    return <span key={`${segment.field}-${segment.mask || 0}-${index}`} {...appearance}>{segment.text}</span>
  }) : '\u00a0'
}

export function NativeGameSurface({model, translatedGrid, onInput, onPointer}: {
  model: NativeGameModel
  translatedGrid?: string[]
  onInput: (value: string) => void
  onPointer: (x: number, y: number) => void
}) {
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
  const positionActive = model.input?.kind === 'position'

  // 事件委托：指针定位时从被点击的格子读取坐标，避免为 1680 个格子分别绑定回调。
  const handleMapClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!positionActive) return
    const cell = (event.target as HTMLElement).closest?.('.native-cell') as HTMLElement | null
    if (!cell) return
    const x = Number(cell.dataset.x)
    const y = Number(cell.dataset.y)
    if (Number.isFinite(x) && Number.isFinite(y)) onPointer(x, y)
  }

  return (
    <div className="native-game-surface">
      <div className="native-message">{frame.message || '\u00a0'}</div>
      <div className="native-map" aria-label={`NetHack 固定 ${MAP_WIDTH}×${MAP_HEIGHT} 地图`} onClick={handleMapClick}>
        {Array.from({length: MAP_HEIGHT}, (_, y) => <div className="native-map-row" key={y}>{Array.from({length: MAP_WIDTH}, (_, x) => {
          const glyph = model.cells[`${x},${y}`]
          return <NativeCell key={x} x={x} y={y} glyph={glyph} char={String.fromCodePoint(glyph?.ttyChar || 32)} isCursor={model.cursor.x === x && model.cursor.y === y} pointerReady={positionActive} />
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

function nativeChoiceLabel(choice: string) {
  if (choice.toLowerCase() === 'y') return '是'
  if (choice.toLowerCase() === 'n') return '否'
  if (choice.toLowerCase() === 'q') return '退出'
  return choice
}
