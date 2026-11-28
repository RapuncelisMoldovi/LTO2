import { useState } from "react";
import { Check, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { Role } from "../../shared/ipc";
import iconUrl from "../../../resources/icon.ico";
import { Field, Notice } from "./fields";

export function LoginCard({
  needsFirstUser,
  onSuccess,
}: {
  needsFirstUser: boolean;
  onSuccess: (role: Role) => void;
}) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit() {
    setPending(true);
    setError("");
    try {
      const result = needsFirstUser
        ? await window.lto.createFirstUser(login, password, password2)
        : await window.lto.login(login, password);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setPassword("");
      setPassword2("");
      onSuccess(result.role);
    } catch {
      setError(needsFirstUser ? "Не удалось записать пользователя." : "Не удалось выполнить вход.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="grid w-full max-w-4xl gap-0 py-0 shadow-lg md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <section className="hidden flex-col justify-between gap-12 bg-muted/40 p-8 md:flex">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-background p-2 ring-1 ring-foreground/10">
            <img src={iconUrl} alt="" className="size-12" />
          </div>
          <div>
            <p className="text-lg font-semibold tracking-tight">ЛТО</p>
            <p className="text-sm text-muted-foreground">Вещевой склад</p>
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <p className="text-lg font-medium">Вся работа склада в одном окне.</p>
          <p className="text-sm text-muted-foreground">
            Остатки, выдача, наряды и карточки учёта - в одном рабочем контуре.
          </p>
        </div>
        <div className="flex flex-col gap-2 text-xs text-muted-foreground">
          <p className="flex items-center gap-2">
            <Check aria-hidden="true" className="size-4" />
            Данные остаются на этом компьютере
          </p>
          <p className="flex items-center gap-2">
            <LockKeyhole aria-hidden="true" className="size-4" />
            Доступ по учётной записи и роли
          </p>
        </div>
      </section>

      <section className="flex flex-col justify-center p-6 sm:p-8">
        <CardHeader className="px-0">
          <div className="mb-2 flex items-center gap-3 md:hidden">
            <img src={iconUrl} alt="" className="size-10" />
            <div>
              <p className="font-semibold">ЛТО</p>
              <p className="text-xs text-muted-foreground">Вещевой склад</p>
            </div>
          </div>
          <CardTitle className="text-xl font-semibold tracking-tight">
            {needsFirstUser ? "Создайте первую учётную запись" : "Вход в систему"}
          </CardTitle>
          <CardDescription>
            {needsFirstUser
              ? "Она получит роль «учёт» и сможет проводить операции. Роль «просмотр» можно добавить позже в разделе «Часть»."
              : "Введите данные своей учётной записи, чтобы продолжить работу."}
          </CardDescription>
        </CardHeader>
        <CardContent className="mt-6 px-0">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!pending) {
                void submit();
              }
            }}
          >
            <Field label="Имя пользователя">
              <Input
                autoFocus
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                disabled={pending}
                placeholder="Например, kladovshik"
                value={login}
                onChange={(event) => {
                  setLogin(event.target.value);
                  setError("");
                }}
              />
            </Field>
            <Field label="Пароль">
              <Input
                type="password"
                autoComplete={needsFirstUser ? "new-password" : "current-password"}
                disabled={pending}
                placeholder="Введите пароль"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError("");
                }}
              />
            </Field>
            {needsFirstUser ? (
              <Field label="Повторите пароль">
                <Input
                  type="password"
                  autoComplete="new-password"
                  disabled={pending}
                  placeholder="Введите пароль ещё раз"
                  value={password2}
                  onChange={(event) => {
                    setPassword2(event.target.value);
                    setError("");
                  }}
                />
              </Field>
            ) : null}
            {needsFirstUser ? (
              <p className="text-xs text-muted-foreground">Пароль должен быть не короче 8 символов.</p>
            ) : null}
            <Notice tone="bad" text={error} />
            <Button type="submit" size="lg" className="mt-1 w-full" disabled={pending} aria-busy={pending}>
              {pending ? <Spinner /> : null}
              {pending
                ? needsFirstUser ? "Создаю..." : "Вхожу..."
                : needsFirstUser ? "Создать" : "Войти"}
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              Сессия сохранится до перезагрузки компьютера.
            </p>
          </form>
        </CardContent>
      </section>
    </Card>
  );
}
