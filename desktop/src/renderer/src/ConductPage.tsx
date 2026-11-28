import { useEffect, useState, type ReactNode } from "react";
import { ClipboardList, Minus, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { FieldGroup } from "@/components/ui/field";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PersonListRow, SerialHit, UnitOption, VariantHit, WorkOrderRow } from "../../shared/ipc";
import { basketClearingText, sizeText } from "./confirm-text";
import { Choice, ConfirmDialog, Field, Notice } from "./fields";

type BasketLine = {
  variantId: number;
  itemName: string;
  sizeName: string;
  itemType: string;
  qty: number;
  sn: string;
  category: number | null;
  manufactureYear: number | null;
  stockTotal: number | null;
};

function yearValue(text: string): { year: number | null; error: string } {
  const cleaned = text.trim();
  if (!cleaned) {
    return { year: null, error: "" };
  }
  if (!/^\d{4}$/.test(cleaned)) {
    return { year: null, error: "Год выпуска: введите 4 цифры (например, 2024) или оставьте поле пустым." };
  }
  const year = Number(cleaned);
  if (year < 1900 || year > 2100) {
    return { year: null, error: "Год выпуска: допустимы значения от 1900 до 2100." };
  }
  return { year, error: "" };
}

function BasketQuantity({
  line,
  index,
  max,
  disabled,
  onCommit,
}: {
  line: BasketLine;
  index: number;
  max: number;
  disabled: boolean;
  onCommit: (index: number, quantity: number) => boolean;
}) {
  const [draft, setDraft] = useState(String(line.qty));

  useEffect(() => {
    setDraft(String(line.qty));
  }, [line.qty]);

  function commit() {
    if (draft.trim() === String(line.qty)) {
      setDraft(String(line.qty));
      return;
    }
    if (!onCommit(index, Number(draft))) {
      setDraft(String(line.qty));
    }
  }

  return (
    <ButtonGroup className="ml-auto" aria-label={`Количество: ${line.itemName}, ${sizeText(line.sizeName)}`}>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        disabled={disabled || line.qty <= 1}
        aria-label={`Уменьшить количество: ${line.itemName}`}
        onClick={() => onCommit(index, line.qty - 1)}
      >
        <Minus />
      </Button>
      <Input
        type="number"
        min={1}
        step={1}
        max={Number.isFinite(max) ? max : undefined}
        disabled={disabled}
        aria-label={`Количество в корзине: ${line.itemName}, ${sizeText(line.sizeName)}`}
        className="h-8 w-16 px-1 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            setDraft(String(line.qty));
          }
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        disabled={disabled || line.qty >= max}
        aria-label={`Увеличить количество: ${line.itemName}`}
        onClick={() => onCommit(index, line.qty + 1)}
      >
        <Plus />
      </Button>
    </ButtonGroup>
  );
}

