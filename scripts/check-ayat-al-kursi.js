"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync("public/ayat-al-kursi.html", "utf8");
const start = html.indexOf("<script>");
const end = html.indexOf("</script>", start);
if (start < 0 || end < 0 || html.indexOf("<script>", start + 1) >= 0) {
  throw new Error("Expected exactly one inline application script in Ayat al-Kursi page.");
}
new vm.Script(html.slice(start + 8, end), { filename: "public/ayat-al-kursi.html:inline-script" });
for (const required of [
  "reference=2%3A255", "fa.fooladvand", "fa.makarem", "fa.ghomshei",
  "abdul-basit-murattal-192kbps", "parhizgar-48kbps", "isCompleteAyatAlKursi", "recoverArabicFromSurah", "وهو العلي العظيم", "normalized.length>=200", "copyArabic"
]) if (!html.includes(required)) throw new Error("Missing required Ayat al-Kursi feature: " + required);
// The root index redirects to the calendar; the actual global navigation menu lives there.
const menu = fs.readFileSync("public/islamic-calendar.html", "utf8");
if (!menu.includes("/ayat-al-kursi.html")) throw new Error("Ayat al-Kursi is missing from the main menu.");
const sw = fs.readFileSync("public/sw.js", "utf8");
if (!sw.includes("/ayat-al-kursi.html") || !sw.includes("reference=2%3A255") || !sw.includes("/api/quran/surah?number=2&edition=quran-uthmani")) {
  throw new Error("Ayat al-Kursi offline assets are missing.");
}
console.log("Ayat al-Kursi page script, menu entry, reciters, translations, and offline assets validated.");
