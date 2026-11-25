import { useEffect, useMemo, useState } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { JournalLine } from "../../shared/journal";
import { journalLineVisible } from "../../shared/journal";
import type { JournalOperation, ReverseTargetInput, UnitOption } from "../../shared/ipc";
import { DataTable, sortableHeader } from "./components/data-table";
import { type DataTableFeatures } from "./components/data-table-features";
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

function isoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function initialRange(): { dateFrom: string; dateTo: string } {
  const today = new Date();
  const from = new Date(today);
  from.setMonth(from.getMonth() - 1);
  return { dateFrom: isoDate(from), dateTo: isoDate(today) };
}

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

function targetOf(line: JournalLine): ReverseTargetInput {
  return line.postingId
    ? { postingId: line.postingId, journalId: null }
    : { postingId: null, journalId: line.legacyId };
}

function confirmText(operation: JournalOperation): string {
  const label = operation.opType === "IN" ? "ПРИХОД" : "ВЫДАЧА";
  const doc = operation.docName.trim() || "—";
  const order = operation.workOrderNo.trim() ? `, наряд «${operation.workOrderNo.trim()}»` : "";
  return `Отменить операцию ${label} (документ «${doc}»${order}, ${operation.units} ед., ${operation.positions} поз.)?\n\nВсе позиции будут возвращены на склад (или списаны, если это был приход). Действие необратимо.`;
}

export function JournalPage({ canWrite }: { canWrite: boolean }) {
  const range = useMemo(initialRange, []);
  const [dateFrom, setDateFrom] = useState(range.dateFrom);
  const [dateTo, setDateTo] = useState(range.dateTo);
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
    const result = await window.lto.journalOperation(targetOf(line));
    if (!result.ok) {
      setOperation(null);
      setCardError(result.message);
      return;
    }
    setOperation(result.operation);
    if (!result.operation) {
      setCardError("Проводка не найдена.");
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
      <div className="toolbar">
        <Field label="Дата с">
          <Input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
        </Field>
        <Field label="по">
          <Input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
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
      <Field label="Поиск">
        <Input
          placeholder="Документ, наряд, дата, число единиц или наименование имущества"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </Field>
      <Notice tone="ok" text={done} />
      <Notice tone="bad" text={error} />
      <div className="toolbar">
        <Button variant="outline" disabled={selected == null} onClick={() => selected && void openLine(selected)}>
          Открыть документ
        </Button>
        <Button
          variant="outline"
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
          Экспорт журнала в Excel
        </Button>
        <Button
          variant="outline"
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
          Экспорт журнала в PDF
        </Button>
      </div>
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
              }}
            >
              Закрыть
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        title="Отмена операции"
        description={operation ? confirmText(operation) : ""}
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
