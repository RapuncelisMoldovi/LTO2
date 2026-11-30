import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { MoreHorizontal, Search, Upload } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ItemInput, NomenclatureItem } from "../../shared/ipc";
import { DataTable, sortableHeader } from "./components/data-table";
import { type DataTableFeatures } from "./components/data-table-features";
import { itemArchiveText, variantArchiveText } from "./confirm-text";
import { Choice, ConfirmDialog, Field, Notice } from "./fields";

const FLIGHT = "лётное снаряжение";
const PARACHUTE = "парашютно-десантное";

type ItemDraft = ItemInput & { id: number | null };
type VariantDraft = { itemId: number; variantId: number | null; sizeName: string; fullCode: string };
type ActionTarget =
  | { kind: "item"; item: NomenclatureItem }
  | { kind: "variant"; item: NomenclatureItem; variant: NomenclatureItem["variants"][number] };
type PendingDelete =
  | { kind: "item"; id: number; title: string; text: string }
  | { kind: "variant"; id: number; title: string; text: string };

const nomenclatureColumn = createColumnHelper<DataTableFeatures, NomenclatureItem>();
const nomenclatureColumns = nomenclatureColumn.columns([
  nomenclatureColumn.accessor("baseCode", { header: sortableHeader("Н/Н (базовый)"), sortFn: "alphanumeric", meta: { width: 176 } }),
  nomenclatureColumn.accessor("name", { header: sortableHeader("Наименование"), sortFn: "text" }),
  nomenclatureColumn.accessor("uom", { header: sortableHeader("Ед. изм."), sortFn: "text", meta: { width: 112 } }),
]);
const variantGrid = "grid grid-cols-[2rem_11rem_minmax(0,1fr)_7rem] items-center";
const variantGridWithActions = "grid grid-cols-[2rem_11rem_minmax(0,1fr)_7rem_3rem] items-center";

function emptyItem(category: string): ItemDraft {
  return { id: null, name: "", baseCode: "", uom: "шт", itemType: "qty", category };
}

function visibleVariants(item: NomenclatureItem) {
  return item.variants.filter((variant) => variant.sizeName.trim().toLowerCase() !== "без размера");
}

function matches(item: NomenclatureItem, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) {
    return true;
  }
  if (item.name.toLowerCase().includes(text) || item.baseCode.toLowerCase().includes(text)) {
    return true;
  }
  return item.variants.some((variant) => variant.fullCode.toLowerCase().includes(text));
}

function codeError(code: string): string {
  if (!/^\d{10}$/.test(code.trim())) {
    return "Н/Н (базовый) должен содержать ровно 10 цифр.";
  }
  return "";
}

function Radios({
  value,
  onChange,
  prefix,
  id,
  "aria-labelledby": labelledBy,
}: {
  value: string;
  onChange: (value: string) => void;
  prefix: string;
  id?: string;
  "aria-labelledby"?: string;
}) {
  return (
    <RadioGroup id={id} aria-labelledby={labelledBy} value={value} onValueChange={onChange} className="flex flex-wrap gap-4">
      {[FLIGHT, PARACHUTE].map((item, index) => (
        <div key={item} className="flex items-center gap-2">
          <RadioGroupItem value={item} id={`${prefix}-${index}`} />
          <Label htmlFor={`${prefix}-${index}`}>{item}</Label>
        </div>
      ))}
    </RadioGroup>
  );
}

