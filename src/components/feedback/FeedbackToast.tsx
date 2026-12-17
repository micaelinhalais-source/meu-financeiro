import { Icon } from '../icons/Icon'

export type FeedbackMessage = { title: string; message: string }

export function FeedbackToast({
  feedback,
  onDismiss,
}: {
  feedback: FeedbackMessage | null
  onDismiss: () => void
}) {
  if (!feedback) return null

  return (
    <div className="feedback-toast" role="status" aria-live="polite">
      <div>
        <strong>{feedback.title}</strong>
        <p>{feedback.message}</p>
      </div>
      <button type="button" aria-label="Fechar aviso" onClick={onDismiss}>
        <Icon name="close" />
      </button>
    </div>
  )
}
