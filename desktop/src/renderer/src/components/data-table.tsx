import { Fragment, useState, type ReactNode } from "react";
import { useTable, type ColumnDef, type Row, type RowData, type SortingState } from "@tanstack/react-table";
import type { ExpandedState, OnChangeFn, RowSelectionState } from "@tanstack/table-core";
import { ArrowUpDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { features, type DataTableFeatures } from "./data-table-features";

export function sortableHeader(label: string) {
  return function Header({
    column,
  }: {
    column: { toggleSorting: (desc?: boolean) => void; getIsSorted: () => false | "asc" | "desc" };
  }) {
    const sorted = column.getIsSorted();
    const hint = sorted === "asc" ? "по возрастанию" : sorted === "desc" ? "по убыванию" : "без сортировки";
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-2 h-8 px-2"
        onClick={() => column.toggleSorting(sorted === "asc")}
      >
        {label}
        <ArrowUpDown className="ml-2 size-4" />
        <span className="sr-only">{hint}</span>
      </Button>
    );
  };
}

type DataTableProps<TData extends RowData> = {
  columns: ColumnDef<DataTableFeatures, TData>[];
  data: TData[];
  className?: string;
  getRowId?: (row: TData) => string;
  onRowClick?: (row: TData) => void;
  rowActionLabel?: string;
  getRowLabel?: (row: TData) => string;
  isRowSelected?: (row: TData) => boolean;
  rowActionDivider?: boolean;
  showRowAction?: boolean;
  emptyText?: string;
  rowSelection?: RowSelectionState;
  onRowSelectionChange?: OnChangeFn<RowSelectionState>;
  /** Своё содержимое правой колонки вместо кнопки выбора строки. */
  renderRowAction?: (row: TData) => ReactNode;
  renderRowDetails?: (row: TData) => ReactNode;
  getRowCanExpand?: (row: Row<DataTableFeatures, TData>) => boolean;
  detailsLabel?: string;
};

export function DataTable<TData extends RowData>({
  columns,
  data,
  className,
  getRowId,
  onRowClick,
  rowActionLabel = "Выбрать",
  getRowLabel,
  isRowSelected,
  rowActionDivider = true,
  showRowAction = true,
  emptyText = "Нет строк.",
  rowSelection,
  onRowSelectionChange,
  renderRowAction,
  renderRowDetails,
  getRowCanExpand,
  detailsLabel = "Подробности",
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [expanded, setExpanded] = useState<ExpandedState>({});
  const table = useTable({
    features,
    data,
    columns,
    getRowId,
    getRowCanExpand,
    onSortingChange: setSorting,
    onRowSelectionChange,
    onExpandedChange: setExpanded,
    state: { sorting, expanded, ...(onRowSelectionChange ? { rowSelection } : {}) },
  });
  const hasAction = showRowAction && Boolean(onRowClick || renderRowAction);
  const hasSelection = Boolean(onRowSelectionChange);
  const hasDetails = Boolean(renderRowDetails);
  const columnCount = columns.length + (hasAction ? 1 : 0) + (hasSelection ? 1 : 0) + (hasDetails ? 1 : 0);

  return (
    <Table className={className}>
      <TableHeader>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id}>
            {hasDetails ? <TableHead className="w-8"><span className="sr-only">{detailsLabel}</span></TableHead> : null}
            {hasSelection ? (
              <TableHead className="w-8">
                <Checkbox
                  aria-label="Выбрать все строки"
                  checked={table.getIsAllPageRowsSelected() ? true : table.getIsSomePageRowsSelected() ? "indeterminate" : false}
                  onCheckedChange={(checked) => table.toggleAllPageRowsSelected(checked === true)}
                />
              </TableHead>
            ) : null}
            {headerGroup.headers.map((header) => {
              const width = header.column.columnDef.meta?.width;
              return (
                <TableHead key={header.id} style={width == null ? undefined : { width }}>
                  {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                </TableHead>
              );
            })}
            {hasAction ? (
              <TableHead className={`text-center ${rowActionDivider ? "border-l" : ""}`}>
                <span className="sr-only">{rowActionLabel}</span>
              </TableHead>
            ) : null}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.length ? (
          table.getRowModel().rows.map((row) => (
            <Fragment key={row.id}>
            <TableRow
              className={`bg-background ${isRowSelected?.(row.original) ? "bg-muted" : ""} ${onRowClick && !hasAction ? "cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/50" : ""}`}
              role={onRowClick && !hasAction ? "button" : undefined}
              tabIndex={onRowClick && !hasAction ? 0 : undefined}
              aria-label={onRowClick && !hasAction ? `${rowActionLabel}: ${getRowLabel?.(row.original) ?? `строка ${row.index + 1}`}` : undefined}
              onClick={onRowClick ? () => onRowClick(row.original) : undefined}
              onKeyDown={onRowClick && !hasAction ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onRowClick(row.original);
                }
              } : undefined}
            >
              {hasDetails ? (
                <TableCell className="w-8" onClick={(event) => event.stopPropagation()}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={!row.getCanExpand()}
                    aria-label={`${detailsLabel}: ${getRowLabel?.(row.original) ?? `строка ${row.index + 1}`}`}
                    aria-expanded={row.getIsExpanded()}
                    aria-controls={`row-${row.id}-details`}
                    onClick={() => row.toggleExpanded()}
                  >
                    <ChevronRight
                      className={row.getIsExpanded() ? "rotate-90" : ""}
                      aria-hidden="true"
                    />
                  </Button>
                </TableCell>
              ) : null}
              {hasSelection ? (
                <TableCell className="w-8" onClick={(event) => event.stopPropagation()}>
                  <Checkbox
                    aria-label={`Выбрать: ${getRowLabel?.(row.original) ?? `строка ${row.index + 1}`}`}
                    checked={row.getIsSelected()}
                    onCheckedChange={(checked) => row.toggleSelected(checked === true)}
                  />
                </TableCell>
              ) : null}
              {row.getVisibleCells().map((cell) => (
                <TableCell key={cell.id}>
                  <table.FlexRender cell={cell} />
                </TableCell>
              ))}
              {hasAction ? (
                <TableCell className={`text-center ${rowActionDivider ? "border-l" : ""}`}>
                  {renderRowAction ? (
                    renderRowAction(row.original)
                  ) : (
                    <Button
                      type="button"
                      variant="rowAction"
                      size="sm"
                      aria-label={`${rowActionLabel}: ${getRowLabel?.(row.original) ?? `строка ${row.index + 1}`}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRowClick?.(row.original);
                      }}
                    >
                      {rowActionLabel}
                    </Button>
                  )}
                </TableCell>
              ) : null}
            </TableRow>
            {hasDetails && row.getCanExpand() ? (
              <TableRow
                id={`row-${row.id}-details`}
                className={`${row.getIsExpanded() ? "border-b" : "border-0"} hover:bg-transparent`}
              >
                <TableCell colSpan={columnCount} className="p-0">
                  <div hidden={!row.getIsExpanded()} aria-hidden={!row.getIsExpanded()} inert={!row.getIsExpanded()}>
                    {renderRowDetails?.(row.original)}
                  </div>
                </TableCell>
              </TableRow>
            ) : null}
            </Fragment>
          ))
        ) : emptyText ? (
          <TableRow>
            <TableCell colSpan={columnCount} className="h-24 text-center">
              {emptyText}
            </TableCell>
          </TableRow>
        ) : null}
      </TableBody>
    </Table>
  );
}
