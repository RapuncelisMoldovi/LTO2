import { useState } from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar";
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
import { NAV_GROUPS, navItem, type SectionId } from "./nav";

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
  const current = navItem(section);
  const canWrite = role === "учёт";

  function openSection(next: SectionId) {
    setSection(next);
  }

  return (
    <TooltipProvider>
      <SidebarProvider className="h-full min-h-0">
        <Sidebar collapsible="icon">
          <SidebarHeader>
            <div className="px-2 py-1.5 group-data-[collapsible=icon]:px-0">
              <div className="truncate text-sm font-semibold">ЛТО</div>
              <div className="truncate text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
                Вещевой склад
              </div>
            </div>
          </SidebarHeader>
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
          <SidebarFooter>
            <div className="truncate px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
              Роль: {role}
            </div>
          </SidebarFooter>
          <SidebarRail />
        </Sidebar>
        <SidebarInset className="min-h-0 overflow-hidden">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
            <SidebarTrigger />
            <div className="ml-auto flex items-center gap-2">
              <Button variant="ghost" size="icon" aria-label={dark ? "Светлая тема" : "Тёмная тема"} onClick={() => onDark(!dark)}>
                {dark ? <Sun /> : <Moon />}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="h-8">
                    {role}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{canWrite ? "Запись включена" : "Запись отключена"}</DropdownMenuLabel>
                  <DropdownMenuItem onClick={onLogout}>Выйти</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>
          <div className="shell-body">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">{current.title}</h1>
              <p className="text-sm text-muted-foreground">{current.description}</p>
            </div>
            {section === "overview" ? <OverviewPage onOpen={openSection} /> : null}
            {section === "nomenclature" ? <NomenclaturePage canWrite={canWrite} /> : null}
            {section === "units" ? <UnitsPage canWrite={canWrite} /> : null}
            {section === "norms" ? <NormsPage canWrite={canWrite} /> : null}
            {section === "part" ? <PartPage canWrite={canWrite} /> : null}
            {section === "stock" ? <StockPage canWrite={canWrite} /> : null}
            {section === "journal" ? <JournalPage canWrite={canWrite} /> : null}
            {section === "conduct" ? <ConductPage canWrite={canWrite} /> : null}
            {section === "orders" ? <WorkOrdersPage canWrite={canWrite} /> : null}
            {section === "personnel" ? <PersonnelPage canWrite={canWrite} /> : null}
            {section === "summary" ? <SummaryPage /> : null}
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
