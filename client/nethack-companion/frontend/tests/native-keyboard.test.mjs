import assert from 'node:assert/strict'
import test from 'node:test'
import {arrowDirectionKey, dismissKey, movementPad, qtArrowDirection, qtCommandMacro} from '../src/native/keyboard.ts'

test('arrow keys follow the core direction table', () => {
  assert.equal(arrowDirectionKey('ArrowLeft', 'hykulnjb><'), 'h')
  assert.equal(arrowDirectionKey('ArrowUp', 'hykulnjb><'), 'k')
  assert.equal(arrowDirectionKey('ArrowRight', 'hykulnjb><'), 'l')
  assert.equal(arrowDirectionKey('ArrowDown', 'hykulnjb><'), 'j')
  assert.equal(arrowDirectionKey('ArrowUp', '47896321><'), '8')
  assert.equal(arrowDirectionKey('ArrowDown', '41236987><'), '8')
})

test('simultaneous Qt arrow keys combine into diagonal movement', () => {
  assert.equal(qtArrowDirection('ArrowUp', '4', '47896321><'), '7')
  assert.equal(qtArrowDirection('ArrowDown', '4', '47896321><'), '1')
  assert.equal(qtArrowDirection('ArrowLeft', '8', '47896321><'), '7')
  assert.equal(qtArrowDirection('ArrowRight', '2', '47896321><'), '3')
})

test('text and more windows accept only Qt dismissal keys', () => {
  assert.equal(dismissKey('Escape'), '\x1b')
  assert.equal(dismissKey('Enter'), '\n')
  assert.equal(dismissKey(' '), ' ')
  assert.equal(dismissKey('ArrowLeft'), '')
  assert.equal(dismissKey('a'), '')
})

test('movement pad uses the same direction table as keyboard input', () => {
  assert.deepEqual(movementPad('hykulnjb><').map(([key]) => key), ['y', 'k', 'u', 'h', '.', 'l', 'b', 'j', 'n'])
  assert.deepEqual(movementPad('41236987><').map(([key]) => key), ['1', '2', '3', '4', '.', '6', '7', '8', '9'])
})

test('Qt command macros retain their original expansions', () => {
  assert.equal(qtCommandMacro('F1', false), '100.')
  assert.equal(qtCommandMacro('F1', true), 'n100.')
  assert.equal(qtCommandMacro('F2', true), 'n20s')
  assert.equal(qtCommandMacro('Tab', true), '\x01')
})
