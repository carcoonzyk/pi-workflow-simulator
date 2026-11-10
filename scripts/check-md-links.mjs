#!/usr/bin/env node
// 零依赖 md 相对链接检查器（DESIGN §3：check 段必过项）
// 扫描仓库内 *.md 的行内链接 [text](target)，校验相对路径目标存在。
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = process.cwd();
const SKIP = new Set(["node_modules", "dist", ".git"]);
const mdFiles = [];

function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".md")) mdFiles.push(p);
  }
}

walk(ROOT);

const broken = [];
const LINK_RE = /\[[^\]]*\]\(([^)\s]+)\)/g;

for (const file of mdFiles) {
  const content = readFileSync(file, "utf8");
  for (const m of content.matchAll(LINK_RE)) {
    const target = m[1];
    if (/^(https?:|mailto:|#|\/)/.test(target)) continue;
    const clean = target.split("#")[0];
    if (!clean) continue; // 纯锚点
    const abs = resolve(file, "..", clean);
    if (!existsSync(abs)) {
      broken.push(`${relative(ROOT, file)} -> ${target}`);
    }
  }
}

if (broken.length > 0) {
  console.error(`✗ ${broken.length} 个断链:`);
  for (const b of broken) console.error(`  ${b}`);
  process.exit(1);
}

console.log(`✓ md-links OK（${mdFiles.length} 个文件，无断链）`);
