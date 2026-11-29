// Builds the browser page as one self-contained dist/client/index.html (single-file-page D1).
// GitHub Pages caches every file separately for 10 minutes, so a browser could combine a cached
// old app.js with a newer index.html. With the script and styles inlined, it can't.
//
//   node dist/tools/build-page.js      (run by `npm run build:client`)

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const STYLE_TAG = '<link rel="stylesheet" href="style.css">';
const SCRIPT_TAG = '<script type="module" src="app.js"></script>';

/**
 * Returns `html` with the stylesheet and script tags replaced by inline copies (D2).
 * Throws if either tag isn't there exactly once, or if the styles would end their block early.
 */
export function inlinePage(html: string, script: string, css: string): string {
  if (/<\/style/i.test(css)) throw new Error('style.css contains "</style", which would end the inline <style> early');
  // An inline script ends at the first "</script", in any case. Adding a backslash ("<\/script")
  // keeps the case and means the same in JavaScript strings and regular expressions.
  const safeScript = script.replace(/<\/script/gi, (match) => `<\\${match.slice(1)}`);
  const withStyle = replaceOnce(html, STYLE_TAG, `<style>\n${css}\n</style>`);
  return replaceOnce(withStyle, SCRIPT_TAG, `<script type="module">\n${safeScript}\n</script>`);
}

// A function replacer inserts `replacement` literally, so "$&" or "$'" in it stay as written.
function replaceOnce(text: string, tag: string, replacement: string): string {
  const count = text.split(tag).length - 1;
  if (count !== 1) throw new Error(`index.html must contain ${tag} exactly once (found ${count})`);
  return text.replace(tag, () => replacement);
}

function main(): void {
  const root = new URL('../../', import.meta.url); // compiled to dist/tools/
  const read = (file: string) => readFileSync(new URL(file, root), 'utf8');
  const page = inlinePage(read('client/index.html'), read('dist/client/app.js'), read('client/style.css'));
  writeFileSync(new URL('dist/client/index.html', root), page);
  rmSync(new URL('dist/client/app.js', root));
  console.log(`Wrote ${fileURLToPath(new URL('dist/client/index.html', root))} (${page.length} characters)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
