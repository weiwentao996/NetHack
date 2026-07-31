import type {ReactNode} from 'react'

/** 模态框骨架：backdrop 点击关闭、统一 header 与底部操作区。 */
export function Modal({onClose, ariaLabel, title, subtitle, children, footer, footerClassName, backdropClassName, modalClassName}: {
  onClose: () => void
  ariaLabel: string
  title: string
  subtitle?: string
  children: ReactNode
  footer?: ReactNode
  footerClassName?: string
  backdropClassName?: string
  modalClassName?: string
}) {
  return (
    <div className={`modal-backdrop${backdropClassName ? ` ${backdropClassName}` : ''}`} onMouseDown={event => event.target === event.currentTarget && onClose()}>
      <section className={`settings-modal${modalClassName ? ` ${modalClassName}` : ''}`} role="dialog" aria-modal="true" aria-label={ariaLabel}>
        <div className="modal-header"><div><strong>{title}</strong>{subtitle !== undefined && <span>{subtitle}</span>}</div><button onClick={onClose} aria-label="关闭">×</button></div>
        {children}
        {footer && <div className={`modal-actions${footerClassName ? ` ${footerClassName}` : ''}`}>{footer}</div>}
      </section>
    </div>
  )
}
