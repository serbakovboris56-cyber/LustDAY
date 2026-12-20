const MAGIC_TEMPLATE = "1shpStZtiFvd8J-ppeS9-7v9jt_LlYrlV88W6e-FTarw";
const MAGIC_TEST = "1k1AYLpx08pbkFDnzPqn-qp-VIGKr3QFZGc6p2t7Mxhc";

function installMagic_(id) {
  if (id === MAGIC_TEMPLATE) throw new Error("Источник нельзя использовать как цель.");
  const props = PropertiesService.getScriptProperties(), key = "magicMigration:" + id;
  const previous = JSON.parse(props.getProperty(key) || "{}");
  if (previous.status === "done") return previous;
  const dest = SpreadsheetApp.openById(id);
  const names = ["Магия", "Гримуар", "Высшие маги"];
  if (previous.status === "started") {
    const saved = SpreadsheetApp.openById(previous.backupId);
    dest.getSheets().forEach(sheet => {
      if (!saved.getSheetByName(sheet.getName())) dest.deleteSheet(sheet);
    });
    saved.getSheets().forEach(sheet => restoreSheet_(sheet, dest.getSheetByName(sheet.getName())));
    SpreadsheetApp.flush();
  }
  if (names.some(name => dest.getSheetByName(name)))
    throw new Error("Найдены существующие магические листы. Требуется сохранение и сопоставление данных: " + id);
  const calc = dest.getSheetByName("Расчёты");
  if (!calc || !calc.getRange("B430:M440").isBlank()) throw new Error("Расчётный блок занят: " + id);
  const buildings = dest.getSheetByName("Стройки").getRange("B1:K200").getValues();
  const source = SpreadsheetApp.openById(MAGIC_TEMPLATE);
  const sourceCalc = source.getSheetByName("Расчёты");
  const buildingNames = sourceCalc.getRange("B432:B439").getValues().flat();
  const buildingRows = buildingNames.map(name => {
    const matches = buildings.map((r, i) => r[0] === name ? i + 1 : 0).filter(Boolean);
    if (matches.length !== 1) throw new Error("Неоднозначная постройка " + name);
    return matches[0];
  });
  const backup = DriveApp.getFileById(id).makeCopy(dest.getName() + " — перед магией v1");
  const state = {status:"started", backupId:backup.getId(), sheetId:id};
  props.setProperty(key, JSON.stringify(state));
  const sheets = {};
  names.forEach(name => { sheets[name] = source.getSheetByName(name).copyTo(dest).setName(name); });
  // Восстанавливаем формулы после того, как все имена листов уже существуют.
  names.forEach(name => {
    const src = source.getSheetByName(name), target = sheets[name];
    const range = src.getDataRange(), values = range.getValues(), formulas = range.getFormulas();
    const mapping = names.map(n => [source.getSheetByName(n).getSheetId(), sheets[n].getSheetId()]);
    formulas.forEach((row, i) => row.forEach((formula, j) => {
      if (formula) {
        mapping.forEach(([oldId, newId]) => { formula = formula.split("#gid=" + oldId).join("#gid=" + newId); });
        values[i][j] = formula;
      }
    }));
    target.getRange(1,1,values.length,values[0].length).setValues(values);
  });
  const temp = sourceCalc.copyTo(dest);
  temp.getRange("B430:M440").copyTo(calc.getRange("B430:M440"));
  dest.deleteSheet(temp);
  buildingRows.forEach((row,i) => calc.getRange(432+i,5).setFormula("='Стройки'!K"+row));
  calc.hideSheet();
  const magic = sheets["Магия"], grimoire = sheets["Гримуар"], council = sheets["Высшие маги"];
  ["B14","F14","F16","E21:E25","H21:K25","E36:G47"].forEach(a => magic.getRange(a).setValue(0));
  grimoire.getRange("O7:O157").setValue(false);
  grimoire.getRange("B5").setValue(grimoire.getRange("L7").getValue());
  council.getRange("B15:O44").clearContent();
  council.getRange("Q15:Q44").clearContent();
  council.getRange("B8").clearContent();
  council.getRange("B8").setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(council.getRange("B15:B44"),true).setAllowInvalid(false).build());
  grimoire.getRange("B5").setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(grimoire.getRange("L7:L157"),true).setAllowInvalid(false).build());
  magic.getRange("N1:N4").setValues([["MAGIC_V1"],["='Расчёты'!J440"],["='Расчёты'!K440"],["='Расчёты'!M440"]]);
  magic.hideColumns(14);
  magic.getRange("J6").setValue("монет за ход");
  magic.getRange("F16").setNote("Расход клирики на чары. Общие расходы вердикта в Расчёты!B104 вводятся без этой суммы.");
  connectMagicFinance_(dest);
  const stat = dest.getSheetByName("Статистика");
  const nav = stat.getRange(stat.getLastRow()+2,2);
  nav.setFormula('=HYPERLINK("#gid='+magic.getSheetId()+'";"↗ МАГИЯ")');
  SpreadsheetApp.flush();
  names.forEach(name => {
    const errors = sheets[name].getDataRange().getDisplayValues().flat().filter(v => /^#(REF!|ERROR!|VALUE!|DIV\/0!|NAME\?|N\/A)/.test(v));
    if (errors.length) throw new Error("Ошибки формул: " + name + " " + errors.slice(0,3));
  });
  state.audit = auditMagicMigration_(dest, SpreadsheetApp.openById(state.backupId));
  state.initialization = "Новые специалисты, школы, энергия и изученные чары — ноль; именные маги — пусто. Постройки сохранены.";
  state.status = "done";
  props.setProperty(key, JSON.stringify(state));
  return state;
}

