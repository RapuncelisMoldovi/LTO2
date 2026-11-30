import type { JournalLine } from "./journal";

export type Role = "учёт" | "просмотр";

export type DatabaseGate =
  | { ok: true; schemaVersion: number; needsFirstUser: boolean }
  | { ok: false; message: string };

export type UserAccount = { id: number; login: string; role: string };

export type UsersResult = { ok: true; users: UserAccount[] } | { ok: false; message: string };

export type LoginResult =
  | { ok: true; role: Role }
  | { ok: false; message: string };

export type StockRow = {
  itemId: number;
  itemName: string;
  baseCode: string;
  uom: string;
  stockCat1: number;
  stockCat2: number;
};

export type StockVariantRow = {
  fullCode: string;
  sizeName: string;
  stockCat1: number;
  stockCat2: number;
};

export type StockTableRow = StockRow & { variants: StockVariantRow[] };

export type UnitOption = { id: number; name: string };

export type StockResult = { ok: true; rows: StockTableRow[] } | { ok: false; message: string };

export type UnitsResult = { ok: true; units: UnitOption[] } | { ok: false; message: string };

export type JournalResult =
  | {
      ok: true;
      lines: JournalLine[];
      total: number;
      limit: number;
      truncated: boolean;
      hint: string;
    }
  | { ok: false; message: string };

export type JournalQuery = {
  dateFrom: string;
  dateTo: string;
  unitId: number | null;
};

export type JournalExportResult =
  | { ok: true; cancelled: true }
  | { ok: true; cancelled: false; message: string }
  | { ok: false; message: string };

export type StockExportResult =
  | { ok: true; cancelled: true }
  | { ok: true; cancelled: false; message: string }
  | { ok: false; message: string };

export type CardExportResult =
  | { ok: true; cancelled: true }
  | { ok: true; cancelled: false; message: string }
  | { ok: false; message: string };

export type NomenclatureVariant = { id: number; sizeName: string; fullCode: string };

export type NomenclatureItem = {
  id: number;
  name: string;
  baseCode: string;
  uom: string;
  itemType: "qty" | "serial";
  variants: NomenclatureVariant[];
};

export type NomenclatureResult =
  | { ok: true; items: NomenclatureItem[] }
  | { ok: false; message: string };

export type PersonnelImportResult =
  | { ok: true; cancelled: true }
  | { ok: true; cancelled: false; message: string }
  | { ok: false; message: string };

export type StockImportPick =
  | { ok: true; cancelled: true }
  | { ok: true; cancelled: false; path: string }
  | { ok: false; message: string };

export type StockImportResult =
  | { ok: true; cancelled: false; message: string }
  | { ok: false; message: string };

export type NormsImportResult =
  | { ok: true; cancelled: true }
  | { ok: true; cancelled: false; message: string }
  | { ok: false; message: string };

export type NomenclatureImportResult =
  | { ok: true; cancelled: true }
  | { ok: true; cancelled: false; message: string }
  | { ok: false; message: string };

export type ItemInput = {
  name: string;
  baseCode: string;
  uom: string;
  itemType: "qty" | "serial";
  category: string;
};

export type WriteResult = { ok: true; message?: string } | { ok: false; message: string };

export type NormChoice = { id: number; name: string; baseCode: string };

export type NormRow = {
  id: number;
  itemId: number;
  itemName: string;
  baseCode: string;
  quantity: number;
  wearYears: number | null;
};

export type NormChoicesResult = { ok: true; items: NormChoice[] } | { ok: false; message: string };

export type NormsResult = { ok: true; rows: NormRow[] } | { ok: false; message: string };

export type UnitSettings = { unitNumber: string; climate: string };

export type UnitSettingsResult = { ok: true; settings: UnitSettings } | { ok: false; message: string };

export type JournalOperationRow = {
  itemName: string;
  sizeName: string;
  fullCode: string;
  itemType: string;
  opType: string;
  quantity: number;
  factorySn: string;
  manufactureYear: number | null;
  qtyCat1: number | null;
  qtyCat2: number | null;
};

export type JournalOperation = {
  opType: string;
  docName: string;
  workOrderNo: string;
  units: number;
  positions: number;
  rows: JournalOperationRow[];
};

export type JournalOperationResult =
  | { ok: true; operation: JournalOperation | null }
  | { ok: false; message: string };

export type ReverseTargetInput = {
  postingId: string | null;
  journalId: number | null;
};

export type JournalAttachment = {
  id: number;
  name: string;
  mimeType: "application/pdf" | "image/jpeg";
  sizeBytes: number;
  createdAt: string;
};

export type JournalAttachmentsResult = { ok: true; files: JournalAttachment[] } | { ok: false; message: string };

export type JournalAttachmentAddResult =
  | { ok: true; cancelled: boolean; added: number; skipped: number; files: JournalAttachment[] }
  | { ok: false; message: string };

export type JournalAttachmentContent = JournalAttachment & { dataBase64: string };

export type JournalAttachmentContentResult =
  | { ok: true; file: JournalAttachmentContent }
  | { ok: false; message: string };

export type VariantHit = {
  variantId: number;
  fullCode: string;
  sizeName: string;
  itemId: number;
  itemName: string;
  itemType: string;
  uom: string;
  stockCat1: number;
  stockCat2: number;
};

