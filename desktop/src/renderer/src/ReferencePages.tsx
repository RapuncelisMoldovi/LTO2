import { useEffect, useState, type ReactNode } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { MoreHorizontal, Upload } from "lucide-react";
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
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { NormChoice, NormRow, UnitOption, UserAccount } from "../../shared/ipc";
import { DataTable, sortableHeader } from "./components/data-table";
import { type DataTableFeatures } from "./components/data-table-features";
import { normRemovalText, unitRemovalText } from "./confirm-text";
import { Choice, ConfirmDialog, Field, Notice } from "./fields";

const normColumn = createColumnHelper<DataTableFeatures, NormRow>();
const normColumns = normColumn.columns([
  normColumn.accessor("itemName", { header: sortableHeader("Наименование"), sortFn: "text" }),
  normColumn.accessor("baseCode", { header: sortableHeader("Н/Н (базовый)"), sortFn: "alphanumeric" }),
  normColumn.accessor("quantity", { header: sortableHeader("Кол-во"), sortFn: "alphanumeric" }),
  normColumn.accessor((row) => row.wearYears ?? undefined, {
    id: "wearYears",
    header: sortableHeader("Срок носки, л"),
    sortFn: "alphanumeric",
    sortUndefined: "last",
    cell: ({ row }) => (row.original.wearYears == null ? "" : row.original.wearYears),
  }),
]);

const NORMS = [
  { value: "44", label: "44 (лётный состав)" },
  { value: "45", label: "45 (ИТС)" },
];
const CLIMATES = ["жаркий", "умеренный", "холодный", "особо холодный"];

