"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

export default function PromptDialog({
  open,
  title,
  message,
  label = "Details",
  placeholder = "",
  initialValue = "",
  confirmLabel = "Submit",
  variant = "primary",
  required = true,
  multiline = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message?: string;
  label?: string;
  placeholder?: string;
  initialValue?: string;
  confirmLabel?: string;
  variant?: "primary" | "danger";
  required?: boolean;
  multiline?: boolean;
  onConfirm: (value: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setValue(initialValue);
      setSubmitting(false);
    }
  }, [open, initialValue]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, submitting, onCancel]);

  if (!open) return null;

  const trimmed = value.trim();
  const canSubmit = !submitting && (!required || trimmed.length > 0);
  const confirmStyles =
    variant === "danger"
      ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
      : "bg-primary text-primary-foreground hover:bg-primary-hover";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onConfirm(trimmed);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="prompt-dialog-title"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <form
        onSubmit={handleSubmit}
        className="mx-4 w-full max-w-md rounded-xl border border-border bg-card p-6 text-card-foreground shadow-2xl"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <h3 id="prompt-dialog-title" className="min-w-0 text-lg font-semibold leading-snug text-foreground">
            {title}
          </h3>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>
        {message ? <p className="mb-4 text-sm text-muted-foreground">{message}</p> : null}
        <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </label>
        {multiline ? (
          <textarea
            rows={3}
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder}
            className="admin-input w-full resize-none"
          />
        ) : (
          <input
            type="text"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder}
            className="admin-input w-full"
          />
        )}
        <div className="mt-5 flex justify-end gap-3">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="admin-btn-secondary"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition disabled:opacity-50 ${confirmStyles}`}
          >
            {submitting ? "Saving..." : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
