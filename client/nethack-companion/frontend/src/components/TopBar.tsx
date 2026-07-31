import type {GameStatus, PublicAIConfig} from '../../bindings/nethack/client'

export function TopBar({gameStatus, activeEditor, config, onOpenControls, onOpenSettings}: {
  gameStatus: GameStatus
  activeEditor: 'game' | 'source'
  config: PublicAIConfig
  onOpenControls: () => void
  onOpenSettings: () => void
}) {
  return (
    <header className="topbar">
      <nav className="app-menu" aria-label="应用菜单">
        <span className="app-mark">N</span>
        <span>文件</span><span>编辑</span><span>选择</span><span>查看</span><span>运行</span><span>终端</span><span>帮助</span>
      </nav>
      <div className="window-title">
        <span className={gameStatus.running ? 'title-run-dot running' : 'title-run-dot'} />
        {activeEditor === 'source' ? 'session_controller.ts - dungeon-workspace' : 'dungeon-workspace'}
      </div>
      <div className="top-actions">
        <span className={`connection ${config.hasAPIKey ? 'ready' : ''}`}><i />{config.hasAPIKey ? `${config.model} 已配置` : 'DeepSeek 未配置'}</span>
        <button className="title-icon-button" onClick={onOpenControls} aria-label="打开终端操作" title="终端操作">&gt;_</button>
        <button className="title-icon-button" onClick={onOpenSettings} aria-label="打开设置" title="设置">⚙</button>
      </div>
    </header>
  )
}
