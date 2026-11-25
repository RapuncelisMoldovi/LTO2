import { cloneElement, useId, useRef, type ReactElement } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field as ShadField, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";

type FieldControlProps = {
  id?: string;
  "aria-labelledby"?: string;
};

export function Field({ label, children }: { label: string; children: ReactElement<FieldControlProps> }) {
  const controlId = useId();
  const labelId = `${controlId}-label`;
  const labelledBy = [children.props["aria-labelledby"], labelId].filter(Boolean).join(" ");
  const control = cloneElement(children, {
    id: children.props.id ?? controlId,
    "aria-labelledby": labelledBy,
  });
  return (
    <ShadField className="min-w-44">
      <FieldLabel id={labelId} htmlFor={children.props.id ?? controlId}>
        {label}
      </FieldLabel>
      {control}
    </ShadField>
  );
}

export function Notice({ tone, text }: { tone: "ok" | "bad"; text: string }) {
  if (!text) {
    return null;
  }
  return (
    <Alert variant={tone === "bad" ? "destructive" : "default"}>
      <AlertDescription className="whitespace-pre-line">{text}</AlertDescription>
    </Alert>
  );
}

export function Choice({
  value,
  onChange,
  options,
  disabled,
  id,
  "aria-labelledby": labelledBy,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
  id?: string;
  "aria-labelledby"?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} aria-labelledby={labelledBy} className="w-full min-w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="z-[80]">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Единый шаблон подтверждения необратимого действия.
 * Заголовок называет объект, описание - последствие, кнопка действия -
 * глагол в начале. Опасное действие отличается destructive-вариантом,
 * безопасная отмена остаётся на первом месте и получает фокус.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  pendingLabel,
  cancelLabel = "Отмена",
  destructive = false,
  pending = false,
  error = "",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  pendingLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  pending?: boolean;
  error?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) {
          onCancel();
        }
      }}
    >
      <DialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Notice tone="bad" text={error} />
        <DialogFooter>
          <Button ref={cancelRef} variant="outline" disabled={pending} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={pending}
            aria-busy={pending}
            onClick={onConfirm}
          >
            {pending ? <Spinner /> : null}
            {pending ? (pendingLabel ?? confirmLabel) : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
