import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PersonListRow, SerialHit, UnitOption, VariantHit, WorkOrderRow } from "../../shared/ipc";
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
};

function sizeText(sizeName: string): string {
  if (!sizeName.trim() || sizeName.trim().toUpperCase() === "UNI") {
    return "Без размера";
  }
  return sizeName;
}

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

export function ConductPage({ canWrite }: { canWrite: boolean }) {
  const [mode, setMode] = useState<"in" | "out">("in");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<VariantHit[]>([]);
  const [selected, setSelected] = useState<VariantHit | null>(null);
  const [qty, setQty] = useState("1");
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
  const [posting, setPosting] = useState(false);
  const [serials, setSerials] = useState<SerialHit[]>([]);
  const [picked, setPicked] = useState<string[]>([]);

  async function reloadOrders() {
    const result = await window.lto.listWorkOrders("");
    if (result.ok) {
      setOrders(result.rows);
    }
  }

  useEffect(() => {
    void window.lto.listUnits().then((result) => {
      if (result.ok) {
        setUnits(result.units);
      }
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
  }

  useEffect(() => {
    void search(query, mode);
  }, [mode]);

  function addQty(hit: VariantHit) {
    const amount = Number(qty);
    if (!Number.isInteger(amount) || amount <= 0) {
      setError("Количество должно быть больше 0.");
      return;
    }
    if (mode === "out") {
      const inBasket = basket.filter((line) => line.variantId === hit.variantId && !line.sn).reduce((sum, line) => sum + line.qty, 0);
      const available = Math.max(0, hit.stockCat1 + hit.stockCat2 - inBasket);
      if (amount > available) {
        setError(`На складе доступно ${available} шт. Нельзя добавить ${amount}.`);
        return;
      }
    }
    setBasket((rows) => [
      ...rows,
      {
        variantId: hit.variantId,
        itemName: hit.itemName,
        sizeName: hit.sizeName,
        itemType: "qty",
        qty: amount,
        sn: "",
        category: mode === "in" ? Number(category) : null,
        manufactureYear: null,
      },
    ]);
    setQty("1");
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
      })),
    ]);
    setSnText("");
    setYearText("");
    setError("");
  }

  function addSelected() {
    if (!selected) {
      return;
    }
    if (selected.itemType === "qty") {
      addQty(selected);
      return;
    }
    if (mode === "out") {
      void window.lto.variantSerials(selected.variantId).then((result) => {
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
    addSerials(selected, parts, year.year);
  }

  async function loadOrder() {
    if (mode === "in") {
      setError("Загрузка из наряда доступна только в режиме «Выдача».");
      return;
    }
    if (workOrderId == null) {
      setError("Выберите наряд из списка.");
      return;
    }
    const order = orders.find((item) => item.id === workOrderId);
    const result = await window.lto.remainingItems(workOrderId);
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
      })),
    ]);
    setMessage(`Реализация наряда: ${order?.percent ?? 0}%`);
    setError("");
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
    <section className="page">
      <Notice tone="bad" text={error} />
      <Notice tone="ok" text={message} />
      <Tabs
        value={mode}
        onValueChange={(value) => {
          setMode(value === "out" ? "out" : "in");
          setSelected(null);
        }}
      >
        <TabsList>
          <TabsTrigger value="in" disabled={posting}>ПРИХОД</TabsTrigger>
          <TabsTrigger value="out" disabled={posting}>ВЫДАЧА</TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="toolbar">
        <Field label="Поиск">
          <Input
            placeholder="Название или Н/Н. Пустое поле показывает недавние позиции"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              void search(event.target.value, mode);
            }}
          />
        </Field>
        <Field label="Наряд">
          <Choice
            disabled={posting}
            value={workOrderId == null ? "none" : String(workOrderId)}
            onChange={(value) => setWorkOrderId(value === "none" ? null : Number(value))}
            options={[{ value: "none", label: "— без наряда —" }, ...orders.map((order) => ({ value: String(order.id), label: order.orderNo }))]}
          />
        </Field>
        <Button disabled={posting} onClick={() => void loadOrder()}>Загрузить</Button>
      </div>
      <div className="table-wrap">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Код</TableHead>
              <TableHead>Название</TableHead>
              <TableHead>Размер</TableHead>
              <TableHead>Новое</TableHead>
              <TableHead>Б/у</TableHead>
              <TableHead className="sticky right-0 z-20 border-l bg-background">
                <span className="sr-only">Выбрать</span>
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
                <TableCell>{hit.fullCode}</TableCell>
                <TableCell>{hit.itemName}</TableCell>
                <TableCell>{sizeText(hit.sizeName)}</TableCell>
                <TableCell>{hit.stockCat1}</TableCell>
                <TableCell>{hit.stockCat2}</TableCell>
                <TableCell className={`sticky right-0 z-10 border-l text-right ${selected?.variantId === hit.variantId ? "bg-muted" : "bg-background"}`}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Выбрать: ${hit.itemName}, ${sizeText(hit.sizeName)}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelected(hit);
                    }}
                  >
                    Выбрать
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-sm">{selected ? `${selected.itemName}, ${sizeText(selected.sizeName)}` : "Выберите товар из результатов поиска"}</p>
      {canWrite ? (
        <div className="toolbar">
          {selected?.itemType !== "serial" ? (
            <Field label="Количество">
              <Input value={qty} onChange={(event) => setQty(event.target.value)} />
            </Field>
          ) : null}
          {mode === "in" ? (
            <Field label="Категория">
              <Choice
                value={category === "2" ? "2" : "1"}
                onChange={(value) => setCategory(value === "2" ? "2" : "1")}
                options={[
                  { value: "1", label: "Новое" },
                  { value: "2", label: "Б/у" },
                ]}
              />
            </Field>
          ) : null}
          {selected?.itemType === "serial" && mode === "in" ? (
            <>
              <Field label="S/N">
                <Input
                  value={snText}
                  placeholder="S/N или несколько через запятую"
                  onChange={(event) => setSnText(event.target.value)}
                />
              </Field>
              <Field label="Год">
                <Input value={yearText} placeholder="ГГГГ" onChange={(event) => setYearText(event.target.value)} />
              </Field>
            </>
          ) : null}
          <Button disabled={posting || selected == null} onClick={addSelected}>
            Добавить в корзину
          </Button>
        </div>
      ) : null}
      <p className="text-sm">
        {basket.length === 0
          ? "Корзина пуста. Выберите позицию в поиске и добавьте её."
          : `В корзине ${basket.length} поз., ${basket.reduce((sum, line) => sum + (line.itemType === "serial" ? 1 : line.qty), 0)} ед.`}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Название</TableHead>
            <TableHead>Размер</TableHead>
            <TableHead>Количество / S/N</TableHead>
            <TableHead>Категория</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {basket.map((line, index) => (
            <TableRow key={`${line.variantId}-${line.sn}-${index}`}>
              <TableCell>{line.itemName}</TableCell>
              <TableCell>{sizeText(line.sizeName)}</TableCell>
              <TableCell>{line.sn || String(line.qty)}</TableCell>
              <TableCell>{mode === "out" || line.category == null ? "со склада" : line.category === 2 ? "б/у" : "новое"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="toolbar">
        <Field label="Документ">
          <Input disabled={posting} value={docName} onChange={(event) => setDocName(event.target.value)} />
        </Field>
        <Field label="Дата документа">
          <Input disabled={posting} type="date" value={docDate} onChange={(event) => setDocDate(event.target.value)} />
        </Field>
        {mode === "out" ? (
          <Field label="Личный состав">
            <Choice
              disabled={posting}
              value={personId == null ? "none" : String(personId)}
              onChange={(value) => setPersonId(value === "none" ? null : Number(value))}
              options={[{ value: "none", label: "без личного состава" }, ...personOptions]}
            />
          </Field>
        ) : null}
        <Field label="Подразделение">
          <Choice
            disabled={posting}
            value={unitId == null ? "none" : String(unitId)}
            onChange={(value) => setUnitId(value === "none" ? null : Number(value))}
            options={[{ value: "none", label: "Выберите" }, ...units.map((unit) => ({ value: String(unit.id), label: unit.name }))]}
          />
        </Field>
        {canWrite ? (
          <Button disabled={posting} aria-busy={posting} onClick={() => void post()}>
            {posting ? <Spinner /> : null}
            {posting ? "Провожу..." : "Провести"}
          </Button>
        ) : null}
        {canWrite ? (
          <Button variant="outline" disabled={posting} onClick={() => setClearing(true)}>
            Очистить корзину
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={clearing}
        title="Очистить корзину"
        description={
          basket.length === 0
            ? "В корзине нет позиций."
            : `В корзине ${basket.length} поз. Будут удалены все позиции корзины. Проведения не будет.`
        }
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
                        current.includes(row.factorySn) ? current.filter((sn) => sn !== row.factorySn) : [...current, row.factorySn],
                      )
                    }
                  />
                  <Label htmlFor={id}>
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
