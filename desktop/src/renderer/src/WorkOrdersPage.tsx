import { useEffect, useState } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { MoreHorizontal, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { UnitOption, VariantHit, WorkOrderItemRow, WorkOrderRow } from "../../shared/ipc";
import { DataTable, sortableHeader } from "./components/data-table";
import { type DataTableFeatures } from "./components/data-table-features";
import { workOrderItemRemovalText, workOrderRemovalText } from "./confirm-text";
import { Choice, ConfirmDialog, Field, Notice } from "./fields";

const orderColumn = createColumnHelper<DataTableFeatures, WorkOrderRow>();
const orderColumns = orderColumn.columns([
  orderColumn.accessor("orderNo", { header: sortableHeader("Наряд"), sortFn: "alphanumeric" }),
  orderColumn.accessor("unitName", {
    header: sortableHeader("Подразделение"),
    sortFn: "text",
    cell: ({ getValue }) => getValue() || "—",
  }),
  orderColumn.accessor("status", {
    header: sortableHeader("Статус"),
    sortFn: "text",
    cell: ({ row }) => <Badge variant="secondary">{`${row.original.status} - ${row.original.percent}%`}</Badge>,
  }),
]);

function sizeText(sizeName: string): string {
  if (!sizeName.trim() || sizeName.trim().toUpperCase() === "UNI") {
    return "Без размера";
  }
  return sizeName;
}

export function WorkOrdersPage({ canWrite }: { canWrite: boolean }) {
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<WorkOrderRow[]>([]);
  const [selected, setSelected] = useState<WorkOrderRow | null>(null);
  const [menuRowId, setMenuRowId] = useState<number | null>(null);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [error, setError] = useState("");
  const [form, setForm] = useState<{ id: number | null; orderNo: string; unitId: number | null; description: string } | null>(null);
  const [items, setItems] = useState<WorkOrderItemRow[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deletingOrder, setDeletingOrder] = useState(false);
  const [orderError, setOrderError] = useState("");
  const [deletingItemId, setDeletingItemId] = useState<number | null>(null);
  const [pendingItem, setPendingItem] = useState<WorkOrderItemRow | null>(null);
  const [itemError, setItemError] = useState("");
  const [hits, setHits] = useState<VariantHit[]>([]);
  const [itemQty, setItemQty] = useState("1");
  const [editQty, setEditQty] = useState<{ id: number; quantity: string } | null>(null);

  async function reload(text = search) {
    const result = await window.lto.listWorkOrders(text);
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
        setUnits(result.units);
      }
    });
  }, []);

  async function saveOrder() {
    if (!form) {
      return;
    }
    const result =
      form.id == null
        ? await window.lto.addWorkOrder(form.orderNo, form.unitId, form.description)
        : await window.lto.updateWorkOrder(form.id, form.orderNo, form.unitId, form.description);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setForm(null);
    setError("");
    await reload();
  }

  async function openItems(row: WorkOrderRow) {
    const result = await window.lto.workOrderItems(row.id);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setItems(result.rows);
    setHits([]);
  }

  async function addItem(hit: VariantHit) {
    if (!selected) {
      return;
    }
    const quantity = Number(itemQty);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      setError("Количество должно быть больше 0.");
      return;
    }
    const result = await window.lto.addWorkOrderItem(selected.id, hit.variantId, quantity);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError("");
    await openItems(selected);
    await reload();
  }

  async function removeOrder() {
    if (!selected || deletingOrder) {
      return;
    }
    setDeletingOrder(true);
    setOrderError("");
    try {
      const result = await window.lto.deleteWorkOrder(selected.id);
      if (!result.ok) {
        setOrderError(result.message);
        return;
      }
      setOrderError("");
      setConfirming(false);
      setSelected(null);
      await reload();
    } catch {
      setOrderError("Не удалось удалить наряд. Повторите попытку.");
    } finally {
      setDeletingOrder(false);
    }
  }

  function closeItemConfirm() {
    setPendingItem(null);
    setItemError("");
  }

  async function confirmRemoveItem() {
    const item = pendingItem;
    const order = selected;
    if (!item || !order) {
      return;
    }
    setDeletingItemId(item.id);
    setItemError("");
    try {
      const result = await window.lto.deleteWorkOrderItem(item.id);
      if (!result.ok) {
        setItemError(result.message);
        return;
      }
      setPendingItem(null);
      await openItems(order);
      await reload();
    } catch {
      setItemError("Не удалось удалить позицию наряда. Повторите попытку.");
    } finally {
      setDeletingItemId(null);
    }
  }

  function renderRowActions(row: WorkOrderRow) {
    return (
      <DropdownMenu modal={false} open={menuRowId === row.id} onOpenChange={(open) => setMenuRowId(open ? row.id : null)}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="rowAction"
            size="icon-sm"
            aria-label={`Действия: ${row.orderNo}`}
            onClick={(event) => {
              event.stopPropagation();
              setSelected(row);
            }}
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canWrite ? (
            <DropdownMenuItem
              onSelect={() => {
                setMenuRowId(null);
                setForm({ id: row.id, orderNo: row.orderNo, unitId: row.unitId, description: row.description });
              }}
            >
              Редактировать
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onSelect={() => {
              setMenuRowId(null);
              void openItems(row);
            }}
          >
            Состав наряда
          </DropdownMenuItem>
          {canWrite ? (
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                setMenuRowId(null);
                setConfirming(true);
              }}
            >
              Удалить
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <section className="page">
      <Notice tone="bad" text={error} />
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <InputGroup>
          <InputGroupAddon align="inline-start">
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Поиск"
            placeholder="Номер наряда, подразделение, статус, описание"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              void reload(event.target.value);
            }}
          />
        </InputGroup>
        {canWrite ? (
          <Button onClick={() => setForm({ id: null, orderNo: "", unitId: null, description: "" })}>Добавить наряд</Button>
        ) : null}
      </div>
      <div className="table-wrap">
        <DataTable
          columns={orderColumns}
          data={rows}
          getRowId={(row) => String(row.id)}
          getRowLabel={(row) => row.orderNo}
          rowActionLabel="Действия"
          renderRowAction={renderRowActions}
          isRowSelected={(row) => selected?.id === row.id}
          onRowClick={setSelected}
          emptyText=""
        />
      </div>
      <Dialog open={form != null} onOpenChange={(open) => !open && setForm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{form?.id == null ? "Новый наряд" : "Редактировать наряд"}</DialogTitle>
          </DialogHeader>
          <div className="dialog-form">
            <Field label="Номер наряда">
              <Input
                value={form?.orderNo ?? ""}
                placeholder="Например: НР-2026-001"
                onChange={(event) => setForm((prev) => (prev ? { ...prev, orderNo: event.target.value } : prev))}
              />
            </Field>
            <Field label="Подразделение">
              <Choice
                value={form?.unitId == null ? "none" : String(form.unitId)}
                onChange={(value) => setForm((prev) => (prev ? { ...prev, unitId: value === "none" ? null : Number(value) } : prev))}
                options={[
                  { value: "none", label: "— не выбрано —" },
                  ...units.map((unit) => ({ value: String(unit.id), label: unit.name })),
                ]}
              />
            </Field>
            <Field label="Описание">
              <Input
                value={form?.description ?? ""}
                placeholder="Что нужно выдать со склада"
                onChange={(event) => setForm((prev) => (prev ? { ...prev, description: event.target.value } : prev))}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>
              Отмена
            </Button>
            <Button onClick={() => void saveOrder()}>Сохранить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        title={`Удаление наряда «${selected?.orderNo ?? ""}»`}
        description={selected ? workOrderRemovalText(selected.orderNo) : ""}
        confirmLabel="Удалить наряд"
        pendingLabel="Удаляю..."
        cancelLabel="Оставить наряд"
        destructive
        pending={deletingOrder}
        error={orderError}
        onConfirm={() => void removeOrder()}
        onCancel={() => {
          setConfirming(false);
          setOrderError("");
        }}
      />
      <ConfirmDialog
        open={pendingItem != null}
        title={pendingItem ? `Удаление позиции «${pendingItem.itemName}»` : "Удаление позиции"}
        description={pendingItem ? workOrderItemRemovalText(pendingItem) : ""}
        confirmLabel="Удалить позицию"
        pendingLabel="Удаляю..."
        cancelLabel="Оставить позицию"
        destructive
        pending={deletingItemId != null}
        error={itemError}
        onConfirm={() => void confirmRemoveItem()}
        onCancel={closeItemConfirm}
      />
      <Dialog open={items != null} onOpenChange={(open) => !open && setItems(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{selected ? `Состав наряда: ${selected.orderNo}` : "Состав наряда"}</DialogTitle>
          </DialogHeader>
          <div className="max-h-80 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Название</TableHead>
                  <TableHead>Размер</TableHead>
                  <TableHead>Кол-во</TableHead>
                  {canWrite ? <TableHead /> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {(items ?? []).map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>{item.itemName}</TableCell>
                    <TableCell>{sizeText(item.sizeName)}</TableCell>
                    <TableCell>{item.quantity}</TableCell>
                    {canWrite ? (
                      <TableCell className="flex justify-center gap-2">
                        <Button size="sm" variant="outline" onClick={() => setEditQty({ id: item.id, quantity: String(item.quantity) })}>
                          Изменить
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={deletingItemId != null}
                          aria-busy={deletingItemId === item.id}
                          onClick={() => {
                            setItemError("");
                            setPendingItem(item);
                          }}
                        >
                          {deletingItemId === item.id ? <Spinner /> : null}
                          {deletingItemId === item.id ? "Удаляю..." : "Удалить"}
                        </Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {canWrite ? (
            <div className="toolbar">
              <Field label="Поиск">
                <Input
                  placeholder="Название или Н/Н"
                  onChange={(event) => {
                    void window.lto.searchVariants(event.target.value, false).then((result) => {
                      if (result.ok) {
                        setHits(result.rows);
                      }
                    });
                  }}
                />
              </Field>
              <Field label="Количество">
                <Input value={itemQty} onChange={(event) => setItemQty(event.target.value)} />
              </Field>
            </div>
          ) : null}
          <div className="flex flex-col gap-1">
            {hits.map((hit) => (
              <Button key={hit.variantId} variant="outline" className="justify-start" onClick={() => void addItem(hit)}>
                {`${hit.itemName}, ${sizeText(hit.sizeName)}`}
              </Button>
            ))}
          </div>
          <DialogFooter>
            <Button onClick={() => setItems(null)}>Закрыть</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={editQty != null} onOpenChange={(open) => !open && setEditQty(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Количество</DialogTitle>
          </DialogHeader>
          <Field label="Количество">
            <Input
              value={editQty?.quantity ?? ""}
              onChange={(event) => setEditQty((prev) => (prev ? { ...prev, quantity: event.target.value } : prev))}
            />
          </Field>
          <DialogFooter>
            <Button
              onClick={() => {
                if (!editQty || !selected) {
                  return;
                }
                void window.lto.updateWorkOrderItem(editQty.id, Number(editQty.quantity)).then(async (result) => {
                  if (!result.ok) {
                    setError(result.message);
                    return;
                  }
                  setEditQty(null);
                  await openItems(selected);
                  await reload();
                });
              }}
            >
              Сохранить
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
