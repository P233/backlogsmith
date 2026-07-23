import { describe, expect, test } from "bun:test";
import { JsonLineDecoder } from "../../../../../../src/bun/infrastructure/agents/codex";

const encoder = new TextEncoder();

describe("JsonLineDecoder", () => {
  test("decodes partial and multiple JSONL messages", () => {
    const decoder = new JsonLineDecoder();
    expect(decoder.push(encoder.encode('{"id":1'))).toEqual([]);
    expect(decoder.push(encoder.encode('}\n{"method":"ready"}\n'))).toEqual([
      { id: 1 },
      { method: "ready" },
    ]);
  });

  test("decodes a final line without a newline", () => {
    const decoder = new JsonLineDecoder();
    decoder.push(encoder.encode('{"result":true}'));
    expect(decoder.finish()).toEqual([{ result: true }]);
  });

  test("rejects malformed JSON", () => {
    const decoder = new JsonLineDecoder();
    expect(() => decoder.push(encoder.encode("not-json\n"))).toThrow(
      "App Server emitted invalid JSONL",
    );
  });

  test("rejects an oversized unterminated line", () => {
    const decoder = new JsonLineDecoder(8);
    expect(() => decoder.push(encoder.encode('{"value":123}'))).toThrow(
      "App Server JSONL line exceeded 8 bytes",
    );
  });
});
