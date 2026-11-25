import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SummaryCard, SummaryItem } from "../../shared/ipc";
import { Choice, Field, Notice } from "./fields";

function shortName(person: SummaryCard["people"][number]): string {
  const initials = `${(person.firstName || "").slice(0, 1)}.${(person.patronymic || "").slice(0, 1)}.`;
  return `${person.lastName} ${initials}`.trim();
}

function normText(item: SummaryItem): string {
  return item.quantity == null ? "—" : String(item.quantity);
}

function wearText(item: SummaryItem): string {
  return item.wearYears == null ? "—" : String(item.wearYears);
}

export function SummaryPage() {
  const [norm, setNorm] = useState("44");
  const [unit, setUnit] = useState("Все подразделения");
  const [card, setCard] = useState<SummaryCard | null>(null);
  const [error, setError] = useState("");

  async function reload(nextNorm = norm) {
    const result = await window.lto.summaryCard(nextNorm);
    if (!result.ok) {
      setError(result.message);
      setCard(null);
      return;
    }
    setError("");
    setCard(result.card);
  }

  useEffect(() => {
    void reload("44");
  }, []);

  const people = (card?.people ?? []).filter((person) => {
    if (unit === "Все подразделения") {
      return true;
    }
    return (person.subdivision || "—") === unit;
  });
  const units = [...new Set((card?.people ?? []).map((person) => person.subdivision || "—"))].sort((a, b) =>
    a.localeCompare(b, "ru"),
  );
  const items = [...(card?.norms ?? []), ...(card?.extraItems ?? [])];
  const cellOf = (personId: number, itemId: number) =>
    card?.cells.find((cell) => cell.personId === personId && cell.itemId === itemId);

  const groups = new Map<string, SummaryCard["people"]>();
  for (const person of people) {
    const key = person.subdivision || "—";
    groups.set(key, [...(groups.get(key) ?? []), person]);
  }

  return (
    <section className="page">
      <div className="toolbar">
        <Field label="Норма">
          <Choice
            value={norm}
            onChange={(next) => {
              const value = next === "45" ? "45" : "44";
              setNorm(value);
              setUnit("Все подразделения");
              void reload(value);
            }}
            options={[
              { value: "44", label: "44 (лётный состав)" },
              { value: "45", label: "45 (ИТС)" },
            ]}
          />
        </Field>
        <Field label="Подразделение">
          <Choice
            value={unit}
            onChange={(next) => setUnit(next || "Все подразделения")}
            options={[
              { value: "Все подразделения", label: "Все подразделения" },
              ...units.map((name) => ({ value: name, label: name })),
            ]}
          />
        </Field>
        <p className="text-sm">{card ? `Климатический пояс: ${card.climate}` : ""}</p>
        <Button variant="outline" onClick={() => void reload()}>
          Обновить
        </Button>
      </div>
      <Notice tone="bad" text={error} />
      <div className="table-wrap">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Подразделение / человек</TableHead>
              <TableHead>Н/Н</TableHead>
              <TableHead>Наименование</TableHead>
              <TableHead>Норма</TableHead>
              <TableHead>Срок, лет</TableHead>
              <TableHead>На руках</TableHead>
              <TableHead>К замене</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7}>Нормы не заданы. Заполните раздел «Нормы снабжения».</TableCell>
              </TableRow>
            ) : null}
            {items.length > 0 && groups.size === 0 ? (
              <TableRow>
                <TableCell colSpan={7}>Нет людей выбранной нормы</TableCell>
              </TableRow>
            ) : null}
            {items.length > 0
              ? [...groups.keys()]
                  .sort((a, b) => a.localeCompare(b, "ru"))
                  .flatMap((subdivision) => {
                    const members = groups.get(subdivision) ?? [];
                    let unitBalance = 0;
                    let unitReplace = 0;
                    const body = members.flatMap((person) => {
                      let personBalance = 0;
                      let personReplace = 0;
                      const lines = items.flatMap((item) => {
                        const cell = cellOf(person.id, item.itemId);
                        const balance = cell?.balance ?? 0;
                        const replace = cell?.replace ?? 0;
                        if (balance === 0 && replace === 0) {
                          return [];
                        }
                        personBalance += balance;
                        personReplace += replace;
                        return [
                          <TableRow key={`${person.id}-${item.itemId}`}>
                            <TableCell />
                            <TableCell>{item.baseCode}</TableCell>
                            <TableCell>{item.itemName}</TableCell>
                            <TableCell>{normText(item)}</TableCell>
                            <TableCell>{wearText(item)}</TableCell>
                            <TableCell>{balance}</TableCell>
                            <TableCell>{replace}</TableCell>
                          </TableRow>,
                        ];
                      });
                      unitBalance += personBalance;
                      unitReplace += personReplace;
                      return [
                        <TableRow key={`person-${person.id}`}>
                          <TableCell>{shortName(person)}</TableCell>
                          <TableCell />
                          <TableCell />
                          <TableCell />
                          <TableCell />
                          <TableCell>{personBalance}</TableCell>
                          <TableCell>{personReplace}</TableCell>
                        </TableRow>,
                        ...lines,
                      ];
                    });
                    return [
                      <TableRow key={`unit-${subdivision}`}>
                        <TableCell>{subdivision}</TableCell>
                        <TableCell />
                        <TableCell />
                        <TableCell />
                        <TableCell />
                        <TableCell>{unitBalance}</TableCell>
                        <TableCell>{unitReplace}</TableCell>
                      </TableRow>,
                      ...body,
                    ];
                  })
              : null}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
