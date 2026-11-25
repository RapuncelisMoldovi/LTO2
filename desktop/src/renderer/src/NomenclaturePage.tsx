import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import type { ItemInput, NomenclatureItem } from "../../shared/ipc";
import { Choice, ConfirmDialog, Field, Notice } from "./fields";

const FLIGHT = "лётное снаряжение";
const PARACHUTE = "парашютно-десантное";

type ItemDraft = ItemInput & { id: number | null };
type VariantDraft = { itemId: number; variantId: number | null; sizeName: string; fullCode: string };
type PendingDelete =
  | { kind: "item"; id: number; title: string; text: string }
  | { kind: "variant"; id: number; title: string; text: string };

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

export function NomenclaturePage({ canWrite }: { canWrite: boolean }) {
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

  const visible = useMemo(() => (items ?? []).filter((item) => matches(item, search)), [items, search]);
  const selectedItem = items?.find((item) => item.id === selected?.id && selected.kind === "item") ?? null;
  const selectedVariant = items
    ?.flatMap((item) => item.variants.map((variant) => ({ item, variant })))
    .find((row) => selected?.kind === "variant" && row.variant.id === selected.id);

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

  return (
    <section className="page">
      <div className="toolbar">
        <Radios prefix="list" value={category} onChange={setCategory} />
        {canWrite ? <Button onClick={() => setItemDraft(emptyItem(category))}>Создать изделие</Button> : null}
        {canWrite ? (
          <Button variant="outline" disabled={importing} aria-busy={importing} onClick={() => void importExcel()}>
            {importing ? <Spinner /> : null}
            {importing ? "Загружаю..." : "Загрузить из Excel"}
          </Button>
        ) : null}
        {canWrite ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">Действия</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem
                disabled={!selectedItem}
                onClick={() => {
                  if (selectedItem) {
                    setVariantDraft({ itemId: selectedItem.id, variantId: null, sizeName: "", fullCode: "" });
                  }
                }}
              >
                Добавить размер
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!selectedItem && !selectedVariant}
                onClick={() => {
                  if (selectedItem) {
                    setItemDraft({
                      id: selectedItem.id,
                      name: selectedItem.name,
                      baseCode: selectedItem.baseCode,
                      uom: selectedItem.uom,
                      itemType: selectedItem.itemType,
                      category,
                    });
                  } else if (selectedVariant) {
                    setVariantDraft({
                      itemId: selectedVariant.item.id,
                      variantId: selectedVariant.variant.id,
                      sizeName: selectedVariant.variant.sizeName,
                      fullCode: selectedVariant.variant.fullCode,
                    });
                  }
                }}
              >
                Изменить
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!selectedItem && !selectedVariant}
                onClick={() => {
                  if (selectedItem) {
                    setPendingDelete({
                      kind: "item",
                      id: selectedItem.id,
                      title: "Архив изделия",
                      text: `Убрать изделие «${selectedItem.name}»? Журнал и карточки при наличии истории сохранятся.`,
                    });
                  } else if (selectedVariant) {
                    setPendingDelete({
                      kind: "variant",
                      id: selectedVariant.variant.id,
                      title: "Архив размера",
                      text: `Убрать размер «${selectedVariant.variant.sizeName}»? Журнал сохранится.`,
                    });
                  }
                }}
              >
                Удалить
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <Field label="Поиск">
        <Input
          placeholder="По наименованию и номенклатурному номеру"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </Field>
      <Notice tone="ok" text={done} />
      <Notice tone="bad" text={error} />
      {items == null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Чтение номенклатуры
        </p>
      ) : null}
      {items != null ? (
        <div className="table-wrap flex flex-col gap-1">
          {visible.map((item) => {
            const children = visibleVariants(item);
            return (
              <Collapsible key={item.id} defaultOpen>
                <div className="flex items-center gap-1">
                  <CollapsibleTrigger asChild disabled={children.length === 0}>
                    <Button variant="ghost" size="sm" className="w-8 px-0" aria-label="Размеры">
                      {children.length > 0 ? "▸" : ""}
                    </Button>
                  </CollapsibleTrigger>
                  <Button
                    variant={selected?.kind === "item" && selected.id === item.id ? "secondary" : "ghost"}
                    className="justify-start"
                    onClick={() => setSelected({ kind: "item", id: item.id })}
                  >
                    {item.baseCode} - {item.name} - {item.uom || "шт"}
                  </Button>
                </div>
                {children.length > 0 ? (
                  <CollapsibleContent className="flex flex-col gap-1 pl-8">
                    {children.map((variant) => (
                      <Button
                        key={variant.id}
                        variant={selected?.kind === "variant" && selected.id === variant.id ? "secondary" : "ghost"}
                        className="justify-start"
                        onClick={() => setSelected({ kind: "variant", id: variant.id })}
                      >
                        {variant.fullCode} - {variant.sizeName}
                      </Button>
                    ))}
                  </CollapsibleContent>
                ) : null}
              </Collapsible>
            );
          })}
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
