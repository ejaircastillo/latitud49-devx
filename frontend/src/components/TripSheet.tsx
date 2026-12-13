import { useEffect, useId, useRef, type ReactNode } from "react";
import { Icon } from "./Icons";

export function TripSheet({ title, children, onDismiss }: {
  title: string;
  children: ReactNode;
  onDismiss: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      className="trip-sheet"
      ref={ref}
      aria-labelledby={id}
      onCancel={onDismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
    >
      <div className="trip-sheet-content">
        <header>
          <h2 id={id}>{title}</h2>
          <button type="button" aria-label="Cerrar" onClick={onDismiss}>
            <Icon name="cross" size={22} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
