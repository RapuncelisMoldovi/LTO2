/// <reference types="vite/client" />

import type {
  DatabaseGate,
  ItemInput,
  JournalOperationResult,
  JournalAttachmentAddResult,
  JournalAttachmentContentResult,
  JournalAttachmentsResult,
  JournalQuery,
  JournalExportResult,
  StockExportResult,
  CardExportResult,
  JournalResult,
  ReverseTargetInput,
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
} from "../../shared/ipc";

declare global {
  interface Window {
    lto: {
      minimizeWindow: () => Promise<void>;
      toggleWindowMaximize: () => Promise<boolean>;
      isWindowMaximized: () => Promise<boolean>;
      closeWindow: () => Promise<void>;
      onWindowMaximizedChange: (callback: (maximized: boolean) => void) => () => void;
      getDatabaseGate: () => Promise<DatabaseGate>;
      getStoredSession: () => Promise<Role | null>;
      login: (login: string, password: string) => Promise<LoginResult>;
      createFirstUser: (login: string, password: string, password2: string) => Promise<LoginResult>;
      listUsers: () => Promise<UsersResult>;
      addUser: (login: string, password: string, role: string) => Promise<WriteResult>;
      logout: () => Promise<{ ok: true }>;
      overview: (query: JournalQuery) => Promise<OverviewResult>;
      listStock: (search: string) => Promise<StockResult>;
      itemHistory: (input: { itemId: number; variantId: number | null }) => Promise<ItemHistoryResult>;
      listUnits: () => Promise<UnitsResult>;
      listJournal: (query: JournalQuery) => Promise<JournalResult>;
      exportJournalExcel: (query: JournalQuery) => Promise<JournalExportResult>;
      exportJournalPdf: (query: JournalQuery) => Promise<JournalExportResult>;
      exportStockExcel: () => Promise<StockExportResult>;
      exportStockPdf: () => Promise<StockExportResult>;
      exportPersonCardsPdf: (payload: {
        scope: "all" | "ids";
        ids?: number[];
        defaultName: string;
      }) => Promise<CardExportResult>;
      listNomenclature: (category: string) => Promise<NomenclatureResult>;
      importNomenclatureExcel: (category: string) => Promise<NomenclatureImportResult>;
      createItem: (input: ItemInput) => Promise<WriteResult>;
      updateItem: (itemId: number, input: ItemInput) => Promise<WriteResult>;
      deleteItem: (itemId: number) => Promise<WriteResult>;
      addVariant: (itemId: number, sizeName: string, fullCode: string) => Promise<WriteResult>;
      updateVariant: (variantId: number, sizeName: string, fullCode: string) => Promise<WriteResult>;
      deleteVariant: (variantId: number) => Promise<WriteResult>;
      listNormChoices: () => Promise<NormChoicesResult>;
      listNorms: (supplyNorm: string, climate: string) => Promise<NormsResult>;
      importNormsExcel: (supplyNorm: string) => Promise<NormsImportResult>;
      importPersonnelExcel: () => Promise<PersonnelImportResult>;
      pickStockImport: () => Promise<StockImportPick>;
      importStockExcel: (payload: { path: string; docName: string; unitId: number }) => Promise<StockImportResult>;
      unitSettings: () => Promise<UnitSettingsResult>;
      addUnit: (name: string) => Promise<WriteResult>;
      deleteUnit: (unitId: number) => Promise<WriteResult>;
      setNorm: (
        itemId: number,
        supplyNorm: string,
        climate: string,
        quantity: number,
        wearYears: number | null,
      ) => Promise<WriteResult>;
      deleteNorm: (normId: number) => Promise<WriteResult>;
      savePart: (unitNumber: string, climate: string) => Promise<WriteResult>;
      listJournalAttachments: (target: ReverseTargetInput) => Promise<JournalAttachmentsResult>;
      addJournalAttachments: (target: ReverseTargetInput) => Promise<JournalAttachmentAddResult>;
      journalAttachmentContent: (id: number) => Promise<JournalAttachmentContentResult>;
      journalOperation: (target: ReverseTargetInput) => Promise<JournalOperationResult>;
      reversePosting: (target: ReverseTargetInput) => Promise<WriteResult>;
      searchVariants: (text: string, onlyInStock: boolean) => Promise<VariantSearchResult>;
      recentVariants: () => Promise<VariantSearchResult>;
      listWorkOrders: (search: string) => Promise<WorkOrdersResult>;
      workOrderItems: (workOrderId: number) => Promise<WorkOrderItemsResult>;
      remainingItems: (workOrderId: number) => Promise<RemainingResult>;
      variantSerials: (variantId: number) => Promise<SerialsResult>;
      postBasket: (input: PostInput) => Promise<WriteResult>;
      addWorkOrder: (orderNo: string, unitId: number | null, description: string) => Promise<WriteResult>;
      updateWorkOrder: (
        workOrderId: number,
        orderNo: string,
        unitId: number | null,
        description: string,
      ) => Promise<WriteResult>;
      deleteWorkOrder: (workOrderId: number) => Promise<WriteResult>;
      addWorkOrderItem: (workOrderId: number, variantId: number, quantity: number) => Promise<WriteResult>;
      updateWorkOrderItem: (itemId: number, quantity: number) => Promise<WriteResult>;
      deleteWorkOrderItem: (itemId: number) => Promise<WriteResult>;
      summaryCard: (supplyNorm: string) => Promise<SummaryResult>;
      listPersonnel: (search: string, includeExcluded?: boolean) => Promise<PersonnelResult>;
      getPerson: (personId: number) => Promise<PersonResult>;
      personHoldings: (personId: number) => Promise<HoldingsResult>;
      personCard: (personId: number) => Promise<CardResult>;
      addPerson: (person: PersonInput) => Promise<WriteResult>;
      updatePerson: (personId: number, person: PersonInput) => Promise<WriteResult>;
      setPersonStatus: (personId: number, status: string, orderExclude: string) => Promise<WriteResult>;
      archivePerson: (personId: number) => Promise<WriteResult>;
      issueToPerson: (input: PersonMoveInput) => Promise<WriteResult>;
      issueFromPerson: (input: PersonMoveInput) => Promise<WriteResult>;
      returnFromPerson: (input: PersonMoveInput) => Promise<WriteResult>;
    };
  }
}

export {};
