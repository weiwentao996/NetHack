import type {GameStatus} from '../../bindings/nethack/client'

export function StatusBar({gameStatus, activeEditor, hasAPIKey}: {
  gameStatus: GameStatus
  activeEditor: 'game' | 'source'
  hasAPIKey: boolean
}) {
  return (
    <footer className="statusbar">
      <div><span className="status-branch">⑂ main*</span><span>↻</span><span className={gameStatus.running ? 'status-running' : ''}>{gameStatus.running ? '● 运行中' : '○ 已停止'}</span></div>
      <div><span>{activeEditor === 'source' ? 'Ln 32, Col 18' : 'Ln 1, Col 1'}</span><span>UTF-8</span><span>LF</span><span>{activeEditor === 'source' ? 'TypeScript' : 'NetHack'}</span><span>{hasAPIKey ? 'AI Ready' : 'AI Offline'}</span></div>
    </footer>
  )
}
