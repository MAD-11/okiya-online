import React, { useRef, type CSSProperties, type ReactNode } from 'react';
import { useModalA11y } from '../hooks/useModalA11y';

interface ModalTrapProps {
  children: ReactNode;
  onClose?: () => void;
  style?: CSSProperties;
  className?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
}

/**
 * Внутренний контейнер модалки: role=dialog, focus trap, Escape и возврат фокуса.
 * Затемнение/клик по фону остаются на внешнем overlay-элементе.
 */
export const ModalTrap: React.FC<ModalTrapProps> = ({
  children,
  onClose,
  style,
  className,
  ariaLabel,
  ariaLabelledBy,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  useModalA11y(ref, onClose);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      tabIndex={-1}
      className={className}
      style={{ outline: 'none', ...style }}
      onClick={event => event.stopPropagation()}
    >
      {children}
    </div>
  );
};

export default ModalTrap;
