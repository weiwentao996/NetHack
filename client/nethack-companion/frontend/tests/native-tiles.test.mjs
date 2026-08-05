import assert from 'node:assert/strict'
import test from 'node:test'
import {nativeTilePosition} from '../src/native/tiles.ts'

test('tile indices map to the official 40-column sprite sheet', () => {
  assert.deepEqual([nativeTilePosition(0)?.column, nativeTilePosition(0)?.row], [0, 0])
  assert.deepEqual([nativeTilePosition(39)?.column, nativeTilePosition(39)?.row], [39, 0])
  assert.deepEqual([nativeTilePosition(40)?.column, nativeTilePosition(40)?.row], [0, 1])
  assert.deepEqual([nativeTilePosition(2306)?.column, nativeTilePosition(2306)?.row], [26, 57])
})

test('invalid tile indices retain the ASCII fallback', () => {
  assert.equal(nativeTilePosition(-1), null)
  assert.equal(nativeTilePosition(2307), null)
  assert.equal(nativeTilePosition(1.5), null)
})
