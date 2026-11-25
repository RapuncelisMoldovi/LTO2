import type { JournalOperation, WorkOrderItemRow } from "../../shared/ipc";

/**
 * Тексты подтверждений необратимых действий.
 *
 * Правило шаблона: сначала называется объект, затем - последствие.
 * Вопрос «Вы уверены?» не используется: он ничего не сообщает.
 * Функции чистые, чтобы текст можно было проверить обычным тестом.
 */

export function sizeText(sizeName: string): string {
  if (!sizeName.trim() || sizeName.trim().toUpperCase() === "UNI") {
    return "Без размера";
  }
  return sizeName;
}

export function workOrderRemovalText(orderNo: string): string {
  return (
    `Наряд «${orderNo}» и его состав будут удалены безвозвратно. ` +
    "Если по наряду есть проведённые операции, удаление будет отклонено учётом."
  );
}

export function workOrderItemRemovalText(item: WorkOrderItemRow): string {
  return (
    `Позиция «${item.itemName}», размер ${sizeText(item.sizeName)}, ${item.quantity} шт., ` +
    "будет убрана из состава наряда. Действие необратимо."
  );
}

export function basketClearingText(positions: number): string {
  if (positions === 0) {
    return "В корзине нет позиций.";
  }
  return `В корзине ${positions} поз. Будут удалены все позиции корзины. Проведения не будет.`;
}

export function personArchiveText(fio: string): string {
  return (
    `Убрать «${fio}» из списка? Карточка выдачи сохранится. ` +
    "Если на руках есть имущество, архив не выполнится."
  );
}

export function unitRemovalText(name: string): string {
  return (
    `Подразделение «${name}» будет удалено безвозвратно. ` +
    "Если по нему есть проводки, удаление будет отклонено учётом."
  );
}

export function normRemovalText(): string {
  return "Норма будет удалена безвозвратно. Изделие останется в номенклатуре, но перестанет выдаваться по этой норме.";
}

export function itemArchiveText(name: string): string {
  return `Убрать изделие «${name}»? Журнал и карточки при наличии истории сохранятся.`;
}

export function variantArchiveText(sizeName: string): string {
  return `Убрать размер «${sizeName}»? Журнал сохранится.`;
}

export function reverseOperationText(operation: JournalOperation): string {
  const label = operation.opType === "IN" ? "ПРИХОД" : "ВЫДАЧА";
  const doc = operation.docName.trim() || "—";
  const order = operation.workOrderNo.trim() ? `, наряд «${operation.workOrderNo.trim()}»` : "";
  return (
    `Отменить операцию ${label} (документ «${doc}»${order}, ${operation.units} ед., ${operation.positions} поз.)? ` +
    "Все позиции будут возвращены на склад (или списаны, если это был приход). Действие необратимо."
  );
}
