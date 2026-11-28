import { useEffect, useState, type ReactNode } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { Eye, FileImage, FileSpreadsheet, FileText, Paperclip, Search, Upload } from "lucide-react";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { JournalLine } from "../../shared/journal";
import { journalLineVisible } from "../../shared/journal";
import type { JournalAttachment, JournalOperation, ReverseTargetInput, UnitOption } from "../../shared/ipc";
import { DataTable, sortableHeader } from "./components/data-table";
import { type DataTableFeatures } from "./components/data-table-features";
import { reverseOperationText } from "./confirm-text";
import { Choice, ConfirmDialog, Field, Notice } from "./fields";

const journalColumn = createColumnHelper<DataTableFeatures, JournalLine>();
const journalColumns = journalColumn.columns([
  journalColumn.accessor("dateIso", {
    header: sortableHeader("Дата"),
    sortFn: "alphanumeric",
    cell: ({ row }) => row.original.dateText,
  }),
  journalColumn.accessor("opText", { header: sortableHeader("Операция"), sortFn: "text" }),
  journalColumn.accessor("docName", { header: sortableHeader("Документ"), sortFn: "text" }),
  journalColumn.accessor("workOrderNo", { header: sortableHeader("Наряд"), sortFn: "alphanumeric" }),
  journalColumn.accessor("positions", { header: sortableHeader("Позиций"), sortFn: "alphanumeric" }),
  journalColumn.accessor("units", { header: sortableHeader("Кол-во ед."), sortFn: "alphanumeric" }),
  journalColumn.accessor("unitName", { header: sortableHeader("Подразделение"), sortFn: "text" }),
]);

function sizeText(sizeName: string): string {
  if (!sizeName.trim() || sizeName.trim().toUpperCase() === "UNI") {
    return "Без размера";
  }
  return sizeName;
}

function categoryNote(row: JournalOperation["rows"][number]): string {
  if (row.qtyCat1 == null && row.qtyCat2 == null) {
    return row.opType === "OUT" ? "категория не записана, отмена вернёт в новое" : "категория не записана";
  }
  const parts: string[] = [];
  if (row.qtyCat1) {
    parts.push(`новое ${row.qtyCat1}`);
  }
  if (row.qtyCat2) {
    parts.push(`б/у ${row.qtyCat2}`);
  }
  return parts.join(", ");
}

function amountText(row: JournalOperation["rows"][number]): string {
  const base = row.factorySn ? row.factorySn : String(row.quantity ?? "");
  const note = categoryNote(row);
  return note ? `${base} - ${note}` : base;
}

function yearText(row: JournalOperation["rows"][number]): string {
  if (!row.factorySn) {
    return "—";
  }
  return row.manufactureYear == null ? "—" : String(row.manufactureYear);
}

function attachmentSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.ceil(bytes / 1024))} КБ`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} МБ`;
}

function targetOf(line: JournalLine): ReverseTargetInput {
  return line.postingId
    ? { postingId: line.postingId, journalId: null }
    : { postingId: null, journalId: line.legacyId };
}

