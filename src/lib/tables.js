import { linksIn, stripTags } from "./html.js";

/** Colonnes que la Ligue remplit plus tard : vides, elles prendraient la moitié d'un écran de téléphone. */
const FILLED_LATER = /^(?:الحكم|المساعد|arbitre|assistant)/i;

/**
 * Lit un tableau du site (programme des rencontres, désignations) avec ses cellules fusionnées.
 * @returns {object | null} `null` pour un tableau vide ou de simple mise en page, à lire comme du texte.
 */
export function readTable(html) {
  const grid = placeCells(html);
  const columns = keptColumns(grid);
  const rows = grid.map((_, index) => index).filter((row) => columns.some((column) => grid[row][column]?.text));
  if (columns.length < 2 || rows.length === 0) return null;

  const headers = headerRows(grid, rows, columns);
  const table = rows.map((row) => ({
    ...(headers.has(row) ? { header: true } : {}),
    cells: columns
      .filter((column) => startsAt(grid, row, column, rows, columns))
      .map((column) => {
        const cell = grid[row][column];
        const cols = columns.filter((other) => grid[row][other] === cell).length;
        const height = rows.filter((other) => grid[other][column] === cell).length;
        return { text: cell?.text ?? "", ...(cols > 1 ? { cols } : {}), ...(height > 1 ? { rows: height } : {}) };
      }),
  }));

  return {
    type: "table",
    // Lu tel quel par les versions de l'application qui ne connaissent pas les tableaux.
    text: rows.map((row) => lineOf(grid[row], columns)).join("\n"),
    links: linksIn(html),
    rows: table,
  };
}

/** Range chaque cellule à sa place : une cellule fusionnée occupe plusieurs cases de la grille. */
function placeCells(html) {
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(([, row]) => [
    ...row.matchAll(/<(t[dh])\b([^>]*)>([\s\S]*?)<\/\1>/gi),
  ]);
  const grid = rows.map(() => []);
  rows.forEach((cells, row) => {
    let column = 0;
    for (const [, , attributes, content] of cells) {
      while (grid[row][column]) column += 1;
      const cell = { text: cellText(content) };
      for (let y = row; y < Math.min(row + span(attributes, "rowspan"), rows.length); y += 1) {
        for (let x = column; x < column + span(attributes, "colspan"); x += 1) grid[y][x] = cell;
      }
    }
  });
  return grid;
}

const span = (attributes, name) => Math.min(Math.max(Number(attributes.match(new RegExp(`${name}="?(\\d+)`, "i"))?.[1] ?? 1), 1), 30);

/** « 19/ 12 /2026 » et « 15 :00 » deviennent « 19/12/2026 » et « 15:00 ». */
const cellText = (content) =>
  stripTags(content.replace(/<\/p>/gi, "<br>")).replace(/(\d)\s*([:/])\s*(?=\d)/g, "$1$2");

function keptColumns(grid) {
  const width = Math.max(0, ...grid.map((row) => row.length));
  const columns = Array.from({ length: width }, (_, column) => column)
    // Deux colonnes toujours fusionnées n'en font qu'une.
    .filter((column) => column === 0 || grid.some((row) => row[column] !== row[column - 1]));

  // Une cellule étalée sur plusieurs colonnes ne remplit aucune d'elles en particulier.
  const isAlone = (cell, column) =>
    grid.every((row) => row[column] !== cell || columns.every((other) => other === column || row[other] !== cell));
  const kept = new Set(
    columns.filter((column) => {
      const texts = new Set(grid.map((row) => row[column]).filter((cell) => cell?.text && isAlone(cell, column)));
      return texts.size > 1 || [...texts].some((cell) => !FILLED_LATER.test(cell.text));
    }),
  );
  // Un texte étalé ne doit pas disparaître avec les colonnes qu'il couvre.
  for (const row of grid) {
    for (const column of columns) {
      const cell = row[column];
      const visible = columns.some((other) => row[other] === cell && kept.has(other));
      if (cell?.text && !visible && !FILLED_LATER.test(cell.text)) kept.add(column);
    }
  }
  return columns.filter((column) => kept.has(column));
}

/** Première ligne, et ligne qui suit un titre étalé sur toute la largeur. */
function headerRows(grid, rows, columns) {
  const isTitle = (row) => new Set(columns.map((column) => grid[row][column])).size === 1;
  const headers = new Set();
  rows.forEach((row, index) => {
    if (isTitle(row)) {
      headers.add(row);
    } else if (index === 0 || (isTitle(rows[index - 1]) && index < rows.length - 1)) {
      headers.add(row);
    }
  });
  return headers;
}

function startsAt(grid, row, column, rows, columns) {
  const cell = grid[row][column];
  if (!cell) return true;
  const above = rows[rows.indexOf(row) - 1];
  const left = columns[columns.indexOf(column) - 1];
  return (left === undefined || grid[row][left] !== cell) && (above === undefined || grid[above][column] !== cell);
}

const lineOf = (row, columns) =>
  [...new Set(columns.map((column) => row[column]))].map((cell) => cell?.text.replaceAll("\n", " ")).filter(Boolean).join(" · ");
