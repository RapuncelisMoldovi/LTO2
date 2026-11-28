import { useEffect, useState } from "react";
import { Copy, Minus, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarGroup,
  MenubarItem,
  MenubarLabel,
  MenubarMenu,
  MenubarRadioGroup,
  MenubarRadioItem,
  MenubarSeparator,
  MenubarTrigger,
} from "@/components/ui/menubar";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import type { Role } from "../../../shared/ipc";
import iconUrl from "../../../../resources/icon.ico";
import { NAV_GROUPS, type SectionId } from "./nav";

function SidebarButton() {
  const { open } = useSidebar();
  const label = open ? "Свернуть панель" : "Развернуть панель";
  return <SidebarTrigger aria-label={label} title={label} />;
}

function SidebarMenuToggle() {
  const { open, toggleSidebar } = useSidebar();
  return (
    <MenubarCheckboxItem
      checked={open}
      closeOnClick
      onCheckedChange={(checked) => {
        if (checked !== open) {
          toggleSidebar();
        }
      }}
    >
      Боковая панель
    </MenubarCheckboxItem>
  );
}

function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    void window.lto.isWindowMaximized().then(setMaximized);
    return window.lto.onWindowMaximizedChange(setMaximized);
  }, []);

  return (
    <div className="app-no-drag flex items-center" aria-label="Управление окном">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="h-10 w-11 rounded-none"
        aria-label="Свернуть окно"
        title="Свернуть"
        onClick={() => void window.lto.minimizeWindow()}
      >
        <Minus />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="h-10 w-11 rounded-none"
        aria-label={maximized ? "Восстановить окно" : "Развернуть окно"}
        title={maximized ? "Восстановить" : "Развернуть"}
        onClick={() => void window.lto.toggleWindowMaximize().then(setMaximized)}
      >
        {maximized ? <Copy /> : <Square />}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="h-10 w-11 rounded-none hover:bg-destructive hover:text-background"
        aria-label="Закрыть окно"
        title="Закрыть"
        onClick={() => void window.lto.closeWindow()}
      >
        <X />
      </Button>
    </div>
  );
}

export function AppTitlebar({
  dark,
  onDark,
  role,
  onLogout,
  onNavigate,
  showSidebar = false,
}: {
  dark: boolean;
  onDark: (value: boolean) => void;
  role?: Role;
  onLogout?: () => void;
  onNavigate?: (section: SectionId) => void;
  showSidebar?: boolean;
}) {
  const [aboutOpen, setAboutOpen] = useState(false);

  return (
    <>
      <div
        className="app-titlebar flex h-10 shrink-0 items-center gap-1 border-b bg-background px-2"
        onDoubleClick={(event) => {
          if (!(event.target instanceof Element) || !event.target.closest(".app-no-drag")) {
            void window.lto.toggleWindowMaximize();
          }
        }}
      >
        <div className="flex items-center gap-2 pl-1">
          <img src={iconUrl} alt="" draggable={false} className="size-5 shrink-0 object-contain" />
          <span className="text-sm font-semibold">ЛТО</span>
        </div>
        {showSidebar ? (
          <div className="app-no-drag ml-1">
            <SidebarButton />
          </div>
        ) : null}
        <div className="app-no-drag ml-1">
          <Menubar aria-label="Главное меню">
            <MenubarMenu>
              <MenubarTrigger>Файл</MenubarTrigger>
              <MenubarContent>
                {onLogout ? <MenubarItem onClick={onLogout}>Выйти из учётной записи</MenubarItem> : null}
                {onLogout ? <MenubarSeparator /> : null}
                <MenubarItem onClick={() => void window.lto.closeWindow()}>Закрыть программу</MenubarItem>
              </MenubarContent>
            </MenubarMenu>
            {onNavigate ? (
              <MenubarMenu>
                <MenubarTrigger>Разделы</MenubarTrigger>
                <MenubarContent>
                  {NAV_GROUPS.map((group) => (
                    <MenubarGroup key={group.title}>
                      <MenubarLabel>{group.title}</MenubarLabel>
                      {group.items.map((item) => (
                        <MenubarItem key={item.id} onClick={() => onNavigate(item.id)}>
                          <item.icon />
                          {item.title}
                        </MenubarItem>
                      ))}
                    </MenubarGroup>
                  ))}
                </MenubarContent>
              </MenubarMenu>
            ) : null}
            <MenubarMenu>
              <MenubarTrigger>Вид</MenubarTrigger>
              <MenubarContent>
                {showSidebar ? <SidebarMenuToggle /> : null}
                {showSidebar ? <MenubarSeparator /> : null}
                <MenubarRadioGroup value={dark ? "dark" : "light"} onValueChange={(value) => onDark(value === "dark")}>
                  <MenubarRadioItem value="light" closeOnClick>
                    Светлая тема
                  </MenubarRadioItem>
                  <MenubarRadioItem value="dark" closeOnClick>
                    Тёмная тема
                  </MenubarRadioItem>
                </MenubarRadioGroup>
              </MenubarContent>
            </MenubarMenu>
            <MenubarMenu>
              <MenubarTrigger>Справка</MenubarTrigger>
              <MenubarContent>
                <MenubarItem onClick={() => setAboutOpen(true)}>О программе</MenubarItem>
              </MenubarContent>
            </MenubarMenu>
          </Menubar>
        </div>
        {role ? (
          <span className="ml-auto pr-2 text-xs text-muted-foreground" title={`Роль: ${role}`}>
            {role}
          </span>
        ) : (
          <span className="ml-auto" />
        )}
        <WindowControls />
      </div>
      <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>ЛТО</DialogTitle>
            <DialogDescription>
              Настольное приложение для учёта имущества, остатков, выдачи и норм снабжения.
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    </>
  );
}
