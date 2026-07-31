import type {Dispatch, SetStateAction} from 'react'
import type {GameCandidate, GameConfig, GameDiscovery} from '../../bindings/nethack/client'
import {ALIGNMENTS, GENDERS, RACES, ROLES} from '../constants'
import {Modal} from './Modal'

export function GameSettingsModal({onClose, gameDraft, setGameDraft, gameBusy, gameDiscovery, onChoose, onDetect, onImport, onSave, onStart, onSelectCandidate}: {
  onClose: () => void
  gameDraft: GameConfig
  setGameDraft: Dispatch<SetStateAction<GameConfig>>
  gameBusy: string
  gameDiscovery: GameDiscovery
  onChoose: () => void
  onDetect: () => void
  onImport: () => void
  onSave: () => Promise<GameConfig | undefined>
  onStart: (config: GameConfig) => Promise<void>
  onSelectCandidate: (candidate: GameCandidate) => void
}) {
  return (
    <Modal
      onClose={onClose}
      ariaLabel="游戏启动设置"
      title="游戏启动设置"
      subtitle="可自动查找，也可将完整游戏目录保存到客户端"
      modalClassName="game-settings-modal"
      footerClassName="game-modal-actions"
      footer={
        <>
          <button className="ghost-button" onClick={onImport} disabled={gameBusy !== ''}>{gameBusy === 'import' ? '导入中…' : '导入到客户端'}</button>
          <span className="action-spacer" />
          <button className="ghost-button" onClick={onDetect} disabled={gameBusy !== ''}>{gameBusy === 'detect' ? '查找中…' : '自动查找'}</button>
          <button className="ghost-button" onClick={() => void onSave()} disabled={gameBusy !== ''}>{gameBusy === 'save' ? '保存中…' : '仅保存'}</button>
          <button className="accent-button" onClick={async () => { const saved = await onSave(); if (saved) await onStart(saved) }} disabled={gameBusy !== ''}>保存并启动</button>
        </>
      }
    >
      <div className="settings-grid game-settings-grid">
        <label className="wide"><span>NetHack 可执行程序</span><div className="path-row"><input value={gameDraft.executable} onChange={event => setGameDraft({...gameDraft, executable: event.target.value})} placeholder="/path/to/nethack" /><button onClick={onChoose} disabled={gameBusy !== ''}>{gameBusy === 'choose' ? '选择中…' : '浏览'}</button></div></label>
        <label className="wide"><span>启动参数</span><input value={gameDraft.arguments} onChange={event => setGameDraft({...gameDraft, arguments: event.target.value})} placeholder="可选，以空格分隔" /></label>
        <label className="wide"><span>工作目录</span><input value={gameDraft.workingDirectory} onChange={event => setGameDraft({...gameDraft, workingDirectory: event.target.value})} placeholder="留空则使用可执行程序所在目录" /></label>
        <label><span>角色名称</span><input value={gameDraft.playerName} onChange={event => setGameDraft({...gameDraft, playerName: event.target.value})} placeholder="Companion" /></label>
        <label><span>职业</span><select value={gameDraft.role} onChange={event => setGameDraft({...gameDraft, role: event.target.value})}><option value="">Wizard</option>{ROLES.map(role => <option key={role}>{role}</option>)}</select></label>
        <label><span>种族</span><select value={gameDraft.race} onChange={event => setGameDraft({...gameDraft, race: event.target.value})}><option value="">human</option>{RACES.map(race => <option key={race}>{race}</option>)}</select></label>
        <label><span>性别</span><select value={gameDraft.gender} onChange={event => setGameDraft({...gameDraft, gender: event.target.value})}><option value="">male</option>{GENDERS.map(gender => <option key={gender}>{gender}</option>)}</select></label>
        <label><span>阵营</span><select value={gameDraft.alignment} onChange={event => setGameDraft({...gameDraft, alignment: event.target.value})}><option value="">neutral</option>{ALIGNMENTS.map(alignment => <option key={alignment}>{alignment}</option>)}</select></label>
      </div>
      <div className="game-discovery">
        <div className="discovery-summary"><strong>{gameDiscovery.message}</strong><span>客户端目录：{gameDiscovery.managedDirectory || '自动选择本机配置目录'}</span></div>
        {!!gameDiscovery.candidates?.length && <div className="candidate-list">
          {gameDiscovery.candidates.map(candidate => (
            <button key={candidate.path} className={candidate.path === gameDraft.executable ? 'selected' : ''} onClick={() => onSelectCandidate(candidate)}>
              <span>{candidate.source}</span><code>{candidate.path}</code>
            </button>
          ))}
        </div>}
      </div>
      <p className="security-note">“导入到客户端”会复制包含 nethack、nhdat、sysconf 和 save 的完整运行目录。再次导入用于更新游戏时，会保留客户端已有存档。</p>
    </Modal>
  )
}
