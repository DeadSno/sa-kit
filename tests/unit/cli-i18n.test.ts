import { cliTranslate } from '../../src/cli/i18n.js';

describe('F-19.2: EN-каталог CLI-строк', () => {
  const samples = [
    'Проверить требования структурно (+ опционально семантически)',
    'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)',
    'учитывать markdown тест-кейсы (TC-разделы) как источники трасс',
    'Импортировать требования: openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx (формат определяется по --format или расширению)',
    'каталог назначения (по умолчанию spec, для --target — по фреймворку)',
    'sa-kit: --fix изменил файлов: 3',
    'sa-kit: предупреждение: файл превышает лимит 512000 байт и пропущен: big.md',
    'Неизвестный формат "x": ожидается text|json|sarif|html|badge|csv',
    'Файл уже существует: a.md (используйте --force)',
    'doctor: конфиг невалиден',
  ];
  it('переводит команды/опции/ошибки без кириллицы, в том числе после переноса строки', () => {
    for (const s of samples) {
      const wrapped = s.replace(' ', '\n                            ');
      expect(cliTranslate(wrapped, 'en')).not.toMatch(/[А-Яа-яЁё]/);
    }
  });

  it('локаль ru не меняет текст', () => {
    expect(cliTranslate('Список правил', 'ru')).toBe('Список правил');
  });
});
