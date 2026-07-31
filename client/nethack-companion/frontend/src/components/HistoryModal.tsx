import {Modal} from './Modal'

export function HistoryModal({onClose, messages}: {
  onClose: () => void
  messages: string[]
}) {
  return (
    <Modal
      onClose={onClose}
      ariaLabel="NetHack 消息历史"
      title="消息历史"
      subtitle={`最近 ${messages.length} 条游戏消息`}
      modalClassName="history-modal"
      footer={<button className="accent-button" onClick={onClose}>关闭</button>}
    >
      <div className="history-list">{messages.length
        ? messages.map((message, index) => <div key={`${index}-${message}`}><span>{String(index + 1).padStart(3, '0')}</span><p>{message}</p></div>)
        : <p className="history-empty">还没有游戏消息</p>}</div>
    </Modal>
  )
}
