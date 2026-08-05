import {memo, useEffect, useMemo, useRef, type MouseEvent as ReactMouseEvent} from 'react'
import {MAP_HEIGHT, MAP_WIDTH} from '../constants'
import type {NativeGameModel, NativeGlyph, NativeMenuItem, NativeStatusSegment} from '../types'
import {nativeColorValue, nativeGlyphAppearance, nativeTextAppearance} from './appearance'
import {gamePromptChoices, gamePromptText, localizeGameText} from './localization'
import {nativeInputMessage, nativeStatusSegments, statusAppearance} from './status'
import {nativeTilePosition} from './tiles'

const NATIVE_VIEW_WIDTH = 40

/**
 * 单个地图格。memo 后只在地格内容/光标/指针状态变化时重渲染；
 * 未变化的格子复用引用，避免每帧重建当前 40×21 视口的 span。
 */
const NativeCell = memo(function NativeCell({x, y, glyph, char, isCursor, pointerReady}: {
  x: number
  y: number
  glyph?: NativeGlyph
  char: string
  isCursor: boolean
  pointerReady: boolean
}) {
  const tile = useMemo(() => nativeTilePosition(glyph?.tile ?? -1), [glyph?.tile])
  const style = useMemo(() => ({...nativeGlyphAppearance(glyph), ...tile?.style}), [glyph, tile])
  const className = `native-cell${tile ? ' sprite' : ''}${isCursor ? ' cursor' : ''}${pointerReady ? ' pointer-ready' : ''}`
  const title = glyph ? `glyph ${glyph.glyph} · tile ${glyph.tile}` : undefined
  return <span className={className} style={style} title={title} data-x={x} data-y={y} data-tile={tile ? glyph?.tile : undefined}>{char}</span>
})

const NativeMenuGlyph = memo(function NativeMenuGlyph({item}: {item: NativeMenuItem}) {
  const tile = nativeTilePosition(item.glyphTile ?? -1)
  const glyph = item.ttyChar ? String.fromCodePoint(item.ttyChar) : ''
  if (!glyph && !tile) return null
  return <span
    className={`native-menu-glyph${tile ? ' sprite' : ''}`}
    style={tile?.style || {color: nativeColorValue(item.glyphCustomColor ? item.glyphCustomColor : (item.glyphColor ?? 8))}}
    data-tile={tile ? item.glyphTile : undefined}
  >{glyph}</span>
})

function renderNativeStatusLine(model: NativeGameModel, segments: NativeStatusSegment[]) {
  return segments.length ? segments.map((segment, index) => {
    const appearance = statusAppearance(model, segment)
    return <span key={`${segment.field}-${segment.mask || 0}-${index}`} {...appearance}>{segment.text}</span>
  }) : '\u00a0'
}

