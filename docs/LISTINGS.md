# Листинги и публикация (F-20.3 / P2-9.3)

> [← README](../README.md) · [Индекс документации](README.md) · [STABILITY](STABILITY.md)

Чеклист ручной публикации (требует секретов мейнтейнера — в CI это шаги с гардом по env):

## npm: версия и dist-tag `latest`

Страница npm и `npm i sa-kit` всегда используют dist-tag `latest`. Prerelease (`0.0.5-alpha`)
публикуются с `--tag alpha` и **не** двигают `latest` — поэтому до стабильного релиза страница
показывает последнюю стабильную версию. Стабильный релиз (`0.0.5` и выше) публикуется без
`--tag`, переводит `latest` на новую версию и создаёт GitHub Release Latest. После публикации
`release.yml` запускает `scripts/verify-release-consistency.mjs`, который сверяет dist-tag,
README и GitHub Latest с `package.json`.

## GitHub Action (Marketplace)

- [ ] Корневой `action.yml` идентичен `action/action.yml` (проверяется action-physical-тестом); Marketplace требует `action.yml` в корне репозитория.
- [ ] Опубликовать релизный тег через Release workflow (provenance для npm).
- [ ] В настройках релиза/репозитория включить листинг в GitHub Marketplace (категория CI/CD), приложить README и логотип при наличии.

## VS Code расширение (Marketplace / Open VSX)

- [ ] Завести `VSCE_PAT` (Azure DevOps PAT издателя `deadsno`) и `OVSX_TOKEN` в секретах репозитория.
- [ ] Релизный workflow сам соберёт и опубликует VSIX при заданном `VSCE_PAT`
      (`vscode-extension: pnpm exec vsce publish`) и в Open VSX при заданном `OVSX_TOKEN`
      (`pnpm package:vsix` + `ovsx publish *.vsix`, шаги в `.github/workflows/release.yml`).
- [ ] Проверить листинг: описание из `vscode-extension/README.md`, иконка, скриншоты демо.

## MCP-сервер и LSP-клиенты

- [ ] Заявка в каталог MCP-серверов (modelcontextprotocol.io / PulseMCP): имя `sa-kit`, транспорт stdio + Streamable HTTP, tools `sa_*`.
- [ ] LSP: запись в списке клиентов (Neovim/Helix/Zed конфиги — сниппеты в `docs/INTEGRATION.md`).

## Spec Kit Extensions (F-24)

- [ ] Пакет расширения готов: `spec-kit-extension/` (schema 1.0, команда `speckit.sa-kit.lint`, hook `after_specify`).
- [ ] Подать заявку в каталог расширений Spec Kit (github/spec-kit extensions catalog).

## Сайт документации

- [ ] Включить GitHub Pages (Source: GitHub Actions); workflow `pages.yml` деплоит `docs/site/`.
