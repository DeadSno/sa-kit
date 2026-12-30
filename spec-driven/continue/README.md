# Continue: SA-Kit lint command

Добавьте в `~/.continue/commands.json` (или профиль Continue) команду из `commands.json`:

```json
{
  "name": "sa-kit-lint",
  "description": "Проверить требования SA-Kit и предложить исправления",
  "prompt": "Выполни `npx -y sa-kit lint specs`. При exit 1 покажи нарушения SA-STR-* и предложи правки; exit 2 сообщи как ошибку конфигурации; без ошибок подтверди, что гейт пройден."
}
```

Аргументы можно заменить на нужный путь (`docs`, `spec.md`, конкретный файл).
