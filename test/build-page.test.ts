import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { inlinePage } from '../tools/build-page.js';

// The two tags the build step replaces, exactly as client/index.html writes them (single-file-page D2).
const STYLE_TAG = '<link rel="stylesheet" href="style.css">';
const SCRIPT_TAG = '<script type="module" src="app.js"></script>';
const PAGE = `<head>\n${STYLE_TAG}\n${SCRIPT_TAG}\n</head>\n<body></body>`;

describe('inlinePage', () => {
  test('inlines both the stylesheet and the script', () => {
    const out = inlinePage(PAGE, 'start();', 'body { color: red; }');
    assert.equal(out, '<head>\n<style>\nbody { color: red; }\n</style>\n<script type="module">\nstart();\n</script>\n</head>\n<body></body>');
  });

  test('escapes </script inside the script, ignoring case', () => {
    const out = inlinePage(PAGE, 'const a = "</script>"; const b = "</SCRIPT>";', '');
    assert.ok(out.includes('const a = "<\\/script>"; const b = "<\\/SCRIPT>";'));
    assert.equal(out.match(/<\/script/gi)?.length, 1, 'only the closing tag of the inline script remains');
  });

  test("inserts $& and $' from the script literally", () => {
    const script = "const s = \"$&\" + \"$'\" + \"$`\" + \"$$\";";
    const out = inlinePage(PAGE, script, 'a::after { content: "$&"; }');
    assert.ok(out.includes(script));
    assert.ok(out.includes('a::after { content: "$&"; }'));
  });

  for (const [name, tag] of [['stylesheet', STYLE_TAG], ['script', SCRIPT_TAG]] as const) {
    test(`throws when the ${name} tag is missing`, () => {
      assert.throws(() => inlinePage(PAGE.replace(tag, ''), '', ''), { message: `index.html must contain ${tag} exactly once (found 0)` });
    });

    test(`throws when the ${name} tag appears twice`, () => {
      assert.throws(() => inlinePage(PAGE.replace(tag, tag + tag), '', ''), { message: `index.html must contain ${tag} exactly once (found 2)` });
    });
  }

  test('throws when the stylesheet contains </style', () => {
    assert.throws(() => inlinePage(PAGE, '', 'a::after { content: "</STYLE>"; }'), /style\.css contains "<\/style"/);
  });
});
