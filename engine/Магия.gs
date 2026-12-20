// Магия v1. Начальные значения и результаты хода хранятся в таблице государства.
function magicPlan_() {
  const ws = SS_().getSheetByName("Магия");
  if (!ws || ws.getRange("N1").getValue() !== "MAGIC_V1") return null;
  const number = (cell) => {
    const value = ws.getRange(cell).getValue();
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
      throw new Error("Магия: неверное значение " + cell);
    return value;
  };
  const energy = number("H14"), spent = number("F14"), cleric = number("F16");
  const capacity = number("N3"), growth = number("N2"), upkeep = number("N4");
  if (spent > Math.min(number("B14"), capacity) + growth)
    throw new Error("Магия: расход энергии превышает доступный запас.");
  const research = ws.getRange("H36:H47").getValues();
  research.forEach(row => {
    if (typeof row[0] !== "number" || !Number.isFinite(row[0]) || row[0] < 0)
      throw new Error("Магия: ошибка расчёта исследований.");
  });
  return { energy, cleric, upkeep, research };
}

function magicApply_(plan) {
  if (!plan) return;
  const ws = SS_().getSheetByName("Магия");
  ws.getRange("B14").setValue(plan.energy);
  ws.getRange("F36:F47").setValues(plan.research);
  ws.getRange("F14").setValue(0);
  ws.getRange("F16").setValue(0);
}

// Сохранённая копия позволяет восстановить частично выполненный ход перед повтором.
function magicRecover_() {
  const props = PropertiesService.getScriptProperties();
  const key = "magicPending:" + ENGINE_SS_.getId();
  const pending = props.getProperty(key);
  if (!pending) return;
  const data = JSON.parse(pending);
  const source = SpreadsheetApp.openById(data.backupId);
  source.getSheets().forEach(sheet => {
    const dest = ENGINE_SS_.getSheetByName(sheet.getName());
    if (dest) restoreSheet_(sheet, dest);
  });
  SpreadsheetApp.flush();
  props.deleteProperty(key);
}
