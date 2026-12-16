/** A small CSV reader for the file preview: commas, "quoted, fields", "" for a quote, line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    cell = "";
    if (row.some((c) => c !== "")) rows.push(row); // blank lines are not rows
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") endRow();
    else if (ch !== "\r") cell += ch;
  }
  endRow();
  return rows;
}

/** The pages of an attached csv (the server repeats the header line at the top of each page) as header, rows and row count. */
export function csvRows(pages: string[]): { header: string[]; rows: string[][]; total: number } {
  const first = pages[0] ?? "";
  const headerLine = first.split("\n", 1)[0];
  const body = pages.map((p, i) => (i > 0 && headerLine && p.startsWith(headerLine + "\n") ? p.slice(headerLine.length + 1) : p));
  const all = parseCsv(body.join("\n"));
  if (all.length === 0) return { header: [], rows: [], total: 0 };
  return { header: all[0], rows: all.slice(1), total: all.length - 1 };
}
