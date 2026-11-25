import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { Role } from "../../shared/ipc";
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
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>{needsFirstUser ? "Первый вход" : "Вход в систему"}</CardTitle>
        <CardDescription>
          {needsFirstUser
            ? "В базе ещё нет пользователей. Создайте учётную запись кладовщика. Роль «учёт» проводит операции. Роль «просмотр» можно добавить позже. Пароль должен быть не короче 8 символов."
            : "Введите данные своей учётной записи"}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Field label={needsFirstUser ? "Имя" : "Имя пользователя"}>
          <Input
            value={login}
            onChange={(event) => {
              setLogin(event.target.value);
              setError("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void submit();
              }
            }}
          />
        </Field>
        <Field label="Пароль">
          <Input
            type="password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setError("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void submit();
              }
            }}
          />
        </Field>
        {needsFirstUser ? (
          <Field label="Ещё раз">
            <Input
              type="password"
              value={password2}
              onChange={(event) => {
                setPassword2(event.target.value);
                setError("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  void submit();
                }
              }}
            />
          </Field>
        ) : null}
        <Notice tone="bad" text={error} />
        <Button disabled={pending} onClick={() => void submit()}>
          {needsFirstUser ? "Создать" : "Войти"}
        </Button>
      </CardContent>
    </Card>
  );
}
