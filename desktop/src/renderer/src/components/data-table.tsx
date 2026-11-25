import { useState } from "react";
import { useTable, type ColumnDef, type RowData, type SortingState } from "@tanstack/react-table";
import { ArrowUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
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
  getRowId?: (row: TData) => string;
  onRowClick?: (row: TData) => void;
  rowActionLabel?: string;
  getRowLabel?: (row: TData) => string;
  isRowSelected?: (row: TData) => boolean;
  emptyText?: string;
};

export function DataTable<TData extends RowData>({
  columns,
  data,
  getRowId,
  onRowClick,
  rowActionLabel = "Выбрать",
  getRowLabel,
  isRowSelected,
  emptyText = "Нет строк.",
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useTable({
    features,
    data,
    columns,
    getRowId,
    onSortingChange: setSorting,
    state: { sorting },
  });

  return (
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id}>
            {headerGroup.headers.map((header) => (
              <TableHead key={header.id}>
                {header.isPlaceholder ? null : <table.FlexRender header={header} />}
              </TableHead>
            ))}
            {onRowClick ? (
              <TableHead className="sticky right-0 z-20 border-l bg-background">
                <span className="sr-only">{rowActionLabel}</span>
              </TableHead>
            ) : null}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.length ? (
          table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              className={isRowSelected?.(row.original) ? "bg-muted" : undefined}
              onClick={onRowClick ? () => onRowClick(row.original) : undefined}
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell key={cell.id}>
                  <table.FlexRender cell={cell} />
                </TableCell>
              ))}
              {onRowClick ? (
                <TableCell className={`sticky right-0 z-10 border-l text-right ${isRowSelected?.(row.original) ? "bg-muted" : "bg-background"}`}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`${rowActionLabel}: ${getRowLabel?.(row.original) ?? `строка ${row.index + 1}`}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onRowClick(row.original);
                    }}
                  >
                    {rowActionLabel}
                  </Button>
                </TableCell>
              ) : null}
            </TableRow>
          ))
        ) : emptyText ? (
          <TableRow>
            <TableCell colSpan={columns.length + (onRowClick ? 1 : 0)} className="h-24 text-center">
              {emptyText}
            </TableCell>
          </TableRow>
        ) : null}
      </TableBody>
    </Table>
  );
}
