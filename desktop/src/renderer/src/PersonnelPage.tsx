import { useEffect, useState } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CardRow, HoldingRow, PersonInput, PersonListRow, UnitOption, VariantHit } from "../../shared/ipc";
import { DataTable, sortableHeader } from "./components/data-table";
import { type DataTableFeatures } from "./components/data-table-features";
import { Choice, ConfirmDialog, Field, Notice } from "./fields";

const EMPTY: PersonInput = {
  rank: "",
  lastName: "",
  firstName: "",
  patronymic: "",
  subdivision: "",
  supplyNorm: "44",
  orderEnroll: "",
  orderExclude: "",
  certificate: "",
  height: null,
  neck: null,
  chest: null,
  headwear: "",
  footwear: "",
  clothingSize: "",
};

function fio(person: { lastName: string; firstName: string; patronymic: string }): string {
  return [person.lastName, person.firstName, person.patronymic].filter(Boolean).join(" ");
}

function sizeText(sizeName: string): string {
  if (!sizeName.trim() || sizeName.trim().toUpperCase() === "UNI") {
    return "Без размера";
  }
  return sizeName;
}

function measureText(value: number | null): string {
  return value == null ? "" : String(value);
}

function statusText(status: string): string {
  return status === "excluded" ? "Исключён" : "В списке";
}

const personColumn = createColumnHelper<DataTableFeatures, PersonListRow>();
const personColumns = personColumn.columns([
  personColumn.accessor((row) => fio(row), {
    id: "fio",
    header: sortableHeader("ФИО"),
    sortFn: "text",
  }),
  personColumn.accessor("rank", { header: sortableHeader("Звание"), sortFn: "text" }),
  personColumn.accessor("subdivision", { header: sortableHeader("Подразделение"), sortFn: "text" }),
  personColumn.accessor("supplyNorm", { header: sortableHeader("Норма"), sortFn: "alphanumeric" }),
  personColumn.accessor("clothingSize", { header: sortableHeader("Размер одежды"), sortFn: "alphanumeric" }),
  personColumn.accessor("footwear", { header: sortableHeader("Обувь"), sortFn: "alphanumeric" }),
  personColumn.accessor("headwear", { header: sortableHeader("Гол. убор"), sortFn: "alphanumeric" }),
  personColumn.accessor((row) => statusText(row.status), {
    id: "status",
    header: sortableHeader("Статус"),
    sortFn: "text",
    cell: ({ row }) => <Badge variant="secondary">{statusText(row.original.status)}</Badge>,
  }),
]);

function personField(
  form: { id: number | null; person: PersonInput; extraUnit: string } | null,
  key: keyof PersonInput,
  setForm: (value: { id: number | null; person: PersonInput; extraUnit: string } | null) => void,
) {
  return (
    <Input
      value={String(form?.person[key] ?? "")}
      onChange={(event) =>
        setForm(form ? { ...form, person: { ...form.person, [key]: event.target.value } } : form)
      }
    />
  );
}

