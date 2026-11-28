import { useEffect, useState } from "react";
import { ArrowLeft, History, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ItemHistoryRow } from "../../shared/ipc";
import { Choice, Field, Notice } from "./fields";

export type HistoryTarget = {
  itemId: number;
  itemName: string;
  baseCode: string;
};

function operationText(row: ItemHistoryRow): string {
  if (row.moveKind === "person") {
    return row.personOpType === "RETURN" ? "Сдача" : "Выдача человеку";
  }
  return row.opType === "IN" ? "Приход" : "Выдача со склада";
}

function categoryText(row: ItemHistoryRow): string {
  if (row.qtyCat1 == null && row.qtyCat2 == null) {
    return "—";
  }
  const parts: string[] = [];
  if (row.qtyCat1) {
    parts.push(`1-я: ${row.qtyCat1}`);
  }
  if (row.qtyCat2) {
    parts.push(`2-я: ${row.qtyCat2}`);
  }
  return parts.length ? parts.join(", ") : "—";
}

function dateText(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : day;
}

/**
 * История перемещений по позиции.
 *
 * Данные приходят из журнала проводок: видно, когда имущество пришло на
 * склад, когда ушло со склада, когда выдано человеку и когда сдано.
 */
export function ItemHistoryPage({
  target,
  onBack,
}: {
  target: HistoryTarget;
  onBack: () => void;
}) {
  const [rows, setRows] = useState<ItemHistoryRow[] | null>(null);
  const [variants, setVariants] = useState<Array<{ variantId: number; fullCode: string; sizeName: string }>>([]);
  const [variantKey, setVariantKey] = useState("all");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [hint, setHint] = useState("");
  const [truncated, setTruncated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setError("");
    const variantId = variantKey === "all" ? null : Number(variantKey);
    void window.lto.itemHistory({ itemId: target.itemId, variantId }).then((result) => {
      if (cancelled) {
        return;
      }
      if (!result.ok) {
        setError(result.message);
        setRows([]);
        return;
      }
      setRows(result.rows);
      setVariants(result.variants);
      setHint(result.hint);
      setTruncated(result.truncated);
    });
    return () => {
      cancelled = true;
    };
  }, [target.itemId, variantKey]);

  const visible = (rows ?? []).filter((row) => {
    const text = search.trim().toLocaleLowerCase("ru");
    if (!text) {
      return true;
    }
    return [
      row.docName,
      row.fullCode,
      row.sizeName,
      row.factorySn ?? "",
      row.unitName,
      row.workOrderNo,
      row.personName,
      operationText(row),
    ]
      .join(" ")
      .toLocaleLowerCase("ru")
      .includes(text);
  });

  const variantOptions = [
    { value: "all", label: "Все размеры" },
    ...variants.map((variant) => ({
      value: String(variant.variantId),
      label: `${variant.sizeName || "Без размера"} (${variant.fullCode})`,
    })),
  ];

  return (
    <section className="page">
      <div className="toolbar">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          К остаткам
        </Button>
      </div>
      <Notice tone="bad" text={error} />
      <div>
        <h2 className="text-base font-semibold">{target.itemName}</h2>
        <p className="text-sm text-muted-foreground">
          Н/Н {target.baseCode || "—"} · история перемещений
        </p>
      </div>
      <div className="toolbar">
        <div className="history-size">
          <Field label="Размер">
            <Choice value={variantKey} onChange={setVariantKey} options={variantOptions} />
          </Field>
        </div>
        <div className="conduct-search">
          <InputGroup>
            <InputGroupAddon align="inline-start">
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Поиск по истории"
              placeholder="Документ, S/N, подразделение, человек"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </InputGroup>
        </div>
      </div>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {truncated ? (
        <Notice tone="warning" text="Показаны не все строки. Сузьте период или отфильтруйте по размеру." />
      ) : null}
      <div className="table-wrap">
        {rows == null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <History aria-hidden="true" /> Чтение истории
          </p>
        ) : visible.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            {rows.length === 0
              ? "По этой позиции движений ещё не было."
              : "В истории нет строк по этому запросу."}
          </p>
        ) : (
          <Table className="history-table">
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                  Дата
                </TableHead>
                <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                  Операция
                </TableHead>
                <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                  Документ
                </TableHead>
                <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                  Размер
                </TableHead>
                <TableHead scope="col" className="sticky top-0 z-20 bg-background text-right">
                  Кол-во
                </TableHead>
                <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                  S/N
                </TableHead>
                <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                  Категории
                </TableHead>
                <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                  Подразделение
                </TableHead>
                <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                  Человек
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((row) => (
                <TableRow key={`${row.journalId}-${row.variantId}-${row.factorySn ?? ""}`}>
                  <TableCell className="tabular-nums">{dateText(row.docDate)}</TableCell>
                  <TableCell>{operationText(row)}</TableCell>
                  <TableCell className="max-w-44 truncate" title={row.docName || undefined}>{row.docName || "—"}</TableCell>
                  <TableCell>{row.sizeName || "Без размера"}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.quantity}</TableCell>
                  <TableCell className="font-mono text-xs">{row.factorySn ?? "—"}</TableCell>
                  <TableCell>{categoryText(row)}</TableCell>
                  <TableCell className="max-w-40 truncate" title={row.unitName || undefined}>
                    <span className="block truncate">{row.unitName || "—"}</span>
                    {row.workOrderNo ? (
                      <span className="block truncate text-xs text-muted-foreground" title={row.workOrderNo}>
                        Наряд {row.workOrderNo}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="max-w-40 truncate" title={row.personName || undefined}>
                    {row.personName || "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </section>
  );
}
