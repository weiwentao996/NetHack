import type {GameStatus} from '../../bindings/nethack/client'
import {movementPad} from '../native/keyboard'
import {Modal} from './Modal'

export function ControlsModal({onClose, gameStatus, onSendControl, directionKeys}: {
  onClose: () => void
  gameStatus: GameStatus
  onSendControl: (value: string) => void
  directionKeys: string
}) {
  return (
    <Modal
      onClose={onClose}
      ariaLabel="NetHack 游戏操作"
      title="游戏操作"
      subtitle="点击按键可直接发送；键盘操作仍然有效"
      modalClassName="controls-modal"
      footer={
        <>
          <span className="control-running-state">{gameStatus.running ? `已连接游戏 · PID ${gameStatus.pid}` : '游戏尚未启动，仅展示快捷键'}</span>
          <button className="accent-button" onClick={onClose}>完成</button>
        </>
      }
    >
      <div className="controls-body">
        <div className="movement-card">
          <strong>移动</strong>
          <div className="movement-pad">
            {movementPad(directionKeys).map(([key, label]) => (
              <button key={key} onClick={() => onSendControl(key)} disabled={!gameStatus.running}><span>{label}</span><kbd>{key}</kbd></button>
            ))}
          </div>
        </div>
        <div className="control-groups">
          <div className="control-group"><strong>探索</strong><div>
            {[['s', '搜索'], ['o', '开门'], ['c', '关门'], ['\x04', '踢门'], [',', '拾取'], [':', '观察']].map(([key, label]) => <button key={label} onClick={() => onSendControl(key)} disabled={!gameStatus.running}><kbd>{key === '\x04' ? 'Ctrl+D' : key}</kbd>{label}</button>)}
          </div></div>
          <div className="control-group"><strong>物品</strong><div>
            {[['i', '背包'], ['a', '使用'], ['e', '进食'], ['q', '饮用'], ['r', '阅读'], ['d', '丢弃'], ['w', '持有'], ['W', '穿戴']].map(([key, label]) => <button key={label} onClick={() => onSendControl(key)} disabled={!gameStatus.running}><kbd>{key}</kbd>{label}</button>)}
          </div></div>
          <div className="control-group"><strong>战斗与魔法</strong><div>
            {[['f', '发射'], ['t', '投掷'], ['z', '魔杖'], ['Z', '施法'], ['F', '强制战斗']].map(([key, label]) => <button key={label} onClick={() => onSendControl(key)} disabled={!gameStatus.running}><kbd>{key}</kbd>{label}</button>)}
          </div></div>
          <div className="control-group"><strong>系统</strong><div>
            {[['?', '帮助'], ['#', '扩展命令'], ['S', '保存'], ['\x1b', '取消']].map(([key, label]) => <button key={label} onClick={() => onSendControl(key)} disabled={!gameStatus.running}><kbd>{key === '\x1b' ? 'Esc' : key}</kbd>{label}</button>)}
          </div></div>
        </div>
      </div>
    </Modal>
  )
}
