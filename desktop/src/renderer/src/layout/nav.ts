import {
  ArrowLeftRight,
  BookOpen,
  Boxes,
  Building2,
  ClipboardList,
  History,
  LayoutDashboard,
  Scale,
  Settings,
  Table2,
  Users,
  Warehouse,
  type LucideIcon,
} from "lucide-react";

export type SectionId =
  | "overview"
  | "stock"
  | "journal"
  | "conduct"
  | "orders"
  | "personnel"
  | "summary"
  | "nomenclature"
  | "units"
  | "norms"
  | "part"
  | "history";

export type NavItem = {
  id: SectionId;
  title: string;
  description: string;
  icon: LucideIcon;
};

export type NavGroup = {
  title: string;
  items: NavItem[];
};

export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Склад",
    items: [
      {
        id: "overview",
        title: "Обзор",
        description: "Склад, журнал и люди на одном экране.",
        icon: LayoutDashboard,
      },
      {
        id: "stock",
        title: "Остатки",
        description: "Количество по изделиям, 1-я и 2-я категория.",
        icon: Warehouse,
      },
      {
        id: "journal",
        title: "Журнал",
        description: "Проводки за период, отмена и выгрузка.",
        icon: BookOpen,
      },
      {
        id: "conduct",
        title: "Проведение",
        description: "",
        icon: ArrowLeftRight,
      },
      {
        id: "orders",
        title: "Наряды",
        description: "Наряды и их позиции.",
        icon: ClipboardList,
      },
    ],
  },
  {
    title: "Люди",
    items: [
      {
        id: "personnel",
        title: "Личный состав",
        description: "Список, выдача, сдача и карточки.",
        icon: Users,
      },
      {
        id: "summary",
        title: "Сводная карточка",
        description: "Нормы и срок носки по людям.",
        icon: Table2,
      },
    ],
  },
  {
    title: "Справочники",
    items: [
      {
        id: "nomenclature",
        title: "Номенклатура",
        description: "Изделия, размеры и загрузка из Excel.",
        icon: Boxes,
      },
      {
        id: "units",
        title: "Подразделения",
        description: "Справочник подразделений.",
        icon: Building2,
      },
      {
        id: "norms",
        title: "Нормы",
        description: "Нормы 44 и 45.",
        icon: Scale,
      },
      {
        id: "part",
        title: "Часть",
        description: "Номер части, климат и учётные записи.",
        icon: Settings,
      },
    ],
  },
];

export const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

/**
 * Раздел без пункта в боковом меню: открывается кнопкой из таблицы остатков.
 */
export const HISTORY_NAV_ITEM: NavItem = {
  id: "history",
  title: "История перемещений",
  description: "",
  icon: History,
};

export function navItem(id: SectionId): NavItem {
  if (id === HISTORY_NAV_ITEM.id) {
    return HISTORY_NAV_ITEM;
  }
  return NAV_ITEMS.find((item) => item.id === id) ?? NAV_ITEMS[0];
}
