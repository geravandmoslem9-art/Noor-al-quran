const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const dataDir = path.join(__dirname, "..", "public", "data");
const asbab = JSON.parse(fs.readFileSync(path.join(dataDir, "asbab.json"), "utf8"));
const hadith = JSON.parse(fs.readFileSync(path.join(dataDir, "hadith.json"), "utf8"));
const index = JSON.parse(fs.readFileSync(path.join(dataDir, "verse-research-index.json"), "utf8"));
const surahCounts = [7,286,200,176,120,165,206,75,129,109,123,111,43,52,99,128,111,110,98,135,112,78,118,64,77,227,93,88,69,60,34,30,73,54,45,83,182,88,75,85,54,53,89,59,37,35,38,29,18,45,60,49,62,55,78,96,29,22,24,13,14,11,11,18,12,12,30,52,52,44,28,28,20,56,40,31,50,40,46,42,29,19,36,25,22,17,19,26,30,20,15,21,11,8,8,19,5,8,8,11,11,8,3,9,5,4,7,3,6,3,5,4,5,6];

function parseReferences(value) {
  const refs = [];
  for (const part of String(value || "").split(";")) {
    const match = part.trim().match(/^(\d{1,3}):(\d{1,3})(?:-(\d{1,3}))?$/);
    if (!match) continue;
    const surah = Number(match[1]);
    const first = Number(match[2]);
    const last = Number(match[3] || match[2]);
    assert.ok(surah >= 1 && surah <= 114, "surah out of range: " + part);
    assert.ok(first >= 1 && last >= first && last <= surahCounts[surah - 1], "ayah range out of bounds: " + part);
    for (let ayah = first; ayah <= last; ayah++) refs.push(surah + ":" + ayah);
  }
  assert.ok(refs.length > 0, "missing or invalid verse reference: " + value);
  return refs;
}
function countRefs(items, getReference) {
  const counts = new Map();
  for (const item of items) {
    const value = getReference(item);
    // Thematic narrations may legitimately have no direct Quran-verse link.
    if (!String(value || "").trim()) continue;
    for (const ref of parseReferences(value)) {
      counts.set(ref, (counts.get(ref) || 0) + 1);
    }
  }
  return counts;
}
const asbabItems = (asbab.surahs || []).flatMap(surah => surah.reports || []);
const asbabCounts = countRefs(asbabItems, item => item.verse);
const hadithCounts = countRefs(hadith.records || [], item => item.verse);

test("Quran research index contains exactly 6,236 unique valid verses", () => {
  const expected = surahCounts.reduce((sum, count) => sum + count, 0);
  assert.equal(expected, 6236);
  assert.equal(index.totalVerses, 6236);
  assert.equal(index.verses.length, 6236);
  const refs = new Set(index.verses.map(item => item.reference));
  assert.equal(refs.size, 6236);
  for (const item of index.verses) assert.ok(parseReferences(item.reference).length === 1);
});

test("Asbab reports have source, scope, and explicit reliability notes", () => {
  assert.ok(asbabItems.length > 0);
  for (const item of asbabItems) {
    parseReferences(item.verse);
    for (const field of ["summary", "source", "reliability", "scope"]) {
      assert.equal(typeof item[field], "string", item.verse + " missing " + field);
      assert.ok(item[field].trim(), item.verse + " empty " + field);
    }
    if (item.sourceUrl) {
      assert.match(item.sourceUrl, /^https:\/\//, item.verse + " has an invalid source URL");
    }
  }
});

test("Hadith records retain source locator and verification status", () => {
  assert.ok((hadith.records || []).length > 0);
  const ids = new Set();
  for (const item of hadith.records) {
    // A blank verse means this narration is not explicitly linked to a Quran verse.
    // Do not invent a verse reference merely to include it in the research index.
    if (String(item.verse || "").trim()) parseReferences(item.verse);
    assert.ok(item.id && !ids.has(item.id), "missing or duplicate hadith id: " + item.id);
    ids.add(item.id);
    for (const field of ["summary", "sourceBook", "sourceLocator", "chainStatus", "verificationStatus", "narratorChain", "researchNote", "sourceUrl"]) {
      assert.equal(typeof item[field], "string", item.id + " missing " + field);
      assert.ok(item[field].trim(), item.id + " empty " + field);
    }
    assert.match(item.sourceUrl, /^https:\/\//, item.id + " has an invalid source URL");
  }
});

test("Verse index counts match every recorded multi-range research reference", () => {
  const indexed = new Map(index.verses.map(item => [item.reference, item]));
  for (const [reference, count] of asbabCounts) {
    const item = indexed.get(reference);
    assert.ok(item, "asbab reference absent from index: " + reference);
    assert.equal(item.asbabReportCount, count, "asbab count mismatch: " + reference);
    assert.equal(item.asbabStatus, "reported_needs_verification");
  }
  for (const [reference, count] of hadithCounts) {
    const item = indexed.get(reference);
    assert.ok(item, "hadith reference absent from index: " + reference);
    assert.equal(item.hadithReportCount, count, "hadith count mismatch: " + reference);
    assert.equal(item.hadithStatus, "reported_needs_verification");
  }
  for (const [reference, item] of indexed) {
    assert.equal(item.asbabReportCount || 0, asbabCounts.get(reference) || 0, "stale asbab count: " + reference);
    assert.equal(item.hadithReportCount || 0, hadithCounts.get(reference) || 0, "stale hadith count: " + reference);
  }
});
