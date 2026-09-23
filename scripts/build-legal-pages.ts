// Builds the public web versions of the Privacy Policy and Terms of
// Service from legal.ts - the same source the in-app legal screen renders -
// so the hosted pages can never drift from what the app shows.
//
//   npm run build:legal                 -> legal-site/*.html
//   npm run build:legal -- --allow-draft  (preview while placeholders remain)
//
// Both app stores need the privacy policy at a public URL. Deploy the
// legal-site/ folder to any static host; see the README.
import { mkdirSync, writeFileSync } from 'node:fs';
import { LEGAL_DOCS, type LegalDoc } from '../legal.ts';

const OUT_DIR = 'legal-site';
const allowDraft = process.argv.includes('--allow-draft');

// Refuse to build publishable pages while any [BRACKETED] placeholder is
// left - publishing "[LEGAL ENTITY NAME]" to the world is worse than not
// publishing yet.
const placeholders = new Set<string>();
for (const doc of Object.values(LEGAL_DOCS)) {
  for (const text of [doc.lastUpdated, ...doc.sections.flatMap((sec) => [sec.heading, sec.body])]) {
    for (const match of text.matchAll(/\[[^\]]+\]/g)) placeholders.add(match[0]);
  }
}
if (placeholders.size && !allowDraft) {
  console.error(`legal.ts still has ${placeholders.size} placeholder(s) to fill in before publishing:`);
  for (const p of placeholders) console.error(`  ${p}`);
  console.error('Re-run with --allow-draft to build a preview anyway.');
  process.exit(1);
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Section bodies are plain text: blank lines separate paragraphs, and runs
// of lines starting with "• " are lists.
function bodyToHtml(body: string): string {
  return body
    .split('\n\n')
    .map((block) => {
      const lines = block.split('\n');
      const out: string[] = [];
      let list: string[] = [];
      const flush = () => {
        if (list.length) out.push(`<ul>${list.map((li) => `<li>${escapeHtml(li)}</li>`).join('')}</ul>`);
        list = [];
      };
      for (const line of lines) {
        if (line.startsWith('• ')) list.push(line.slice(2));
        else {
          flush();
          out.push(`<p>${escapeHtml(line)}</p>`);
        }
      }
      flush();
      return out.join('\n');
    })
    .join('\n');
}

function page(doc: LegalDoc, otherHref: string, otherTitle: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(doc.title)} - CasaRentPay</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.6; color: #1f2937; background: #fff; margin: 0; padding: 32px 20px; }
  main { max-width: 720px; margin: 0 auto; }
  h1 { font-size: 1.9rem; margin: 0 0 4px; }
  h2 { font-size: 1.15rem; margin: 32px 0 8px; }
  .updated, footer { color: #6b7280; font-size: 0.9rem; }
  footer { margin-top: 48px; border-top: 1px solid #e5e7eb; padding-top: 16px; }
  a { color: #6d28d9; }
  ${allowDraft && placeholders.size ? '.draft { background: #fef3c7; padding: 8px 12px; border-radius: 6px; }' : ''}
</style>
</head>
<body>
<main>
${allowDraft && placeholders.size ? '<p class="draft">Draft preview - not yet in effect.</p>' : ''}
<h1>${escapeHtml(doc.title)}</h1>
<p class="updated">Last updated: ${escapeHtml(doc.lastUpdated)}</p>
${doc.sections.map((sec) => `<h2>${escapeHtml(sec.heading)}</h2>\n${bodyToHtml(sec.body)}`).join('\n')}
<footer>CasaRentPay · <a href="${otherHref}">${escapeHtml(otherTitle)}</a></footer>
</main>
</body>
</html>
`;
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(`${OUT_DIR}/privacy.html`, page(LEGAL_DOCS.privacy, 'terms.html', LEGAL_DOCS.terms.title));
writeFileSync(`${OUT_DIR}/terms.html`, page(LEGAL_DOCS.terms, 'privacy.html', LEGAL_DOCS.privacy.title));
writeFileSync(
  `${OUT_DIR}/index.html`,
  `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=privacy.html"><a href="privacy.html">Privacy Policy</a>\n`,
);
console.log(`Wrote ${OUT_DIR}/privacy.html, terms.html, index.html${placeholders.size ? ' (DRAFT)' : ''}`);
