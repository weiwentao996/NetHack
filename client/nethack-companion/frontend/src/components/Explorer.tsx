import type {GameStatus} from '../../bindings/nethack/client'

export function Explorer({activeEditor, gameStatus, translating, messagesCount, onOpenGame, onOpenSource, onOpenTranslation, onFocusComposer, onOpenGameSettings}: {
  activeEditor: 'game' | 'source'
  gameStatus: GameStatus
  translating: boolean
  messagesCount: number
  onOpenGame: () => void
  onOpenSource: () => void
  onOpenTranslation: () => void
  onFocusComposer: () => void
  onOpenGameSettings: () => void
}) {
  return (
    <aside className="explorer" aria-label="资源管理器">
      <div className="sidebar-heading"><span>资源管理器</span><button title="更多操作" aria-label="更多操作">…</button></div>
      <div className="workspace-name"><span>⌄</span><strong>NETHACK WORKSPACE</strong></div>
      <div className="file-tree">
        <button className={activeEditor === 'game' ? 'selected' : ''} onClick={onOpenGame}><span className="file-icon nh-file">@</span><span>game.nh</span><i>{gameStatus.running ? 'M' : ''}</i></button>
        <button className={activeEditor === 'source' ? 'selected' : ''} onClick={onOpenSource}><span className="file-icon ts-file">TS</span><span>session_controller.ts</span></button>
        <button onClick={onOpenTranslation}><span className="file-icon md-file">M↓</span><span>translation.md</span><i>{translating ? '●' : ''}</i></button>
        <button onClick={onFocusComposer}><span className="file-icon chat-file">AI</span><span>assistant.chat</span><i>{messagesCount || ''}</i></button>
        <button onClick={onOpenGameSettings}><span className="file-icon config-file">{ }</span><span>launch.json</span></button>
      </div>
      <div className="sidebar-section"><span>›</span><strong>大纲</strong></div>
      <div className="sidebar-section"><span>›</span><strong>时间线</strong></div>
      <div className="explorer-runtime">
        <span>运行环境</span>
        <strong>{activeEditor === 'source' ? 'TypeScript 5.7' : gameStatus.running ? 'Native UI' : 'Terminal'}</strong>
        <small>{activeEditor === 'source' ? 'workspace indexed' : gameStatus.running ? `process ${gameStatus.pid}` : 'no active process'}</small>
      </div>
    </aside>
  )
}
