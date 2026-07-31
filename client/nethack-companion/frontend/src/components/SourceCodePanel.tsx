import type {ReactNode} from 'react'
import {SESSION_CONTROLLER_SOURCE, TYPESCRIPT_TOKEN_PATTERN} from '../demo'

function highlightTypeScriptLine(line: string) {
  const output: ReactNode[] = []
  let cursor = 0
  for (const match of line.matchAll(TYPESCRIPT_TOKEN_PATTERN)) {
    const index = match.index || 0
    if (index > cursor) output.push(line.slice(cursor, index))
    const tokenClass = match[1] ? 'comment' : match[2] ? 'string' : match[3] ? 'keyword' : match[4] ? 'type' : 'number'
    output.push(<span className={`token-${tokenClass}`} key={`${index}-${match[0]}`}>{match[0]}</span>)
    cursor = index + match[0].length
  }
  if (cursor < line.length) output.push(line.slice(cursor))
  return output.length ? output : '\u00a0'
}

/** 装饰性的 session_controller.ts 假代码编辑器（VSCode 风格演示）。 */
export function SourceCodePanel() {
  const lines = SESSION_CONTROLLER_SOURCE.split('\n')
  return (
    <section className="panel code-panel" aria-label="session_controller.ts 代码编辑器">
      <div className="panel-header code-tabbar">
        <div className="panel-title"><span className="tab-file-icon ts-file">TS</span><div><strong>session_controller.ts</strong><small>src / runtime / session_controller.ts</small></div></div>
        <div className="code-actions"><span>TypeScript</span><button title="拆分编辑器" aria-label="拆分编辑器">▥</button><button title="更多操作" aria-label="更多操作">…</button></div>
      </div>
      <div className="code-breadcrumbs"><span>src</span><b>›</b><span>runtime</span><b>›</b><span className="ts-file">TS</span><span>session_controller.ts</span><b>›</b><span>SessionController</span></div>
      <div className="code-editor" tabIndex={0}>
        <div className="code-lines">{lines.map((line, index) => <div className="code-line" key={index}><span className="line-number">{index + 1}</span><code>{highlightTypeScriptLine(line)}</code></div>)}</div>
        <aside className="code-minimap" aria-hidden="true">{lines.slice(0, 44).map((line, index) => <i key={index} style={{width: `${Math.max(8, Math.min(92, line.trim().length * 1.4))}%`}} />)}</aside>
      </div>
    </section>
  )
}