export function NomenclaturePage({
  canWrite,
  onHeaderActions,
}: {
  canWrite: boolean;
  onHeaderActions: (actions: ReactNode) => void;
}) {
  const [category, setCategory] = useState(FLIGHT);
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<NomenclatureItem[] | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [selected, setSelected] = useState<{ kind: "item" | "variant"; id: number } | null>(null);
  const [itemDraft, setItemDraft] = useState<ItemDraft | null>(null);
  const [variantDraft, setVariantDraft] = useState<VariantDraft | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [menuKey, setMenuKey] = useState<string | null>(null);

  async function reload() {
    const result = await window.lto.listNomenclature(category);
    if (!result.ok) {
      setItems([]);
      setError(result.message);
      return;
    }
    setError("");
    setItems(result.items);
  }

  useEffect(() => {
    let cancelled = false;
    void window.lto.listNomenclature(category).then((result) => {
      if (cancelled) {
        return;
      }
      if (!result.ok) {
        setItems([]);
        setError(result.message);
        return;
      }
      setError("");
      setItems(result.items);
    });
    return () => {
      cancelled = true;
    };
  }, [category]);

  useEffect(() => {
    onHeaderActions(
      canWrite ? (
        <div className="ml-auto">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                disabled={importing}
                aria-busy={importing}
                aria-label={importing ? "Загружаю номенклатуру" : "Импорт номенклатуры из Excel"}
                onClick={() => void importExcel()}
              >
                {importing ? <Spinner /> : <Upload aria-hidden="true" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{importing ? "Загружаю номенклатуру" : "Импорт номенклатуры из Excel"}</TooltipContent>
          </Tooltip>
        </div>
      ) : null,
    );
    return () => onHeaderActions(null);
  }, [canWrite, importing, onHeaderActions, category]);

  const visible = useMemo(() => (items ?? []).filter((item) => matches(item, search)), [items, search]);

  async function saveItem() {
    if (!itemDraft) {
      return;
    }
    const problem = !itemDraft.name.trim() || !itemDraft.uom.trim() ? "Заполните все поля." : codeError(itemDraft.baseCode);
    if (problem) {
      setError(problem);
      return;
    }
    const input: ItemInput = {
      name: itemDraft.name.trim(),
      baseCode: itemDraft.baseCode.trim(),
      uom: itemDraft.uom.trim(),
      itemType: itemDraft.itemType,
      category: itemDraft.category,
    };
    const result =
      itemDraft.id == null ? await window.lto.createItem(input) : await window.lto.updateItem(itemDraft.id, input);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setItemDraft(null);
    await reload();
  }

  async function saveVariant() {
    if (!variantDraft) {
      return;
    }
    if (!variantDraft.sizeName.trim()) {
      setError("Заполните все поля.");
      return;
    }
    const problem = codeError(variantDraft.fullCode).replace("Н/Н (базовый)", "Н/Н (полный)");
    if (problem) {
      setError(problem);
      return;
    }
    const result =
      variantDraft.variantId == null
        ? await window.lto.addVariant(variantDraft.itemId, variantDraft.sizeName.trim(), variantDraft.fullCode.trim())
        : await window.lto.updateVariant(variantDraft.variantId, variantDraft.sizeName.trim(), variantDraft.fullCode.trim());
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setVariantDraft(null);
    await reload();
  }

  async function importExcel() {
    if (importing) {
      return;
    }
    setImporting(true);
    setError("");
    setDone("");
    try {
      const result = await window.lto.importNomenclatureExcel(category);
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
      setError("Не удалось импортировать номенклатуру. Повторите попытку.");
    } finally {
      setImporting(false);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete || deleting) {
      return;
    }
    setDeleting(true);
    setError("");
    try {
      const result =
        pendingDelete.kind === "item" ? await window.lto.deleteItem(pendingDelete.id) : await window.lto.deleteVariant(pendingDelete.id);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setError("");
      setPendingDelete(null);
      setSelected(null);
      await reload();
    } catch {
      setError("Не удалось удалить запись. Повторите попытку.");
    } finally {
      setDeleting(false);
    }
  }

  function renderRowActions(target: ActionTarget) {
    const id = target.kind === "item" ? target.item.id : target.variant.id;
    const key = `${target.kind}:${id}`;
    const label = target.kind === "item" ? target.item.name : `${target.item.name}, ${target.variant.sizeName}`;
    const select = () => setSelected({ kind: target.kind, id });
    return (
      <DropdownMenu modal={false} open={menuKey === key} onOpenChange={(open) => setMenuKey(open ? key : null)}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="rowAction"
            size="icon-sm"
            aria-label={`Действия: ${label}`}
            onClick={(event) => {
              event.stopPropagation();
              select();
            }}
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {target.kind === "item" ? (
            <DropdownMenuItem
              onSelect={() => {
                setMenuKey(null);
                select();
                setVariantDraft({ itemId: target.item.id, variantId: null, sizeName: "", fullCode: "" });
              }}
            >
              Добавить размер
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onSelect={() => {
              setMenuKey(null);
              select();
              if (target.kind === "item") {
                setItemDraft({
                  id: target.item.id,
                  name: target.item.name,
                  baseCode: target.item.baseCode,
                  uom: target.item.uom,
                  itemType: target.item.itemType,
                  category,
                });
              } else {
                setVariantDraft({
                  itemId: target.item.id,
                  variantId: target.variant.id,
                  sizeName: target.variant.sizeName,
                  fullCode: target.variant.fullCode,
                });
              }
            }}
          >
            Изменить
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              setMenuKey(null);
              select();
              setPendingDelete(target.kind === "item"
                ? { kind: "item", id: target.item.id, title: "Архив изделия", text: itemArchiveText(target.item.name) }
                : { kind: "variant", id: target.variant.id, title: "Архив размера", text: variantArchiveText(target.variant.sizeName) });
            }}
          >
            Удалить
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <section className="page">
      <div className="toolbar">
        <Radios prefix="list" value={category} onChange={setCategory} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <InputGroup>
          <InputGroupAddon align="inline-start">
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Поиск по номенклатуре"
            placeholder="По наименованию и номенклатурному номеру"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </InputGroup>
        {canWrite ? <Button onClick={() => setItemDraft(emptyItem(category))}>Создать изделие</Button> : null}
      </div>
      <Notice tone="ok" text={done} />
      <Notice tone="bad" text={error} />
      {items == null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Чтение номенклатуры
        </p>
      ) : null}
      {items != null ? (
        <div className="table-wrap">
          <DataTable
            columns={nomenclatureColumns}
            data={visible}
            className={`table-fixed ${canWrite ? "[&_thead_th:last-child]:w-12" : ""}`}
            getRowId={(item) => String(item.id)}
            getRowLabel={(item) => item.name}
            isRowSelected={(item) => selected?.kind === "item" && selected.id === item.id}
            onRowClick={(item) => setSelected({ kind: "item", id: item.id })}
            showRowAction={canWrite}
            rowActionDivider={false}
            rowActionLabel="Действия"
            renderRowAction={(item) => renderRowActions({ kind: "item", item })}
            detailsLabel="Размеры"
            getRowCanExpand={(row) => visibleVariants(row.original).length > 0}
            renderRowDetails={(item) => (
              <div className="py-3">
                <section aria-label={`Размеры: ${item.name}`} className="text-muted-foreground">
                  <div className={`${canWrite ? variantGridWithActions : variantGrid} border-b py-2 text-xs text-muted-foreground`}>
                    <span aria-hidden="true" />
                    <span className="px-2">Н/Н (полный)</span>
                    <span className="px-2">Название и размер</span>
                    <span aria-hidden="true" />
                    {canWrite ? <span className="sr-only">Действия с размером</span> : null}
                  </div>
                  {visibleVariants(item).map((variant) => (
                    <div
                      key={variant.id}
                      className={`${canWrite ? variantGridWithActions : variantGrid} border-b py-1.5 last:border-0`}
                    >
                      <span aria-hidden="true" />
                      <span className="truncate px-2 text-sm font-medium tabular-nums" title={variant.fullCode}>{variant.fullCode}</span>
                      <span className="truncate px-2 text-sm" title={`${item.name}, ${variant.sizeName}`}>
                        {item.name}<span className="ml-2 text-muted-foreground">{variant.sizeName}</span>
                      </span>
                      <span aria-hidden="true" />
                      {canWrite ? (
                        <div className="flex justify-center px-2">
                          {renderRowActions({ kind: "variant", item, variant })}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </section>
              </div>
            )}
            emptyText={error ? "" : "Нет изделий."}
          />
        </div>
      ) : null}

      <Dialog open={itemDraft != null} onOpenChange={(open) => !open && setItemDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{itemDraft?.id == null ? "Создать изделие" : "Редактировать изделие"}</DialogTitle>
          </DialogHeader>
          <div className="dialog-form">
            <Field label="Название">
              <Input
                value={itemDraft?.name ?? ""}
                onChange={(event) => setItemDraft((draft) => (draft ? { ...draft, name: event.target.value } : draft))}
              />
            </Field>
            <Field label="Н/Н (базовый)">
              <Input
                value={itemDraft?.baseCode ?? ""}
                maxLength={10}
                onChange={(event) => setItemDraft((draft) => (draft ? { ...draft, baseCode: event.target.value } : draft))}
              />
            </Field>
            <Field label="Ед. изм.">
              <Input
                value={itemDraft?.uom ?? ""}
                onChange={(event) => setItemDraft((draft) => (draft ? { ...draft, uom: event.target.value } : draft))}
              />
            </Field>
            <Field label="Категория">
              <Radios
                prefix="form"
                value={itemDraft?.category ?? FLIGHT}
                onChange={(value) => setItemDraft((draft) => (draft ? { ...draft, category: value } : draft))}
              />
            </Field>
            <Field label="Тип учёта">
              <Choice
                value={itemDraft?.itemType ?? "qty"}
                onChange={(value) =>
                  setItemDraft((draft) => (draft ? { ...draft, itemType: value === "serial" ? "serial" : "qty" } : draft))
                }
                options={[
                  { value: "qty", label: "Мат. средства" },
                  { value: "serial", label: "Основные средства" },
                ]}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setItemDraft(null)}>
              Отмена
            </Button>
            <Button onClick={() => void saveItem()}>Сохранить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={variantDraft != null} onOpenChange={(open) => !open && setVariantDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{variantDraft?.variantId == null ? "Добавить размер" : "Редактировать размер"}</DialogTitle>
          </DialogHeader>
          <div className="dialog-form">
            <Field label="Размер">
              <Input
                value={variantDraft?.sizeName ?? ""}
                onChange={(event) => setVariantDraft((draft) => (draft ? { ...draft, sizeName: event.target.value } : draft))}
              />
            </Field>
            <Field label="Н/Н (полный)">
              <Input
                value={variantDraft?.fullCode ?? ""}
                maxLength={10}
                onChange={(event) => setVariantDraft((draft) => (draft ? { ...draft, fullCode: event.target.value } : draft))}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVariantDraft(null)}>
              Отмена
            </Button>
            <Button onClick={() => void saveVariant()}>Сохранить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={pendingDelete != null}
        title={pendingDelete?.title ?? ""}
        description={pendingDelete?.text ?? ""}
        confirmLabel="Убрать в архив"
        pendingLabel="Убираю..."
        cancelLabel="Оставить"
        destructive
        pending={deleting}
        error={error}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          setPendingDelete(null);
          setError("");
        }}
      />
    </section>
  );
}
