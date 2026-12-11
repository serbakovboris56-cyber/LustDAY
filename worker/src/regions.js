export const MAX_REGIONS = 50;
export const REGION_RANGE = "'Регионы'!A4:R";

// В расширенных вручную таблицах итоговый блок сдвинут. Его строки
// нельзя ни показывать как регионы, ни перезаписывать при сохранении.
export function regionLayout(rows) {
  const normalize = (v) => String(v || "").replace(/\s/g, "").toUpperCase();
  const end = rows.findIndex((r) => normalize(r[0]) === "ИТОГОПОГОСУДАРСТВУ");
  if (end < 1) throw new Error("Не найден итоговый блок листа «Регионы». Сохранение отменено.");
  return { rows: rows.slice(0, end), capacity: end };
}

export function expandRegionRequests(sheetId, capacity, target = MAX_REGIONS) {
  if (capacity >= target) return [];
  // Вставляем ПЕРЕД последней строкой данных, чтобы Google расширил
  // все ссылающиеся на блок SUM/SUMPRODUCT, проверки и другие формулы.
  const start = 3 + capacity - 1, count = target - capacity;
  const range = (c1, c2) => ({ sheetId, startRowIndex: start, endRowIndex: start + count, startColumnIndex: c1, endColumnIndex: c2 });
  return [
    { insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: start, endIndex: start + count }, inheritFromBefore: true } },
    { copyPaste: { source: { sheetId, startRowIndex: start + count, endRowIndex: start + count + 1, startColumnIndex: 0, endColumnIndex: 18 }, destination: range(0, 18), pasteType: "PASTE_NORMAL" } },
    ...[[0, 2], [3, 13], [17, 18]].map(([c1, c2]) => ({ repeatCell: { range: range(c1, c2), cell: {}, fields: "userEnteredValue" } })),
  ];
}
