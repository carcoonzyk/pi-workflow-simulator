/**
 * `launch.text`'s deterministic matcher (#39 Q4/Q8).
 *
 * Only `*` is special; every other character - including regular-expression
 * metacharacters - is literal, because the scenario language has no regular
 * expression engine and therefore no ReDoS and no lookaround surface. Matching is
 * leftmost-greedy, which is exact for star-only globs and never backtracks
 * exponentially.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { matchesWildcard, wildcardSegments } from "../../src/predicates/wildcard.ts";

test("a literal pattern matches exactly that text", () => {
  assert.equal(matchesWildcard("abc", "abc"), true);
  assert.equal(matchesWildcard("abcd", "abc"), false);
  assert.equal(matchesWildcard("abc", "abcd"), false);
  assert.equal(matchesWildcard("", ""), true);
  assert.equal(matchesWildcard("x", ""), false);
});

test("* matches any run of characters, including none and including newlines", () => {
  assert.equal(matchesWildcard("anything at all", "*"), true);
  assert.equal(matchesWildcard("", "*"), true);
  assert.equal(matchesWildcard("abbbc", "a*c"), true);
  assert.equal(matchesWildcard("ac", "a*c"), true);
  assert.equal(matchesWildcard("abbb", "a*c"), false);
  assert.equal(matchesWildcard("head", "head*"), true);
  assert.equal(matchesWildcard("head and tail", "*tail"), true);
  assert.equal(matchesWildcard("a\n\nb", "a*b"), true, "wildcards cross line breaks");
  assert.equal(matchesWildcard("xxaxxb", "*a*b"), true);
  assert.equal(matchesWildcard("abab", "*ab*ab"), true);
  assert.equal(matchesWildcard("a", "a*a"), false, "a trailing literal must really terminate the text");
});

test("regular-expression metacharacters are literal, not operators", () => {
  assert.equal(matchesWildcard("a.b", "a.b"), true);
  assert.equal(matchesWildcard("axb", "a.b"), false);
  assert.equal(matchesWildcard("a+b", "a+b"), true);
  assert.equal(matchesWildcard("aab", "a+b"), false);
  assert.equal(matchesWildcard("a(b)", "a(b)"), true);
  assert.equal(matchesWildcard("ab", "a(b)"), false);
  assert.equal(matchesWildcard("a?", "a?"), true);
  assert.equal(matchesWildcard("a", "a?"), false);
});

test("the pattern decomposes into literal segments in order", () => {
  assert.deepEqual(wildcardSegments("a*b*c"), ["a", "b", "c"]);
  assert.deepEqual(wildcardSegments("*abc"), ["", "abc"]);
  assert.deepEqual(wildcardSegments("abc*"), ["abc", ""]);
  assert.deepEqual(wildcardSegments("*"), ["", ""]);
  assert.deepEqual(wildcardSegments("plain"), ["plain"]);
});