export function ConductPage({
  canWrite,
  mode,
  posting,
  setPosting,
  onHeaderActions,
  onRequisitesOpenChange,
}: {
  canWrite: boolean;
  mode: "in" | "out";
  posting: boolean;
  setPosting: (value: boolean) => void;
  onHeaderActions: (actions: ReactNode) => void;
  onRequisitesOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<VariantHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<VariantHit | null>(null);
  const [requisitesOpen, setRequisitesOpen] = useState(true);
  const [category, setCategory] = useState("1");
  const [snText, setSnText] = useState("");
  const [yearText, setYearText] = useState("");
  const [basket, setBasket] = useState<BasketLine[]>([]);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [unitId, setUnitId] = useState<number | null>(null);
  const [orders, setOrders] = useState<WorkOrderRow[]>([]);
  const [workOrderId, setWorkOrderId] = useState<number | null>(null);
  const [people, setPeople] = useState<PersonListRow[]>([]);
  const [personId, setPersonId] = useState<number | null>(null);
  const [docName, setDocName] = useState("");
  const [docDate, setDocDate] = useState(new Date().toISOString().slice(0, 10));
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [clearing, setClearing] = useState(false);
  const [serials, setSerials] = useState<SerialHit[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [loadingRefs, setLoadingRefs] = useState(true);
  const [refError, setRefError] = useState("");

  useEffect(() => {
    onRequisitesOpenChange(requisitesOpen);
    onHeaderActions(
      <div className="ml-auto">
        <Button
          type="button"
          variant={requisitesOpen ? "secondary" : "outline"}
          size="sm"
          aria-expanded={requisitesOpen}
          aria-controls="conduct-requisites"
          onClick={() => setRequisitesOpen((open) => !open)}
        >
          <ClipboardList data-icon="inline-start" aria-hidden="true" />
          Реквизиты
        </Button>
      </div>,
    );
    return () => onHeaderActions(null);
  }, [onHeaderActions, onRequisitesOpenChange, requisitesOpen]);

  const basketUnits = basket.reduce((sum, line) => sum + (line.itemType === "serial" ? 1 : line.qty), 0);

  async function reloadOrders() {
    const result = await window.lto.listWorkOrders("");
    if (result.ok) {
      setOrders(result.rows);
    }
  }

  useEffect(() => {
    setLoadingRefs(true);
    void window.lto.listUnits().then((result) => {
      if (result.ok) {
        setUnits(result.units);
        setRefError("");
      } else {
        setRefError(result.message);
      }
      setLoadingRefs(false);
    });
    void reloadOrders();
    void window.lto.listPersonnel("", false).then((result) => {
      if (result.ok) {
        setPeople(result.rows);
      }
    });
  }, []);

  async function search(text: string, nextMode = mode) {
    setError("");
    setSearching(true);
    try {
      const result =
        !text.trim() && nextMode === "in"
          ? await window.lto.recentVariants()
          : await window.lto.searchVariants(text, nextMode === "out");
      if (!result.ok) {
        setError(result.message);
        setHits([]);
        return;
      }
      setHits(result.rows);
    } finally {
      setSearching(false);
    }
  }

  useEffect(() => {
    setSelected(null);
    void search(query, mode);
  }, [mode]);

  function availableFor(hit: VariantHit): number {
    if (mode !== "out") {
      return Number.POSITIVE_INFINITY;
    }
    const inBasket = basket
      .filter((line) => line.variantId === hit.variantId && !line.sn)
      .reduce((sum, line) => sum + line.qty, 0);
    return Math.max(0, hit.stockCat1 + hit.stockCat2 - inBasket);
  }

  function addQty(hit: VariantHit, amount: number) {
    if (!Number.isInteger(amount) || amount < 1) {
      setError("Количество должно быть целым числом больше 0.");
      return;
    }
    const available = availableFor(hit);
    if (amount > available) {
      setError(`На складе доступно ${available} шт. Нельзя добавить ${amount}.`);
      return;
    }
    const nextCategory = mode === "in" ? Number(category) : null;
    setBasket((rows) => {
      const existing = rows.findIndex(
        (line) =>
          line.variantId === hit.variantId &&
          line.itemType === "qty" &&
          line.category === nextCategory &&
          line.manufactureYear == null,
      );
      if (existing >= 0) {
        return rows.map((line, index) => (index === existing ? { ...line, qty: line.qty + amount } : line));
      }
      return [
        ...rows,
        {
          variantId: hit.variantId,
          itemName: hit.itemName,
          sizeName: hit.sizeName,
          itemType: "qty",
          qty: amount,
          sn: "",
          category: nextCategory,
          manufactureYear: null,
          stockTotal: hit.stockCat1 + hit.stockCat2,
        },
      ];
    });
    setError("");
  }

  function addSerials(hit: VariantHit, numbers: string[], year: number | null) {
    const seen = new Set(basket.map((line) => line.sn).filter(Boolean));
    for (const sn of numbers) {
      if (seen.has(sn)) {
        setError(`S/N «${sn}» уже добавлен в эту операцию.`);
        return;
      }
      seen.add(sn);
    }
    setBasket((rows) => [
      ...rows,
      ...numbers.map((sn) => ({
        variantId: hit.variantId,
        itemName: hit.itemName,
        sizeName: hit.sizeName,
        itemType: "serial",
        qty: 1,
        sn,
        category: mode === "in" ? Number(category) : null,
        manufactureYear: year,
        stockTotal: hit.stockCat1 + hit.stockCat2,
      })),
    ]);
    setSnText("");
    setYearText("");
    setError("");
  }

  function addVariant(hit: VariantHit) {
    if (hit.itemType === "qty") {
      addQty(hit, 1);
      return;
    }
    if (mode === "out") {
      void window.lto.variantSerials(hit.variantId).then((result) => {
        if (!result.ok) {
          setError(result.message);
          return;
        }
        setSerials(result.rows);
        setPicked([]);
      });
      return;
    }
    const parts = snText
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      setError("Введите заводской номер (S/N) или несколько номеров через запятую.");
      return;
    }
    const unique = new Set<string>();
    for (const sn of parts) {
      if (unique.has(sn)) {
        setError(`S/N «${sn}» указан в строке несколько раз.`);
        return;
      }
      unique.add(sn);
    }
    const year = yearValue(yearText);
    if (year.error) {
      setError(year.error);
      return;
    }
    addSerials(hit, parts, year.year);
  }

  async function loadOrder(orderId: number | null) {
    if (mode === "in") {
      return;
    }
    if (orderId == null) {
      return;
    }
    const order = orders.find((item) => item.id === orderId);
    const result = await window.lto.remainingItems(orderId);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (result.rows.length === 0) {
      setError(`Наряд реализован на ${order?.percent ?? 0}%.\nНевыданных позиций нет.`);
      return;
    }
    const qtyRows = result.rows.filter((row) => row.itemType === "qty");
    setBasket((rows) => [
      ...rows,
      ...qtyRows.map((row) => ({
        variantId: row.variantId,
        itemName: row.itemName,
        sizeName: row.sizeName,
        itemType: "qty",
        qty: row.qty,
        sn: "",
        category: null,
        manufactureYear: null,
        stockTotal: null,
      })),
    ]);
    setMessage(`Реализация наряда: ${order?.percent ?? 0}%`);
    setError("");
  }

  function maxQuantityFor(index: number): number {
    const line = basket[index];
    if (mode === "in" || line.stockTotal == null) {
      return Number.POSITIVE_INFINITY;
    }
    const inOtherRows = basket
      .filter((other, otherIndex) => otherIndex !== index && other.variantId === line.variantId && !other.sn)
      .reduce((sum, other) => sum + other.qty, 0);
    return Math.max(0, line.stockTotal - inOtherRows);
  }

  function changeBasketQuantity(index: number, quantity: number): boolean {
    if (!Number.isInteger(quantity) || quantity < 1) {
      setError("Количество должно быть целым числом больше 0.");
      return false;
    }
    const max = maxQuantityFor(index);
    if (quantity > max) {
      setError(`Для этой позиции можно указать не больше ${max} шт.`);
      return false;
    }
    setBasket((rows) => rows.map((line, rowIndex) => (rowIndex === index ? { ...line, qty: quantity } : line)));
    setError("");
    return true;
  }

  async function post() {
    if (posting) {
      return;
    }
    setPosting(true);
    setMessage("");
    setError("");
    try {
      const lines = basket.map((line) => ({
        variantId: line.variantId,
        qty: line.itemType === "qty" ? line.qty : 1,
        sn: line.sn || null,
        category: line.category,
        manufactureYear: line.manufactureYear,
      }));
      const result =
        mode === "out" && personId != null
          ? await window.lto.issueToPerson({
              personId,
              docName,
              docDate,
              unitId,
              workOrderId,
              lines,
            })
          : await window.lto.postBasket({
              opType: mode === "in" ? "IN" : "OUT",
              docName,
              docDate,
              unitId,
              workOrderId,
              lines,
            });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setError("");
      setMessage(result.message ?? "");
      setBasket([]);
      void search(query, mode);
      void reloadOrders();
    } catch {
      setError("Не удалось провести операцию. Повторите попытку.");
    } finally {
      setPosting(false);
    }
  }

  const personOptions = people.map((person) => {
    const name = [person.lastName, person.firstName, person.patronymic].filter(Boolean).join(" ");
    const withRank = person.rank ? `${person.rank} ${name}` : name;
    const label = person.subdivision ? `${withRank} (${person.subdivision})` : withRank;
    return { value: String(person.id), label };
  });
  return (
    <section className="page conduct">
      <div className="conduct-layout">
        <div className="conduct-main">
      <Notice tone="bad" text={error} />
      <Notice tone="ok" text={message} />

      <div className="conduct-work">
        <section className="conduct-zone conduct-results" aria-label="Позиция">
          <div className="conduct-search grid grid-cols-[minmax(0,1fr)_auto] gap-4">
            <div className="min-w-0 flex-1">
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <Search aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label="Поиск позиции"
                  placeholder="Название или Н/Н. Пустое поле показывает недавние позиции"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    void search(event.target.value, mode);
                  }}
                />
              </InputGroup>
            </div>
            {mode === "in" && canWrite ? (
              <div className="w-60 shrink-0">
                <Choice
                  aria-label="Категория имущества"
                  disabled={posting}
                  value={category === "2" ? "2" : "1"}
                  onChange={(value) => setCategory(value === "2" ? "2" : "1")}
                  options={[
                    { value: "1", label: "1-я категория (новое)" },
                    { value: "2", label: "2-я категория (б/у)" },
                  ]}
                />
              </div>
            ) : null}
          </div>
          <div className="conduct-table">
            {searching ? (
              <div className="flex flex-col gap-2 p-2">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
                <span className="sr-only">Поиск позиций</span>
              </div>
            ) : hits.length === 0 ? (
              <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                {query.trim()
                  ? "По этому запросу позиций нет. Измените запрос или очистите поле."
                  : "Позиции не найдены."}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                      Код
                    </TableHead>
                    <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                      Название
                    </TableHead>
                    <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                      Размер
                    </TableHead>
                    <TableHead scope="col" className="sticky top-0 z-20 bg-background text-right">
                      Новое
                    </TableHead>
                    <TableHead scope="col" className="sticky top-0 z-20 bg-background text-right">
                      Б/у
                    </TableHead>
                    <TableHead scope="col" className="sticky top-0 z-20 bg-background text-center">
                      <span className="sr-only">Добавить в корзину</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {hits.map((hit) => (
                    <TableRow
                      key={hit.variantId}
                      className={selected?.variantId === hit.variantId ? "bg-muted" : undefined}
                      onClick={() => setSelected(hit)}
                    >
                      <TableCell className="font-mono text-xs">{hit.fullCode}</TableCell>
                      <TableCell className="conduct-cell-name" title={hit.itemName}>
                        {hit.itemName}
                      </TableCell>
                      <TableCell>{sizeText(hit.sizeName)}</TableCell>
                      <TableCell className="text-right tabular-nums">{hit.stockCat1}</TableCell>
                      <TableCell className="text-right tabular-nums">{hit.stockCat2}</TableCell>
                      <TableCell
                        className={`text-center ${
                          selected?.variantId === hit.variantId ? "bg-muted" : ""
                        }`}
                      >
                        {canWrite ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={posting || (hit.itemType === "qty" && availableFor(hit) < 1)}
                            aria-label={`Добавить: ${hit.itemName}, ${sizeText(hit.sizeName)}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelected(hit);
                              addVariant(hit);
                            }}
                          >
                            <Plus data-icon="inline-start" aria-hidden="true" />
                            Добавить
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
          <p className="text-sm" data-conduct="selected">
            {selected
              ? `${selected.itemName}, ${sizeText(selected.sizeName)}`
              : "Выберите позицию из результатов поиска"}
          </p>
          {canWrite && selected?.itemType === "serial" && mode === "in" ? (
            <div className="conduct-controls">
              <Field label="S/N">
                <Input
                  value={snText}
                  placeholder="S/N или несколько через запятую"
                  onChange={(event) => setSnText(event.target.value)}
                />
              </Field>
              <Field label="Год">
                <Input
                  className="w-28"
                  value={yearText}
                  placeholder="ГГГГ"
                  onChange={(event) => setYearText(event.target.value)}
                />
              </Field>
            </div>
          ) : null}
        </section>

        <section className="conduct-zone conduct-basket" aria-label="Корзина">
          <p className="text-sm" data-conduct="basket">
            {basket.length === 0
              ? "Корзина пуста. Нажмите «Добавить» в строке нужной позиции."
              : `В корзине ${basket.length} поз., ${basketUnits} ед.`}
          </p>
          {basket.length > 0 ? (
            <div className="conduct-table conduct-table-basket">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col" className="sticky top-0 z-20 bg-background">
                      Название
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
                      Категория
                    </TableHead>
                    <TableHead scope="col" className="sticky top-0 z-20 bg-background text-center">
                      <span className="sr-only">Действия строки</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {basket.map((line, index) => (
                    <TableRow key={`${line.variantId}-${line.sn}-${index}`}>
                      <TableCell className="conduct-cell-name" title={line.itemName}>
                        {line.itemName}
                      </TableCell>
                      <TableCell>{sizeText(line.sizeName)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {line.itemType === "qty" ? (
                          <BasketQuantity
                            line={line}
                            index={index}
                            max={maxQuantityFor(index)}
                            disabled={posting}
                            onCommit={changeBasketQuantity}
                          />
                        ) : (
                          "1"
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{line.sn ? line.sn : "—"}</TableCell>
                      <TableCell>
                        {mode === "out" || line.category == null
                          ? "со склада"
                          : line.category === 2
                            ? "2-я категория"
                            : "1-я категория"}
                      </TableCell>
                      <TableCell className="text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Убрать из корзины: ${line.itemName}, ${line.sn || sizeText(line.sizeName)}`}
                          onClick={() => setBasket((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}
                        >
                          Убрать
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </section>
      </div>

        </div>
        <aside
          id="conduct-requisites"
          className={requisitesOpen ? "conduct-requisites conduct-requisites-open" : "conduct-requisites"}
          aria-label="Реквизиты документа"
          aria-hidden={!requisitesOpen}
          inert={!requisitesOpen}
        >
            <div className="border-b pb-4">
              <h2 className="text-base font-semibold">Реквизиты документа</h2>
              <p className="mt-1 text-sm text-muted-foreground">Укажите данные, которые попадут в проводку.</p>
            </div>
            <ScrollArea className="min-h-0 flex-1 py-4 pr-1">
              <FieldGroup className="gap-4">
                <Field
                  label="Документ"
                  description="Номер первичного документа, по которому операцию можно найти в журнале."
                >
                  <Input
                    disabled={posting}
                    value={docName}
                    placeholder="Номер учётного документа"
                    onChange={(event) => setDocName(event.target.value)}
                  />
                </Field>
                <Field
                  label="Дата документа"
                  description="Используется в журнале и при расчёте срока носки."
                >
                  <DatePicker disabled={posting} value={docDate} onChange={setDocDate} />
                </Field>
                <Field
                  label="Подразделение"
                  description="Выбранное подразделение будет записано в проводку."
                >
                  <Choice
                    disabled={posting}
                    value={unitId == null ? "none" : String(unitId)}
                    onChange={(value) => setUnitId(value === "none" ? null : Number(value))}
                    options={[
                      { value: "none", label: "Выберите" },
                      ...units.map((unit) => ({ value: String(unit.id), label: unit.name })),
                    ]}
                  />
                </Field>
                <Field
                  label="Наряд"
                  description="При выдаче добавляет в корзину количественные позиции, которые осталось выдать."
                >
                  <Choice
                    disabled={posting}
                    value={workOrderId == null ? "none" : String(workOrderId)}
                    onChange={(value) => {
                      const nextId = value === "none" ? null : Number(value);
                      setWorkOrderId(nextId);
                      void loadOrder(nextId);
                    }}
                    options={[
                      { value: "none", label: "Без наряда" },
                      ...orders.map((order) => ({ value: String(order.id), label: order.orderNo })),
                    ]}
                  />
                </Field>
                {mode === "out" ? (
                  <Field
                    label="ФИО получателя"
                    description="Если получатель не выбран, оформится обычная выдача со склада."
                  >
                    <Choice
                      disabled={posting}
                      value={personId == null ? "none" : String(personId)}
                      onChange={(value) => setPersonId(value === "none" ? null : Number(value))}
                      options={[{ value: "none", label: "Без получателя" }, ...personOptions]}
                    />
                  </Field>
                ) : null}
              </FieldGroup>
              <div className="mt-4">
                {loadingRefs ? (
                  <p className="text-xs text-muted-foreground">Загрузка справочников...</p>
                ) : null}
                {!loadingRefs && units.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Справочник подразделений пуст. Заведите подразделение в разделе «Подразделения».
                  </p>
                ) : null}
                {!loadingRefs && refError ? (
                  <Notice tone="bad" text={refError} />
                ) : null}
              </div>
            </ScrollArea>
            {canWrite ? (
              <div className="flex shrink-0 flex-col gap-2 border-t pt-4">
                <Button variant="outline" disabled={posting} onClick={() => setClearing(true)}>
                  Очистить корзину
                </Button>
                <Button disabled={posting} aria-busy={posting} onClick={() => void post()}>
                  {posting ? <Spinner /> : null}
                  {posting ? "Провожу..." : "Провести"}
                </Button>
              </div>
            ) : null}
        </aside>
      </div>

      <ConfirmDialog
        open={clearing}
        title="Очистить корзину"
        description={basketClearingText(basket.length)}
        confirmLabel="Очистить корзину"
        cancelLabel="Не очищать"
        destructive
        onConfirm={() => {
          setBasket([]);
          setClearing(false);
        }}
        onCancel={() => setClearing(false)}
      />
      <Dialog open={serials.length > 0} onOpenChange={(open) => !open && setSerials([])}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Заводские номера</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {serials.map((row) => {
              const id = `sn-${row.factorySn}`;
              return (
                <div key={row.factorySn} className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={picked.includes(row.factorySn)}
                    onCheckedChange={() =>
                      setPicked((current) =>
                        current.includes(row.factorySn)
                          ? current.filter((sn) => sn !== row.factorySn)
                          : [...current, row.factorySn],
                      )
                    }
                  />
                  <Label htmlFor={id} className="font-mono text-xs">
                    {row.factorySn}
                    {row.manufactureYear == null ? "" : ` · ${row.manufactureYear} г.`}
                  </Label>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                if (selected && picked.length > 0) {
                  addSerials(selected, picked, null);
                }
                setSerials([]);
              }}
            >
              Готово
            </Button>
            <Button variant="outline" onClick={() => setSerials([])}>
              Закрыть
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
