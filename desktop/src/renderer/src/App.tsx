import { useEffect, useState } from "react";
import { UNSAFE_PortalProvider } from "react-aria/PortalProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Toaster } from "@/components/ui/toast";
import { overlayContainer } from "./components/ui/overlay-container";
import type { DatabaseGate, Role } from "../../shared/ipc";
import { LoginCard } from "./LoginCard";
import { AppTitlebar } from "./layout/AppTitlebar";
import { WarehouseShell } from "./layout/WarehouseShell";
import { Notice } from "./fields";

export function App() {
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  const [gate, setGate] = useState<DatabaseGate | null>(null);
  const [role, setRole] = useState<Role | null>(null);

  useEffect(() => {
    void Promise.all([window.lto.getDatabaseGate(), window.lto.getStoredSession()]).then(
      ([databaseGate, storedRole]) => {
        setGate(databaseGate);
        if (databaseGate.ok) {
          setRole(storedRole);
        }
      },
    );
  }, []);

  async function logout() {
    await window.lto.logout();
    setRole(null);
  }

  if (gate?.ok && role) {
    return (
      <div className={dark ? "dark h-full" : "h-full"}>
        <div className="shadcn h-full bg-background text-foreground">
          <UNSAFE_PortalProvider getContainer={overlayContainer}>
            <WarehouseShell role={role} dark={dark} onDark={setDark} onLogout={() => void logout()} />
            <Toaster />
          </UNSAFE_PortalProvider>
        </div>
      </div>
    );
  }

  return (
    <div className={dark ? "dark h-full" : "h-full"}>
      <div className="shadcn flex h-full flex-col bg-background text-foreground">
        <UNSAFE_PortalProvider getContainer={overlayContainer}>
          <AppTitlebar dark={dark} onDark={setDark} />
          <div className="flex flex-1 items-center justify-center bg-muted/30 p-6">
            {gate == null ? <p className="text-sm text-muted-foreground">Чтение схемы базы</p> : null}
            {gate && !gate.ok ? (
              <Card className="w-full max-w-md">
                <CardHeader>
                  <CardTitle>База не открыта</CardTitle>
                </CardHeader>
                <CardContent>
                  <Notice tone="bad" text={gate.message} />
                </CardContent>
              </Card>
            ) : null}
            {gate?.ok && !role ? <LoginCard needsFirstUser={gate.needsFirstUser} onSuccess={setRole} /> : null}
          </div>
          <Toaster />
        </UNSAFE_PortalProvider>
      </div>
    </div>
  );
}
