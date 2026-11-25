import { DataTable } from "./data-table";
import { sampleColumns, sampleRows } from "./sample-columns";

export function SampleDataTable({ dark }: { dark: boolean }) {
  return (
    <section className={dark ? "shadcn dark rounded-lg border p-4" : "shadcn rounded-lg border p-4"}>
      <h2 className="mb-1 text-base font-medium">Проверка таблицы</h2>
      <p className="mb-3 text-sm text-muted-foreground">Нажмите заголовок, чтобы отсортировать строки.</p>
      <DataTable columns={sampleColumns} data={sampleRows} />
    </section>
  );
}
