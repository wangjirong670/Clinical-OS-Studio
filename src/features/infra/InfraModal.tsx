import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import './infra.css';

export interface InfraModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  wide?: boolean;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}

export function InfraModal({
  open,
  title,
  subtitle,
  wide = false,
  onClose,
  footer,
  children,
}: InfraModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="infra-scrim"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`infra-dialog${wide ? ' infra-dialog--wide' : ''}`}
      >
        <header className="infra-dialog-header">
          <div className="infra-dialog-title-group">
            <h2 className="infra-dialog-title">{title}</h2>
            {subtitle && <p className="infra-dialog-subtitle">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="infra-icon-btn"
            aria-label={`关闭${title}`}
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="infra-dialog-body">{children}</div>

        {footer && <footer className="infra-dialog-footer">{footer}</footer>}
      </div>
    </div>
  );
}