export function JournalPage({
  canWrite,
  onHeaderActions,
}: {
  canWrite: boolean;
  onHeaderActions: (actions: ReactNode) => void;
}) {
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [unitId, setUnitId] = useState<number | null>(null);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState<JournalLine[] | null>(null);
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<JournalLine | null>(null);
  const [operation, setOperation] = useState<JournalOperation | null>(null);
  const [cardError, setCardError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [done, setDone] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [attachments, setAttachments] = useState<JournalAttachment[]>([]);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [attachmentMessage, setAttachmentMessage] = useState("");
  const [previewLoadingId, setPreviewLoadingId] = useState<number | null>(null);
  const [preview, setPreview] = useState<{ name: string; mimeType: string; url: string } | null>(null);

  useEffect(() => {
    onHeaderActions(
      <div className="ml-auto flex items-center gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              aria-label="Экспорт журнала в Excel"
              onClick={() => {
                void (async () => {
                  const result = await window.lto.exportJournalExcel({ dateFrom, dateTo, unitId });
                  if (!result.ok) {
                    setError(result.message);
                    return;
                  }
                  if (!result.cancelled) {
                    setError("");
                    setDone(result.message);
                  }
                })();
              }}
            >
              <FileSpreadsheet aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Экспорт журнала в Excel</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              aria-label="Экспорт журнала в PDF"
              onClick={() => {
                void (async () => {
                  const result = await window.lto.exportJournalPdf({ dateFrom, dateTo, unitId });
                  if (!result.ok) {
                    setError(result.message);
                    return;
                  }
                  if (!result.cancelled) {
                    setError("");
                    setDone(result.message);
                  }
                })();
              }}
            >
              <FileText aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Экспорт журнала в PDF</TooltipContent>
        </Tooltip>
      </div>,
    );
    return () => onHeaderActions(null);
  }, [dateFrom, dateTo, unitId, onHeaderActions]);

  useEffect(() => {
    let cancelled = false;
    void window.lto.listUnits().then((result) => {
      if (cancelled || !result.ok) {
        return;
      }
      setUnits(result.units);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (preview?.url) {
        URL.revokeObjectURL(preview.url);
      }
    };
  }, [preview]);

  useEffect(() => {
    let cancelled = false;
    setError("");
    void window.lto.listJournal({ dateFrom, dateTo, unitId }).then((result) => {
      if (cancelled) {
        return;
      }
      if (!result.ok) {
        setLines([]);
        setHint("");
        setError(result.message);
        return;
      }
      setLines(result.lines);
      setHint(result.hint);
    });
    return () => {
      cancelled = true;
    };
  }, [dateFrom, dateTo, unitId, reloadKey]);

  async function openLine(line: JournalLine) {
    setSelected(line);
    setCardError("");
    setConfirming(false);
    setDone("");
    setAttachments([]);
    setAttachmentMessage("");
    setPreview(null);
    const target = targetOf(line);
    const [result, attachmentResult] = await Promise.all([
      window.lto.journalOperation(target),
      window.lto.listJournalAttachments(target),
    ]);
    if (!result.ok) {
      setOperation(null);
      setCardError(result.message);
      return;
    }
    setOperation(result.operation);
    if (!result.operation) {
      setCardError("Проводка не найдена.");
      return;
    }
    if (!attachmentResult.ok) {
      setCardError(attachmentResult.message);
      return;
    }
    setAttachments(attachmentResult.files);
  }

  async function addFiles() {
    if (!selected || attachmentBusy) {
      return;
    }
    setAttachmentBusy(true);
    setAttachmentMessage("");
    setCardError("");
    try {
      const result = await window.lto.addJournalAttachments(targetOf(selected));
      if (!result.ok) {
        setCardError(result.message);
        return;
      }
      if (result.cancelled) {
        return;
      }
      setAttachments(result.files);
      const messages = [];
      if (result.added > 0) {
        messages.push(`Добавлено сканов: ${result.added}.`);
      }
      if (result.skipped > 0) {
        messages.push(`Повторы пропущены: ${result.skipped}.`);
      }
      setAttachmentMessage(messages.join(" ") || "Новых сканов нет.");
    } catch {
      setCardError("Не удалось добавить сканы. Повторите попытку.");
    } finally {
      setAttachmentBusy(false);
    }
  }

  async function openAttachment(file: JournalAttachment) {
    if (previewLoadingId != null) {
      return;
    }
    setPreviewLoadingId(file.id);
    setCardError("");
    try {
      const result = await window.lto.journalAttachmentContent(file.id);
      if (!result.ok) {
        setCardError(result.message);
        return;
      }
      const binary = atob(result.file.dataBase64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: result.file.mimeType }));
      setPreview({ name: result.file.name, mimeType: result.file.mimeType, url });
    } catch {
      setCardError("Не удалось открыть скан. Повторите попытку.");
    } finally {
      setPreviewLoadingId(null);
    }
  }

  async function reverse() {
    if (!selected || !operation || reversing) {
      return;
    }
    setReversing(true);
    setCardError("");
    try {
      const result = await window.lto.reversePosting(targetOf(selected));
      if (!result.ok) {
        setCardError(result.message);
        return;
      }
      setDone(`Операция отменена: ${operation.units} ед. (${operation.positions} поз.).`);
      setConfirming(false);
      setOperation(null);
      setSelected(null);
      setReloadKey((value) => value + 1);
    } catch {
      setCardError("Не удалось отменить операцию. Повторите попытку.");
      setConfirming(false);
    } finally {
      setReversing(false);
    }
  }

  const visible = (lines ?? []).filter((line) => journalLineVisible(line, search));
  const unitKey = unitId == null ? "all" : String(unitId);

  return (
    <section className="page">
      {hint ? <p className="text-sm">{hint}</p> : null}
      <div className="grid grid-cols-3 gap-3">
        <Field label="Дата с">
          <DatePicker value={dateFrom} onChange={setDateFrom} />
        </Field>
        <Field label="по">
          <DatePicker value={dateTo} onChange={setDateTo} />
        </Field>
        <Field label="Подразделение">
          <Choice
            value={unitKey}
            onChange={(value) => setUnitId(value === "all" ? null : Number(value))}
            options={[
              { value: "all", label: "Все" },
              ...units.map((unit) => ({ value: String(unit.id), label: unit.name })),
            ]}
          />
        </Field>
      </div>
      <InputGroup>
        <InputGroupInput
          aria-label="Поиск"
          placeholder="Документ, наряд, дата, число единиц или наименование имущества"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <InputGroupAddon>
          <Search aria-hidden="true" />
        </InputGroupAddon>
      </InputGroup>
      <Notice tone="ok" text={done} />
      <Notice tone="bad" text={error} />
      {lines == null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Чтение журнала
        </p>
      ) : null}
      {lines != null ? (
        <div className="table-wrap">
          <DataTable
            columns={journalColumns}
            data={visible}
            getRowId={(line) => line.key}
            rowActionLabel="Открыть"
            getRowLabel={(line) => `${line.opText}, ${line.docName.trim() || "без номера"}`}
            isRowSelected={(line) => selected?.key === line.key}
            showRowAction={false}
            onRowClick={(line) => {
              setSelected(line);
              void openLine(line);
            }}
            emptyText={error ? "" : "В периоде нет строк."}
          />
        </div>
      ) : null}
      <Dialog
        open={operation != null || cardError !== ""}
        onOpenChange={(open) => {
          if (!open) {
            setOperation(null);
            setCardError("");
            setConfirming(false);
            setPreview(null);
            setAttachments([]);
            setAttachmentMessage("");
          }
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Проводка</DialogTitle>
          </DialogHeader>
          <Notice tone="bad" text={cardError} />
          {operation ? (
            <div className="max-h-80 overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Название</TableHead>
                    <TableHead>Размер</TableHead>
                    <TableHead>Н/Н (полный)</TableHead>
                    <TableHead>Кол-во / S/N</TableHead>
                    <TableHead>Год выпуска</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {operation.rows.map((row, index) => (
                    <TableRow key={`${row.fullCode}-${index}`}>
                      <TableCell>{row.itemName}</TableCell>
                      <TableCell>{sizeText(row.sizeName)}</TableCell>
                      <TableCell>{row.fullCode}</TableCell>
                      <TableCell>{amountText(row)}</TableCell>
                      <TableCell>{yearText(row)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
          {operation ? (
            <div className="flex flex-col gap-3 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-medium">Сканы документов{attachments.length > 0 ? ` (${attachments.length})` : ""}</h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">PDF или JPG, до 15 МБ, не больше 20 файлов.</p>
                </div>
                {canWrite ? (
                  <Button type="button" variant="outline" size="sm" disabled={attachmentBusy} aria-busy={attachmentBusy} onClick={() => void addFiles()}>
                    {attachmentBusy ? <Spinner /> : <Upload aria-hidden="true" />}
                    {attachmentBusy ? "Добавляю..." : "Добавить сканы"}
                  </Button>
                ) : null}
              </div>
              <Notice tone="ok" text={attachmentMessage} />
              {attachments.length === 0 ? (
                canWrite ? (
                  <button
                    type="button"
                    className="flex items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-5 text-sm text-muted-foreground hover:bg-muted/50"
                    disabled={attachmentBusy}
                    onClick={() => void addFiles()}
                  >
                    <Paperclip aria-hidden="true" className="size-4" />
                    Выбрать PDF или JPG
                  </button>
                ) : (
                  <p className="text-sm text-muted-foreground">К этой проводке сканы не прикреплены.</p>
                )
              ) : (
                <AttachmentGroup aria-label="Сканы документов">
                  {attachments.map((file) => (
                    <Attachment key={file.id} size="sm" className="w-64">
                      <AttachmentMedia>
                        {file.mimeType === "application/pdf" ? <FileText aria-hidden="true" /> : <FileImage aria-hidden="true" />}
                      </AttachmentMedia>
                      <AttachmentContent>
                        <AttachmentTitle title={file.name}>{file.name}</AttachmentTitle>
                        <AttachmentDescription>
                          {file.mimeType === "application/pdf" ? "PDF" : "JPG"} · {attachmentSize(file.sizeBytes)}
                        </AttachmentDescription>
                      </AttachmentContent>
                      <AttachmentActions>
                        <AttachmentAction
                          type="button"
                          aria-label={`Открыть ${file.name}`}
                          disabled={previewLoadingId != null}
                          onClick={() => void openAttachment(file)}
                        >
                          {previewLoadingId === file.id ? <Spinner /> : <Eye aria-hidden="true" />}
                        </AttachmentAction>
                      </AttachmentActions>
                      <AttachmentTrigger aria-label={`Открыть ${file.name}`} onClick={() => void openAttachment(file)} />
                    </Attachment>
                  ))}
                </AttachmentGroup>
              )}
            </div>
          ) : null}
          <DialogFooter>
            {canWrite && operation && !confirming ? (
              <Button variant="outline" onClick={() => setConfirming(true)}>
                Отменить операцию
              </Button>
            ) : null}
            <Button
              onClick={() => {
                setOperation(null);
                setCardError("");
                setConfirming(false);
                setPreview(null);
              }}
            >
              Закрыть
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={preview != null} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="flex h-[85vh] flex-col sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle className="truncate pr-8">{preview?.name}</DialogTitle>
          </DialogHeader>
          {preview?.mimeType === "application/pdf" ? (
            <iframe src={preview.url} title={preview.name} className="min-h-0 w-full flex-1 rounded-md border bg-background" />
          ) : preview ? (
            <img src={preview.url} alt={preview.name} className="min-h-0 w-full flex-1 rounded-md border bg-background object-contain" />
          ) : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        title="Отмена операции"
        description={operation ? reverseOperationText(operation) : ""}
        confirmLabel="Отменить операцию"
        pendingLabel="Отменяю..."
        cancelLabel="Оставить операцию"
        destructive
        pending={reversing}
        error={cardError}
        onConfirm={() => void reverse()}
        onCancel={() => {
          setConfirming(false);
          setCardError("");
        }}
      />
    </section>
  );
}
