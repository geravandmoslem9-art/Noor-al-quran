"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync("public/ayat-al-kursi.html", "utf8");
const scripts = [...html.matchAll(/<script>([\\s\\S]*?)<\\/script>/gi)];
if (scripts.length !== 1) throw new Error("Expected one inline application script in Ayat al-Kursi page.");
new vm.Script(scripts[0][1], { filename: "public/ayat-al-kursi.html:inline-script" });
for (const required of [
  'reference=2%3A255', 'fa.fooladvand', 'fa.makarem', 'fa.ghomshei',
  'abdul-basit-murattal-192kbps', 'parhizgar-48kbps'
]) if (!html.includes(required)) throw new Error("Missing required Ayat al-Kursi feature: " + required);
const menu = fs.readFileSync("public/index.html", "utf8");
if (!menu.includes('/ayat-al-kursi.html')) throw new Error("Ayat al-Kursi is missing from the main menu.");
const sw = fs.readFileSync("public/sw.js", "utf8");
if (!sw.includes('/ayat-al-kursi.html') || !sw.includes('reference=2%3A255')) throw new Error("Ayat al-Kursi offline assets are missing.");
console.log("Ayat al-Kursi page script, menu entry, reciters, translations, and offline assets validated.");
