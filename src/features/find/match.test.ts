import { describe, expect, it } from "vitest";
import { findExactMatches, findFuzzyMatches, findTextMatches } from "./match";

describe("findTextMatches", () => {
  it("returns empty for empty query", () => {
    expect(findTextMatches("hello world", "", { caseSensitive: false, wholeWord: false, fuzzy: false })).toEqual([]);
    expect(findTextMatches("hello world", "", { caseSensitive: false, wholeWord: false, fuzzy: true })).toEqual([]);
  });

  describe("exact mode", () => {
    it("finds all case-insensitive substring occurrences", () => {
      const text = "One one ONE";
      const matches = findExactMatches(text, "one", { caseSensitive: false, wholeWord: false });
      expect(matches).toEqual([
        { start: 0, end: 3 },
        { start: 4, end: 7 },
        { start: 8, end: 11 },
      ]);
    });

    it("respects caseSensitive", () => {
      const text = "One one ONE";
      expect(findExactMatches(text, "one", { caseSensitive: true, wholeWord: false })).toEqual([
        { start: 4, end: 7 },
      ]);
      expect(findExactMatches(text, "One", { caseSensitive: true, wholeWord: false })).toEqual([
        { start: 0, end: 3 },
      ]);
    });

    it("respects wholeWord boundaries including unicode and punctuation", () => {
      const text = "cat catalog scatter (cat) cat_1 café";
      expect(findExactMatches(text, "cat", { caseSensitive: false, wholeWord: true })).toEqual([
        { start: 0, end: 3 },
        { start: 21, end: 24 },
      ]);
      expect(findExactMatches(text, "café", { caseSensitive: false, wholeWord: true })).toEqual([
        { start: 32, end: 36 },
      ]);
    });
  });

  describe("fuzzy mode", () => {
    it("matches exact substrings first", () => {
      const matches = findFuzzyMatches("Configuration settings", "config", { caseSensitive: false, wholeWord: false });
      expect(matches).toEqual([{ start: 0, end: 6 }]);
    });

    it("matches ordered subsequences within a tight window", () => {
      const matches = findFuzzyMatches("Switch to dark mode", "dkmd", { caseSensitive: false, wholeWord: false });
      expect(matches.length).toBe(1);
      expect("Switch to dark mode".slice(matches[0].start, matches[0].end)).toBe("dark mod");
    });

    it("matches single-word typos via edit distance", () => {
      const text = "Check authentication and confgi";
      const matches = findFuzzyMatches(text, "config", { caseSensitive: false, wholeWord: false });
      expect(matches.length).toBe(1);
      expect(text.slice(matches[0].start, matches[0].end)).toBe("confgi");
    });

    it("matches transposed or missing letters in whole words", () => {
      const text = "User authentiction succeeded";
      const matches = findFuzzyMatches(text, "authentication", { caseSensitive: false, wholeWord: true });
      expect(matches).toEqual([{ start: 5, end: 18 }]);
    });

    it("respects caseSensitive in fuzzy mode", () => {
      const text = "Config config";
      const matches = findFuzzyMatches(text, "Cnfg", { caseSensitive: true, wholeWord: false });
      expect(matches).toEqual([{ start: 0, end: 6 }]);
    });

    it("respects wholeWord in fuzzy mode", () => {
      const text = "myconfig config";
      const matches = findFuzzyMatches(text, "cnfg", { caseSensitive: false, wholeWord: true });
      expect(matches).toEqual([{ start: 9, end: 15 }]);
    });

    it("does not match unrelated text", () => {
      const matches = findFuzzyMatches("completely unrelated words", "xyz", { caseSensitive: false, wholeWord: false });
      expect(matches).toEqual([]);
    });
  });
});
