export function uid() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return '操作失败，请稍后重试'
}
