"use strict";
const fs = require("node:fs");
const vm = require("node:vm");

const pages = [
  "public/islamic-encyclopedia.html",
  "public/encyclopedia.html",
  "public/knowledge-hub.html",
  "public/heritage-library.html"
];

for (const file of pages) {
  const html = fs.readFileSync(file, "utf8");
  const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(match => !/\bsrc\s*=/.test(match[1]));
  if (!inlineScripts.length) throw new Error("No inline scripts found in " + file);
  inlineScripts.forEach((match, index) => {
    new vm.Script(match[2], { filename: file + "#inline-" + index });
  });
}

const atlas = JSON.parse(fs.readFileSync("public/data/encyclopedia-atlas.json", "utf8"));
const imamIds = [
  "imam-ali", "imam-hasan", "imam-husayn", "imam-sajjad",
  "imam-baqir", "imam-sadiq", "imam-kazim", "imam-rida",
  "imam-jawad", "imam-hadi", "imam-askari", "imam-mahdi"
];
for (const id of imamIds) {
  const entry = atlas.entries.find(item => item.id === id);
  if (!entry || !Array.isArray(entry.sections) || entry.sections.length === 0) {
    throw new Error("Missing Imam profile or detail sections: " + id);
  }
}

const heritage = fs.readFileSync("public/heritage-library.html", "utf8");
const encyclopedia = fs.readFileSync("public/encyclopedia.html", "utf8");
for (const id of imamIds) {
  if (!heritage.includes('"' + id + '"') || !heritage.includes('encodeURIComponent(p[3])')) {
    throw new Error("Heritage profile linking check failed: " + id);
  }
  if (!encyclopedia.includes('/islamic-encyclopedia.html?entry=' + id)) {
    throw new Error("Encyclopedia card does not open the profile: " + id);
  }
}

const knowledge = JSON.parse(fs.readFileSync("public/data/islamic-knowledge.json", "utf8"));
if (!Array.isArray(knowledge.entries) || !knowledge.entries.length ||
    !Array.isArray(knowledge.categories) || !knowledge.categories.length) {
  throw new Error("Islamic knowledge bank is empty or malformed.");
}

console.log("Embedded page scripts, knowledge bank, and all 12 Imam profiles validated.");
