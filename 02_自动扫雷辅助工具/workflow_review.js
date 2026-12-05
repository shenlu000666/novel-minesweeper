'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { atomicWrite, CHAPTER_INDEX_VERSION, checksum, decodeText, findChapterByLine, parseChapters, splitLines } = require('./novel_text');

const CACHE = '_扫雷工作缓存';
const STATE = '作业记录.json';
const REVIEW = '审读核验.json';
const DETOX_PLAN = '去毒方案.json';
const DRAFT = { 扫雷: '扫雷报告草稿.md', 去毒: '去毒报告草稿.md' };
const DIMENSIONS = [
  '出轨及亲密越界', '前史及初处初吻', '侵害风险和清算', '暴露、现场可见与传播',
  '收女结局及同人切入点', '背叛、替外男求情及百合', '特殊身份与伦理', '死亡、失忆及离别',
  '生子和二代主线', '魂穿、分身、系统及世界线', '虐主与男配抢戏', '男主防线、叙事与假雷',
];
const RELATION = {
  1: ['已确立伴侣', '已同房', '隐写同房'],
  2: ['待观察', '待收', '暧昧推进', '关系尚未明确'],
  3: ['完结未收', '已被拒绝', '主动退出', '归他人', '断档预警', '败犬预警'],
};
const FACT_STATES = ['明确是', '常规纯洁', '存疑', '明确不是'];
const KISS_STATES = ['明确给主角', '明确给他人', '仅正文首次唇吻', '正文未描写唇吻', '存疑'];
const EVENTS = ['硬雷', '高危未遂', '郁闷或偏好', '存疑', '假雷', '私享'];
const TIMELINES = ['主线', '梦境或幻境', '模拟或推演', '平行或原作', '回档前', '未明确'];
const ENTRY_STATES = ['原创', '早穿已阻止', '二设已确认', '晚穿已发生', '未证实'];
const DETOX_CHECKS = [
  '候补与关键戏份', '初处整体', '母女身份', '衣着暴露与传播', '关系确立后越界', '剧情事实与阅读体验',
];
const WATERMARK = /(?:月|阅|越|玥|悦|栎|yue)[\s!！?？~@#$%^&*+=_·・／＊/\\|\-]*(?:漪|yi|衣|怡|已)[\s!！?？~@#$%^&*+=_·・／＊/\\|\-]*首[\s!！?？~@#$%^&*+=_·・／＊/\\|\-]*(?:发|發|fa)/iu;
const AD_OR_FILLER = /^(?:本书由【(?:月漪|灵梦)】整理|【(?:月漪|灵梦)】提醒您|【(?:月漪|灵梦)(?:免费外群|中转群)|本群免费提取全网平台已购|(?:紫薯布丁){3,}$|(?:0\s+)?\.{4,}\s+0$|<img\s+[^>]*>$)/iu;
const COLLECTOR_GROUP_NUMBER = /(?:月漪|灵梦)\s*(?:免费外群|中转群)\s*[0-9０-９]*号?[\s】\]—－–:\-：]{0,18}\d{7,12}(?!\d)/u;

function indexedChapters(book, hash) {
  if (!book) return null;
  try {
    const manifest = readState(book, '初筛清单.json');
    if (manifest?.章界版本 !== CHAPTER_INDEX_VERSION || manifest.稿件校验值 !== hash) return null;
    const bytes = fs.readFileSync(path.join(book, CACHE, '_chapters.json'));
    if (checksum(bytes) !== manifest.切片?.['_chapters.json']) return null;
    return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/u, ''));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

function loadDocument(file, book = null) {
  const bytes = fs.readFileSync(file);
  const { text, encoding } = decodeText(bytes);
  const lines = splitLines(text);
  const hash = checksum(bytes);
  return { file, bytes, encoding, lines, hash, chapters: indexedChapters(book, hash) || parseChapters(lines) };
}

function relativeToBook(book, target) {
  return path.relative(book, target).split(path.sep).join('/');
}

