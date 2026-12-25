"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "data", "mafatih");
const files = [
  "chapter-1-duas.json",
  "chapter-2-annual-acts.json",
  "chapter-3-ziyarat.json"
];
const chapters = files.flatMap(file => JSON.parse(
  fs.readFileSync(path.join(root, file), "utf8")
));
const sections = chapters.flatMap(chapter => chapter.sections || []);
const articles = sections.flatMap(section => section.articles || []);
const blocks = articles.flatMap(article => article.items || []);

test("bundled Mafatih corpus contains all three source chapters", () => {
  assert.equal(chapters.length, 3);
  assert.equal(sections.length, 63);
  assert.equal(articles.length, 326);
});

test("every Mafatih entry preserves its title, source href and ordered content", () => {
  for (const article of articles) {
    assert.ok(String(article.title || "").trim(), "article title is required");
    assert.ok(String(article.href || "").startsWith("/mafatih"), "source href is required");
    assert.ok(Array.isArray(article.items), "ordered content blocks are required");
    for (const block of article.items) {
      assert.ok(["Text", "Translate", "AboutText"].includes(block.type), "known content block type is required");
      assert.equal(typeof block.content, "string", "content must remain text");
    }
  }
});

test("Mafatih corpus preserves Arabic, published Persian translation and instructions", () => {
  const counts = blocks.reduce((result, block) => {
    result[block.type] = (result[block.type] || 0) + 1;
    return result;
  }, {});
  assert.equal(counts.Text, 4541);
  assert.equal(counts.Translate, 1626);
  assert.equal(counts.AboutText, 1028);
  assert.equal(blocks.length, 7195);
});
