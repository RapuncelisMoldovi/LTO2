import { useEffect, useState, type ReactNode } from "react";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
  SidebarRail,
} from "@/components/ui/sidebar";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Role } from "../../../shared/ipc";
import { ConductPage } from "../ConductPage";
import { JournalPage } from "../JournalPage";
import { NomenclaturePage } from "../NomenclaturePage";
import { OverviewPage } from "../OverviewPage";
import { PersonnelPage } from "../PersonnelPage";
import { NormsPage, PartPage, UnitsPage } from "../ReferencePages";
import { StockPage } from "../StockPage";
import { SummaryPage } from "../SummaryPage";
import { WorkOrdersPage } from "../WorkOrdersPage";
import { ItemHistoryPage, type HistoryTarget } from "../ItemHistoryPage";
import { AppTitlebar } from "./AppTitlebar";
import { NAV_GROUPS, navItem, type SectionId } from "./nav";

function CloseMobileSidebar({ section }: { section: SectionId }) {
  const { isMobile, setOpenMobile } = useSidebar();
  useEffect(() => {
    if (isMobile) {
      setOpenMobile(false);
    }
  }, [isMobile, section, setOpenMobile]);
  return null;
}

export function WarehouseShell({
  role,
  dark,
  onDark,
  onLogout,
}: {
  role: Role;
  dark: boolean;
  onDark: (value: boolean) => void;
  onLogout: () => void;
}) {
  const [section, setSection] = useState<SectionId>("overview");
  const [conductMode, setConductMode] = useState<"in" | "out">("in");
  const [conductPosting, setConductPosting] = useState(false);
  const [conductRequisitesOpen, setConductRequisitesOpen] = useState(true);
  const [historyTarget, setHistoryTarget] = useState<HistoryTarget | null>(null);
  const [pageHeaderActions, setPageHeaderActions] = useState<ReactNode>(null);
  const current = navItem(section);
  const canWrite = role === "учёт";

  function openSection(next: SectionId) {
    setSection(next);
  }

  function openHistory(target: HistoryTarget) {
    setHistoryTarget(target);
    openSection("history");
  }

  return (
    <TooltipProvider>
      <SidebarProvider className="h-full min-h-0 flex-col">
        <CloseMobileSidebar section={section} />
        <AppTitlebar
          dark={dark}
          onDark={onDark}
          role={role}
          onLogout={onLogout}
          onNavigate={openSection}
          showSidebar
        />
        <div className="flex min-h-0 flex-1">
          <Sidebar collapsible="icon" className="top-10 h-[calc(100svh-2.5rem)]">
            <SidebarContent>
              {NAV_GROUPS.map((group) => (
                <SidebarGroup key={group.title}>
                  <SidebarGroupLabel>{group.title}</SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.items.map((item) => (
                        <SidebarMenuItem key={item.id}>
                          <SidebarMenuButton
                            isActive={item.id === section}
                            tooltip={item.title}
                            onClick={() => openSection(item.id)}
                          >
                            <item.icon />
                            <span>{item.title}</span>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
            </SidebarContent>
            <SidebarRail />
          </Sidebar>
        <SidebarInset className="min-h-0 overflow-hidden">
          <div className="shell-body">
            <div className="conduct-header">
              <div className="flex items-center gap-4">
                <h1 className="text-2xl font-semibold tracking-tight">{current.title}</h1>
                {pageHeaderActions}
              </div>
              {section === "conduct" ? (
                <RadioGroup
                  aria-label="Тип операции"
                  value={conductMode}
                  onValueChange={(value) => setConductMode(value === "out" ? "out" : "in")}
                  disabled={conductPosting}
                  className="mt-3 flex items-center gap-4"
                >
                  <div className="flex items-center gap-2">
                    <RadioGroupItem id="conduct-in" value="in" disabled={conductPosting} />
                    <Label htmlFor="conduct-in">Приход</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem id="conduct-out" value="out" disabled={conductPosting} />
                    <Label htmlFor="conduct-out">Выдача</Label>
                  </div>
                </RadioGroup>
              ) : null}
              {current.description ? (
                <p className="mt-1 text-sm text-muted-foreground">{current.description}</p>
              ) : null}
            </div>
            {section === "overview" ? <OverviewPage onOpen={openSection} /> : null}
            {section === "nomenclature" ? <NomenclaturePage canWrite={canWrite} onHeaderActions={setPageHeaderActions} /> : null}
            {section === "units" ? <UnitsPage canWrite={canWrite} /> : null}
            {section === "norms" ? <NormsPage canWrite={canWrite} onHeaderActions={setPageHeaderActions} /> : null}
            {section === "part" ? <PartPage canWrite={canWrite} /> : null}
            {section === "stock" ? (
              <StockPage canWrite={canWrite} onOpenHistory={openHistory} onHeaderActions={setPageHeaderActions} />
            ) : null}
            {section === "history" && historyTarget ? (
              <ItemHistoryPage
                target={historyTarget}
                onBack={() => {
                  setHistoryTarget(null);
                  setSection("stock");
                }}
              />
            ) : null}
            {section === "journal" ? <JournalPage canWrite={canWrite} onHeaderActions={setPageHeaderActions} /> : null}
            {section === "conduct" ? (
              <ConductPage
                canWrite={canWrite}
                mode={conductMode}
                posting={conductPosting}
                setPosting={setConductPosting}
                onHeaderActions={setPageHeaderActions}
                onRequisitesOpenChange={setConductRequisitesOpen}
              />
            ) : null}
            {section === "orders" ? <WorkOrdersPage canWrite={canWrite} /> : null}
            {section === "personnel" ? <PersonnelPage canWrite={canWrite} onHeaderActions={setPageHeaderActions} /> : null}
            {section === "summary" ? <SummaryPage /> : null}
          </div>
        </SidebarInset>
        </div>
      </SidebarProvider>
    </TooltipProvider>
  );
}
