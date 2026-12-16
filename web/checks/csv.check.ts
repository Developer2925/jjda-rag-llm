import { csvRows, parseCsv } from "../src/lib/csv.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};

eq(parseCsv("a,b\n1,2"), [["a", "b"], ["1", "2"]], "plain");
eq(parseCsv('a,b\n"x, y",2'), [["a", "b"], ["x, y", "2"]], "comma in quotes");
eq(parseCsv('a\n"say ""hi"""'), [["a"], ['say "hi"']], "escaped quote");
eq(parseCsv('a,b\n"line1\nline2",2'), [["a", "b"], ["line1\nline2", "2"]], "newline in quotes");
eq(parseCsv("a,b\r\n1,2\r\n"), [["a", "b"], ["1", "2"]], "CRLF");
eq(parseCsv("a,b\n\n\n1,2\n"), [["a", "b"], ["1", "2"]], "blank lines");
eq(parseCsv("a,b,c\n1,2,"), [["a", "b", "c"], ["1", "2", ""]], "trailing comma");
eq(parseCsv(""), [], "empty");
eq(parseCsv("a,b\n1,<script>alert(1)</script>"), [["a", "b"], ["1", "<script>alert(1)</script>"]], "markup stays text");

// the server repeats the header at the top of every page
const pages = ["日付,内容\n1,a\n2,b", "日付,内容\n3,c", "日付,内容\n4,d"];
eq(csvRows(pages), { header: ["日付", "内容"], rows: [["1", "a"], ["2", "b"], ["3", "c"], ["4", "d"]], total: 4 }, "repeated header");
eq(csvRows([]), { header: [], rows: [], total: 0 }, "no pages");
eq(csvRows(["a,b"]), { header: ["a", "b"], rows: [], total: 0 }, "header only");
// a data row that merely looks like the header start is kept (only the exact header line is removed)
eq(csvRows(["x,y\n1,2", "x,y2\n3,4"]).total, 3, "similar line kept as a data row");

console.log("csv checks: ok");
