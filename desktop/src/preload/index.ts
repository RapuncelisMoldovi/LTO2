import { contextBridge, ipcRenderer } from "electron";
import type {
  DatabaseGate,
  ItemInput,
  JournalOperationResult,
  JournalAttachmentAddResult,
  JournalAttachmentContentResult,
  JournalAttachmentsResult,
  JournalQuery,
  ReverseTargetInput,
  JournalExportResult,
  StockExportResult,
  CardExportResult,
  JournalResult,
  LoginResult,
  NomenclatureImportResult,
  NormsImportResult,
  PersonnelImportResult,
  StockImportPick,
  StockImportResult,
  NomenclatureResult,
  NormChoicesResult,
  NormsResult,
  OverviewResult,
  CardResult,
  HoldingsResult,
  ItemHistoryResult,
  PersonInput,
  PersonMoveInput,
  PersonResult,
  PersonnelResult,
  Role,
  PostInput,
  RemainingResult,
  SerialsResult,
  SummaryResult,
  UsersResult,
  StockResult,
  UnitSettingsResult,
  UnitsResult,
  VariantSearchResult,
  WorkOrderItemsResult,
  WorkOrdersResult,
  WriteResult,
} from "../shared/ipc";

const lto = {
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke("lto:minimizeWindow"),
  toggleWindowMaximize: (): Promise<boolean> => ipcRenderer.invoke("lto:toggleWindowMaximize"),
  isWindowMaximized: (): Promise<boolean> => ipcRenderer.invoke("lto:isWindowMaximized"),
  closeWindow: (): Promise<void> => ipcRenderer.invoke("lto:closeWindow"),
  onWindowMaximizedChange: (callback: (maximized: boolean) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, maximized: boolean) => callback(maximized);
    ipcRenderer.on("lto:windowMaximizedChange", listener);
    return () => ipcRenderer.removeListener("lto:windowMaximizedChange", listener);
  },
  getDatabaseGate: (): Promise<DatabaseGate> => ipcRenderer.invoke("lto:getDatabaseGate"),
  getStoredSession: (): Promise<Role | null> => ipcRenderer.invoke("lto:getStoredSession"),
  login: (login: string, password: string): Promise<LoginResult> =>
    ipcRenderer.invoke("lto:login", { login, password }),
  createFirstUser: (login: string, password: string, password2: string): Promise<LoginResult> =>
    ipcRenderer.invoke("lto:createFirstUser", { login, password, password2 }),
  listUsers: (): Promise<UsersResult> => ipcRenderer.invoke("lto:listUsers"),
  addUser: (login: string, password: string, role: string): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:addUser", { login, password, role }),
  logout: (): Promise<{ ok: true }> => ipcRenderer.invoke("lto:logout"),
  overview: (query: JournalQuery): Promise<OverviewResult> => ipcRenderer.invoke("lto:overview", query),
  listStock: (search: string): Promise<StockResult> => ipcRenderer.invoke("lto:listStock", { search }),
  itemHistory: (input: {
    itemId: number;
    variantId: number | null;
  }): Promise<ItemHistoryResult> => ipcRenderer.invoke("lto:itemHistory", input),
  listUnits: (): Promise<UnitsResult> => ipcRenderer.invoke("lto:listUnits"),
  listJournal: (query: JournalQuery): Promise<JournalResult> => ipcRenderer.invoke("lto:listJournal", query),
  exportJournalExcel: (query: JournalQuery): Promise<JournalExportResult> =>
    ipcRenderer.invoke("lto:exportJournalExcel", query),
  exportJournalPdf: (query: JournalQuery): Promise<JournalExportResult> =>
    ipcRenderer.invoke("lto:exportJournalPdf", query),
  exportStockExcel: (): Promise<StockExportResult> => ipcRenderer.invoke("lto:exportStockExcel"),
  exportStockPdf: (): Promise<StockExportResult> => ipcRenderer.invoke("lto:exportStockPdf"),
  exportPersonCardsPdf: (payload: {
    scope: "all" | "ids";
    ids?: number[];
    defaultName: string;
  }): Promise<CardExportResult> => ipcRenderer.invoke("lto:exportPersonCardsPdf", payload),
  listNomenclature: (category: string): Promise<NomenclatureResult> =>
    ipcRenderer.invoke("lto:listNomenclature", { category }),
  importNomenclatureExcel: (category: string): Promise<NomenclatureImportResult> =>
    ipcRenderer.invoke("lto:importNomenclatureExcel", { category }),
  createItem: (input: ItemInput): Promise<WriteResult> => ipcRenderer.invoke("lto:createItem", input),
  updateItem: (itemId: number, input: ItemInput): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:updateItem", { itemId, ...input }),
  deleteItem: (itemId: number): Promise<WriteResult> => ipcRenderer.invoke("lto:deleteItem", { itemId }),
  addVariant: (itemId: number, sizeName: string, fullCode: string): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:addVariant", { itemId, sizeName, fullCode }),
  updateVariant: (variantId: number, sizeName: string, fullCode: string): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:updateVariant", { variantId, sizeName, fullCode }),
  deleteVariant: (variantId: number): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:deleteVariant", { variantId }),
  listNormChoices: (): Promise<NormChoicesResult> => ipcRenderer.invoke("lto:listNormChoices"),
  listNorms: (supplyNorm: string, climate: string): Promise<NormsResult> =>
    ipcRenderer.invoke("lto:listNorms", { supplyNorm, climate }),
  importNormsExcel: (supplyNorm: string): Promise<NormsImportResult> =>
    ipcRenderer.invoke("lto:importNormsExcel", { supplyNorm }),
  importPersonnelExcel: (): Promise<PersonnelImportResult> => ipcRenderer.invoke("lto:importPersonnelExcel"),
  pickStockImport: (): Promise<StockImportPick> => ipcRenderer.invoke("lto:pickStockImport"),
  importStockExcel: (payload: { path: string; docName: string; unitId: number }): Promise<StockImportResult> =>
    ipcRenderer.invoke("lto:importStockExcel", payload),
  unitSettings: (): Promise<UnitSettingsResult> => ipcRenderer.invoke("lto:unitSettings"),
  addUnit: (name: string): Promise<WriteResult> => ipcRenderer.invoke("lto:addUnit", { name }),
  deleteUnit: (unitId: number): Promise<WriteResult> => ipcRenderer.invoke("lto:deleteUnit", { unitId }),
  setNorm: (
    itemId: number,
    supplyNorm: string,
    climate: string,
    quantity: number,
    wearYears: number | null,
  ): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:setNorm", { itemId, supplyNorm, climate, quantity, wearYears }),
  deleteNorm: (normId: number): Promise<WriteResult> => ipcRenderer.invoke("lto:deleteNorm", { normId }),
  savePart: (unitNumber: string, climate: string): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:savePart", { unitNumber, climate }),
  listJournalAttachments: (target: ReverseTargetInput): Promise<JournalAttachmentsResult> =>
    ipcRenderer.invoke("lto:listJournalAttachments", target),
  addJournalAttachments: (target: ReverseTargetInput): Promise<JournalAttachmentAddResult> =>
    ipcRenderer.invoke("lto:addJournalAttachments", target),
  journalAttachmentContent: (id: number): Promise<JournalAttachmentContentResult> =>
    ipcRenderer.invoke("lto:journalAttachmentContent", { id }),
  journalOperation: (target: ReverseTargetInput): Promise<JournalOperationResult> =>
    ipcRenderer.invoke("lto:journalOperation", target),
  reversePosting: (target: ReverseTargetInput): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:reversePosting", target),
  searchVariants: (text: string, onlyInStock: boolean): Promise<VariantSearchResult> =>
    ipcRenderer.invoke("lto:searchVariants", { text, onlyInStock }),
  recentVariants: (): Promise<VariantSearchResult> => ipcRenderer.invoke("lto:recentVariants"),
  listWorkOrders: (search: string): Promise<WorkOrdersResult> =>
    ipcRenderer.invoke("lto:listWorkOrders", { search }),
  workOrderItems: (workOrderId: number): Promise<WorkOrderItemsResult> =>
    ipcRenderer.invoke("lto:workOrderItems", { workOrderId }),
  remainingItems: (workOrderId: number): Promise<RemainingResult> =>
    ipcRenderer.invoke("lto:remainingItems", { workOrderId }),
  variantSerials: (variantId: number): Promise<SerialsResult> =>
    ipcRenderer.invoke("lto:variantSerials", { variantId }),
  postBasket: (input: PostInput): Promise<WriteResult> => ipcRenderer.invoke("lto:postBasket", input),
  addWorkOrder: (orderNo: string, unitId: number | null, description: string): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:addWorkOrder", { orderNo, unitId, description }),
  updateWorkOrder: (
    workOrderId: number,
    orderNo: string,
    unitId: number | null,
    description: string,
  ): Promise<WriteResult> => ipcRenderer.invoke("lto:updateWorkOrder", { workOrderId, orderNo, unitId, description }),
  deleteWorkOrder: (workOrderId: number): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:deleteWorkOrder", { workOrderId }),
  addWorkOrderItem: (workOrderId: number, variantId: number, quantity: number): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:addWorkOrderItem", { workOrderId, variantId, quantity }),
  updateWorkOrderItem: (itemId: number, quantity: number): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:updateWorkOrderItem", { itemId, quantity }),
  deleteWorkOrderItem: (itemId: number): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:deleteWorkOrderItem", { itemId }),
  summaryCard: (supplyNorm: string): Promise<SummaryResult> =>
    ipcRenderer.invoke("lto:summaryCard", { supplyNorm }),
  listPersonnel: (search: string, includeExcluded = true): Promise<PersonnelResult> =>
    ipcRenderer.invoke("lto:listPersonnel", { search, includeExcluded }),
  getPerson: (personId: number): Promise<PersonResult> => ipcRenderer.invoke("lto:getPerson", { personId }),
  personHoldings: (personId: number): Promise<HoldingsResult> =>
    ipcRenderer.invoke("lto:personHoldings", { personId }),
  personCard: (personId: number): Promise<CardResult> => ipcRenderer.invoke("lto:personCard", { personId }),
  addPerson: (person: PersonInput): Promise<WriteResult> => ipcRenderer.invoke("lto:addPerson", person),
  updatePerson: (personId: number, person: PersonInput): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:updatePerson", { personId, ...person }),
  setPersonStatus: (personId: number, status: string, orderExclude: string): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:setPersonStatus", { personId, status, orderExclude }),
  archivePerson: (personId: number): Promise<WriteResult> => ipcRenderer.invoke("lto:archivePerson", { personId }),
  issueToPerson: (input: PersonMoveInput): Promise<WriteResult> => ipcRenderer.invoke("lto:issueToPerson", input),
  issueFromPerson: (input: PersonMoveInput): Promise<WriteResult> => ipcRenderer.invoke("lto:issueFromPerson", input),
  returnFromPerson: (input: PersonMoveInput): Promise<WriteResult> =>
    ipcRenderer.invoke("lto:returnFromPerson", input),
};

contextBridge.exposeInMainWorld("lto", lto);
