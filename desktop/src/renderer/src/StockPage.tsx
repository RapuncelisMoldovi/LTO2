import { useEffect, useState, type ReactNode } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { FileSpreadsheet, FileText, Upload } from "lucide-react";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { StockTableRow, UnitOption } from "../../shared/ipc";
import { DataTable, sortableHeader } from "./components/data-table";
import { type DataTableFeatures } from "./components/data-table-features";
import { Choice, Field, Notice } from "./fields";

const stockColumn = createColumnHelper<DataTableFeatures, StockTableRow>();
const stockColumns = stockColumn.columns([
  stockColumn.accessor("baseCode", { header: sortableHeader("Н/Н (базовый)"), sortFn: "alphanumeric", meta: { width: 176 } }),
  stockColumn.accessor("itemName", { header: sortableHeader("Название"), sortFn: "text" }),
  stockColumn.accessor("stockCat1", { header: sortableHeader("Новое"), sortFn: "alphanumeric", meta: { width: 96 } }),
  stockColumn.accessor("stockCat2", { header: sortableHeader("Б/у"), sortFn: "alphanumeric", meta: { width: 96 } }),
  stockColumn.accessor("uom", { header: sortableHeader("Ед. изм."), sortFn: "text", meta: { width: 112 } }),
]);
const stockVariantGrid = "grid grid-cols-[2rem_11rem_minmax(0,1fr)_6rem_6rem_7rem_6rem] items-center";

function visibleStockVariants(row: StockTableRow) {
  return row.variants.filter(
    (variant) => variant.stockCat1 + variant.stockCat2 > 0 && variant.sizeName.trim().toLowerCase() !== "без размера",
  );
}

