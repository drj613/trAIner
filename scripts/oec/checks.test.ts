/** @jest-environment node */
import { readFileSync } from "node:fs";
import {
  checkOutput,
  outputFile,
  parseSource,
  sourceFile,
  validateTable,
  type Table,
} from "./checks";

const sourceBytes = readFileSync(sourceFile);
const output = readFileSync(outputFile);
const source = parseSource(sourceBytes);

function table(): Table {
  return JSON.parse(output.toString("utf8"));
}

it("verifies the shipped OEC projection offline and refuses drift on either side", () => {
  checkOutput(output, source);
  expect(() => parseSource(Buffer.concat([sourceBytes, Buffer.from("\n")]))).toThrow(/digest/);
  expect(() => checkOutput(Buffer.concat([output, Buffer.from("\n")]), source)).toThrow(/digest/);
});

it("requires a direct, equivalent preferred entry for every retained source ID", () => {
  const data = table();
  expect(data.rows["curl-barbell"][0]).toBe("barbell-curl");
  data.rows["curl-barbell"][0] = "biceps-curls-with-barbell";
  expect(() => validateTable(data, source)).toThrow(/Invalid preferred ID/);
  data.rows["curl-barbell"][0] = "barbell-deadlift";
  expect(() => validateTable(data, source)).toThrow(/Non-equivalent/);
  delete data.rows["curl-barbell"];
  expect(() => validateTable(data, source)).toThrow();
});

it("rejects competing alias owners, out-of-range positions and duplicate spellings", () => {
  const data = table();
  const row = data.rows["rear-delt-row-cable"];
  expect(row[3]).toEqual([]);
  row[3] = [2];
  expect(() => validateTable(data, source)).toThrow(/Ambiguous automatic alias/);
  row[3] = [3];
  expect(() => validateTable(data, source)).toThrow(/out of bounds/);
  row[3] = [0, 0];
  expect(() => validateTable(data, source)).toThrow(/Duplicate approved alias/);
});

it("preserves order and separates choices from sequences", () => {
  const data = table();
  const rows = Object.values(data.rows);
  expect(rows.filter(([, code]) => code.includes("+"))).toHaveLength(53);
  expect(rows.filter(([, code]) => code.includes("|"))).toHaveLength(6);
  const sequence = rows.find(([, code]) => code.includes("+"))!;
  sequence[1] += "|SHA1";
  expect(() => validateTable(data, source)).toThrow(/Mixed OEC operators/);
});
