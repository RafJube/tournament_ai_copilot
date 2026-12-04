import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The n8n "Parse" node (workflows/wf05-parse.js), run the way n8n runs it: a function of $input.
const code = readFileSync(new URL("../../../workflows/wf05-parse.js", import.meta.url), "utf8");
const run = (output: unknown) => (new Function("$input", code) as (i: unknown) => { json: Record<string, unknown> }[])({ first: () => ({ json: { output } }) })[0].json;

const good = '{"interpreted":{"rules":{},"tournament":{},"notes":[]},"proposals":[{"title":"A","summary":"B","rules":{},"wish_fit":"full","deviations":[]}]}';

describe("wf05 Parse node", () => {
  it("reads a plain JSON answer", () => {
    expect(run(good)).toMatchObject({ interpreted: { notes: [] } });
  });
  it("reads an answer wrapped in a code fence or in a sentence", () => {
    expect(run("```json\n" + good + "\n```")).toMatchObject({ proposals: expect.any(Array) });
    expect(run("Voici : " + good + " Bonne journée")).toMatchObject({ proposals: expect.any(Array) });
  });
  it("forgives a trailing comma", () => {
    expect(run('{"a":[1,2,],"b":{"c":1,},}')).toEqual({ a: [1, 2], b: { c: 1 } });
  });
  it("says 'truncated' when the model stopped before closing the object (token limit), with how it ends", () => {
    const cut = good.slice(0, 120);
    expect(run(cut)).toMatchObject({ error: "invalid_output", reason: "truncated", length: 120, end: cut.slice(-60) });
  });
  it("ignores text after the object, even with braces or a stray parenthesis", () => {
    expect(run(good + " ) Note: {voir ci-dessus}")).toMatchObject({ proposals: expect.any(Array) });
    expect(run("(" + good + ")")).toMatchObject({ proposals: expect.any(Array) });
  });
  it("forgives a raw line break or tab inside a string, and keeps the structure", () => {
    expect(run('{"summary":"3 poules\npuis\tquarts","n":[1,\n2]}')).toEqual({ summary: "3 poules puis quarts", n: [1, 2] });
    expect(run('{"a":"x\\ny"}')).toEqual({ a: "x\ny" }); // an escaped \n stays an escaped \n
  });
  it("gives the parser message and the text around a syntax error", () => {
    const bad = '{"a": 1, "b": [1, 2 3], "c": "x"}';
    const r = run(bad);
    expect(r).toMatchObject({ error: "invalid_output", reason: "syntax" });
    expect(typeof r.message).toBe("string");
    if (typeof r.near === "string") expect(r.near).toContain("2 3");
  });
  it("says 'no_json' when there is no object, and 'syntax' when it is malformed", () => {
    expect(run("Désolé, je ne peux pas.")).toMatchObject({ error: "invalid_output", reason: "no_json" });
    expect(run("{'a': 1}")).toMatchObject({ error: "invalid_output", reason: "syntax" });
    expect(run(undefined)).toMatchObject({ error: "invalid_output", reason: "no_json" });
  });
  it("is not fooled by braces inside strings", () => {
    expect(run('{"s":"a } b { c"}')).toEqual({ s: "a } b { c" });
  });
});