export function NativeGameSurface({model, onInput, onPointer}: {
  model: NativeGameModel
  onInput: (value: string) => void
  onPointer: (x: number, y: number) => void
}) {
  const mapViewportRef = useRef<HTMLDivElement>(null)
  const statusSegments = nativeStatusSegments(model)
  const inputMessage = nativeInputMessage(model)
  const overlayLines = model.textLines.length ? model.textLines : null
  const menuOpen = Boolean(model.menu && model.input?.kind === 'menu')
  const blockingOverlay = Boolean(overlayLines || menuOpen)
  const promptSource = model.input?.prompt || model.liveMessage || inputMessage || ''
  const explicitChoices = model.input?.kind === 'choice' ? model.input.choices.split('\x1b', 1)[0] : ''
  const inferredChoices = ['choice', 'key'].includes(model.input?.kind || '') ? gamePromptChoices(promptSource) : ''
  const dialogueChoices = explicitChoices || inferredChoices
  const interactivePrompt = ['key', 'position'].includes(model.input?.kind || '') && Boolean(promptSource.trim())
  const dialogueKind = blockingOverlay ? '' : model.input?.kind === 'choice' || dialogueChoices ? 'choice' : model.input?.kind === 'line' ? 'line' : model.input?.kind === 'more' ? 'more' : model.liveMessage || interactivePrompt ? 'message' : ''
  const dialogueText = dialogueKind ? gamePromptText(dialogueKind === 'more' ? (model.liveMessage || promptSource).replace(/\s*--More--\s*$/, '') : promptSource) : ''
  const positionActive = model.input?.kind === 'position'

  useEffect(() => {
    const viewport = mapViewportRef.current
    if (!viewport || model.cursor.x < 0 || model.cursor.y < 0) return
    const cell = viewport.querySelector<HTMLElement>(`.native-cell[data-x="${model.cursor.x}"][data-y="${model.cursor.y}"]`)
    cell?.scrollIntoView({block: 'nearest', inline: 'nearest'})
  }, [model.cursor.x, model.cursor.y])
  const focusX = useMemo(() => {
    let playerX = -1
    let firstTerrainX = -1
    let lastTerrainX = -1
    for (const [key, glyph] of Object.entries(model.cells)) {
      const x = Number(key.slice(0, key.indexOf(',')))
      if (!Number.isFinite(x)) continue
      if (glyph.ttyChar === 64) playerX = x
      if (glyph.ttyChar !== 32 && firstTerrainX < 0) firstTerrainX = x
      if (glyph.ttyChar !== 32) lastTerrainX = x
    }
    if (playerX >= 0 && playerX < MAP_WIDTH) return playerX
    if (model.cursor.x >= 0 && model.cursor.x < MAP_WIDTH) return model.cursor.x
    if (firstTerrainX >= 0) return Math.floor((firstTerrainX + lastTerrainX) / 2)
    return Math.floor(MAP_WIDTH / 2)
  }, [model.cells, model.cursor.x])
  const cameraStartX = Math.min(Math.max(focusX - Math.floor(NATIVE_VIEW_WIDTH / 2), 0), MAP_WIDTH - NATIVE_VIEW_WIDTH)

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
      <div className="native-map-viewport" ref={mapViewportRef}>
        <div className="native-map" aria-label={`NetHack 当前视口 ${NATIVE_VIEW_WIDTH}×${MAP_HEIGHT}（完整地图 ${MAP_WIDTH}×${MAP_HEIGHT}）`} onClick={handleMapClick}>
          {Array.from({length: MAP_HEIGHT}, (_, y) => <div className="native-map-row" key={y}>{Array.from({length: NATIVE_VIEW_WIDTH}, (_, offset) => {
            const x = cameraStartX + offset
            const glyph = model.cells[`${x},${y}`]
            return <NativeCell key={x} x={x} y={y} glyph={glyph} char={String.fromCodePoint(glyph?.ttyChar || 32)} isCursor={model.cursor.x === x && model.cursor.y === y} pointerReady={positionActive} />
          })}</div>)}
        </div>
      </div>
      <div className="native-status"><div>{renderNativeStatusLine(model, statusSegments[0]) || '\u00a0'}</div><div>{renderNativeStatusLine(model, statusSegments[1]) || '\u00a0'}</div></div>
      {dialogueKind && <div className="native-dialogue-layer">
        <div className={`native-rpg-dialogue ${dialogueKind}`} role="dialog" aria-label={dialogueText}>
          <div className="native-dialogue-copy">
            <p>{dialogueText || '继续'}</p>
            {dialogueKind === 'line' && <div className="native-dialogue-entry"><span>{model.input?.value || '\u00a0'}</span><i /></div>}
          </div>
          {dialogueKind === 'choice' && <div className="native-dialogue-options">{Array.from(dialogueChoices).filter(choice => choice >= ' ').map(choice => {
            const isDefault = choice.codePointAt(0) === model.input?.defaultKey
            return <button key={choice} className={isDefault ? 'selected' : ''} onKeyDown={event => event.stopPropagation()} onClick={() => onInput(choice)}><i /> <span>{nativeChoiceLabel(choice)}</span><kbd>{choice.toUpperCase()}</kbd></button>
          })}</div>}
          {(dialogueKind === 'line' || dialogueKind === 'more') && <button className="native-dialogue-continue" type="button" onKeyDown={event => event.stopPropagation()} onClick={() => onInput(dialogueKind === 'line' ? '\n' : ' ')}>{dialogueKind === 'line' ? '确认' : '继续'} <kbd>{dialogueKind === 'line' ? 'Enter' : 'Space'}</kbd></button>}
          {dialogueKind !== 'line' && dialogueKind !== 'more' && <span className="native-dialogue-caret" aria-hidden="true" />}
        </div>
      </div>}
      {(overlayLines || menuOpen) && <div className="native-overlay" onClick={() => overlayLines && onInput('\x1b')}>
        {overlayLines ? <div className="native-document" role="dialog" aria-label="NetHack 提示" onClick={event => event.stopPropagation()}><button className="native-document-close" type="button" aria-label="关闭提示" title="关闭" onClick={() => onInput('\x1b')}>×</button>{overlayLines.map((line, index) => {
          const sourceLine = model.textLines[index]
          return <div key={index} {...nativeTextAppearance(sourceLine?.attr || 0, sourceLine?.color ?? 8)}>{localizeGameText(line.text || '\u00a0')}</div>
        })}</div> : <div className="native-menu" role="dialog" aria-label={localizeGameText(model.menu?.prompt || 'NetHack 菜单')}>
          <strong>{localizeGameText(model.menu?.prompt || '')}</strong>
          {model.menu?.items.map(item => {
            const appearance = nativeTextAppearance(item.attr, item.color)
            return item.selectable
              ? <button key={item.index} className={`${item.selected ? 'selected ' : ''}${appearance.className}`} style={appearance.style} onKeyDown={event => event.stopPropagation()} onClick={() => onInput(String.fromCodePoint(item.accelerator))} title={item.groupAccelerator ? `组快捷键 ${String.fromCodePoint(item.groupAccelerator)}` : undefined}><kbd>{String.fromCodePoint(item.accelerator)}</kbd><NativeMenuGlyph item={item}/><span>{localizeGameText(item.text)}</span>{item.selected && <em>{item.count && item.count > 0 ? item.count : '✓'}</em>}</button>
              : <div className={`native-menu-note ${appearance.className}`} style={appearance.style} key={item.index}>{localizeGameText(item.text || '\u00a0')}</div>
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
  if (choice.toLowerCase() === 'a') return '全部随机'
  if (choice.toLowerCase() === 'r') return '随机'
  if (choice.toLowerCase() === 'q') return '退出'
  return choice
}
