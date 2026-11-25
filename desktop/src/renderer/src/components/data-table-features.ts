import {
  columnFilteringFeature,
  columnVisibilityFeature,
  constructSortFn,
  createFilteredRowModel,
  createSortedRowModel,
  filterFn_includesString,
  rowSortingFeature,
  sortFn_alphanumeric,
  tableFeatures,
} from "@tanstack/react-table";

/** Встроенный text зовёт toLowerCase и не меняет кириллицу. */
export const sortFnRu = constructSortFn({
  resolveDataValue: (value: unknown) => String(value ?? "").toLocaleLowerCase("ru"),
  sort: (left: string, right: string) => left.localeCompare(right, "ru"),
});

export const features = tableFeatures({
  columnFilteringFeature,
  columnVisibilityFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns: { includesString: filterFn_includesString },
  sortFns: { alphanumeric: sortFn_alphanumeric, text: sortFnRu },
});

export type DataTableFeatures = typeof features;