function readState(book, name = STATE) {
  const file = path.join(book, CACHE, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')) : null;
}

function writeState(book, state, name = STATE) {
  atomicWrite(path.join(book, CACHE, name), JSON.stringify(state, null, 2) + '\n');
}

function findCleanDefects(document) {
  const bad = [];
  if (document.encoding !== 'UTF-8-BOM') bad.push('TXT 应为 UTF-8 with BOM');
  if (!document.lines.some(line => line.trim())) bad.push('TXT 没有正文');
  for (const [index, line] of document.lines.entries()) {
    if (WATERMARK.test(line) || AD_OR_FILLER.test(line.trim()) || COLLECTOR_GROUP_NUMBER.test(line)) {
      bad.push(`第 ${index + 1} 行仍有已知采集水印、群号广告或占位`);
    }
  }
  return bad;
}

function priorScanReview(book, beforeHash) {
  const matches = reviewed => reviewed?.流程 === '扫雷' && reviewed.当前稿校验值 === beforeHash && isArray(reviewed.女角);
  const current = readState(book, REVIEW);
  if (matches(current)) return current;
  const history = path.join(book, CACHE, '历次审读');
  if (!beforeHash || !fs.existsSync(history)) return null;
  const prefix = beforeHash.slice(0, 12) + '-';
  const entries = fs.readdirSync(history, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith(prefix))
    .map(entry => entry.name).sort().reverse();
  for (const name of entries) {
    const file = path.join(history, name, REVIEW);
    if (!fs.existsSync(file)) continue;
    const reviewed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
    if (matches(reviewed)) return reviewed;
  }
  return null;
}

function priorConfirmedRoles(book, beforeHash) {
  const review = priorScanReview(book, beforeHash);
  return review ? new Map(review.女角.filter(role => role?.层 === 1).map(role => [role.姓名, role.关系阶段])) : null;
}

function reuseUnchangedReview(record, old, before, current, plan) {
  if (!isArray(old?.证据) || !isArray(old?.女角)) return;
  const spans = plan.目标.flatMap(goal => goal.改前行段);
  const affected = before.chapters.filter(ch => spans.some(([start, end]) => ch.startLine <= end && ch.endLine >= start));
  const changedContext = affected.map(ch => before.lines.slice(ch.startLine - 1, ch.endLine).join('\n')).join('\n');
  const goals = new Set(plan.目标.map(goal => goal.角色).filter(Boolean));
  const touches = (start, end) => affected.some(ch => ch.startLine <= end && ch.endLine >= start);
  const uniqueLines = new Map();
  for (const [index, raw] of current.lines.entries()) {
    const line = raw.trim();
    if (line.length >= 8) uniqueLines.set(line, uniqueLines.has(line) ? -1 : index);
  }
  const reusable = new Map();
  for (const item of old.证据) {
    if (item.稿件 !== '当前' || touches(item.起始行, item.结束行)) continue;
    const originals = before.lines.slice(item.起始行 - 1, item.结束行).map(line => line.trim());
    if (!originals.length || !originals.join('\n').includes(item.原句.trim())) continue;
    const first = originals[0];
    const candidate = current.lines[item.起始行 - 1]?.trim() === first
      && current.lines.length === before.lines.length ? item.起始行 - 1 : uniqueLines.get(first);
    if (candidate == null || candidate < 0 || !originals.every((line, i) => current.lines[candidate + i]?.trim() === line)) continue;
    reusable.set(item.编号, { ...item, 起始行: candidate + 1, 结束行: candidate + originals.length });
  }
  const used = new Set();
  for (const role of old.女角) {
    if (![role.别名, role.关系证据, role.出处?.证据, role.初恋?.证据, role.处女?.证据, role.初吻?.证据].every(isArray)) continue;
    if (role.事件?.length || [role.姓名, ...role.别名].some(name => goals.has(name) || changedContext.includes(name))) continue;
    const refs = [...role.关系证据, ...role.出处.证据, ...role.初恋.证据, ...role.处女.证据, ...role.初吻.证据];
    if (!refs.length || refs.some(id => !reusable.has(id))) continue;
    record.女角.push(role);
    for (const id of refs) used.add(id);
    const kept = record.改稿复核.保留女主.find(entry => entry.改前姓名 === role.姓名);
    if (kept) kept.复核说明 = '沿用改前扫雷档案。对应原句和关系章段经核对可复用，交付前结合本次改动确认。';
  }
  record.证据.push(...[...used].map(id => reusable.get(id)));
}

function makeReviewDraft(book, source, mode, before, plan = null, oldScan = null) {
  const document = loadDocument(source, book);
  const old = readState(book, REVIEW);
  const beforeHash = before ? loadDocument(before).hash : null;
  const sameReview = old && old.当前稿校验值 === document.hash && old.流程 === mode && old.改前稿校验值 === beforeHash;
  if (old && !sameReview) {
    const name = String(old.当前稿校验值 || '无校验值').slice(0, 12);
    const saved = path.join(book, CACHE, '历次审读', name + '-' + Date.now());
    atomicWrite(path.join(saved, REVIEW), JSON.stringify(old, null, 2));
    const oldDraft = path.join(book, CACHE, DRAFT[old.流程] || '旧报告草稿.md');
    if (fs.existsSync(oldDraft)) fs.renameSync(oldDraft, path.join(saved, path.basename(oldDraft)));
  }
  const record = sameReview ? old : {
    流程: mode,
    当前稿校验值: document.hash,
    改前稿校验值: beforeHash,
    覆盖: { 结论: '部分', 已整章读: [], 检索范围: '', 待核: ['记录尚未审读的内容，完成后再调整。'] },
    女角: [],
    事件: [],
    证据: [],
    十二维: DIMENSIONS.map(维度 => ({ 维度, 结论: '待核', 说明: '', 事件: [] })),
  };
  const addDetoxChecks = mode === '去毒' && !record.改稿复核?.偏好复检;
  if (addDetoxChecks) {
    const confirmed = priorConfirmedRoles(book, beforeHash);
    const previous = record.改稿复核 || {};
    const preserved = plan?.保留女主 || [...(confirmed || [])].map(([姓名, 阶段]) => ({ 姓名, 阶段 }));
    record.改稿复核 = {
      核对说明: '', 修改: [],
      ...previous,
      授权范围: previous.授权范围 || plan?.用户批准 || '',
      改前名单依据: previous.改前名单依据 ?? plan?.改前名单依据 ?? (confirmed ? '与改前精校稿校验值一致的扫雷核验记录' : ''),
      保留女主: previous.保留女主 ?? preserved.map(({ 姓名, 阶段 }) => ({
        改前姓名: 姓名, 改前阶段: 阶段, 改前证据: [], 改后姓名: 姓名, 复核说明: '',
      })),
      偏好复检: Object.fromEntries(DETOX_CHECKS.map(check => [check, ''])),
    };
  }
  if (!sameReview && plan && oldScan) reuseUnchangedReview(record, oldScan, loadDocument(before), document, plan);
  if (!sameReview || addDetoxChecks) writeState(book, record, REVIEW);
  const file = path.join(book, CACHE, DRAFT[mode]);
  if (!fs.existsSync(file)) {
    const text = mode === '扫雷'
      ? '# 《书名》扫雷报告\n\n## 一、书籍档案与总览\n\n（填写书籍状态、主角风格、感情推进及结论）\n\n## 二、重要女角三层档案\n\n{{角色档案}}\n\n## 三、毒点与郁闷点\n\n（按红黄绿编排，逐事件写入占位符）\n\n## 四、完整性核验\n\n{{核验表}}\n'
      : '# 《书名》去毒修改与洁度报告\n\n## 一、修改范围与结论\n\n（填写批准范围、获批目标的复检结论和剩余边界）\n\n## 二、修改前后对照及保留复检\n\n{{修改对照}}\n\n## 三、修改后女角三层档案\n\n{{角色档案}}\n\n## 四、剩余风险与复检\n\n{{核验表}}\n';
    atomicWrite(file, text);
  }
  return record;
}

const hasText = value => typeof value === 'string' && value.trim().length > 0;
const isArray = Array.isArray;
const cell = value => String(value ?? '').replaceAll('|', '\\|').replace(/\r\n|\r|\n/g, '<br/>');
const bullets = value => value.map(line => '> ' + line).join('\n');

function partnerClues(lines, lead = '') {
  const escaped = hasText(lead) ? '|' + lead.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
  const pattern = new RegExp('^\\s*([\\p{Script=Han}]{2,9}?)(?:和|与)(?:主角|男主' + escaped
    + ')(?:确认|确立|确定)了?(?:伴侣|恋人|男女朋友)关系(?=$|[。，、！；])', 'u');
  const firstByName = new Map();
  for (const [index, line] of lines.entries()) {
    const match = line.match(pattern);
    if (match && !firstByName.has(match[1])) firstByName.set(match[1], index + 1);
  }
  return firstByName;
}

function validateDetoxPlan(plan, before, beforeRoles) {
  if (!plan || plan.改前稿校验值 !== before.hash || !hasText(plan.用户批准) || !hasText(plan.改前名单依据)
    || !isArray(plan.保留女主) || !isArray(plan.目标) || !plan.目标.length) {
    throw new Error('去毒方案须绑定改前稿，填写用户批准、改前名单依据、保留女主和获批目标。');
  }
  const names = new Map();
  for (const role of plan.保留女主) {
    if (!hasText(role?.姓名) || !RELATION[1].includes(role.阶段) || names.has(role.姓名)) {
      throw new Error('去毒方案中的保留女主须逐人填写唯一姓名及改前关系阶段。');
    }
    names.set(role.姓名, role.阶段);
  }
  if (!names.size && !beforeRoles && (!hasText(plan.未确认女主依据) || partnerClues(before.lines).size)) {
    throw new Error('旧档的空名单需说明实际核查依据，并先处理正文中的明确伴侣线索。');
  }
  for (const [name, stage] of beforeRoles || []) {
    if (names.get(name) !== stage) throw new Error('去毒方案漏列或改错了改前扫雷记录中的女主 ' + name);
  }
  const ids = new Set();
  for (const goal of plan.目标) {
    if (!hasText(goal?.编号) || ids.has(goal.编号) || !['初处', '暴露', '其他'].includes(goal.类型)
      || !hasText(goal.改法) || (goal.类型 === '初处' && !hasText(goal.角色))
      || !isArray(goal.改前行段) || !goal.改前行段.length || !goal.改前行段.every(span =>
        isArray(span) && span.length === 2 && span.every(Number.isSafeInteger)
        && span[0] >= 1 && span[1] >= span[0] && span[1] <= before.lines.length)) {
      throw new Error('去毒目标需有唯一编号、类型、获批改法和本次可改的原行区间。初处目标须填写角色。');
    }
    ids.add(goal.编号);
  }
}

function row(values) {
  return '| ' + values.map(cell).join(' | ') + ' |';
}

function table(headers, data) {
  return [row(headers), row(headers.map(() => '---')), ...data.map(row)].join('\n');
}

function verifyReview(record, current, before, draft, expectedMode, beforeRoles = null, plan = null) {
  const issues = findCleanDefects(current);
  const proof = new Map();
  const evidence = new Map();
  const events = new Map();
  const roster = new Map();
  const ensure = (ok, msg) => { if (!ok) issues.push(msg); };
  if (!record || typeof record !== 'object') return { issues: [...issues, '缺审读核验记录'] };
  ensure(record.流程 === expectedMode, '审读流程与发布入口不一致');
  ensure(record.当前稿校验值 === current.hash, '当前 TXT 已变化，请重新核对此版本的引用');
  ensure(record.改前稿校验值 === (before?.hash || null), '改前底稿与审读记录不一致');

  ensure(isArray(record.女角) && isArray(record.事件) && isArray(record.证据), '女角、事件和证据记录须为列表');
  for (const item of isArray(record.证据) ? record.证据 : []) {
    const id = item?.编号;
    const doc = item?.稿件 === '改前' ? before : (item?.稿件 === '当前' ? current : null);
    const start = item?.起始行;
    const end = item?.结束行;
    if (!hasText(id) || evidence.has(id) || !doc || !Number.isInteger(start) || !Number.isInteger(end)
      || start < 1 || end < start || end > doc.lines.length || !hasText(item.原句) || !hasText(item.能证明)) {
      issues.push(`证据 ${id || '未编号'} 缺版本、行号、原句或证明范围`);
      continue;
    }
    const actual = doc.lines.slice(start - 1, end).map(line => line.trim()).join('\n');
    const original = splitLines(item.原句).map(line => line.trim()).join('\n');
    if (!actual.includes(original) || (end > start
      && (!doc.lines[start - 1].trim().includes(original.split('\n')[0])
        || !doc.lines[end - 1].trim().includes(original.split('\n').at(-1))))) {
      issues.push(`证据 ${id} 与 ${item.稿件}第 ${start}–${end} 行的原文不符`);
      continue;
    }
    const chapter = findChapterByLine(doc.chapters, start);
    const last = findChapterByLine(doc.chapters, end);
    const title = chapter.seq === last.seq ? chapter.title : `${chapter.title} → ${last.title}`;
    evidence.set(id, item);
    proof.set(id, `【${item.稿件}稿·${title}（第 ${start}${start === end ? '' : `–${end}`} 行）】“${actual.slice(actual.indexOf(original), actual.indexOf(original) + original.length)}”`);
  }

  const links = (ids, label, required = false, version = null) => {
    if (!isArray(ids) || (required && !ids.length)) {
      issues.push(`${label}缺少证据编号`);
      return;
    }
    for (const id of ids) {
      const item = evidence.get(id);
      if (!item || (version && item.稿件 !== version)) issues.push(`${label}引用了不存在或版本错误的证据 ${id}`);
    }
  };

  for (const event of isArray(record.事件) ? record.事件 : []) {
    const id = event?.编号;
    if (!/^E-\d{2,}$/u.test(id || '') || events.has(id)) {
      issues.push('事件编号需唯一，格式为 E-01');
      continue;
    }
    events.set(id, event);
    ensure(hasText(event.标题) && hasText(event.人物) && hasText(event.经过) && hasText(event.后续), `事件 ${id} 缺人物、实际经过或后续`);
    ensure(EVENTS.includes(event.结论) && TIMELINES.includes(event.世界线), `事件 ${id} 缺性质或世界线`);
    links(event.证据, `事件 ${id}`, true, '当前');
    if (event.结论 === '假雷') links(event.澄清证据, `事件 ${id} 的后文澄清`, true, '当前');
  }

  const aliases = new Map();
  for (const role of isArray(record.女角) ? record.女角 : []) {
    const name = role?.姓名;
    if (!hasText(name) || !Array.isArray(role.别名) || roster.has(name)) {
      issues.push(`女角 ${name || '未命名'} 缺姓名或别名列表，或重复入层`);
      continue;
    }
    roster.set(name, role);
    for (const n of new Set([name, ...role.别名])) {
      if (!hasText(n)) continue;
      if (aliases.has(n) && aliases.get(n) !== name && !hasText(role.身份与世界线)) {
        issues.push(`别名 ${n} 涉及不同角色，请写明 ${name} 的身份与世界线`);
      }
      aliases.set(n, name);
    }
    ensure(RELATION[role.层]?.includes(role.关系阶段), `${name} 的三层与关系阶段不一致`);
    ensure(hasText(role.纳入理由) && hasText(role.当前去向) && hasText(role.登场范围), `${name} 缺纳入、登场或去向说明`);
    links(role.关系证据, `${name} 的关系`, role.层 === 1 || (role.层 === 3 && ['已被拒绝', '主动退出', '归他人'].includes(role.关系阶段)), '当前');

    const origin = role.出处 || {};
    ensure(hasText(origin.作品或原创) && hasText(origin.本文身份) && hasText(origin.说明)
      && ENTRY_STATES.includes(origin.切入点), `${name} 缺出处、本文身份或切入点`);
    links(origin.证据, `${name} 的出处或切入点`, ['早穿已阻止', '二设已确认', '晚穿已发生'].includes(origin.切入点), '当前');
    for (const field of ['初恋', '处女', '初吻']) {
      const fact = role[field] || {};
      const states = field === '初吻' ? KISS_STATES : FACT_STATES;
      ensure(states.includes(fact.结论) && hasText(fact.说明), `${name} 的${field}缺结论或证据适用范围`);
      links(fact.证据, `${name} 的${field}`, String(fact.结论).startsWith('明确') || fact.结论 === '仅正文首次唇吻', '当前');
    }
    ensure(isArray(role.事件) && role.事件.every(id => events.has(id)), `${name} 关联的事件编号不一致`);
  }

  const coverage = record.覆盖 || {};
  const available = new Map(current.chapters.map(chapter => [chapter.seq, chapter]));
  ensure(['通过', '部分'].includes(coverage.结论) && hasText(coverage.检索范围) && isArray(coverage.已整章读) && isArray(coverage.待核), '缺实际检索、精读或待核记录');
  ensure((!isArray(coverage.已整章读) || coverage.已整章读.every(seq => available.has(seq))), '精读清单包含当前稿没有的章号');
  const dimensions = isArray(record.十二维) ? record.十二维 : [];
  ensure(dimensions.length === DIMENSIONS.length, '十二维核验表缺项或存在重复项');
  for (const title of DIMENSIONS) {
    const matches = dimensions.filter(item => item.维度 === title);
    const d = matches[0];
    ensure(matches.length === 1 && ['未发现', '有发现', '待核', '不适用'].includes(d?.结论)
      && hasText(d?.说明) && isArray(d?.事件) && d.事件.every(id => events.has(id)), `十二维的「${title}」需要切实的核验说明和有效关联`);
  }
  if (coverage.结论 === '部分') {
    ensure(!/全书(?:绝对)?无[^\n。]{0,10}雷|全书零漏报|完整性核验\s*[：:]\s*通过/u.test(draft), '部分核查的报告总览应写清覆盖范围，保留待核结论');
  }
  if (coverage.结论 === '通过') {
    const listed = new Set(coverage.已整章读);
    const must = [...current.chapters.slice(0, 3), ...current.chapters.slice(-3)];
    ensure(must.every(chapter => listed.has(chapter.seq)), '声明通过时应记录开篇及末尾的整章核验');
    ensure(!coverage.待核?.length && !dimensions.some(d => d.结论 === '待核'), '有待核范围时完整性应标为部分');
    if (expectedMode === '扫雷') {
      const excluded = isArray(coverage.关系线索排除) ? coverage.关系线索排除 : [];
      for (const [name, line] of partnerClues(current.lines, coverage.男主姓名)) {
        const role = [...roster.values()].find(r => r.姓名 === name || r.别名.includes(name));
        const exclusion = excluded.find(item => item?.行 === line && hasText(item.说明));
        if (exclusion) links(exclusion.证据, `第 ${line} 行关系线索的排除说明`, true, '当前');
        ensure(role?.层 === 1 || exclusion, `第 ${line} 行有明确伴侣线索「${name}」，请入档或提供上下文排除依据`);
      }
    }
  }

  if (expectedMode === '去毒') {
    const changes = record.改稿复核;
    ensure(hasText(changes?.授权范围) && hasText(changes?.核对说明) && isArray(changes?.修改) && changes.修改.length,
      '去毒复检需要授权范围、对照清单和人物关系核对说明');
    for (const c of isArray(changes?.修改) ? changes.修改 : []) {
      ensure(hasText(c.项目) && hasText(c.影响与复查) && hasText(c.实际经过), '修改对照缺事件、人物关系或跨章复核说明');
      ensure(c.复检结果 === '通过', `「${c.项目}」获批修改尚未通过复检`);
      links(c.改前, `「${c.项目}」改前`, true, '改前');
      links(c.改后, `「${c.项目}」改后`, true, '当前');
    }
    verifyDetoxPreferences(changes, roster, beforeRoles, links, issues);
    if (plan) verifyApprovedTargets(plan, changes, roster, evidence, issues);
    if (before) {
      const signature = doc => doc.chapters.filter(c => c.kind !== 'virtual').map(c => [c.volume, c.printedNumber, c.kind]);
      ensure(JSON.stringify(signature(before)) === JSON.stringify(signature(current)), '改前与改后的章号、分卷或分章结构不同，请核对');
      verifyChangeRanges(current, before, changes, evidence, issues);
    }
  }

  for (const token of ['{{角色档案}}', '{{核验表}}', ...(expectedMode === '去毒' ? ['{{修改对照}}'] : [])]) {
    ensure(draft.split(token).length === 2, `报告草稿要求保留一次 ${token}`);
  }
  ensure(!/（填写|（按红黄绿编排/u.test(draft), '报告草稿仍有未填写的说明');
  const usedEvents = new Set();
  for (const match of draft.matchAll(/\{\{事件:([^{}]+)\}\}/gu)) {
    ensure(events.has(match[1]) && !usedEvents.has(match[1]), `报告里的事件 ${match[1]} 未建档或重复展开`);
    usedEvents.add(match[1]);
  }
  ensure([...events.keys()].every(id => usedEvents.has(id)), '有已登记事件未写入报告');
  for (const match of draft.matchAll(/\{\{证据:([^{}]+)\}\}/gu)) ensure(proof.has(match[1]), `报告引用未登记的证据 ${match[1]}`);
  return { issues, proof, roster, events };
}

function verifyApprovedTargets(plan, changes, roster, evidence, issues) {
  const rows = isArray(changes?.修改) ? changes.修改 : [];
  const goals = new Map(plan.目标.map(goal => [goal.编号, goal]));
  for (const kept of plan.保留女主) {
    if (!changes?.保留女主?.some(entry => entry?.改前姓名 === kept.姓名 && entry.改前阶段 === kept.阶段)) {
      issues.push('保留清单漏列或改错了获批方案中的原女主 ' + kept.姓名);
    }
  }
  for (const row of rows) {
    const goal = goals.get(row.获批目标);
    if (!goal) {
      issues.push('修改「' + row.项目 + '」未对应获批目标。');
      continue;
    }
    for (const id of (isArray(row.改前) ? row.改前 : [])) {
      const source = evidence.get(id);
      if (source && !goal.改前行段.some(([start, end]) => source.起始行 >= start && source.结束行 <= end)) {
        issues.push('改前证据 ' + id + ' 超出目标 ' + goal.编号 + ' 获批行段。');
      }
    }
    if (goal.类型 === '暴露' && (row.外男可见 !== '无' || row.影像传播 !== '无')) {
      issues.push('暴露目标 ' + goal.编号 + ' 仍有可见、传播或待核项。');
    }
  }
  for (const goal of goals.values()) {
    if (!rows.some(row => row.获批目标 === goal.编号)) issues.push('获批目标 ' + goal.编号 + ' 未提供改稿复检。');
    if (goal.类型 !== '初处') continue;
    const role = [...roster.values()].find(r => r.姓名 === goal.角色 || r.别名.includes(goal.角色));
    if (!role || role.初恋?.结论 === '明确不是' || role.处女?.结论 === '明确不是' || role.初吻?.结论 === '明确给他人') {
      issues.push('获批初处目标 ' + goal.编号 + '（' + goal.角色 + '）缺人物记录或改后仍有确切反例。');
    }
  }
}

function verifyDetoxPreferences(changes, roster, beforeRoles, links, issues) {
  if (!hasText(changes?.改前名单依据) || !isArray(changes?.保留女主) || !changes.偏好复检) {
    issues.push('缺去毒改前名单依据、逐人保留清单或偏好复检。可先用 prepare-review 补齐记录模板。');
    return;
  }
  for (const check of DETOX_CHECKS) {
    if (!hasText(changes.偏好复检[check])) issues.push(`去毒偏好「${check}」缺复核或范围说明`);
  }
  const beforeNames = new Set();
  const afterNames = new Set();
  for (const entry of changes.保留女主) {
    const beforeName = entry?.改前姓名;
    if (!hasText(beforeName) || !RELATION[1].includes(entry.改前阶段) || beforeNames.has(beforeName)) {
      issues.push('保留女主清单的改前姓名须唯一，并填写改前关系阶段');
      continue;
    }
    beforeNames.add(beforeName);
    if (!hasText(entry.复核说明)) issues.push(`原女主「${beforeName}」缺身份、关键戏份和去向复核`);
    const inPriorReview = beforeRoles?.has(beforeName);
    if (inPriorReview && beforeRoles.get(beforeName) !== entry.改前阶段) {
      issues.push(`原女主「${beforeName}」的改前阶段与同一底稿的扫雷记录不符`);
    }
    links(entry.改前证据, `原女主「${beforeName}」的改前关系`, !inPriorReview, '改前');

    const after = roster.get(entry.改后姓名);
    const sameName = after && (after.姓名 === beforeName || after.别名.includes(beforeName));
    const keepsStage = after?.层 === 1 && (entry.改前阶段 === '已确立伴侣' || after.关系阶段 !== '已确立伴侣');
    if ((!sameName || !keepsStage) && !hasText(entry.授权例外)) {
      issues.push(`原女主「${beforeName}」在改后名单中缺少同一人物或原有关系进度`);
    }
    if (after && afterNames.has(after.姓名)) issues.push(`多个原女主被对应到改后角色「${after.姓名}」`);
    if (after) afterNames.add(after.姓名);
  }
  for (const name of beforeRoles?.keys() || []) {
    if (!beforeNames.has(name)) issues.push(`保留清单漏列扫雷记录中的原女主「${name}」`);
  }
}

// 按锁定的改前/改后区间比对其余段落，批准范围外的文字需保留。
function verifyChangeRanges(current, before, changes, evidence, issues) {
  if (!isArray(changes?.修改)) return;
  const intervals = [];
  for (const c of changes.修改) {
    const left = (isArray(c.改前) ? c.改前 : []).map(id => evidence.get(id)).filter(Boolean);
    const right = (isArray(c.改后) ? c.改后 : []).map(id => evidence.get(id)).filter(Boolean);
    if (!left.length || !right.length) continue;
    if (left.length !== right.length) {
      issues.push(`「${c.项目}」的改前/改后区间需逐段成对`);
      continue;
    }
    for (let i = 0; i < left.length; i++) intervals.push({
      start: left[i].起始行, end: left[i].结束行, newStart: right[i].起始行, newEnd: right[i].结束行,
    });
  }
  intervals.sort((a, b) => a.start - b.start);
  let oldIndex = 0;
  let newIndex = 0;
  for (const range of intervals) {
    if (range.start - 1 < oldIndex || range.newStart - 1 < newIndex) {
      issues.push('改稿区间相互重叠或顺序变化，请合并成对的前后区间');
      return;
    }
    if (before.lines.slice(oldIndex, range.start - 1).join('\n') !== current.lines.slice(newIndex, range.newStart - 1).join('\n')) {
      issues.push(`改前第 ${range.start} 行以前还有未登记的文本变化`);
    }
    oldIndex = range.end;
    newIndex = range.newEnd;
  }
  if (before.lines.slice(oldIndex).join('\n') !== current.lines.slice(newIndex).join('\n')) {
    issues.push('最后一个登记修改区间之后仍有未登记的文本变化');
  }
}

function renderReview(record, draft, checked) {
  const show = ids => ids.map(id => checked.proof.get(id)).join(' ／ ');
  const showFact = fact => `${fact.结论}（${fact.说明}）`;
  const showOrigin = role => `${role.出处.作品或原创} · ${role.出处.本文身份} · ${role.出处.切入点}（${role.出处.说明}）`;
  const by = layer => [...checked.roster.values()].filter(role => role.层 === layer);
  const rows = [1, 2, 3].map(layer => {
    const people = by(layer);
    const titles = ['已确认女主', '重要待收与潜在女主', '漏女、弃收与败犬预警'];
    const heading = `### 第${['一', '二', '三'][layer - 1]}层 ${titles[layer - 1]}（${people.length} 人）`;
    if (!people.length) return heading + '\n\n无已确认条目。';
    const columns = layer === 1
      ? ['序号', '姓名（身份及出处）', '登场／关系进度', '初恋', '处女情况', '初吻（唇吻）', '关联事件']
      : ['姓名（身份及出处）', '登场范围', '纳入理由', '关系与当前去向', '前史与初处', '关联事件'];
    const list = people.map((role, i) => {
      const identity = `${role.姓名}（${showOrigin(role)}）`;
      if (layer === 1) return [
        i + 1, identity, `${role.登场范围}／${role.关系阶段}：${role.当前去向}`,
        showFact(role.初恋), showFact(role.处女), showFact(role.初吻), role.事件.join('、'),
      ];
      return [
        identity, role.登场范围, role.纳入理由, `${role.关系阶段}：${role.当前去向}`,
        ['初恋', '处女', '初吻'].map(field => `${field} ${showFact(role[field])}`).join('／'), role.事件.join('、'),
      ];
    });
    const evidenceCards = people.map(role => {
      const facts = ['初恋', '处女', '初吻'].flatMap(field => role[field].证据.length ? [
        `- ${field} ${role[field].说明}`, ...role[field].证据.map(id => bullets(splitLines(checked.proof.get(id)))),
      ] : []);
      const overview = [
        ...role.关系证据.map(id => bullets(splitLines(checked.proof.get(id)))),
        ...role.出处.证据.map(id => bullets(splitLines(checked.proof.get(id)))),
        ...facts,
      ];
      return overview.length ? `#### ${role.姓名}的关系与原句依据\n\n${overview.join('\n\n')}` : '';
    }).filter(Boolean);
    return [heading, table(columns, list), ...evidenceCards].join('\n\n');
  }).join('\n\n');

  const coverage = record.覆盖;
  const checkText = [
    `- 检索范围 ${coverage.检索范围}`,
    `- 实际整章核查 ${coverage.已整章读.join('、') || '未登记整章阅读'}（工具顺序）`,
    `- 待核 ${coverage.待核.join('；') || '无登记待核项'}`,
    `- 完整性 ${coverage.结论}`,
    '',
    table(['维度', '核验状态', '说明', '事件'], record.十二维.map(d => [d.维度, d.结论, d.说明, d.事件.join('、')])),
  ].join('\n');
  const changes = record.改稿复核;
  const edits = changes ? table(
    ['项目', '实际修改', '改前对应原句', '改后对应原句', '后文及关系复查'],
    changes.修改.map(c => [c.项目, c.实际经过, show(c.改前), show(c.改后), c.影响与复查]),
  ) : '';
  const detoxReview = record.流程 === '去毒' ? [
    edits, '', '### 原女主保留与偏好复检', '',
    '- 改前名单依据 ' + changes.改前名单依据, '- 复检说明 ' + changes.核对说明, '',
    changes.保留女主.length ? table(['改前女主', '改前关系', '改后人物', '保留情况'], changes.保留女主.map(entry => [
      entry.改前姓名, entry.改前阶段, entry.改后姓名 || '见批准范围',
      entry.授权例外 ? entry.复核说明 + '。当次批准 ' + entry.授权例外 : entry.复核说明,
    ])) : '改前正文暂无已确认女主，候补情况见复检说明。', '',
    ...DETOX_CHECKS.map(check => '- **' + check + '** ' + changes.偏好复检[check]),
  ].join('\n') : edits;

  const result = draft.replaceAll('{{角色档案}}', rows)
    .replaceAll('{{核验表}}', checkText)
    .replaceAll('{{修改对照}}', detoxReview)
    .replace(/\{\{证据:([^{}]+)\}\}/gu, (_, id) => checked.proof.get(id))
    .replace(/\{\{事件:([^{}]+)\}\}/gu, (_, id) => {
      const e = checked.events.get(id);
      return [`#### ${id} ${e.标题}`, '', `- 性质 ${e.结论}。世界线 ${e.世界线}。人物 ${e.人物}。`,
        `- 经过 ${e.经过}`, `- 后续 ${e.后续}`, '',
        ...e.证据.map(ref => bullets(splitLines(checked.proof.get(ref)))),
        ...(e.澄清证据 || []).map(ref => bullets(splitLines(checked.proof.get(ref))))].join('\n');
    });
  if (/\{\{[^{}]+\}\}/u.test(result)) throw new Error('报告仍有未解析的占位符。');
  return result;
}

function stageReport(book, current, mode, before = null, plan = null, knownRoles = null) {
  const record = readState(book, REVIEW);
  const reportDraft = path.join(book, CACHE, DRAFT[mode]);
  if (!fs.existsSync(reportDraft)) throw new Error(`缺少 ${DRAFT[mode]}。`);
  const draft = fs.readFileSync(reportDraft, 'utf8').replace(/^\uFEFF/u, '');
  const beforeRoles = mode === '去毒' ? knownRoles || priorConfirmedRoles(book, before?.hash) : null;
  const checked = verifyReview(record, current, before, draft, mode, beforeRoles, plan);
  if (checked.issues.length) {
    throw new Error('报告验收未通过\n' + checked.issues.slice(0, 35).map(issue => '- ' + issue).join('\n')
      + (checked.issues.length > 35 ? `\n另有 ${checked.issues.length - 35} 项。` : ''));
  }
  const staging = path.join(book, CACHE, '验收报告.md');
  const word = path.join(book, CACHE, '验收报告.docx');
  atomicWrite(staging, renderReview(record, draft, checked));
  const generated = spawnSync('pwsh', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'md_to_docx.ps1'),
    '-MarkdownPath', staging, '-OutputDocxPath', word,
  ], { encoding: 'utf8', windowsHide: true });
  if (generated.error || generated.status !== 0) throw new Error(`Word 验收生成失败。${generated.error?.message || generated.stderr}`);
  return {
    markdown: fs.readFileSync(staging), word: fs.readFileSync(word), completeness: record.覆盖.结论,
    heroineNames: [...checked.roster.values()].map(role => [role.姓名, ...role.别名].filter(hasText).join('=')),
  };
}

module.exports = {
  CACHE, DETOX_PLAN, DRAFT, REVIEW, STATE, findCleanDefects, loadDocument, makeReviewDraft, partnerClues,
  priorConfirmedRoles, priorScanReview, readState, relativeToBook, stageReport, validateDetoxPlan, verifyReview, writeState,
};
