import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { JournalLine } from "../../shared/journal";
import type { SectionId } from "./layout/nav";

type OverviewData = {
  positions: number;
  cat1: number;
  cat2: number;
  people: number;
  orders: number;
  operations: Array<{ name: string; count: number }>;
  recent: JournalLine[];
  period: string;
  truncated: boolean;
};

function isoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function monthRange(): { dateFrom: string; dateTo: string } {
  const today = new Date();
  const from = new Date(today);
  from.setMonth(from.getMonth() - 1);
  return { dateFrom: isoDate(from), dateTo: isoDate(today) };
}

function amount(value: number): string {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 }).format(value);
}

export function OverviewPage({ onOpen }: { onOpen: (section: SectionId) => void }) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const range = monthRange();
    void Promise.all([
      window.lto.listStock(""),
      window.lto.listPersonnel("", true),
      window.lto.listWorkOrders(""),
      window.lto.listJournal({ ...range, unitId: null }),
    ]).then(([stock, people, orders, journal]) => {
      if (cancelled) {
        return;
      }
      const problems = [stock, people, orders, journal].filter((result) => !result.ok);
      if (problems.length > 0) {
        setData(null);
        setError(problems[0].ok ? "" : problems[0].message);
        return;
      }
      if (!stock.ok || !people.ok || !orders.ok || !journal.ok) {
        return;
      }
      const counts = new Map<string, number>();
      for (const line of journal.lines) {
        counts.set(line.opText, (counts.get(line.opText) ?? 0) + 1);
      }
      setError("");
      setData({
        positions: stock.rows.length,
        cat1: stock.rows.reduce((sum, row) => sum + row.stockCat1, 0),
        cat2: stock.rows.reduce((sum, row) => sum + row.stockCat2, 0),
        people: people.rows.length,
        orders: orders.rows.filter((row) => row.status !== "реализован").length,
        operations: [...counts.entries()]
          .map(([name, count]) => ({ name, count }))
          .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name, "ru")),
        recent: journal.lines.slice(0, 8),
        period: `${range.dateFrom.split("-").reverse().join(".")} - ${range.dateTo.split("-").reverse().join(".")}`,
        truncated: journal.truncated,
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return <p className="text-sm text-destructive">{error}</p>;
  }
  if (!data) {
    return <p className="text-sm text-muted-foreground">Считаю обзор склада.</p>;
  }

  const cards: Array<{ title: string; value: string; hint: string; section: SectionId }> = [
    { title: "Позиции на складе", value: amount(data.positions), hint: "строки остатков", section: "stock" },
    {
      title: "Количество",
      value: `${amount(data.cat1)} / ${amount(data.cat2)}`,
      hint: "1-я категория / 2-я категория",
      section: "stock",
    },
    { title: "Люди в списке", value: amount(data.people), hint: "включая исключённых", section: "personnel" },
    { title: "Наряды", value: amount(data.orders), hint: "кроме полностью реализованных", section: "orders" },
  ];
  const peak = Math.max(1, ...data.operations.map((item) => item.count));

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <button key={card.title} type="button" className="text-left" onClick={() => onOpen(card.section)}>
            <Card className="h-full">
              <CardHeader>
                <CardDescription>{card.title}</CardDescription>
                <CardTitle className="text-2xl">{card.value}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">{card.hint}</p>
              </CardContent>
            </Card>
          </button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-7">
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle>Проводки</CardTitle>
            <CardDescription>
              За {data.period}.
              {data.truncated ? " Показаны не все строки периода." : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {data.operations.length === 0 ? (
              <p className="text-sm text-muted-foreground">За этот месяц проводок нет.</p>
            ) : (
              data.operations.map((item) => (
                <div key={item.name} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm">
                  <span className="truncate">{item.name}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full bg-primary"
                      style={{ width: `${Math.max(4, (item.count / peak) * 100)}%` }}
                    />
                  </span>
                  <span className="tabular-nums text-muted-foreground">{amount(item.count)}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Последние проводки</CardTitle>
            <CardDescription>Дата, операция, документ и подразделение.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {data.recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">Проводок за месяц нет.</p>
            ) : (
              data.recent.map((line) => (
                <button
                  key={line.key}
                  type="button"
                  className="flex flex-col gap-0.5 rounded-md text-left hover:bg-muted/60"
                  onClick={() => onOpen("journal")}
                >
                  <span className="text-sm">
                    {line.dateText} - {line.opText}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {line.docName.trim() || "без номера"} · {line.unitName.trim() || "без подразделения"}
                  </span>
                </button>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