export function PersonnelPage({ canWrite }: { canWrite: boolean }) {
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<PersonListRow[]>([]);
  const [selected, setSelected] = useState<PersonListRow | null>(null);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [form, setForm] = useState<{ id: number | null; person: PersonInput; extraUnit: string } | null>(null);
  const [excludeOrder, setExcludeOrder] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmReturn, setConfirmReturn] = useState(false);
  const [archiveError, setArchiveError] = useState("");
  const [issueOpen, setIssueOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const [pickRows, setPickRows] = useState<PersonListRow[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [hits, setHits] = useState<VariantHit[]>([]);
  const [holdings, setHoldings] = useState<HoldingRow[]>([]);
  const [history, setHistory] = useState<CardRow[]>([]);
  const [basket, setBasket] = useState<Array<{ variantId: number; itemName: string; sizeName: string; qty: number; sn: string }>>([]);
  const [qty, setQty] = useState("1");
  const [docName, setDocName] = useState("");
  const [docDate, setDocDate] = useState(new Date().toISOString().slice(0, 10));
  const [serials, setSerials] = useState<string[]>([]);
  const [pickedSn, setPickedSn] = useState("");
  const [serialHit, setSerialHit] = useState<VariantHit | null>(null);
  const [movePending, setMovePending] = useState<"issue" | "return" | null>(null);
  const [importing, setImporting] = useState(false);
  const [archiving, setArchiving] = useState(false);

  async function reload(text = search) {
    const result = await window.lto.listPersonnel(text, true);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setRows(result.rows);
    setSelected((current) => result.rows.find((row) => row.id === current?.id) ?? null);
  }

  useEffect(() => {
    void reload("");
    void window.lto.listUnits().then((result) => {
      if (result.ok) {
        setUnits(result.units.filter((unit) => unit.name !== "Вещевой склад"));
      }
    });
  }, []);

  async function savePerson() {
    if (!form) {
      return;
    }
    const result = form.id == null ? await window.lto.addPerson(form.person) : await window.lto.updatePerson(form.id, form.person);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setForm(null);
    setError("");
    await reload();
  }

  function openIssue() {
    if (!selected) {
      setError("Выберите человека.");
      return;
    }
    setBasket([]);
    setHits([]);
    setDocName("");
    setIssueOpen(true);
  }

  async function openReturn() {
    if (!selected) {
      setError("Выберите человека.");
      return;
    }
    const result = await window.lto.personHoldings(selected.id);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setHoldings(result.rows);
    setBasket([]);
    setDocName("");
    setReturnOpen(true);
  }

  async function openCard() {
    if (!selected) {
      setError("Выберите человека.");
      return;
    }
    const [held, card] = await Promise.all([window.lto.personHoldings(selected.id), window.lto.personCard(selected.id)]);
    if (!held.ok) {
      setError(held.message);
      return;
    }
    if (!card.ok) {
      setError(card.message);
      return;
    }
    setHoldings(held.rows);
    setHistory(card.rows);
    setCardOpen(true);
  }

  async function addIssueLine(hit: VariantHit) {
    if (hit.itemType === "serial") {
      const serial = await window.lto.variantSerials(hit.variantId);
      if (!serial.ok) {
        setError(serial.message);
        return;
      }
      if (serial.rows.length === 0) {
        setError("Нет доступного заводского номера.");
        return;
      }
      setSerialHit(hit);
      setSerials(serial.rows.map((row) => row.factorySn));
      setPickedSn(serial.rows[0]?.factorySn ?? "");
      return;
    }
    const amount = Number(qty);
    if (!Number.isInteger(amount) || amount <= 0) {
      setError("Количество должно быть больше 0.");
      return;
    }
    const already = basket.filter((line) => line.variantId === hit.variantId && !line.sn).reduce((sum, line) => sum + line.qty, 0);
    const stock = hit.stockCat1 + hit.stockCat2;
    if (already + amount > stock) {
      setError(`На складе ${stock}, в выдаче уже ${already}. Нельзя добавить ${amount}.`);
      return;
    }
    setBasket((current) => [...current, { variantId: hit.variantId, itemName: hit.itemName, sizeName: hit.sizeName, qty: amount, sn: "" }]);
    setError("");
  }

  function addReturnLine(row: HoldingRow) {
    if (row.itemType === "serial") {
      if (basket.some((line) => line.sn === (row.factorySn ?? ""))) {
        setError(`S/N «${row.factorySn ?? ""}» уже в выдаче.`);
        return;
      }
      setBasket((lines) => [
        ...lines,
        { variantId: row.variantId, itemName: row.itemName, sizeName: row.sizeName, qty: 1, sn: row.factorySn ?? "" },
      ]);
      return;
    }
    const amount = Number(qty);
    if (!Number.isInteger(amount) || amount <= 0) {
      setError("Количество должно быть больше 0.");
      return;
    }
    setBasket((lines) => [
      ...lines,
      { variantId: row.variantId, itemName: row.itemName, sizeName: row.sizeName, qty: amount, sn: "" },
    ]);
    setError("");
  }

  async function exportCards(scope: "all" | "ids", ids: number[], defaultName: string) {
    const result = await window.lto.exportPersonCardsPdf({ scope, ids, defaultName });
    if (!result.ok) {
      setDone("");
      setError(result.message);
      return;
    }
    if (!result.cancelled) {
      setError("");
      setDone(result.message);
    }
  }

  async function importPeople() {
    if (importing) {
      return;
    }
    setImporting(true);
    setError("");
    setDone("");
    try {
      const result = await window.lto.importPersonnelExcel();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (result.cancelled) {
        return;
      }
      setDone(result.message);
      await reload();
    } catch {
      setError("Не удалось загрузить личный состав. Повторите попытку.");
    } finally {
      setImporting(false);
    }
  }

  async function archiveSelected() {
    if (!selected || archiving) {
      return;
    }
    setArchiving(true);
    setArchiveError("");
    try {
      const result = await window.lto.archivePerson(selected.id);
      if (!result.ok) {
        setArchiveError(result.message);
        return;
      }
      setArchiveError("");
      setConfirmArchive(false);
      setSelected(null);
      await reload();
    } catch {
      setArchiveError("Не удалось убрать человека в архив. Повторите попытку.");
    } finally {
      setArchiving(false);
    }
  }

  async function submitIssue() {
    if (!selected || movePending) {
      return;
    }
    setMovePending("issue");
    setError("");
    try {
      const result = await window.lto.issueFromPerson({
        personId: selected.id,
        docName,
        docDate,
        lines: basket.map((line) => ({ variantId: line.variantId, qty: line.sn ? 1 : line.qty, sn: line.sn || null })),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setIssueOpen(false);
      setError("");
      await reload();
    } catch {
      setError("Не удалось провести выдачу. Повторите попытку.");
    } finally {
      setMovePending(null);
    }
  }

  async function submitReturn() {
    if (!selected || movePending) {
      return;
    }
    setMovePending("return");
    setError("");
    try {
      const result = await window.lto.returnFromPerson({
        personId: selected.id,
        docName,
        docDate,
        lines: basket.map((line) => ({ variantId: line.variantId, qty: line.sn ? 1 : line.qty, sn: line.sn || null })),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setReturnOpen(false);
      setError("");
      await reload();
    } catch {
      setError("Не удалось принять сдачу. Повторите попытку.");
    } finally {
      setMovePending(null);
    }
  }

  const unitNames = form
    ? [...units.map((unit) => unit.name), ...(form.extraUnit && !units.some((unit) => unit.name === form.extraUnit) ? [form.extraUnit] : [])]
    : [];

  return (
    <section className="page">
      <Notice tone="ok" text={done} />
      <Notice tone="bad" text={error} />
      <div className="toolbar">
        <Field label="Поиск">
          <Input
            placeholder="По фамилии, званию, подразделению…"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              void reload(event.target.value);
            }}
          />
        </Field>
        {canWrite ? <Button onClick={() => setForm({ id: null, person: { ...EMPTY }, extraUnit: "" })}>Добавить</Button> : null}
        {canWrite ? (
          <Button
            variant="outline"
            disabled={selected == null}
            onClick={() => {
              if (!selected) {
                setError("Выберите человека.");
                return;
              }
              void window.lto.getPerson(selected.id).then((result) => {
                if (!result.ok || !result.person) {
                  setError(result.ok ? "Выберите человека." : result.message);
                  return;
                }
                const { id: _id, status: _status, ...person } = result.person;
                setForm({ id: selected.id, person, extraUnit: person.subdivision });
              });
            }}
          >
            Редактировать
          </Button>
        ) : null}
        {canWrite ? (
          <Button
            variant="outline"
            disabled={selected == null}
            onClick={() => {
              if (!selected) {
                setError("Выберите человека.");
                return;
              }
              if (selected.status === "active") {
                setExcludeOrder("");
              } else {
                setConfirmReturn(true);
              }
            }}
          >
            {selected?.status === "excluded" ? "Вернуть в список" : "Исключить"}
          </Button>
        ) : null}
        {canWrite ? (
          <Button variant="outline" disabled={selected == null} onClick={() => (selected ? setConfirmArchive(true) : setError("Выберите человека."))}>
            В архив
          </Button>
        ) : null}
        {canWrite ? (
          <Button variant="outline" disabled={importing} aria-busy={importing} onClick={() => void importPeople()}>
            {importing ? <Spinner /> : null}
            {importing ? "Загружаю..." : "Загрузить из Excel"}
          </Button>
        ) : null}
        {canWrite ? (
          <Button disabled={selected == null} onClick={openIssue}>
            Выдать
          </Button>
        ) : null}
        {canWrite ? (
          <Button variant="outline" disabled={selected == null} onClick={() => void openReturn()}>
            Принять сдачу
          </Button>
        ) : null}
        <Button variant="outline" disabled={selected == null} onClick={() => void openCard()}>
          Карточка
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">Экспорт карточек в PDF</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem
              onClick={() => {
                if (!selected) {
                  setDone("");
                  setError("Выберите человека в списке.");
                  return;
                }
                void exportCards("ids", [selected.id], `Карточка_${selected.lastName}.pdf`);
              }}
            >
              Текущая карточка
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                void window.lto.listPersonnel("", true).then((result) => {
                  if (!result.ok) {
                    setDone("");
                    setError(result.message);
                    return;
                  }
                  setPickRows(result.rows);
                  setPicked([]);
                  setPickOpen(true);
                });
              }}
            >
              Выбранные карточки…
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void exportCards("all", [], "Карточки_учёта_все.pdf")}>Все карточки</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="table-wrap">
        <DataTable
          columns={personColumns}
          data={rows}
          getRowId={(row) => String(row.id)}
          getRowLabel={fio}
          isRowSelected={(row) => selected?.id === row.id}
          onRowClick={setSelected}
          emptyText=""
        />
      </div>
      <Dialog open={form != null} onOpenChange={(open) => !open && setForm(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{form?.id == null ? "Добавить в личный состав" : "Редактировать"}</DialogTitle>
          </DialogHeader>
          <div className="dialog-form">
            <Field label="Воинское звание">{personField(form, "rank", setForm)}</Field>
            <Field label="Фамилия">{personField(form, "lastName", setForm)}</Field>
            <Field label="Имя">{personField(form, "firstName", setForm)}</Field>
            <Field label="Отчество">{personField(form, "patronymic", setForm)}</Field>
            <Field label="Подразделение">
              <Choice
                value={form?.person.subdivision || "none"}
                onChange={(value) => setForm((prev) => (prev ? { ...prev, person: { ...prev.person, subdivision: value === "none" ? "" : value } } : prev))}
                options={[{ value: "none", label: "Выберите" }, ...unitNames.map((name) => ({ value: name, label: name }))]}
              />
            </Field>
            <Field label="Норма снабжения">
              <Choice
                value={form?.person.supplyNorm === "45" ? "45" : "44"}
                onChange={(value) => setForm((prev) => (prev ? { ...prev, person: { ...prev.person, supplyNorm: value === "45" ? "45" : "44" } } : prev))}
                options={[
                  { value: "44", label: "44 (лётный состав)" },
                  { value: "45", label: "45 (ИТС)" },
                ]}
              />
            </Field>
            <Field label="Приказ о зачислении">{personField(form, "orderEnroll", setForm)}</Field>
            <Field label="Приказ об исключении">{personField(form, "orderExclude", setForm)}</Field>
            <Field label="Справка">{personField(form, "certificate", setForm)}</Field>
            <Field label="Рост">
              <Input
                value={measureText(form?.person.height ?? null)}
                onChange={(event) =>
                  setForm((prev) =>
                    prev ? { ...prev, person: { ...prev.person, height: event.target.value === "" ? null : Number(event.target.value.replace(",", ".")) } } : prev,
                  )
                }
              />
            </Field>
            <Field label="Окружность шеи">
              <Input
                value={measureText(form?.person.neck ?? null)}
                onChange={(event) =>
                  setForm((prev) =>
                    prev ? { ...prev, person: { ...prev.person, neck: event.target.value === "" ? null : Number(event.target.value.replace(",", ".")) } } : prev,
                  )
                }
              />
            </Field>
            <Field label="Окружность груди">
              <Input
                value={measureText(form?.person.chest ?? null)}
                onChange={(event) =>
                  setForm((prev) =>
                    prev ? { ...prev, person: { ...prev.person, chest: event.target.value === "" ? null : Number(event.target.value.replace(",", ".")) } } : prev,
                  )
                }
              />
            </Field>
            <Field label="Головной убор">{personField(form, "headwear", setForm)}</Field>
            <Field label="Обувь">{personField(form, "footwear", setForm)}</Field>
            <Field label="Размер одежды">{personField(form, "clothingSize", setForm)}</Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>
              Отмена
            </Button>
            <Button onClick={() => void savePerson()}>Сохранить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={excludeOrder != null} onOpenChange={(open) => !open && setExcludeOrder(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Исключение</DialogTitle>
          </DialogHeader>
          <Field label="Приказ об исключении (номер и дата)">
            <Input value={excludeOrder ?? ""} onChange={(event) => setExcludeOrder(event.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExcludeOrder(null)}>
              Оставить
            </Button>
            <Button
              onClick={() => {
                if (!selected || excludeOrder == null) {
                  return;
                }
                void window.lto.setPersonStatus(selected.id, "excluded", excludeOrder).then(async (result) => {
                  setExcludeOrder(null);
                  if (!result.ok) {
                    setError(result.message);
                    return;
                  }
                  setError("");
                  await reload();
                });
              }}
            >
              Исключить
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmReturn}
        title="Возврат в список"
        description={selected ? `Вернуть «${fio(selected)}» в список личного состава?` : "Выберите человека."}
        confirmLabel="Вернуть в список"
        cancelLabel="Оставить"
        onConfirm={() => {
          if (!selected) {
            return;
          }
          void window.lto.setPersonStatus(selected.id, "active", "").then(async (result) => {
            if (!result.ok) {
              setError(result.message);
              return;
            }
            setConfirmReturn(false);
            await reload();
          });
        }}
        onCancel={() => setConfirmReturn(false)}
      />
      <ConfirmDialog
        open={confirmArchive}
        title="Архив личного состава"
        description={
          selected
            ? `Убрать «${fio(selected)}» из списка? Карточка выдачи сохранится. Если на руках есть имущество, архив не выполнится.`
            : "Выберите человека."
        }
        confirmLabel="Убрать в архив"
        pendingLabel="Убираю..."
        cancelLabel="Оставить"
        destructive
        pending={archiving}
        error={archiveError}
        onConfirm={() => void archiveSelected()}
        onCancel={() => {
          setConfirmArchive(false);
          setArchiveError("");
        }}
      />
      <Dialog
        open={issueOpen || returnOpen}
        onOpenChange={(open) => {
          if (!open && !movePending) {
            setIssueOpen(false);
            setReturnOpen(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{issueOpen ? "Выдать" : "Принять сдачу"}</DialogTitle>
          </DialogHeader>
          <Notice tone="bad" text={error} />
          {issueOpen ? (
            <Field label="Поиск">
              <Input
                placeholder="Название или Н/Н"
                onChange={(event) => {
                  void window.lto.searchVariants(event.target.value, true).then((result) => {
                    if (result.ok) {
                      setHits(result.rows);
                    }
                  });
                }}
              />
            </Field>
          ) : null}
          <Field label="Количество">
            <Input disabled={movePending !== null} value={qty} onChange={(event) => setQty(event.target.value)} />
          </Field>
          <div className="flex max-h-40 flex-col gap-1 overflow-auto">
            {(issueOpen ? hits : holdings).map((row) => (
              <Button
                key={`${row.variantId}-${"factorySn" in row ? row.factorySn : ""}-${row.itemName}`}
                variant="outline"
                className="justify-start"
                disabled={movePending !== null}
                onClick={() => (issueOpen ? void addIssueLine(row as VariantHit) : addReturnLine(row as HoldingRow))}
              >
                {`${row.itemName}, ${sizeText(row.sizeName)}${"balance" in row ? `, числится ${row.balance}` : ""}`}
              </Button>
            ))}
          </div>
          {basket.map((line, index) => (
            <p key={`${line.variantId}-${line.sn}-${index}`} className="text-sm">
              {`${line.itemName}: ${line.sn || line.qty}`}
            </p>
          ))}
          <Field label="Документ">
            <Input disabled={movePending !== null} value={docName} onChange={(event) => setDocName(event.target.value)} />
          </Field>
          <Field label="Дата документа">
            <Input disabled={movePending !== null} type="date" value={docDate} onChange={(event) => setDocDate(event.target.value)} />
          </Field>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={movePending !== null}
              onClick={() => {
                setIssueOpen(false);
                setReturnOpen(false);
              }}
            >
              Отмена
            </Button>
            <Button disabled={movePending !== null} aria-busy={movePending !== null} onClick={() => void (issueOpen ? submitIssue() : submitReturn())}>
              {movePending ? <Spinner /> : null}
              {movePending === "issue" ? "Выдаю..." : movePending === "return" ? "Принимаю сдачу..." : issueOpen ? "Выдать" : "Принять сдачу"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={serials.length > 0} onOpenChange={(open) => !open && setSerials([])}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Заводской номер</DialogTitle>
          </DialogHeader>
          {pickedSn ? (
            <Choice
              value={pickedSn}
              onChange={setPickedSn}
              options={serials.map((sn) => ({ value: sn, label: sn }))}
            />
          ) : null}
          <DialogFooter>
            <Button
              onClick={() => {
                if (!pickedSn || !serialHit) {
                  setError("Нет доступного заводского номера.");
                  setSerials([]);
                  return;
                }
                if (basket.some((line) => line.sn === pickedSn && line.variantId === serialHit.variantId)) {
                  setError(`S/N «${pickedSn}» уже в выдаче.`);
                  setSerials([]);
                  return;
                }
                setBasket((current) => [
                  ...current,
                  { variantId: serialHit.variantId, itemName: serialHit.itemName, sizeName: serialHit.sizeName, qty: 1, sn: pickedSn },
                ]);
                setSerials([]);
                setSerialHit(null);
              }}
            >
              Добавить в выдачу
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={pickOpen} onOpenChange={setPickOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Выберите карточки для экспорта</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {pickRows.map((person) => {
              const label = `${person.rank} ${fio(person)}`.trim() + (person.status === "excluded" ? "  (исключён)" : "");
              const id = `card-${person.id}`;
              return (
                <div key={person.id} className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={picked.includes(person.id)}
                    onCheckedChange={(checked) =>
                      setPicked((current) => (checked === true ? [...current, person.id] : current.filter((item) => item !== person.id)))
                    }
                  />
                  <Label htmlFor={id}>{label}</Label>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPicked(pickRows.map((person) => person.id))}>
              Выбрать все
            </Button>
            <Button variant="outline" onClick={() => setPicked([])}>
              Снять выбор
            </Button>
            <Button variant="outline" onClick={() => setPickOpen(false)}>
              Отмена
            </Button>
            <Button
              onClick={() => {
                if (picked.length === 0) {
                  setDone("");
                  setError("Выберите хотя бы одну карточку.");
                  return;
                }
                setPickOpen(false);
                void exportCards("ids", picked, "Карточки_учёта.pdf");
              }}
            >
              Экспорт
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={cardOpen} onOpenChange={setCardOpen}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Карточка учёта</DialogTitle>
          </DialogHeader>
          <div className="max-h-48 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Код</TableHead>
                  <TableHead>Название</TableHead>
                  <TableHead>Размер</TableHead>
                  <TableHead>S/N</TableHead>
                  <TableHead>Кол-во</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {holdings.map((row) => (
                  <TableRow key={`${row.variantId}-${row.factorySn}`}>
                    <TableCell>{row.fullCode}</TableCell>
                    <TableCell>{row.itemName}</TableCell>
                    <TableCell>{sizeText(row.sizeName)}</TableCell>
                    <TableCell>{row.factorySn || "—"}</TableCell>
                    <TableCell>{row.balance}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="max-h-48 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Дата</TableHead>
                  <TableHead>Операция</TableHead>
                  <TableHead>Количество</TableHead>
                  <TableHead>Номер</TableHead>
                  <TableHead>Документ</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((row, index) => (
                  <TableRow key={`${row.issueDate}-${index}`}>
                    <TableCell>{row.issueDate.slice(0, 10)}</TableCell>
                    <TableCell>{row.opType === "ISSUE" ? "Выдача" : "Сдача"}</TableCell>
                    <TableCell>{row.qty}</TableCell>
                    <TableCell>{row.factorySn || "—"}</TableCell>
                    <TableCell>{row.docName}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <DialogFooter>
            <Button onClick={() => setCardOpen(false)}>Закрыть</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
