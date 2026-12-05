'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { prepareNovel } = require('./clean_novel');
const { parseChapters, splitLines } = require('./novel_text');
const { loadDocument, verifyReview } = require('./workflow_review');

test('精校清理已确认的采集符号并保留原有正文和原稿物理行', () => {
  const raw = [
    '本书由【月漪】整理',
    '原先的第一句。',
    '第1章 正文',
    '　　悦怡读着《地下城魔物手册Ⅱ》，看向雅利洛-Ⅵ。',
    '　　【效果②-1：可强化】，寿命100万年至∞。',
    '　　出力“∞”，选②号门。',
    '　　他见-月!@漪#$首%^发&面。',
    '........ 0',
    '　　躯体鸠球琉（四）柳⑦虾倭巴∞适配。',
    'Be .!~~~ ,,;:. ?:?_~ !?~_- ~-:.! may 【月漪免费外群2号】——202213082',
    '保留这句【月漪免费外群2号】——202213082和后半句。',
  ];
  const ready = prepareNovel(raw.join('\n'), 'UTF-8', '《测试》', 'fixture');
  assert.match(ready.content, /《测试》[\s\S]*原先的第一句/u);
  assert.match(ready.content, /悦怡读着《地下城魔物手册Ⅱ》，看向雅利洛-Ⅵ/u);
  assert.match(ready.content, /效果②-1：可强化】，寿命100万年至∞/u);
  assert.match(ready.content, /出力“∞”，选②号门/u);
  assert.match(ready.content, /他见面/u);
  assert.match(ready.content, /躯体适配/u);
  assert.match(ready.content, /保留这句和后半句/u);
  assert.doesNotMatch(ready.content, /月漪免费外群|Be \./u);
  assert.doesNotMatch(ready.content, /首[%^]*发|\.\.\.\. 0/u);
  assert.equal(ready.changes.find(change => change.reasons.includes('行内水印')).rawLine, 7);
});

test('分章容纳数字开头、紧邻的合法短章和书内原编号', () => {
  const glued = ['简介', '', '　　1博士所引起的轩然大波', '', '　　正文。', '', '2后来', '', '3补充', '', '4结尾'];
  assert.equal(parseChapters(glued)[0].startLine, 3);
  assert.deepEqual(parseChapters(['第1章 甲', '第2章 乙。', '第3章 丙']).map(ch => ch.printedNumber), ['1', '2', '3']);
  assert.equal(parseChapters(['第一卷：100 直播', '　　正文。'])[0].printedNumber, '100');
  const squeezed = ['104开端', '105途中', '106浪声', '　　前文。', '　　107船上发生的事',
    '　　后文。', '108灯塔', '109靠岸', '　　110个人', '　　已经到齐。'];
  assert.deepEqual(parseChapters(squeezed).map(ch => ch.printedNumber), ['104', '105', '106', '107', '108', '109']);
  assert.equal(parseChapters(['没有章号。']).at(0).kind, 'virtual');
  const mixed = ['第1章 甲', '1 正文列表', '2 正文列表', '第2章 乙', '第3章 丙', '4 第四段', '正文。', '5 ·上 上篇', '正文。', '5·下 下篇', '正文。', '6 第六段', '正文。', '7 第七段'];
  assert.deepEqual(parseChapters(mixed).map(ch => [ch.printedNumber, ch.part]), [
    ['1', undefined], ['2', undefined], ['3', undefined], ['4', undefined], ['5', '上'], ['5', '下'], ['6', undefined], ['7', undefined],
  ]);
});

test('分章依据原稿格式和更新时间，保留近似章头的正文', () => {
  const raw = [
    '第956章 不一样的风景', '', '章节更新时间：2024-06-16 23:55', '前文。',
    '第一节课本来是要挫挫天才们的锐气，没想到故事中的角色毫不在意，她继续上课。',
    '第四十二章摘选“咔嗒——”门开了，人物正在读一段小说。', '仍在第956章。',
    '第957章 稍有好转', '', '章节更新时间：2024-06-17 20:14', '新一章。',
    '第957章 番外中的重号', '章节更新时间：2024-06-18 08:00', '接续原编号。',
  ];
  const clean = prepareNovel(raw.join('\n'), 'UTF-8', '《课程纪事》', 'fixture');
  const body = splitLines(clean.content.slice(1));
  const chapters = parseChapters(body);
  assert.deepEqual(chapters.map(ch => ch.printedNumber), ['956', '957', '957']);
  assert.deepEqual(clean.chapterBoundaries.map(ch => ch.rawLine), [1, 8, 12]);
  assert.deepEqual(clean.chapterBoundaries.map(ch => ch.outputLine), chapters.map(ch => ch.startLine));
  assert.deepEqual(clean.chapterDoubts.map(ch => ch.rawLine), [5, 6]);
  const within = body.slice(chapters[0].startLine - 1, chapters[0].endLine);
  assert.ok(within.includes('　　' + raw[4]));
  assert.ok(within.includes('　　仍在第956章。'));
  const legal = prepareNovel([
    '第一节 起航', '前文。', '第二节 分岔', '后文。', '番外 后日谈', '补记。',
    '3·上 守夜', '上篇。', '3·下 天明', '下篇。',
  ].join('\n'), 'UTF-8', null, 'fixture');
  assert.deepEqual(parseChapters(splitLines(legal.content.slice(1))).map(ch => ch.title),
    ['第一节 起航', '第二节 分岔', '番外 后日谈', '3·上 守夜', '3·下 天明']);
});