function auditMagicMigration_(dest, backup) {
  const checked = [];
  const error = v => /^#(REF!|ERROR!|VALUE!|DIV\/0!|NAME\?|N\/A|NUM!)/.test(v);
  backup.getSheets().forEach(src => {
    const dst = dest.getSheetByName(src.getName()), sr = src.getDataRange();
    const dr = dst.getRange(1,1,sr.getNumRows(),sr.getNumColumns());
    const sv=sr.getValues(), sf=sr.getFormulas(), dv=dr.getValues(), df=dr.getFormulas();
    for(let i=0;i<sv.length;i++) for(let j=0;j<sv[i].length;j++) {
      const planned = src.getName()==="Расчёты" && ((j===1 && [105,151].includes(i)) || (i>=429 && i<=439 && j>=1 && j<=12));
      if (!planned && String(sf[i][j]||sv[i][j])!==String(df[i][j]||dv[i][j]))
        throw new Error("Изменены прежние данные: "+src.getName()+" R"+(i+1)+"C"+(j+1));
      if(error(dv[i][j]) && !error(sv[i][j])) throw new Error("Новая ошибка: "+src.getName()+" R"+(i+1)+"C"+(j+1));
    }
    checked.push(src.getName());
  });
  return {originalInputsAndFormulasPreserved:true,dependentSheets:checked};
}

function connectMagicFinance_(dest) {
  const calc = dest.getSheetByName("Расчёты"), magic = dest.getSheetByName("Магия");
  const treasury = calc.getRange("B152");
  if (!treasury.getFormula().includes("M440"))
    treasury.setFormula("=(" + treasury.getFormula().slice(1) + ")-M440");
  calc.getRange("B106").setFormula("=B105+B103-B104-'Магия'!F16");
  magic.getRange("L6").setFormula('="После крупных чар: "&ROUND(\'Расчёты\'!B106;2)');
  magic.getRange("G16").setFormula('=IF(\'Расчёты\'!B106<0;"⚠ Клирика уходит в минус";"Остаток клирики: "&ROUND(\'Расчёты\'!B106;2))');
}

function startMagicRollout() {
  testMagicEdges_();
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === "magicRolloutBatch"))
    ScriptApp.newTrigger("magicRolloutBatch").timeBased().everyMinutes(5).create();
  magicRolloutBatch();
}

function testMagicEdges_() {
  const props=PropertiesService.getScriptProperties();
  if(props.getProperty("magicEdgeTests")==="passed") return;
  openState_(props.getProperty("magicTestTarget"));
  const ws=ENGINE_SS_.getSheetByName("Магия"), saved=backupState_("перед проверкой краевых случаев магии");
  props.setProperty("magicPending:"+ENGINE_SS_.getId(),JSON.stringify({backupId:saved.id}));
  try {
    ws.getRange("B14").setValue(1000); ws.getRange("F14").setValue(0);
    SpreadsheetApp.flush();
    if(magicPlan_().energy!==ws.getRange("N3").getValue()) throw new Error("Вместимость не ограничена");
    ws.getRange("F14").setValue(1001); SpreadsheetApp.flush();
    let blocked=false; try { magicPlan_(); } catch(e) { blocked=true; }
    if(!blocked) throw new Error("Избыточный расход не заблокирован");
    ws.getRange("F14").setValue(0); ws.getRange("I22").setValue(3); SpreadsheetApp.flush();
    if(ws.getRange("H36").getValue()!==ws.getRange("F36").getValue()) throw new Error("Ошибка распределения даёт исследования");
    magicApply_({energy:7,research:Array.from({length:12},()=>[9])});
    const journal=ENGINE_SS_.getSheetByName("Журнал"), row=findLastFilledRow(journal,2);
    journal.getRange(row,1).setValue(999);
    SpreadsheetApp.flush();
  } finally { magicRecover_(); }
  if(ws.getRange("B14").getValue()!==10 || ws.getRange("F36").getValue()!==0 || getCurrentTurn()===999)
    throw new Error("Восстановление частичного хода не сработало");
  props.setProperty("magicEdgeTests","passed");
  console.log("MAGIC_EDGE_TESTS_PASS: capacity, overspend, allocation, partial recovery");
}

