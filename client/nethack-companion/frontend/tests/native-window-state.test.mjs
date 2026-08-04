import assert from 'node:assert/strict'
import test from 'node:test'
import {applyNativeWindowEvent} from '../src/native/windowState.ts'

const model = {
  mapWindow: 3,
  messageWindow: 1,
  textWindow: 0,
  cells: {'1,1': {}},
  liveMessage: 'message',
  textLines: [],
  menu: null,
}

test('NHW_TEXT opens and is cleared on destroy', () => {
  const opened = applyNativeWindowEvent(model, {action: 'create', window: 5, windowType: 5})
  opened.textLines = [{text: 'version info'}]
  assert.equal(opened.textWindow, 5)
  const closed = applyNativeWindowEvent(opened, {action: 'destroy', window: 5})
  assert.equal(closed.textWindow, 0)
  assert.deepEqual(closed.textLines, [])
})

test('NHW_MENU is not mistaken for a text popup', () => {
  const next = applyNativeWindowEvent(model, {action: 'create', window: 4, windowType: 4})
  assert.equal(next.textWindow, 0)
})
