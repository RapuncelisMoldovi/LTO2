import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { OverviewData, OverviewDay } from "../../shared/ipc";
import type { SectionId } from "./layout/nav";
import { Notice } from "./fields";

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

function shortDay(day: string): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}`;
}

function fullDay(day: string): string {
  return day.split("-").reverse().join(".");
}

function orderCountText(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;
  const form = lastTwo >= 11 && lastTwo <= 14 ? "нарядов" : last === 1 ? "наряд" : last >= 2 && last <= 4 ? "наряда" : "нарядов";
  return `${amount(count)} ${form}`;
}

function completeDays(range: { dateFrom: string; dateTo: string }, rows: OverviewDay[]): OverviewDay[] {
  const byDay = new Map(rows.map((row) => [row.date, row]));
  const cursor = new Date(`${range.dateFrom}T00:00:00`);
  const end = new Date(`${range.dateTo}T00:00:00`);
  const days: OverviewDay[] = [];
  while (cursor <= end) {
    const day = isoDate(cursor);
    days.push(byDay.get(day) ?? { date: day, inOperations: 0, outOperations: 0, inUnits: 0, outUnits: 0 });
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

export function OverviewPage({ onOpen }: { onOpen: (section: SectionId) => void }) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState("");
  const [metric, setMetric] = useState<"operations" | "units">("operations");
  const [range] = useState(monthRange);

  useEffect(() => {
    let cancelled = false;
    void window.lto.overview({ ...range, unitId: null }).then((result) => {
      if (cancelled) {
        return;
      }
      if (!result.ok) {
        setData(null);
        setError(result.message);
        return;
      }
      setError("");
      setData(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, [range]);

  if (error) {
    return <Notice tone="bad" text={error} />;
  }
  if (!data) {
    return <p className="text-sm text-muted-foreground">Считаю обзор склада.</p>;
  }

  const period = `${fullDay(range.dateFrom)} - ${fullDay(range.dateTo)}`;
  const days = completeDays(range, data.days);
  const totals = data.days.reduce(
    (sum, day) => ({
      inOperations: sum.inOperations + day.inOperations,
      outOperations: sum.outOperations + day.outOperations,
      inUnits: sum.inUnits + day.inUnits,
      outUnits: sum.outUnits + day.outUnits,
    }),
    { inOperations: 0, outOperations: 0, inUnits: 0, outUnits: 0 },
  );
  const cards: Array<{ title: string; value: string; hint: string; section: SectionId }> = [
    { title: "Позиции на складе", value: amount(data.positions), hint: "строки остатков", section: "stock" },
    {
      title: "Количество",
      value: `${amount(data.cat1)} / ${amount(data.cat2)}`,
      hint: "1-я категория / 2-я категория",
      section: "stock",
    },
    {
      title: "Активный личный состав",
      value: amount(data.activePeople),
      hint: data.excludedPeople > 0 ? `Исключено: ${amount(data.excludedPeople)}` : "Без исключённых",
      section: "personnel",
    },
    {
      title: "К замене",
      value: amount(data.replaceUnits),
      hint: data.replaceUnits > 0 ? `Людей: ${amount(data.replacePeople)}` : "По сроку носки норм",
      section: "summary",
    },
  ];
  const peak = Math.max(
    1,
    ...data.days.map((day) => (metric === "operations" ? Math.max(day.inOperations, day.outOperations) : Math.max(day.inUnits, day.outUnits))),
  );
  const hasOperations = totals.inOperations + totals.outOperations > 0;
  const averageOrderProgress = data.orders.length > 0
    ? Math.round(data.orders.reduce((sum, order) => sum + order.percent, 0) / data.orders.length)
    : 0;
  const metricText = metric === "operations" ? "проводок" : "единиц";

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
          <CardHeader className="gap-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>Движение имущества</CardTitle>
                <CardDescription>
                  За {period}. Приход: {amount(metric === "operations" ? totals.inOperations : totals.inUnits)}, выдача: {amount(metric === "operations" ? totals.outOperations : totals.outUnits)} {metricText}.
                </CardDescription>
              </div>
              <div className="flex gap-1" aria-label="Показатель графика">
                <Button type="button" size="sm" variant={metric === "operations" ? "secondary" : "ghost"} onClick={() => setMetric("operations")}>
                  Проводки
                </Button>
                <Button type="button" size="sm" variant={metric === "units" ? "secondary" : "ghost"} onClick={() => setMetric("units")}>
                  Единицы
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {hasOperations ? (
              <>
                <div className="mb-3 flex items-center gap-4 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-primary" />Приход</span>
                  <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-muted-foreground/50" />Выдача</span>
                </div>
                <div
                  className="flex h-48 items-stretch gap-1"
                  role="img"
                  aria-label={`График по дням. Приход: ${amount(metric === "operations" ? totals.inOperations : totals.inUnits)}, выдача: ${amount(metric === "operations" ? totals.outOperations : totals.outUnits)} ${metricText}.`}
                >
                  {days.map((day, index) => {
                    const incoming = metric === "operations" ? day.inOperations : day.inUnits;
                    const outgoing = metric === "operations" ? day.outOperations : day.outUnits;
                    const title = `${fullDay(day.date)}. Приход: ${amount(incoming)}, выдача: ${amount(outgoing)} ${metricText}.`;
                    return (
                      <div key={day.date} className="flex min-w-0 flex-1 flex-col justify-end gap-2" title={title}>
                        <div className="flex h-36 items-end justify-center gap-0.5 border-b border-border">
                          <span
                            className="w-1/2 max-w-3 rounded-t-sm bg-primary"
                            style={{ height: incoming > 0 ? `${Math.max(3, (incoming / peak) * 100)}%` : 0 }}
                          />
                          <span
                            className="w-1/2 max-w-3 rounded-t-sm bg-muted-foreground/50"
                            style={{ height: outgoing > 0 ? `${Math.max(3, (outgoing / peak) * 100)}%` : 0 }}
                          />
                        </div>
                        <span className="text-center text-[10px] text-muted-foreground">
                          {(index % 5 === 0 && days.length - 1 - index >= 5) || index === days.length - 1 ? shortDay(day.date) : "\u00a0"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">За этот период проводок нет.</p>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Открытые наряды</CardTitle>
            <CardDescription>
              {data.orders.length > 0 ? `${orderCountText(data.orders.length)}, средний прогресс ${averageOrderProgress}%.` : "Все наряды реализованы."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {data.orders.length === 0 ? (
              <p className="text-sm text-muted-foreground">Открытых нарядов нет.</p>
            ) : (
              data.orders.slice(0, 5).map((order) => (
                <button key={order.id} type="button" className="flex flex-col gap-1.5 rounded-md text-left" onClick={() => onOpen("orders")}>
                  <span className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate font-medium">{order.orderNo}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{order.percent}%</span>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{order.unitName || "Без подразделения"}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-muted">
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(100, order.percent))}%` }} />
                  </span>
                </button>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Последние проводки</CardTitle>
          <CardDescription>
            {data.journalTruncated ? "В периоде более 10 000 строк журнала. Показаны последние 8 операций." : "Дата, операция, документ и подразделение."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {data.recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">Проводок за период нет.</p>
          ) : (
            data.recent.map((line) => (
              <button
                key={line.key}
                type="button"
                className="flex flex-col gap-0.5 rounded-md text-left hover:bg-muted/60"
                onClick={() => onOpen("journal")}
              >
                <span className="text-sm">{line.dateText} - {line.opText}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {line.docName.trim() || "без номера"} · {line.unitName.trim() || "без подразделения"}
                </span>
              </button>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
