import { readFileSync, writeFileSync } from "node:fs";
import { marked } from "marked";
import HTMLtoDOCX from "html-to-docx";

const mdPath = process.argv[2];
const outPath = process.argv[3];
const title = process.argv[4] || "Document";

const md = readFileSync(mdPath, "utf8");
const body = marked.parse(md, { mangle: false, headerIds: false });

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body { font-family: Calibri, Arial, sans-serif; font-size: 11pt; color: #222; }
  h1 { color: #0b5d3b; font-size: 22pt; }
  h2 { color: #0b5d3b; font-size: 16pt; }
  h3 { color: #14804a; font-size: 13pt; }
  h4 { color: #14804a; font-size: 11.5pt; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #888; padding: 5px 7px; font-size: 10pt; text-align: left; }
  th { background: #e8f3ec; }
  code { background: #f2f2f2; padding: 1px 3px; font-family: Consolas, monospace; }
  pre { background: #f6f6f6; padding: 8px; border: 1px solid #ddd; }
</style></head><body>${body}</body></html>`;

const buffer = await HTMLtoDOCX(html, null, {
  title,
  table: { row: { cantSplit: true } },
  footer: true,
  pageNumber: true,
  font: "Calibri",
});

writeFileSync(outPath, buffer);
console.log("WROTE " + outPath);
