import type {CSSProperties} from 'react'

export const NETHACK_TILE_COLUMNS = 40
export const NETHACK_TILE_COUNT = 2307
const NETHACK_TILE_SIZE = 16
const NETHACK_TILE_SHEET_HEIGHT = 1254
const NETHACK_TILE_SHEET_ROWS = NETHACK_TILE_SHEET_HEIGHT / NETHACK_TILE_SIZE

export type NativeTilePosition = {
  column: number
  row: number
  style: CSSProperties
}

export function nativeTilePosition(tile: number): NativeTilePosition | null {
  if (!Number.isInteger(tile) || tile < 0 || tile >= NETHACK_TILE_COUNT) return null
  const column = tile % NETHACK_TILE_COLUMNS
  const row = Math.floor(tile / NETHACK_TILE_COLUMNS)
  return {
    column,
    row,
    style: {
      backgroundImage: "url('/assets/nethack-tiles.png')",
      backgroundPosition: `${column / (NETHACK_TILE_COLUMNS - 1) * 100}% ${row / (NETHACK_TILE_SHEET_ROWS - 1) * 100}%`,
      backgroundSize: `${NETHACK_TILE_COLUMNS * 100}% auto`,
    },
  }
}
