import {Modal} from './Modal'

export function CacheConfirmModal({onClose, cacheEntries, onConfirm}: {
  onClose: () => void
  cacheEntries: number
  onConfirm: () => void
}) {
  return (
    <Modal
      onClose={onClose}
      ariaLabel="清除翻译缓存确认"
      title="清除翻译缓存"
      subtitle={`当前共有 ${cacheEntries} 条缓存记录`}
      backdropClassName="cache-confirm-backdrop"
      modalClassName="cache-confirm-modal"
      footer={
        <>
          <button className="ghost-button" onClick={onClose}>取消</button>
          <button className="danger-button" onClick={onConfirm}>确认清除</button>
        </>
      }
    >
      <p className="cache-confirm-copy">确定要清除全部翻译缓存吗？清除后，相同游戏内容需要重新调用 AI 翻译并消耗 Token。游戏存档、客户端设置和攻略对话不会受到影响。</p>
    </Modal>
  )
}
