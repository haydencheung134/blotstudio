import { dismissToast, holdToast, runToastAction, useToasts } from '../state/toast'
import './ToastHost.css'

// Renders the transient toast stack (state/toast.ts): any message plus an optional error variant, and (UI-31) optional action buttons.
function ToastHost(): JSX.Element {
  const toasts = useToasts()
  return (
    <div className="bs-toast-host">
      {toasts.map((t) => (
        <div key={t.id} data-toast-key={t.key} className={`bs-toast${t.variant === 'error' ? ' bs-toast--error' : ''}${t.actions ? ' bs-toast--actions' : ''}`}
          onMouseEnter={() => holdToast(t.id, true)}
          onMouseLeave={() => holdToast(t.id, false)}
        >
          <span>{t.message}</span>
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-toast-dismiss" onClick={() => dismissToast(t.id)} aria-label="Dismiss">
            ×
          </button>
          {t.actions && (
            // the buttons get their own row under the message, so a long message (a full export path) keeps the toast's width
            <div className="bs-toast-actions">
              {t.actions.map((action) => (
                <button key={action.label} type="button" className={`bs-btn ${action.primary ? 'bs-btn--primary' : 'bs-btn--quiet'} bs-btn--sm bs-toast-action`} onClick={() => runToastAction(t.id, action)}>
                  {action.label}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

export default ToastHost
