// Пересобирает иконку вкладки public/logo.svg из того варианта логотипа, что выбран в src/config.ts.
// Запуск: npm run logo
import { createServer } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { LOGO_MARK } = await vite.ssrLoadModule('/src/config.ts');
  const marks = await vite.ssrLoadModule('/src/components/NetworkMarks.tsx');
  const Mark = { rings: marks.NetRings, original: marks.NetOriginal, mesh: marks.NetMesh }[LOGO_MARK];
  const accent = /--accent:\s*(#[0-9a-fA-F]{3,8})/.exec(readFileSync('src/theme/theme.css', 'utf8'))[1];
  const inner = renderToStaticMarkup(createElement(Mark, { size: 86, color: '#fff' })).replace('<svg ', '<svg x="7" y="7" ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="24" fill="${accent}"/>${inner}</svg>\n`;
  writeFileSync('public/logo.svg', svg);
  console.log(`public/logo.svg ← вариант «${LOGO_MARK}»`);
} finally {
  await vite.close();
}
