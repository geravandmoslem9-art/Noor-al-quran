"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const root = "public/";
const pages = ["assistant.html", "neighbor.html", "safe.html", "truth.html", "child.html"];
const labels = ["دستیار هوشمند نور", "نور همسایه؛ کمک‌رسانی محله‌ای", "نور امن؛ درخواست کمک اضطراری", "حقیقت‌یاب نور", "نور کودک؛ قصه و آموزش"];
// The live home screen and its searchable menu are rendered by islamic-calendar.html.
const index = fs.readFileSync(root + "islamic-calendar.html", "utf8");
const sw = fs.readFileSync(root + "sw.js", "utf8");
if (!index.includes("menuSearch")) throw new Error("Searchable main menu missing");
if (!index.includes("<details") || !index.includes("menu-category")) throw new Error("Collapsible menu groups missing");
for (const label of labels) if (!index.includes(label)) throw new Error("Home quick access missing: " + label);
for (const page of pages) {
  const source = fs.readFileSync(root + page, "utf8");
  if (!source.includes('href="/"')) throw new Error("Home navigation missing in " + page);
  if (!sw.includes('"/' + page + '"')) throw new Error("Offline shell entry missing: " + page);
  const blocks = [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if (!blocks.length) throw new Error("No functional page script found: " + page);
  for (const block of blocks) new vm.Script(block[1], { filename: root + page + ":inline-script" });
}
const safe = fs.readFileSync(root + "safe.html", "utf8");
for (const term of ["getCurrentPosition", "maps.google.com", "sms:"]) if (!safe.includes(term)) throw new Error("Safety flow missing " + term);
const truth = fs.readFileSync(root + "truth.html", "utf8");
for (const term of ["/api/assistant/chat", "اطلاعات ناکافی", "نباید وانمود کنی"]) if (!truth.includes(term)) throw new Error("Truth checker guard missing " + term);
const neighbor = fs.readFileSync(root + "neighbor.html", "utf8");
for (const term of ["navigator.share", "clipboard.writeText", "محدوده تقریبی"]) if (!neighbor.includes(term)) throw new Error("Neighbor share/privacy flow missing " + term);
const child = fs.readFileSync(root + "child.html", "utf8");
for (const term of ["speechSynthesis", "زمان‌سنج", "همراهی والدین"]) if (!child.includes(term)) throw new Error("Child learning/safety feature missing " + term);
console.log("Noor super-app pages, inline scripts, navigation, privacy notes, and offline shell validated.");
