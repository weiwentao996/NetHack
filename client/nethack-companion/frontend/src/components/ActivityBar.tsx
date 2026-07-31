export function ActivityBar({hasHistory, onFocusGame, onFocusComposer, onOpenHistory, onOpenControls, onOpenSettings}: {
  hasHistory: boolean
  onFocusGame: () => void
  onFocusComposer: () => void
  onOpenHistory: () => void
  onOpenControls: () => void
  onOpenSettings: () => void
}) {
  return (
    <aside className="activity-bar" aria-label="活动栏">
      <div className="activity-main">
        <button className="active" onClick={onFocusGame} aria-label="资源管理器" title="资源管理器">▱</button>
        <button onClick={onFocusComposer} aria-label="搜索和提问" title="搜索和提问">⌕</button>
        <button onClick={onOpenHistory} disabled={!hasHistory} aria-label="消息记录" title="消息记录">⑂</button>
        <button onClick={onOpenControls} aria-label="终端" title="终端">&gt;_</button>
      </div>
      <div className="activity-bottom">
        <button onClick={onOpenSettings} aria-label="AI 设置" title="AI 设置">⚙</button>
      </div>
    </aside>
  )
}