export type VariantSearchResult = { ok: true; rows: VariantHit[] } | { ok: false; message: string };

export type WorkOrderRow = {
  id: number;
  orderNo: string;
  description: string;
  status: string;
  unitId: number | null;
  unitName: string;
  percent: number;
};

export type WorkOrdersResult = { ok: true; rows: WorkOrderRow[] } | { ok: false; message: string };

export type WorkOrderItemRow = {
  id: number;
  variantId: number;
  fullCode: string;
  sizeName: string;
  itemName: string;
  itemType: string;
  quantity: number;
};

export type WorkOrderItemsResult = { ok: true; rows: WorkOrderItemRow[] } | { ok: false; message: string };

export type RemainingResult = { ok: true; rows: Array<WorkOrderItemRow & { qty: number }> } | { ok: false; message: string };

export type OverviewDay = {
  date: string;
  inOperations: number;
  outOperations: number;
  inUnits: number;
  outUnits: number;
};

export type OverviewOrder = Pick<WorkOrderRow, "id" | "orderNo" | "unitName" | "status" | "percent">;

export type OverviewData = {
  positions: number;
  cat1: number;
  cat2: number;
  activePeople: number;
  excludedPeople: number;
  replaceUnits: number;
  replacePeople: number;
  days: OverviewDay[];
  orders: OverviewOrder[];
  recent: JournalLine[];
  journalTruncated: boolean;
};

export type OverviewResult = { ok: true; data: OverviewData } | { ok: false; message: string };

export type SerialHit = { factorySn: string; manufactureYear: number | null; category: number };

export type SerialsResult = { ok: true; rows: SerialHit[] } | { ok: false; message: string };

export type BasketLineInput = {
  variantId: number;
  qty?: number;
  sn?: string | null;
  category?: number | null;
  manufactureYear?: number | null;
};

export type PostInput = {
  opType: "IN" | "OUT";
  docName: string;
  docDate: string;
  unitId: number | null;
  workOrderId: number | null;
  lines: BasketLineInput[];
};

export type PersonInput = {
  rank: string;
  lastName: string;
  firstName: string;
  patronymic: string;
  subdivision: string;
  supplyNorm: string;
  orderEnroll: string;
  orderExclude: string;
  certificate: string;
  height: number | null;
  neck: number | null;
  chest: number | null;
  headwear: string;
  footwear: string;
  clothingSize: string;
};

export type PersonListRow = {
  id: number;
  rank: string;
  lastName: string;
  firstName: string;
  patronymic: string;
  subdivision: string;
  supplyNorm: string;
  clothingSize: string;
  footwear: string;
  headwear: string;
  status: string;
};

export type PersonRecord = PersonInput & { id: number; status: string };

export type PersonnelResult = { ok: true; rows: PersonListRow[] } | { ok: false; message: string };

export type PersonResult = { ok: true; person: PersonRecord | null } | { ok: false; message: string };

export type HoldingRow = {
  variantId: number;
  factorySn: string | null;
  fullCode: string;
  sizeName: string;
  itemName: string;
  itemType: string;
  balance: number;
};

export type CardRow = {
  issueDate: string;
  opType: string;
  qty: number;
  factorySn: string | null;
  docName: string;
  fullCode: string;
  sizeName: string;
  itemName: string;
};

export type HoldingsResult = { ok: true; rows: HoldingRow[] } | { ok: false; message: string };

export type CardResult = { ok: true; rows: CardRow[] } | { ok: false; message: string };

/**
 * Строка истории перемещений по позиции.
 *
 * moveKind различает движение по складу (приход на склад, выдача со склада)
 * и движение по людям (выдача человеку, сдача человеком).
 */
export type ItemHistoryRow = {
  journalId: number;
  docDate: string;
  opType: string;
  moveKind: "stock" | "person";
  docName: string;
  variantId: number;
  sizeName: string;
  fullCode: string;
  quantity: number;
  qtyCat1: number | null;
  qtyCat2: number | null;
  factorySn: string | null;
  manufactureYear: number | null;
  unitName: string;
  workOrderNo: string;
  personName: string;
  personOpType: string;
};

export type ItemHistoryVariant = {
  variantId: number;
  fullCode: string;
  sizeName: string;
};

export type ItemHistoryResult =
  | {
      ok: true;
      rows: ItemHistoryRow[];
      variants: ItemHistoryVariant[];
      total: number;
      limit: number;
      truncated: boolean;
      hint: string;
    }
  | { ok: false; message: string };

export type SummaryItem = {
  itemId: number;
  itemName: string;
  baseCode: string;
  quantity: number | null;
  wearYears: number | null;
};

export type SummaryCard = {
  climate: string;
  norms: SummaryItem[];
  extraItems: SummaryItem[];
  people: Array<{
    id: number;
    rank: string;
    lastName: string;
    firstName: string;
    patronymic: string;
    subdivision: string;
  }>;
  cells: Array<{ personId: number; itemId: number; balance: number; replace: number }>;
};

export type SummaryResult = { ok: true; card: SummaryCard } | { ok: false; message: string };

export type PersonMoveInput = {
  personId: number;
  docName: string;
  docDate: string;
  unitId?: number | null;
  workOrderId?: number | null;
  lines: BasketLineInput[];
};