export function UnitsPage({ canWrite }: { canWrite: boolean }) {
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function reload() {
    const result = await window.lto.listUnits();
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setUnits(result.units);
    setSelected((current) => (result.units.some((unit) => unit.id === current) ? current : null));
  }

  useEffect(() => {
    void reload();
  }, []);

  const current = units.find((unit) => unit.id === selected) ?? null;

  async function add() {
    const result = await window.lto.addUnit(name);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setAdding(false);
    setName("");
    setError("");
    await reload();
  }

  async function remove() {
    if (selected == null || deleting) {
      return;
    }
    setDeleting(true);
    setError("");
    try {
      const result = await window.lto.deleteUnit(selected);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setError("");
      setConfirming(false);
      await reload();
    } catch {
      setError("Не удалось удалить подразделение. Повторите попытку.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="page">
      <Notice tone="bad" text={error} />
      <div className="toolbar">
        {canWrite ? <Button onClick={() => setAdding(true)}>Добавить подразделение</Button> : null}
        {canWrite ? (
          <Button variant="outline" disabled={current == null} onClick={() => setConfirming(true)}>
            Удалить выбранное
          </Button>
        ) : null}
      </div>
      <div className="table-wrap">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Наименование</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {units.map((unit) => (
              <TableRow
                key={unit.id}
                className={unit.id === selected ? "bg-muted" : undefined}
                onClick={() => setSelected(unit.id)}
              >
                <TableCell>{unit.name}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Новое подразделение</DialogTitle>
          </DialogHeader>
          <Field label="Наименование">
            <Input value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(false)}>
              Отмена
            </Button>
            <Button onClick={() => void add()}>Добавить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        title={`Удаление подразделения «${current?.name ?? ""}»`}
        description={current ? unitRemovalText(current.name) : "Выберите подразделение."}
        confirmLabel="Удалить подразделение"
        pendingLabel="Удаляю..."
        cancelLabel="Оставить подразделение"
        destructive
        pending={deleting}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => {
          setConfirming(false);
          setError("");
        }}
      />
    </section>
  );
}

export function NormsPage({
  canWrite,
  onHeaderActions,
}: {
  canWrite: boolean;
  onHeaderActions: (actions: ReactNode) => void;
}) {
  const [supplyNorm, setSupplyNorm] = useState("44");
  const [climate, setClimate] = useState("холодный");
  const [rows, setRows] = useState<NormRow[]>([]);
  const [choices, setChoices] = useState<NormChoice[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [menuRowId, setMenuRowId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [draft, setDraft] = useState<{ itemId: string; quantity: string; wear: string; editing: boolean } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function reload(norm = supplyNorm, zone = climate) {
    const result = await window.lto.listNorms(norm, zone);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setRows(result.rows);
    setSelected((current) => (result.rows.some((row) => row.id === current) ? current : null));
  }

  useEffect(() => {
    void reload();
    void window.lto.listNormChoices().then((result) => {
      if (result.ok) {
        setChoices(result.items);
      }
    });
  }, []);

  useEffect(() => {
    onHeaderActions(
      <div className="ml-auto">
        {canWrite ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                disabled={importing}
                aria-busy={importing}
                aria-label={importing ? "Импортирую нормы" : "Импорт норм из сводной Excel"}
                onClick={() => void importExcel()}
              >
                {importing ? <Spinner /> : <Upload aria-hidden="true" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{importing ? "Импортирую нормы" : "Импорт норм из сводной Excel"}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>,
    );
    return () => onHeaderActions(null);
  }, [canWrite, importing, onHeaderActions, supplyNorm]);

  const current = rows.find((row) => row.id === selected) ?? null;

  function openCreate() {
    setDraft({ itemId: choices[0] ? String(choices[0].id) : "", quantity: "1", wear: "", editing: false });
  }

  function openEdit(row?: NormRow) {
    const target = row ?? current;
    if (!target) {
      return;
    }
    setDraft({
      itemId: String(target.itemId),
      quantity: String(target.quantity),
      wear: target.wearYears == null ? "" : String(target.wearYears),
      editing: true,
    });
  }

  async function save() {
    if (!draft) {
      return;
    }
    const itemId = Number(draft.itemId);
    const quantity = Number(draft.quantity);
    if (!Number.isInteger(itemId) || draft.quantity.trim() === "" || !Number.isFinite(quantity)) {
      setError("Заполните все поля.");
      return;
    }
    const wear = draft.wear.trim() === "" ? null : Number(draft.wear);
    if (wear != null && !Number.isFinite(wear)) {
      setError("Заполните все поля.");
      return;
    }
    const result = await window.lto.setNorm(itemId, supplyNorm, climate, Math.trunc(quantity), wear);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDraft(null);
    setError("");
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
      const result = await window.lto.importNormsExcel(supplyNorm);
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
      setError("Не удалось импортировать нормы. Повторите попытку.");
    } finally {
      setImporting(false);
    }
  }

  async function remove() {
    if (selected == null || deleting) {
      return;
    }
    setDeleting(true);
    setError("");
    try {
      const result = await window.lto.deleteNorm(selected);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setError("");
      setConfirming(false);
      await reload();
    } catch {
      setError("Не удалось удалить норму. Повторите попытку.");
    } finally {
      setDeleting(false);
    }
  }

  function renderRowActions(row: NormRow) {
    return (
      <DropdownMenu modal={false} open={menuRowId === row.id} onOpenChange={(open) => setMenuRowId(open ? row.id : null)}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="rowAction"
            size="icon-sm"
            aria-label={`Действия: ${row.itemName}`}
            onClick={(event) => {
              event.stopPropagation();
              setSelected(row.id);
            }}
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              setMenuRowId(null);
              openEdit(row);
            }}
          >
            Изменить
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              setMenuRowId(null);
              setConfirming(true);
            }}
          >
            Удалить
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  const editing = draft?.editing ?? false;

  return (
    <section className="page">
      <Notice tone="ok" text={done} />
      <Notice tone="bad" text={error} />
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-3">
        <Field label="Норма">
          <Choice
            value={supplyNorm}
            onChange={(value) => {
              setSupplyNorm(value);
              void reload(value, climate);
            }}
            options={NORMS}
          />
        </Field>
        <Field label="Климатический пояс">
          <Choice
            value={climate}
            onChange={(value) => {
              setClimate(value);
              void reload(supplyNorm, value);
            }}
            options={CLIMATES.map((item) => ({ value: item, label: item }))}
          />
        </Field>
        {canWrite ? <Button onClick={openCreate}>Добавить</Button> : null}
      </div>
      <div className="table-wrap">
        <DataTable
          columns={normColumns}
          data={rows}
          getRowId={(row) => String(row.id)}
          getRowLabel={(row) => row.itemName}
          rowActionLabel="Действия"
          rowActionDivider={false}
          renderRowAction={renderRowActions}
          showRowAction={canWrite}
          isRowSelected={(row) => row.id === selected}
          onRowClick={(row) => setSelected(row.id)}
          emptyText=""
        />
      </div>
      <Dialog open={draft != null} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Норма" : "Новая норма"}</DialogTitle>
          </DialogHeader>
          <div className="dialog-form">
            <Field label="Изделие">
              {draft?.itemId ? (
                <Choice
                  value={draft.itemId}
                  disabled={editing}
                  onChange={(value) => setDraft((prev) => (prev ? { ...prev, itemId: value } : prev))}
                  options={choices.map((item) => ({ value: String(item.id), label: item.name }))}
                />
              ) : (
                <p className="text-sm text-muted-foreground">Нет изделий в номенклатуре.</p>
              )}
            </Field>
            <Field label="Кол-во">
              <Input
                value={draft?.quantity ?? ""}
                onChange={(event) => setDraft((prev) => (prev ? { ...prev, quantity: event.target.value } : prev))}
              />
            </Field>
            <Field label="Срок носки, л">
              <Input
                value={draft?.wear ?? ""}
                onChange={(event) => setDraft((prev) => (prev ? { ...prev, wear: event.target.value } : prev))}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Отмена
            </Button>
            <Button onClick={() => void save()}>Сохранить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        title="Удаление нормы"
        description={normRemovalText()}
        confirmLabel="Удалить норму"
        pendingLabel="Удаляю..."
        cancelLabel="Оставить норму"
        destructive
        pending={deleting}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => {
          setConfirming(false);
          setError("");
        }}
      />
    </section>
  );
}

export function PartPage({ canWrite }: { canWrite: boolean }) {
  const [unitNumber, setUnitNumber] = useState("");
  const [climate, setClimate] = useState("холодный");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [userLogin, setUserLogin] = useState("");
  const [userPassword, setUserPassword] = useState("");
  const [userRole, setUserRole] = useState("учёт");
  const [userError, setUserError] = useState("");

  async function reloadUsers() {
    const result = await window.lto.listUsers();
    if (!result.ok) {
      setUserError(result.message);
      return;
    }
    setUsers(result.users);
  }

  useEffect(() => {
    void window.lto.unitSettings().then((result) => {
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setUnitNumber(result.settings.unitNumber);
      setClimate(result.settings.climate);
    });
    void reloadUsers();
  }, []);

  async function save() {
    setSaved("");
    const result = await window.lto.savePart(unitNumber, climate);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError("");
    setSaved("Сохранено.");
    const fresh = await window.lto.unitSettings();
    if (fresh.ok) {
      setUnitNumber(fresh.settings.unitNumber);
      setClimate(fresh.settings.climate);
    }
  }

  return (
    <section className="page">
      <Notice tone="bad" text={error} />
      <Notice tone="ok" text={saved} />
      <div className="toolbar">
        <Field label="Войсковая часть">
          <Input
            value={unitNumber}
            placeholder="45118"
            disabled={!canWrite}
            onChange={(event) => setUnitNumber(event.target.value)}
          />
        </Field>
        <Field label="Климатический пояс">
          <Choice
            value={climate}
            disabled={!canWrite}
            onChange={setClimate}
            options={CLIMATES.map((item) => ({ value: item, label: item }))}
          />
        </Field>
        {canWrite ? <Button onClick={() => void save()}>Сохранить</Button> : null}
      </div>
      <p className="text-sm font-semibold">Пользователи</p>
      <Notice tone="bad" text={userError} />
      <div className="table-wrap">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Имя</TableHead>
              <TableHead>Роль</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((user) => (
              <TableRow key={user.id}>
                <TableCell>{user.login}</TableCell>
                <TableCell>{user.role}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="toolbar">
        <Field label="Имя для входа">
          <Input
            value={userLogin}
            placeholder="Например, kladovshik"
            disabled={!canWrite}
            onChange={(event) => setUserLogin(event.target.value)}
          />
        </Field>
        <Field label="Пароль (от 8 символов)">
          <Input
            type="password"
            value={userPassword}
            placeholder="Не короче 8 символов"
            disabled={!canWrite}
            onChange={(event) => setUserPassword(event.target.value)}
          />
        </Field>
        <Field label="Роль">
          <Choice
            value={userRole}
            disabled={!canWrite}
            onChange={(value) => setUserRole(value === "просмотр" ? "просмотр" : "учёт")}
            options={[
              { value: "учёт", label: "учёт" },
              { value: "просмотр", label: "просмотр" },
            ]}
          />
        </Field>
        {canWrite ? (
          <Button
            variant="outline"
            onClick={() => {
              void (async () => {
                const result = await window.lto.addUser(userLogin, userPassword, userRole);
                if (!result.ok) {
                  setUserError(result.message);
                  return;
                }
                setUserError("");
                setUserLogin("");
                setUserPassword("");
                setUserRole("учёт");
                await reloadUsers();
              })();
            }}
          >
            Добавить
          </Button>
        ) : null}
      </div>
    </section>
  );
}