test('重复的原稿时间标记能独立发现未识别的章头', () => {
  const raw = [
    '第1章 前篇', '章节更新时间：2024-06-16 18:00', '前文。',
    '不常见的章节格式·后篇', '章节更新时间：2024-06-17 18:00', '中段。',
    '第3章 终篇', '章节更新时间：2024-06-18 18:00', '末尾。',
  ];
  assert.throws(() => prepareNovel(raw.join('\n'), 'UTF-8', null, 'fixture'), /原稿第 5 行.*核对原稿第 4 行/u);
});

test('完整工作流中错误引文、错分层与缺修改稿被挡住，合格稿可交付及迁档', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-flow-test-'));
  const scriptDir = path.join(root, '02_自动扫雷辅助工具');
  const txtDir = path.join(root, '00_待扫雷小说放入区');
  const scanDir = path.join(root, '03_已扫雷小说归档');
  fs.mkdirSync(scriptDir);
  fs.mkdirSync(txtDir);
  const modules = ['auto_scan.js', 'clean_novel.js', 'novel_text.js', 'workflow_review.js', 'md_to_docx.ps1'];
  for (const file of modules) fs.copyFileSync(path.join(__dirname, file), path.join(scriptDir, file));
  const run = (...args) => spawnSync(process.execPath, [path.join(scriptDir, 'auto_scan.js'), ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true,
  });
  const check = (...args) => {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result;
  };
  const input = path.join(txtDir, '纸船纪事.txt');
  fs.writeFileSync(input, ['第1章 起航', '宁宁和主角确认了伴侣关系。', '', '第2章 风雨', '纸船遇到微风。', '', '第3章 入港', '灯火亮了。'].join('\n'));
  const started = check('init', input).stdout;
  const pending = started.match(/^待审读 TXT ([^\r\n]+)/mu)[1];
  const identity = started.match(/接续标识 (@稿-[0-9a-f]{16})/u)[1];
  const book = path.join(scanDir, '01_《纸船纪事》');
  let cache = path.dirname(path.dirname(pending));
  let review = path.join(cache, '审读核验.json');
  const readReview = () => JSON.parse(fs.readFileSync(review, 'utf8'));
  const writeReview = (state) => fs.writeFileSync(review, JSON.stringify(state));
  const fillCoverage = (state) => {
    state.覆盖 = { 结论: '通过', 已整章读: [1, 2, 3], 检索范围: '全稿', 待核: [] };
    state.十二维 = state.十二维.map(dim => ({ ...dim, 结论: '未发现', 说明: '核查三章，当前测试材料中未发现' }));
  };
  assert.ok(fs.existsSync(path.join(cache, '原版备份', '纸船纪事.txt')));
  assert.ok(fs.existsSync(input));
  assert.equal(fs.existsSync(book), false);
  const initialContent = fs.readFileSync(input, 'utf8');
  const second = initialContent.replace('灯火亮了', '舟灯点亮');
  fs.writeFileSync(input, second);
  const another = check('init', input).stdout;
  assert.doesNotMatch(another, new RegExp(identity, 'u'));
  fs.writeFileSync(input, initialContent);
  const missing = fs.readdirSync(cache).find(name => name.startsWith('02_'));
  fs.renameSync(path.join(cache, missing), path.join(root, missing));
  assert.match(check('init', input).stdout, /继续审读/u);
  assert.ok(fs.existsSync(path.join(cache, missing)));
  fs.writeFileSync(path.join(cache, missing), '旧切片占位');
  check('init', input);
  assert.notEqual(fs.readFileSync(path.join(cache, missing), 'utf8'), '旧切片占位');
  const chapterIndex = path.join(cache, '_chapters.json');
  const originalIndex = fs.readFileSync(chapterIndex, 'utf8');
  fs.writeFileSync(chapterIndex, '过期目录');
  assert.match(check('read-chap', pending, '2').stdout, /纸船遇到微风/u);
  check('init', input);
  assert.equal(fs.readFileSync(chapterIndex, 'utf8'), originalIndex);
  const clear = fs.readFileSync(pending, 'utf8');
  fs.writeFileSync(pending, clear.replace('遇到微风', '遇到暴风'));
  assert.match(run('prepare-review', pending).stderr, /未核实的正文变化/u);
  fs.writeFileSync(pending, clear);
  const archiveLock = path.join(root, '.归档操作锁');
  fs.writeFileSync(archiveLock, '');
  fs.utimesSync(archiveLock, new Date(1000), new Date(1000));
  check('reseq');
  const pendingLines = splitLines(fs.readFileSync(pending, 'utf8').replace(/^\uFEFF/u, ''));
  const relationLine = pendingLines.findIndex(line => line.includes('确认了伴侣')) + 1;
  const facts = { 结论: '存疑', 说明: '正文未明确交代前史', 证据: [] };
  const role = {
    姓名: '宁宁', 别名: [], 层: 1, 关系阶段: '已确立伴侣', 纳入理由: '已有关系',
    登场范围: '第1到3章', 当前去向: '关系持续', 关系证据: ['P1'], 事件: [],
    出处: { 作品或原创: '原创', 本文身份: '同船人', 切入点: '原创', 说明: '原创故事', 证据: [] },
    初恋: facts, 处女: facts, 初吻: facts,
  };
  const outReview = readReview();
  assert.equal(outReview.改稿复核, undefined);
  fillCoverage(outReview);
  outReview.女角 = [{ ...role, 层: 2 }];
  outReview.证据 = [{ 编号: 'P1', 稿件: '当前', 起始行: relationLine + 1, 结束行: relationLine + 1, 原句: '确认了伴侣关系', 能证明: '关系确认' }];
  fs.writeFileSync(path.join(cache, '扫雷报告草稿.md'), '# 纸船纪事扫雷报告\n\n## 一、总览\n\n三个短章。\n\n{{角色档案}}\n\n{{核验表}}\n');
  writeReview(outReview);
  const rejected = run('complete-scan', pending);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /与.*原文不符/u);
  assert.match(rejected.stderr, /三层与关系阶段不一致/u);
  assert.ok(fs.existsSync(input));

  outReview.女角 = [];
  writeReview(outReview);
  assert.match(run('complete-scan', pending).stderr, /明确伴侣线索「宁宁」/u);
  outReview.女角 = [role];
  outReview.证据[0].起始行 = outReview.证据[0].结束行 = relationLine;
  writeReview(outReview);
  assert.match(check('complete-scan', identity).stdout, new RegExp(identity, 'u'));
  const baseName = '《纸船纪事》';
  assert.ok(fs.existsSync(path.join(book, `${baseName}_扫雷报告.docx`)));
  assert.doesNotMatch(fs.readFileSync(path.join(book, `${baseName}_扫雷报告.md`), 'utf8'), /偏好复检|原女主保留/u);
  assert.equal(fs.existsSync(input), false);
  const noDraft = run('archive-detox', identity);
  assert.match(noDraft.stderr, /明确提供/u);
  assert.ok(fs.existsSync(path.join(book, `${baseName}（精校版）.txt`)));

  const prepared = check('prepare-detox', identity).stdout;
  const planPath = prepared.match(/^去毒方案 ([^\r\n]+)/mu)[1];
  const before = prepared.match(/^改前精校底稿 ([^\r\n]+)/mu)[1];
  cache = path.dirname(planPath);
  review = path.join(cache, '审读核验.json');
  const modified = path.join(cache, `${baseName}（已修改）.txt`);
  const changed = pendingLines.findIndex(line => line.includes('遇到微风')) + 1;
  const heading = pendingLines.findIndex(line => line.includes('第2章 风雨')) + 1;
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  assert.deepEqual(plan.保留女主.map(entry => entry.姓名), ['宁宁']);
  plan.用户批准 = '仅调整第二章天气和对应的章名';
  plan.目标 = [{ 编号: 'T1', 类型: '其他', 改法: '调整天气及章名', 改前行段: [[heading, changed]] }];
  fs.writeFileSync(planPath, JSON.stringify(plan));
  assert.match(run('archive-detox', identity, modified).stderr, /已批准且锁定/u);
  check('approve-detox', identity);
  const temporaryNumber = path.join(scanDir, '02_《纸船纪事》');
  assert.equal(path.dirname(fs.realpathSync(book)), path.join(fs.realpathSync(root), path.basename(scanDir)));
  fs.renameSync(book, temporaryNumber);
  assert.match(check('read-chap', identity, '1').stdout, /确认了伴侣关系/u);
  check('reseq');
  assert.ok(fs.existsSync(book) && fs.existsSync(before) && fs.existsSync(modified));
  assert.ok(fs.existsSync(another.match(/^待审读 TXT ([^\r\n]+)/mu)[1]));
  const edited = fs.readFileSync(before, 'utf8').replace('第2章 风雨', '第2章 暖风')
    .replace('纸船遇到微风。', '纸船遇到阵风。\r\n\r\n　　它继续向前。');
  fs.writeFileSync(modified, edited);
  check('prepare-review', identity, modified);
  const oldDetoxReview = readReview();
  assert.equal(oldDetoxReview.女角[0]?.姓名, '宁宁');
  assert.deepEqual(oldDetoxReview.改稿复核.保留女主.map(entry => entry.改前姓名), ['宁宁']);
  oldDetoxReview.改稿复核 = { 授权范围: '仅调整第二章天气', 核对说明: '人物关系和第三章未变化', 修改: [], 偏好复检: null };
  writeReview(oldDetoxReview);
  check('prepare-review', identity, modified);
  const reviewEdit = readReview();
  assert.equal(reviewEdit.改稿复核.授权范围, '仅调整第二章天气');
  assert.deepEqual(reviewEdit.改稿复核.保留女主.map(entry => entry.改前姓名), ['宁宁']);
  fillCoverage(reviewEdit);
  reviewEdit.证据 = [
    { 编号: 'P1', 稿件: '改前', 起始行: changed, 结束行: changed, 原句: '纸船遇到微风。', 能证明: '原稿描述微风' },
    { 编号: 'P2', 稿件: '当前', 起始行: changed, 结束行: changed + 2, 原句: '纸船遇到阵风。\n\n它继续向前。', 能证明: '修改稿描述阵风与船的航向' },
    outReview.证据[0],
    { 编号: 'P4', 稿件: '改前', 起始行: heading, 结束行: heading, 原句: '第2章 风雨', 能证明: '原章名' },
    { 编号: 'P5', 稿件: '当前', 起始行: heading, 结束行: heading, 原句: '第2章 暖风', 能证明: '修改后章名' },
  ];
  reviewEdit.证据[2] = { ...reviewEdit.证据[2], 编号: 'P3' };
  reviewEdit.女角 = [{ ...role, 关系证据: ['P3'] }];
  const prefs = reviewEdit.改稿复核;
  prefs.保留女主[0].复核说明 = '宁宁的同船人身份、首章确立的伴侣关系与结局去向均保留。';
  prefs.偏好复检 = {
    候补与关键戏份: '没有待收角色，三章的感情戏和结局均保留。',
    初处整体: '本次仅调整天气，前史照原稿记录。',
    母女身份: '三章没有涉及母女关系。',
    衣着暴露与传播: '三章未写衣着暴露或影像。',
    关系确立后越界: '第二、三章没有关系越界。',
    剧情事实与阅读体验: '阵风仅发生在第二章，前后铺垫与入港结局一致。',
  };
  prefs.修改 = [{
    项目: '天气', 实际经过: '改章名和两句航行描写', 影响与复查: '第三章无相反描述',
    改前: ['P1'], 改后: ['P2'], 复检结果: '通过', 获批目标: 'T1',
  }];
  writeReview(reviewEdit);
  const draft = '# 纸船纪事修改报告\n\n## 一、范围\n\n调整天气。\n\n{{修改对照}}\n\n{{角色档案}}\n\n{{核验表}}\n';
  fs.writeFileSync(path.join(cache, '去毒报告草稿.md'), draft);
  assert.match(run('archive-detox', identity, modified).stderr, /还有未登记的文本变化/u);
  prefs.修改[0].改前.push('P4');
  prefs.修改[0].改后.push('P5');

  const retained = prefs.保留女主[0];
  prefs.保留女主 = [];
  writeReview(reviewEdit);
  assert.match(run('archive-detox', identity, modified).stderr, /保留清单漏列.*宁宁/u);
  prefs.保留女主 = [retained];

  const originalRole = reviewEdit.女角[0];
  reviewEdit.女角 = [{ ...originalRole, 姓名: '绮绮' }];
  retained.改后姓名 = '绮绮';
  writeReview(reviewEdit);
  assert.match(run('archive-detox', identity, modified).stderr, /宁宁.*缺少同一人物/u);
  retained.改后姓名 = '宁宁';
  reviewEdit.女角 = [{ ...originalRole, 层: 2, 关系阶段: '暧昧推进' }];
  writeReview(reviewEdit);
  assert.match(run('archive-detox', identity, modified).stderr, /宁宁.*原有关系进度/u);
  reviewEdit.女角 = [originalRole];

  prefs.修改[0].复检结果 = '待核';
  writeReview(reviewEdit);
  assert.match(run('archive-detox', identity, modified).stderr, /天气.*尚未通过复检/u);
  prefs.修改[0].复检结果 = '通过';

  const experience = prefs.偏好复检.剧情事实与阅读体验;
  prefs.偏好复检.剧情事实与阅读体验 = '';
  writeReview(reviewEdit);
  assert.match(run('archive-detox', identity, modified).stderr, /剧情事实与阅读体验.*缺复核或范围说明/u);
  prefs.偏好复检.剧情事实与阅读体验 = experience;

  const currentDoc = loadDocument(modified);
  const beforeDoc = loadDocument(before);
  assert.match(verifyReview(reviewEdit, currentDoc, beforeDoc, draft, '去毒').issues.join('\n'), /宁宁.*改前关系缺少证据/u);
  reviewEdit.证据.push({ ...reviewEdit.证据[2], 编号: 'P6', 稿件: '改前' });
  retained.改前证据 = ['P6'];
  assert.deepEqual(verifyReview(reviewEdit, currentDoc, beforeDoc, draft, '去毒').issues, []);
  const badPlan = { ...plan, 目标: [{ ...plan.目标[0], 改前行段: [[changed, changed]] }] };
  assert.match(verifyReview(reviewEdit, currentDoc, beforeDoc, draft, '去毒', null, badPlan).issues.join('\n'), /超出目标/u);
  const contradiction = { ...plan, 目标: [{ ...plan.目标[0], 类型: '初处', 角色: '宁宁' }] };
  const contradictoryRecord = structuredClone(reviewEdit);
  contradictoryRecord.女角[0].初吻 = { 结论: '明确给他人', 说明: '假定仍有与目标冲突的原文记录', 证据: ['P3'] };
  assert.match(verifyReview(contradictoryRecord, currentDoc, beforeDoc, draft, '去毒', null, contradiction).issues.join('\n'), /仍有确切反例/u);
  writeReview(reviewEdit);
  check('archive-detox', identity, modified);
  assert.match(check('read-chap', identity, '1').stdout, /确认了伴侣关系/u);
  const archived = path.join(root, '04_去毒化小说归档', `01_${baseName}（已修改）`);
  assert.ok(fs.existsSync(path.join(archived, `${baseName}（已修改）_去毒修改与洁度报告.docx`)));
  const detoxReport = fs.readFileSync(path.join(archived, `${baseName}（已修改）_去毒修改与洁度报告.md`), 'utf8');
  assert.match(detoxReport, /原女主保留与偏好复检[\s\S]*宁宁[\s\S]*关系确立后越界[\s\S]*剧情事实与阅读体验/u);
  assert.ok(fs.existsSync(path.join(archived, '_扫雷工作缓存', '原版备份', `${baseName}（精校版）.txt`)));
  assert.match(fs.readFileSync(path.join(archived, `${baseName}（已修改）.txt`), 'utf8'), /遇到阵风/u);
  const newCache = path.join(archived, '_扫雷工作缓存');
  const overview = '00_书籍元信息与章节目录.md';
  assert.match(fs.readFileSync(path.join(newCache, overview), 'utf8'), /当前审读文本.*（已修改）\.txt/u);
  const chapters = JSON.parse(fs.readFileSync(path.join(newCache, '_chapters.json'), 'utf8'));
  assert.deepEqual(chapters, parseChapters(splitLines(edited.replace(/^\uFEFF/u, ''))));
  const history = path.join(newCache, '历次审读');
  const saved = fs.readdirSync(history).find(name => name.startsWith('迁档前-'));
  assert.match(fs.readFileSync(path.join(history, saved, overview), 'utf8'), /当前审读文本.*原版备份\/.*（精校版）\.txt/u);
  assert.match(fs.readFileSync(path.join(newCache, '05_逐女主专项反查档案.md'), 'utf8'), /宁宁/u);
});
