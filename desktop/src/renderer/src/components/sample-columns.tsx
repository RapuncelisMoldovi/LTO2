import { createColumnHelper } from "@tanstack/react-table";
import { sortableHeader } from "./data-table";
import { type DataTableFeatures } from "./data-table-features";

export type SampleRow = {
  name: string;
  code: string;
  quantity: number;
};

export const sampleRows: SampleRow[] = [
  { name: "Строка А", code: "100", quantity: 2 },
  { name: "Строка В", code: "020", quantity: 12 },
  { name: "Строка Б", code: "003", quantity: 5 },
];

const columnHelper = createColumnHelper<DataTableFeatures, SampleRow>();

export const sampleColumns = columnHelper.columns([
  columnHelper.accessor("name", {
    header: sortableHeader("Название"),
    sortFn: "text",
  }),
  columnHelper.accessor("code", {
    header: sortableHeader("Номер"),
    sortFn: "alphanumeric",
  }),
  columnHelper.accessor("quantity", {
    header: sortableHeader("Количество"),
    sortFn: "alphanumeric",
    cell: ({ getValue }) => <div className="text-right">{getValue()}</div>,
  }),
]);