export function StockPage({
  canWrite,
  onOpenHistory,
  onHeaderActions,
}: {
  canWrite: boolean;
  onOpenHistory: (target: { itemId: number; itemName: string; baseCode: string }) => void;
  onHeaderActions: (actions: ReactNode) => void;
}) {
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<StockTableRow[] | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [importPath, setImportPath] = useState("");
  const [importDoc, setImportDoc] = useState("Импорт остатков");
  const [importUnit, setImportUnit] = useState("none");
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [importError, setImportError] = useState("");
  const [importPicking, setImportPicking] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    onHeaderActions(
      <div className="ml-auto flex items-center gap-2">
        {canWrite ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                disabled={importPicking}
                aria-busy={importPicking}
                aria-label={importPicking ? "Выбираю файл импорта" : "Импорт остатков"}
                onClick={() => void startImport()}
              >
                {importPicking ? <Spinner /> : <Upload aria-hidden="true" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{importPicking ? "Выбираю файл импорта" : "Импорт остатков"}</TooltipContent>
          </Tooltip>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              aria-label="Экспорт остатков в Excel"
              onClick={() => {
                void (async () => {
                  const result = await window.lto.exportStockExcel();
                  if (!result.ok) {
                    setDone("");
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
          <TooltipContent>Экспорт остатков в Excel</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              aria-label="Экспорт остатков в PDF"
              onClick={() => {
                void (async () => {
                  const result = await window.lto.exportStockPdf();
                  if (!result.ok) {
                    setDone("");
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
          <TooltipContent>Экспорт остатков в PDF</TooltipContent>
        </Tooltip>
      </div>,
    );
    return () => onHeaderActions(null);
  }, [canWrite, importPicking, onHeaderActions]);

  useEffect(() => {
    let cancelled = false;
    setError("");
    void window.lto.listStock(search).then((result) => {
      if (cancelled) {
        return;
      }
      if (!result.ok) {
        setRows([]);
        setError(result.message);
        return;
      }
      setRows(result.rows);
    });
    return () => {
      cancelled = true;
    };
  }, [search, reloadKey]);

  async function startImport() {
    if (importPicking) {
      return;
    }
    setImportPicking(true);
    setError("");
    setDone("");
    try {
      const picked = await window.lto.pickStockImport();
      if (!picked.ok) {
        setError(picked.message);
        return;
      }
      if (picked.cancelled) {
        return;
      }
      const listed = await window.lto.listUnits();
      if (!listed.ok) {
        setError(listed.message);
        return;
      }
      setUnits(listed.units);
      setImportUnit(listed.units[0] ? String(listed.units[0].id) : "none");
      setImportDoc("Импорт остатков");
      setImportError("");
      setImportPath(picked.path);
    } catch {
      setError("Не удалось выбрать файл импорта. Повторите попытку.");
    } finally {
      setImportPicking(false);
    }
  }

  async function runImport() {
    if (importing) {
      return;
    }
    if (!importDoc.trim() || importUnit === "none") {
      setImportError("Укажите документ и подразделение из справочника.");
      return;
    }
    setImporting(true);
    setImportError("");
    try {
      const result = await window.lto.importStockExcel({
        path: importPath,
        docName: importDoc.trim(),
        unitId: Number(importUnit),
      });
      if (!result.ok) {
        setImportError(result.message);
        return;
      }
      setImportPath("");
      setError("");
      setDone(result.message);
      setReloadKey((value) => value + 1);
    } catch {
      setImportError("Не удалось импортировать остатки. Повторите попытку.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <section className="page">
      <Field label="Поиск">
        <Input
          placeholder="По наименованию и номенклатурному номеру"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </Field>
      <Notice tone="ok" text={done} />
      <Notice tone="bad" text={error} />
      {rows == null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Чтение остатков
        </p>
      ) : null}
      {rows != null ? (
        <div className="table-wrap stock-table-frame border border-border rounded-md">
          <DataTable
            columns={stockColumns}
            data={rows}
            className="table-fixed [&_thead_th:last-child]:w-24"
            getRowId={(row) => String(row.itemId)}
            rowActionDivider={false}
            detailsLabel="Размеры"
            getRowCanExpand={(row) => visibleStockVariants(row.original).length > 0}
            renderRowDetails={(row) => (
              <div className="py-3">
                <section aria-label={`Размеры: ${row.itemName}`} className="text-muted-foreground">
                  <div className={`${stockVariantGrid} border-b py-2 text-xs`}>
                    <span aria-hidden="true" />
                    <span className="px-2">Н/Н (полный)</span>
                    <span className="px-2">Название и размер</span>
                    <span className="px-2">Новое</span>
                    <span className="px-2">Б/у</span>
                    <span className="px-2">Ед. изм.</span>
                    <span aria-hidden="true" />
                  </div>
                  {visibleStockVariants(row).map((variant) => (
                    <div key={variant.fullCode} className={`${stockVariantGrid} border-b py-1.5 last:border-0`}>
                      <span aria-hidden="true" />
                      <span className="truncate px-2 text-sm font-medium tabular-nums" title={variant.fullCode}>{variant.fullCode}</span>
                      <span className="truncate px-2 text-sm" title={`${row.itemName}, ${variant.sizeName}`}>
                        {row.itemName}<span className="ml-2">{variant.sizeName}</span>
                      </span>
                      <span className="px-2 text-sm tabular-nums">{variant.stockCat1}</span>
                      <span className="px-2 text-sm tabular-nums">{variant.stockCat2}</span>
                      <span className="px-2 text-sm">{row.uom}</span>
                      <span aria-hidden="true" />
                    </div>
                  ))}
                </section>
              </div>
            )}
            emptyText={error ? "" : "Нет остатков."}
            renderRowAction={(row) => (
              <Button
                type="button"
                variant="rowAction"
                size="sm"
                aria-label={`История перемещений: ${row.itemName}`}
                onClick={() =>
                  onOpenHistory({ itemId: row.itemId, itemName: row.itemName, baseCode: row.baseCode })
                }
              >
                История
              </Button>
            )}
          />
        </div>
      ) : null}
      <Dialog open={importPath !== ""} onOpenChange={(open) => !open && !importing && setImportPath("")}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Импорт остатков</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Файл: колонка A - полный н/н, D - заводской номер, E - год выпуска. Нет в номенклатуре - строка пропускается.
          </p>
          <Notice tone="bad" text={importError} />
          <div className="dialog-form">
            <Field label="Документ">
              <Input disabled={importing} value={importDoc} onChange={(event) => setImportDoc(event.target.value)} />
            </Field>
            <Field label="Подразделение">
              <Choice
                disabled={importing}
                value={importUnit}
                onChange={setImportUnit}
                options={[
                  { value: "none", label: "Выберите" },
                  ...units.map((unit) => ({ value: String(unit.id), label: unit.name })),
                ]}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={importing} onClick={() => setImportPath("")}>
              Отмена
            </Button>
            <Button disabled={importing} aria-busy={importing} onClick={() => void runImport()}>
              {importing ? <Spinner /> : null}
              {importing ? "Импортирую..." : "Импортировать"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
