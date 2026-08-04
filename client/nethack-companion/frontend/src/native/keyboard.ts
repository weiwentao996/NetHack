export const DEFAULT_DIRECTION_KEYS = '47896321><'

export function arrowDirectionKey(key: string, directionKeys = DEFAULT_DIRECTION_KEYS) {
  const keys = directionKeys.length >= 8 ? directionKeys : DEFAULT_DIRECTION_KEYS
  if (key === 'ArrowLeft') return keys[0]
  if (key === 'ArrowUp') return keys[2]
  if (key === 'ArrowRight') return keys[4]
  if (key === 'ArrowDown') return keys[6]
  return ''
}

export function qtArrowDirection(key: string, current = '', directionKeys = DEFAULT_DIRECTION_KEYS) {
  const keys = directionKeys.length >= 8 ? directionKeys : DEFAULT_DIRECTION_KEYS
  if (key === 'ArrowUp') return current === keys[0] ? keys[1] : current === keys[4] ? keys[3] : keys[2]
  if (key === 'ArrowDown') return current === keys[0] ? keys[7] : current === keys[4] ? keys[5] : keys[6]
  if (key === 'ArrowLeft') return current === keys[2] ? keys[1] : current === keys[6] ? keys[7] : keys[0]
  if (key === 'ArrowRight') return current === keys[2] ? keys[3] : current === keys[6] ? keys[5] : keys[4]
  return ''
}

export function dismissKey(key: string) {
  if (key === 'Escape') return '\x1b'
  if (key === 'Enter') return '\n'
  if (key === ' ') return ' '
  return ''
}

export function qtCommandMacro(key: string, numberPad: boolean) {
  if (key === 'F1') return numberPad ? 'n100.' : '100.'
  if (key === 'F2') return numberPad ? 'n20s' : '20s'
  if (key === 'Tab') return '\x01'
  return ''
}

export function movementPad(directionKeys = DEFAULT_DIRECTION_KEYS) {
  const keys = directionKeys.length >= 8 ? directionKeys : DEFAULT_DIRECTION_KEYS
  return [
    [keys[1], '↖'], [keys[2], '↑'], [keys[3], '↗'],
    [keys[0], '←'], ['.', '等待'], [keys[4], '→'],
    [keys[7], '↙'], [keys[6], '↓'], [keys[5], '↘'],
  ]
}