function magicRolloutBatch() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  const start = Date.now(), props = PropertiesService.getScriptProperties();
  try {
    for (const target of MAGIC_TARGETS) {
      const state = JSON.parse(props.getProperty("magicMigration:"+target.sheetId) || "{}");
      if (state.status === "done") continue;
      if (Date.now()-start > 210000) break;
      console.log("MIGRATING " + target.name);
      try {
        const result = installMagic_(target.sheetId);
        console.log("DONE " + target.name + " " + result.backupId);
      } catch (error) {
        props.setProperty("magicRolloutError", target.name + ": " + error.message);
        ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==="magicRolloutBatch").forEach(t=>ScriptApp.deleteTrigger(t));
        throw error;
      }
    }
    const report = MAGIC_TARGETS.map(t => Object.assign({},t,JSON.parse(props.getProperty("magicMigration:"+t.sheetId)||"{}")));
    const done = report.filter(t=>t.status==="done").length;
    props.setProperty("magicRolloutProgress",done+"/"+MAGIC_TARGETS.length);
    console.log("MAGIC_PROGRESS " + done + "/" + MAGIC_TARGETS.length);
    if (done===MAGIC_TARGETS.length) {
      ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==="magicRolloutBatch").forEach(t=>ScriptApp.deleteTrigger(t));
      const file = DriveApp.createFile("ВПИ — отчёт внедрения магии.json",JSON.stringify(report,null,2),MimeType.PLAIN_TEXT);
      props.setProperty("magicRolloutReport",file.getId());
      console.log("MAGIC_COMPLETE " + file.getUrl());
    }
  } finally { lock.releaseLock(); }
}

function magicRolloutStatus() {
  const p = PropertiesService.getScriptProperties();
  console.log("PROGRESS " + p.getProperty("magicRolloutProgress"));
  console.log("ERROR " + p.getProperty("magicRolloutError"));
  console.log("REPORT " + p.getProperty("magicRolloutReport"));
  MAGIC_TARGETS.forEach(t=>console.log(t.name+" "+p.getProperty("magicMigration:"+t.sheetId)));
}

function testMagicMigration() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty("magicTestTarget");
  if (!id) {
    id = DriveApp.getFileById("12WaHlDUmTxNsb1bKdSwltpy830L5R8ajcfNb2eyPzIs")
      .makeCopy("ВПИ — испытание миграции и хода магии").getId();
    props.setProperty("magicTestTarget",id);
  }
  console.log("TEST_TARGET " + id);
  console.log(JSON.stringify(installMagic_(id)));
  openState_(id);
  connectMagicFinance_(ENGINE_SS_);
  const magic = ENGINE_SS_.getSheetByName("Магия");
  magic.getRange("F36:F47").setValue(0);
  magic.getRange("B14").setValue(10);
  magic.getRange("F14").setValue(2);
  magic.getRange("F16").setValue(1);
  const calc = ENGINE_SS_.getSheetByName("Расчёты");
  calc.getRange("E432").setValue(1);
  magic.getRange("E22").setValue(2);
  magic.getRange("I22").setValue(2);
  magic.getRange("E36").setValue(1);
  magic.getRange("G36").setValue(2);
  SpreadsheetApp.flush();
  const plan = computeTurn();
  const expected = getCurrentTurn()+1;
  const result = engineApply_({expectedTurn:expected});
  if (!result.ok) throw new Error(JSON.stringify(result));
  if (magic.getRange("B14").getValue() !== 13 || magic.getRange("F36").getValue() !== 2 ||
      magic.getRange("F14").getValue() !== 0 || magic.getRange("F16").getValue() !== 0)
    throw new Error("Неверный перенос магии");
  if (Math.abs(calc.getRange("B105").getValue()-plan.newCleric)>0.011)
    throw new Error("Неверное списание клирики");
  if (Math.abs(computeTurn().kazna-plan.newKazna)>0.011)
    throw new Error("Неверное списание содержания магии");
  const repeat = engineApply_({expectedTurn:expected});
  if (repeat.code !== "already") throw new Error("Повтор применился");
  const restored = engineRestore_({turn:expected,backupId:result.backupId});
  if (!restored.ok || magic.getRange("B14").getValue()!==10 || magic.getRange("F16").getValue()!==1)
    throw new Error("Ошибка отката");
  console.log("MAGIC_TEST_PASS " + id);
}

