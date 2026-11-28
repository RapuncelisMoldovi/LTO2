import { cloneElement, useEffect, useId, useRef, type ReactElement } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field as ShadField, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";

type FieldControlProps = {
  id?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
};

export function Field({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: ReactElement<FieldControlProps>;
}) {
  const controlId = useId();
  const labelId = `${controlId}-label`;
  const descriptionId = `${controlId}-description`;
  const labelledBy = [children.props["aria-labelledby"], labelId].filter(Boolean).join(" ");
  const describedBy = [children.props["aria-describedby"], description ? descriptionId : ""]
    .filter(Boolean)
    .join(" ");
  const control = cloneElement(children, {
    id: children.props.id ?? controlId,
    "aria-labelledby": labelledBy,
    "aria-describedby": describedBy || undefined,
  });
  return (
    <ShadField className="min-w-44">
      <FieldLabel id={labelId} htmlFor={children.props.id ?? controlId}>
        {label}
      </FieldLabel>
      {control}
      {description ? (
        <FieldDescription id={descriptionId} className="text-xs">
          {description}
        </FieldDescription>
      ) : null}
    </ShadField>
  );
}

const noticeReferences = new Map<string, number>();

export function Notice({ tone, text }: { tone: "ok" | "bad" | "warning"; text: string }) {
  useEffect(() => {
    if (!text) {
      return;
    }
    const key = `${tone}:${text}`;
    noticeReferences.set(key, (noticeReferences.get(key) ?? 0) + 1);
    const toastId = toast.add({
      id: `notice-${key}`,
      title: tone === "ok" ? "Готово" : tone === "warning" ? "Внимание" : "Ошибка",
      description: text,
      type: tone === "ok" ? "success" : tone === "warning" ? "warning" : "error",
      timeout: tone === "bad" ? 0 : tone === "warning" ? 7000 : 5000,
      priority: tone === "bad" ? "high" : "low",
    });
    return () => {
      const remaining = (noticeReferences.get(key) ?? 1) - 1;
      if (remaining > 0) {
        noticeReferences.set(key, remaining);
      } else {
        noticeReferences.delete(key);
        toast.close(toastId);
      }
    };
  }, [tone, text]);

  return null;
}

export function Choice({
  value,
  onChange,
  options,
  disabled,
  id,
  "aria-label": ariaLabel,
  "aria-labelledby": labelledBy,
  "aria-describedby": describedBy,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}) {
  return (
    <Select selectedKey={value} onSelectionChange={(key) => onChange(String(key))} isDisabled={disabled}>
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className="w-full min-w-44"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="z-[80]">
        {options.map((option) => (
          <SelectItem key={option.value} id={option.value}>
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
