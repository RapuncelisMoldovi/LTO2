import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { DatabaseGate, Role } from "../../shared/ipc";
import { LoginCard } from "./LoginCard";
import { WarehouseShell } from "./layout/WarehouseShell";

export function App() {
  const [dark, setDark] = useState(false);
  const [gate, setGate] = useState<DatabaseGate | null>(null);
  const [role, setRole] = useState<Role | null>(null);

  useEffect(() => {
    void window.lto.getDatabaseGate().then(setGate);
  }, []);

  async function logout() {
    await window.lto.logout();
    setRole(null);
  }

  const themeButton = (
    <Button variant="ghost" size="icon" aria-label={dark ? "Светлая тема" : "Тёмная тема"} onClick={() => setDark(!dark)}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  );

  if (gate?.ok && role) {
    return (
      <div className={dark ? "dark h-full" : "h-full"}>
        <div className="shadcn h-full bg-background text-foreground">
          <WarehouseShell role={role} dark={dark} onDark={setDark} onLogout={() => void logout()} />
        </div>
      </div>
    );
  }

  return (
    <div className={dark ? "dark h-full" : "h-full"}>
      <div className="shadcn flex h-full flex-col bg-background text-foreground">
        <div className="flex justify-end p-4">{themeButton}</div>
        <div className="flex flex-1 items-center justify-center p-6">
          {gate == null ? <p className="text-sm text-muted-foreground">Чтение схемы базы</p> : null}
          {gate && !gate.ok ? (
            <Card className="w-full max-w-md">
              <CardHeader>
                <CardTitle>База не открыта</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-destructive">{gate.message}</p>
              </CardContent>
            </Card>
          ) : null}
          {gate?.ok && !role ? <LoginCard needsFirstUser={gate.needsFirstUser} onSuccess={setRole} /> : null}
        </div>
      </div>
    </div>
  );
}