const MAGIC_TARGETS = [{"sheetId":"12WaHlDUmTxNsb1bKdSwltpy830L5R8ajcfNb2eyPzIs","name":"Железный Легион"},{"sheetId":"1mkFqxA8EB-8kYBlFYV-EGzdH-o_AVody2xzctMnpO-o","name":"Айсинь"},{"sheetId":"1BqUzB2gmrjIYUBAnMlynuEhzxIvIjbsyfA0HY009R7w","name":"Арбузинский союз"},{"sheetId":"1Q6OqCxeSN8H7F4J-hWNOAAott0u1yMtRpAoSAlUN-F8","name":"Аренское Ханство"},{"sheetId":"1JLfdaPB61764Z305i4yalkJ9TQyJzBKri9FY-BpcgSk","name":"Хольм'гарр"},{"sheetId":"1981fS0vrQFS6ipgkqA9T4TBDKSHbKm567l3heYQRcfI","name":"Валессийское Царство"},{"sheetId":"1L7GkRzVw52hYXD9addK9yCMPjuNz2rcwzgSGPHJ_utU","name":"Небесный Мандат Таолинь"},{"sheetId":"1FHlMo5-kKKTcvyVAuTWVLVoohSBvX_wpxqgwyjMjo4s","name":"Графство Кан'Ни"},{"sheetId":"1cT0S7lyKuhQWF671qg8rd42i1OIthngORvvYxdwMJkI","name":"Графство Сайби'Рэ"},{"sheetId":"1noFNmyeACjFCJCKNzdFd0T8kC7eH_9B6mvTwxPGM3zg","name":"Руссветское Терраторство"},{"sheetId":"14KvRdD6OZd1mxaLRFLbUqfB3cwMud9c3504XWPHoSLg","name":"Матриархат Куэстифона"},{"sheetId":"1ByOvcFWtvrqoQ260Ki4ZWPTy0LMV1jfDwAkTOGRcsYk","name":"Речь Трёхреченская"},{"sheetId":"1lO49r9LpGkYHDqT7wNuckzYV8bRgpe1hebmT-5ZGq7M","name":"Тёмная Магократия Эдельвей"},{"sheetId":"1az2l4h9VieePz51dXQbVUfFnUHRIdgc2ctjJz0VOX6w","name":"Трейн"},{"sheetId":"1svqsXX1VEUQa3EpZU2gruo9cBgH1p2-wNqi4mYHbPSE","name":"Видех Тавур"},{"sheetId":"1yq-v76Nf9_w3WQpbRG20JdBfUMh4gFOe7Abh153tuAI","name":"Катиорское Царство"},{"sheetId":"1IjuqbDtz6CCpFpAqISSlSzj3HVwxnK30-xiMmDEq6yk","name":"Каганат Таунгу"},{"sheetId":"1oT4uhtwEbbJgVQy3f-i9MdzdptOe1ckHv6uJuidI6BU","name":"Хирд-Скерри"},{"sheetId":"1nBo9L3pgmGeAEMqH77eXoJGzd_EgebQ-2KiZuWz0S2U","name":"Грандия"},{"sheetId":"1QFWvb9cuv0dl4TZiRIh8F5mVQG1eB5WbnF4zEwGR4Kg","name":"Республика Кахет"},{"sheetId":"1jed94kwqC1r13yXTXtNaKgVK8qREyXSONM6QlYleIws","name":"Ногклоч"},{"sheetId":"12VTKuqHLPMBMFRnQ5b1f_TnjoZkA6ICgTociA2QJBpY","name":"Шахство Арсакидов"},{"sheetId":"1bc2vl2uGN3dLiqtgUh_mFgLiLjweczWWNPmVjd54nCA","name":"Друкх'аэль"},{"sheetId":"1_78bqy6HJbOLahnmboNiHylEBHsQ0MBd1X7rdyt-5Jc","name":"Конунгство Нэкомата"},{"sheetId":"1jNBWB1jXqoTlP_6P5h4yFO_RaeIiSSged0skIQ4jEbc","name":"Княжество Китежское"},{"sheetId":"17Fk8X3de93OARxT87pf0qGThWB7Rv3Gr_ZB3p5ehrBU","name":"Графство Пулайе"},{"sheetId":"12_gWIOxtVRedke6818BWcyByMiEP7YKBloQJNJol0AQ","name":"Чертоги гномов Базинбара"},{"sheetId":"1ar6Os-NPlxoNs8dsMldA1Wa8s9LBECR1MBPOqsOVj8E","name":"Светлейшая республика Сибарис"},{"sheetId":"1zEM69hNq3GpNZpZTAepM472cA5bcVmjcsdwFqQvQ-A4","name":"Конфедерация Эсхар"},{"sheetId":"1aGAtmxnEgZDxBilMvWQM30h_A_ApHrCQmLPnMm3VYno","name":"Пангея Единая"}];
