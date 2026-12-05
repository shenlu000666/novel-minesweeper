#!/usr/bin/env node
/**
 * 月漪及网文 TXT 零依赖智能精校排版引擎 (clean_novel.js)
 *
 * 核心能力:
 *   1. 自动识别 UTF-8 / UTF-8-BOM / GB18030 / UTF-16LE 编码，统一输出为 UTF-8 with BOM (阅读器零乱码)
 *   2. 整行清除【月漪】首尾重复版权/群号广告块、<img src=...> 标签、紫薯布丁凑字行
 *   3. 清除隐形零宽干扰符，自动加锁保护颜文字(如 ヽ(*。Д)o゜)、网络梗(6π9)、科学单位及全书高频专名
 *   4. 三遍递进单行局部剥离【月漪】行内防盗乱码水印（硬锚点符号簇 + 本书高频脏字 + 9~10位QQ号谐音链）
 *   5. 零歧义常见拼音河蟹词修复 + 卷章标题规范化 + 全书正文双全角空格(　　)缩进与标准单空行排版
 *
 * CLI 用法:
 *   node 02_自动扫雷辅助工具/clean_novel.js "<输入原TXT路径>" "<输出精校TXT路径>" "[输出精校日志MD路径]" "[规范书名]"
 */

const fs = require('fs');
const path = require('path');

const { atomicWrite, chapterUpdateMarkers, checksum, decodeText, isVolumeOnlyHeader, parseChapters, splitLines } = require('./novel_text');

// 严格水印专用生僻/异体字集合（正常网文正文绝不单独使用，一蹴而就/蹴鞠已预先加锁保护）
const STRICT_WM_CHARS = new Set([
  ...'陾侕栮弍貳鸸紦覇俬罒迩兒镹氿澪箘蹴踆厁鏾囷麇叕亻氵衤彡鳓叄弎傘飼玐儛岄裠帬峮宭锍岜镏翏鹨筘羣〄〒〆〇〃〱〲〳〴〵〷〼〽〓〘〙',
]);

// 外层可直接联动吸收的月漪 0~9 QQ群号专用谐音汉字表（剔除“月/裙/群/一~九”等正文中极易紧邻水印的正常高频字，配合词组保护锁零误伤）
const HOMO_OUTER_CHARS = new Set([
  ...'零〇灵邻另淋铃龄霖玲磷冥令林笼凌菱陵聆苓翎羚泠冷',
  ...'壹伊艺亿仪尹医衣易依怡翼亦弈裔异椅吆幺霓疑',
  ...'贰洱尔爾児饵',
  ...'叁散伞珊陕掺衫舢',
  ...'肆泗寺似逝师私司斯亖丝咝',
  ...'伍吾吴武务屋巫舞污捂悟倭唔午',
  ...'陆陸柳流留硫琉瘤溜遛刘轳熘碌璐',
  ...'柒漆崎琦祁祈泣弃妻器旗起奇棋训企鳍齐凄戚沏栖歧洽',
  ...'捌扒疤芭爸罢拔坝巴靶笆',
  ...'玖韭鸠疚究久酒揪咎阄灸',
  ...'漪阅悦越玥栎撩虾蔫逡梆疴嘬',
]);

// 夹心桥接与边界谐音字（仅当两侧均被水印/谐音链包围，或紧贴已确认长水印且另一侧为行首/行尾/缩进/引号句末边界时才吸收）
const HOMO_SANDWICH_CHARS = new Set([
  ...'一二三四五六七八九十百吧死事意已以发山人你我他她它思气物把群裙球引聊月首發盈就是',
]);

// 水印内部常见连接杂符（严禁包含全角空格 \u3000 及正常句号/逗号/波浪号/对话引号！）
const INLINE_NOISE_CHARS = new Set([...'%#&$^|\\{}<>_@`=+*-/·・／＊ー;；']);

// 常见含谐音字的正文正常双字/多字词保护表（加锁防止水印恰好插在词头词尾时误吞）
const PROTECTED_COMMON_WORDS = [
  '诱饵', '鱼饵', '毒饵', '饵料', '一蹴而就', '蹴鞠', '一蹴即至', '鱼鳍', '背鳍', '尾鳍',
  '掺杂', '掺和', '掺假', '笼罩', '牢笼', '灯笼', '鸟笼', '蒸笼', '囚笼',
  '整齐', '齐全', '一齐', '齐心', '齐聚', '看齐', '并驾齐驱',
  '下巴', '尾巴', '嘴巴', '巴掌', '巴士', '结巴', '泥巴', '大巴', '干巴巴', '眼巴巴', '可怜巴巴', '巴不得',
  '衬衫', '衣衫', '长衫', '汗衫', '衣衫不整', '裙摆', '校裙', '长裙', '短裙', '连衣裙', '百褶裙',
  '森林', '树林', '竹林', '山林', '林间', '密林',
  '石榴', '榴莲', '删除', '删掉', '删减', '删去', '寒冷', '冰冷', '冷笑', '冷静', '冷漠', '冷淡', '冷汗', '发冷', '生冷', '冷清', '冷风', '冷水', '冷气', '冷冷', '高冷', '冷哼', '冷眼',
  '怀疑', '疑惑', '疑问', '迟疑', '无疑', '可疑', '疑心', '疑似', '半信半疑', '将信将疑', '迟疑不决',
  '融洽', '接洽', '商洽', '中午', '上午', '下午', '午休', '午餐', '午饭', '午夜', '正午', '午后', '午睡',
];

// 100% 零歧义常见平台拼音屏蔽词精确替换表
const SAFE_PINYIN_FIXES = [
  ['xi惯', '习惯'], ['恶xi', '恶习'], ['xi性', '习性'], ['xi俗', '习俗'],
  ['学xi', '学习'], ['补xi', '补习'], ['复xi', '复习'], ['自xi', '自习'],
  ['练xi', '练习'], ['研xi', '研习'], ['前xi', '前戏'], ['xi得性', '习得性'],
  ['附jin', '附近'], ['很jin', '很近'], ['靠jin', '靠近'], ['接jin', '接近'],
  ['亲jin', '亲近'], ['拉jin', '拉近'], ['凑jin', '凑近'], ['最jin', '最近'],
  ['hu乱', '胡乱'], ['hu思乱', '胡思乱'], ['hu搅蛮', '胡搅蛮'], ['截hu', '截胡'],
  ['水ping', '水平'], ['ping静', '平静'], ['ping淡', '平淡'], ['ping日', '平日'],
  ['ping手', '平手'], ['ping常', '平常'], ['公ping', '公平'], ['地ping线', '地平线'], ['抚ping', '抚平'],
  ['刺ji', '刺激'], ['ci激', '刺激'], ['ji情', '激情'], ['beng溃', '崩溃'],
  ['调jiao', '调教'], ['shao妇', '少妇'], ['女xing', '女性'], ['充xue', '充血'],
  ['bao裹', '包裹'], ['tie身yi物', '贴身衣物'], ['善解人yi', '善解人意'],
];

// 判定单字符是否属于强异常防盗硬锚点（覆盖拉丁扩展/西里尔/亚美尼亚/希腊/切罗基/古文字/数学花体/罗马数字/圈号）
function isHardAnchorChar(ch) {
  if (STRICT_WM_CHARS.has(ch)) return true;
  const cp = ch.codePointAt(0);
  if (cp >= 0x00C0 && cp <= 0x02AF && cp !== 0x00D7 && cp !== 0x00F7 && cp !== 0x00B0) return true; // ı (U+0131) 等拉丁扩展伪装字母（排除 × ÷ °）
  if (cp >= 0x0370 && cp <= 0x058F) return true; // 希腊 / 西里尔(іІ) / 亚美尼亚(ս) (颜文字 Д、俄语整句与 6π9 已预先加锁保护)
  if ((cp >= 0x13A0 && cp <= 0x13FF) || (cp >= 0x1E00 && cp <= 0x1EFF) || (cp >= 0x2C60 && cp <= 0x2C7F) || (cp >= 0xA720 && cp <= 0xA7FF) || (cp >= 0xAB30 && cp <= 0xABBF)) return true; // 切罗基文 Ꭻꮩ 与拉丁扩展 ꭒụ
  if (cp >= 0x2150 && cp <= 0x218F) return true; // 罗马数字 Ⅹↀ（正常 Ⅰ型/Ⅱ级 已在 protectLegitTokens 中加锁保护！）
  if (cp === 0x2205 || cp === 0x2206 || cp === 0x221E || cp === 0x2299 || cp === 0x2116) return true; // ∅ ∆ ∞ ⊙ №
  if (cp >= 0x2336 && cp <= 0x237A) return true; // APL 符号 ⍳
  if (cp >= 0x2460 && cp <= 0x24FF) return true; // ①②⑴⒈Ⓐ
  if (cp >= 0x2776 && cp <= 0x2793) return true; // ❶❷
  if (cp >= 0x3021 && cp <= 0x302F) return true; // 〡〢〣
  if (cp >= 0x3200 && cp <= 0x3229) return true; // ㈠㈡
  if (cp >= 0xFF10 && cp <= 0xFF19) return true; // 全角数字 ０-９
  if (cp >= 0x10000 && cp <= 0x1EEFF) return true; // 吕基亚古文字 𐊎 (U+1028E) 及数学花体字母数字 𝔹𝞰𝖰 (U+1D400-1D7FF)
  return false;
}

// 加锁保护颜文字、网络梗、科学符号、俄语整词、常见词汇与全书高频专名，防止误伤
function protectLegitTokens(line, knownNames) {
  const holders = [];
  const put = (m) => {
    const token = String.fromCodePoint(0xE000 + holders.length);
    holders.push(m);
    return token;
  };
  let s = line;
  // 1. 颜文字保护 (如 ヽ（*。Д）o゜、(╯°□°）╯)
  s = s.replace(/ヽ[（(][^）)\r\n]{1,14}[）)][oOｏＯ゜°~～]*/g, put);
  s = s.replace(/[（(][╯╰°□°´｀・ω・≧▽≦^_~><T\-*。Д皿艹]{2,14}[）)][╯╰oO゜°~～]*/g, put);
  // 2. 网络梗、罗马型号与科学符号保护 (6π9, Ⅰ型, α波, β世界线, Ω级, μ's, 正常俄语台词如艾莉同学)
  s = s.replace(/6π9/g, put);
  s = s.replace(/μ's/gi, put);
  s = s.replace(/[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ](?:型|级|代|号|阶|期|区|类|世|式)/g, put);
  s = s.replace(/[αβγδεπμΩω](?:波|射线|粒子|星|区|级|型|系|世界线|小队|基因|受体|协议|测试)/g, put);
  s = s.replace(/[А-Яа-яЁё]{3,}(?:\s+[А-Яа-яЁё!,?.…]{1,})*/g, put);
  // 行首的阿拉伯数字可能是章号、清单或正文数值，不随邻接水印一起剥离。
  s = s.replace(/^(\s*)(\d{1,4})(?!\d)/u, (_, indent, number) => indent + put(number));
  // 保护正文里的书卷号、专名后缀、列表序号、系统效果编号和数学符号。
  s = s.replace(/《[^》\r\n]{1,65}[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ][^》\r\n]{0,20}》/gu, put);
  s = s.replace(/[\p{Script=Han}A-Za-z]{1,24}[-－][ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ]+/gu, put);
  s = s.replace(/(?:效果|技能|能力|选项|等级|任务|编号|门号)[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳](?:[-－]\d+)?/gu, put);
  s = s.replace(/^(\s*)([①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳])(?=[\p{Script=Han}“「])/u, (_, indent, number) => indent + put(number));
  s = s.replace(/[①②③④⑤⑥⑦⑧⑨⑩]号(?=[\p{Script=Han}])/gu, put);
  s = s.replace(/[“"'「『（(]∞[”"'」』）)]|(?:\d[\d.,万亿年月天]*|[无穷])(?:至|[～~≤≥±=＋+\-])∞|∞(?=】|[，。；：、])|[∅∆](?=[，。】])/gu, put);
  // 3. 含谐音字的正常高频汉语词组保护（如 诱饵、一蹴而就、裙摆、下巴）
  for (const w of PROTECTED_COMMON_WORDS) {
    if (s.includes(w)) {
      s = s.split(w).join(put(w));
    }
  }
  // 4. 全书高频专名保护
  for (const nm of knownNames) {
    if (s.includes(nm)) {
      s = s.split(nm).join(put(nm));
    }
  }
  return { s, holders };
}

function restoreProtectedTokens(str, holders) {
  return str.replace(/[\uE000-\uEFFF]/g, (ch) => holders[ch.codePointAt(0) - 0xE000] ?? '');
}

function isProtectedPlaceholder(ch) {
  const cp = ch.codePointAt(0);
  return cp >= 0xE000 && cp <= 0xEFFF;
}

// 带首发标识，或品牌字中夹有采集符号的短串。正常人名和句末标点保留。
const BRAND_WORD = '(?:月|阅|越|玥|悦|栎|yue)';
const BRAND_TAIL = '(?:漪|yi|衣|已|怡)';
const BRAND_EDGE = '[-.*\\/\\\\|~@#$%^&*+=_·・／＊ー]';
const BRAND_INNER = '[-.*\\/\\\\|~@#$%^&*+=_·・／＊ー!！?？]';
const BRAND_INLINE_RE = new RegExp(
  BRAND_EDGE + '*(?:' + BRAND_WORD + '\\s*' + BRAND_INNER + '*\\s*' + BRAND_TAIL
    + '\\s*' + BRAND_INNER + '*\\s*首\\s*' + BRAND_INNER + '*\\s*(?:发|發|fa)'
    + '|' + BRAND_WORD + '\\s*' + BRAND_INNER + '+\\s*' + BRAND_TAIL + ')'
    + BRAND_EDGE + '*', 'giu',
);
const ADVERTISEMENT = /^(?:本书由【(?:月漪|灵梦)】整理|【(?:月漪|灵梦)】提醒您|【(?:月漪|灵梦)(?:免费外群|中转群)|本群免费提取全网平台已购)/u;
const GROUP_AD = /[【\[]?\s*(?:月漪|灵梦)(?:免费外群|中转群)\s*[0-9０-９]*号?\s*[】\]]?\s*[——–－:\-： ]*\d{7,12}(?!\d)/gu;
const PLACEHOLDER = /^(?:<img\s+[^>]*>|(?:紫薯布丁){3,}|(?:0\s+)?\.{4,}\s+0)$/iu;
const ZERO_WIDTH = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u200A-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u180E]/gu;
const WATERMARK_SYMBOL = /^[\dA-Za-z（）()!？…～~\s]$/u;

function stripInlineWatermarkFromLine(rawLine, knownNames) {
  const { s, holders } = protectLegitTokens(rawLine, knownNames);
  const text = s.replace(BRAND_INLINE_RE, '');
  const chars = Array.from(text);
  const eligible = (ch) => !isProtectedPlaceholder(ch) && ch !== '\u3000'
    && (isHardAnchorChar(ch) || HOMO_OUTER_CHARS.has(ch) || HOMO_SANDWICH_CHARS.has(ch)
      || INLINE_NOISE_CHARS.has(ch) || WATERMARK_SYMBOL.test(ch));
  const result = [];
  for (let start = 0; start < chars.length;) {
    if (!eligible(chars[start])) {
      result.push(chars[start++]);
      continue;
    }
    let end = start + 1;
    while (end < chars.length && eligible(chars[end])) end++;
    let left = start;
    let right = end;
    // 常用汉字、句末标点和正常空白可与水印相邻，仅保留为边界。
    while (left < right && (HOMO_SANDWICH_CHARS.has(chars[left]) || /^[\s！!？?…]$/u.test(chars[left]))) left++;
    while (right > left && (HOMO_SANDWICH_CHARS.has(chars[right - 1]) || /^[\s！!？?…]$/u.test(chars[right - 1]))) right--;
    const run = chars.slice(left, right);
    const hard = run.filter(isHardAnchorChar).length;
    const homophones = run.filter(ch => HOMO_OUTER_CHARS.has(ch) || STRICT_WM_CHARS.has(ch)).length;
    const confirmed = run.length >= 6 && run.length <= 38 && homophones >= 3 && (hard >= 2 || (hard >= 1 && homophones >= 7));
    if (confirmed) {
      result.push(...chars.slice(start, left), ...chars.slice(right, end));
    } else {
      result.push(...chars.slice(start, end));
    }
    start = end;
  }
  const cleaned = restoreProtectedTokens(result.join(''), holders);
  return { cleaned, changed: cleaned !== rawLine };
}

function normalizeChapterHeader(rawTitle) {
  let t = rawTitle.trim();
  t = t.replace(/^(?:[^\u4e00-\u9fa5A-Za-z0-9【（(第序楔尾终番]+\s*)+/u, '').trim();
  t = t.replace(/[（(]\s*(?:\d+(?:\.\d+)?\s*[kKwW万千字]*(?:\s*[，,、/+-]?\s*(?:求[追首月推荐收藏票订鮮花打赏]+|二合一|大章|加更|还悬赏|补更|第[一二三四五六七八九十\d]+更))*|(?:新书起航\s*[，,]?\s*)?求[追首月推荐收藏票订鲜花评价票打赏]+[^）)]*)\s*[）)]+$/u, '').trim();
  t = t.replace(/（\s*）|\(\s*\)$/g, '').trim();
  t = t.replace(/^(第\s*[0-9零一二三四五六七八九十百千万两]+\s*[章节回幕篇集])[：:、，]\s*/u, '$1 ');
  t = t.replace(/^(第\s*[0-9零一二三四五六七八九十百千万两]+\s*[章节回幕篇集])(?=[\u4e00-\u9fa5“"【])/u, '$1 ');
  return t;
}

// 先留下原稿行号，再执行删广告、解码文本清理和统一排版。
function prepareNovel(rawDecoded, origEncoding, cleanBookTitle, rawHash) {
  const rawLines = splitLines(rawDecoded);
  const stats = {
    origEncoding, origLines: rawLines.length, adLinesRemoved: 0, imgOrFillerRemoved: 0,
    zeroWidthCleanedLines: 0, inlineWatermarkLines: 0, pinyinFixes: 0, chaptersFormatted: 0,
  };
  const stages = [];
  const discarded = [];
  for (let i = 0; i < rawLines.length; i++) {
    const before = rawLines[i];
    let unmarked = before.replace(ZERO_WIDTH, '').replace(/\t+/g, ' ');
    const flags = [];
    if (unmarked !== before) {
      stats.zeroWidthCleanedLines++;
      flags.push('清理隐形字符');
    }
    const withoutGroup = unmarked.replace(GROUP_AD, match => /^\s/u.test(match) ? ' ' : '');
    const groupRemoved = withoutGroup !== unmarked;
    const groupNoise = groupRemoved && (/^[\s\p{P}\p{S}]*$/u.test(withoutGroup)
      || (/^[A-Za-z\s.,:;!?~_\-]+$/u.test(withoutGroup)
        && (withoutGroup.match(/[A-Za-z]+/g) || []).every(word => word.length <= 4)
        && (withoutGroup.match(/[~!?_.,:;\-]/g) || []).length >= 10));
    if (groupNoise || ADVERTISEMENT.test(withoutGroup.trim())) {
      stats.adLinesRemoved++;
      discarded.push({ rawLine: i + 1, outputLine: null, before, after: '', reasons: ['整行采集广告'] });
      continue;
    }
    if (groupRemoved) {
      unmarked = withoutGroup;
      flags.push('行内采集广告');
    }
    if (PLACEHOLDER.test(unmarked.trim())) {
      stats.imgOrFillerRemoved++;
      discarded.push({ rawLine: i + 1, outputLine: null, before, after: '', reasons: ['采集占位'] });
    } else {
      stages.push({ rawLine: i + 1, before, text: unmarked, reasons: flags });
    }
  }

  const nameCounts = new Map();
  const namePattern = /(?:^|[，。！？；：“”‘’（）\s])([\p{Script=Han}]{2,4}?)(?:看着|望着|笑道|说道|问道|喊道|轻声道|嗔道|微微一笑|摇了摇头|点了点头|叹了口气)/gu;
  for (const { text } of stages) {
    if (!text || text.length > 250 || Array.from(text).some(isHardAnchorChar)) continue;
    for (const m of text.matchAll(namePattern)) {
      if (/[地的不着了过吗呢吧啊呀与和及在把被让给向往从到对很太更最又也都还就才只却]/u.test(m[1])) continue;
      nameCounts.set(m[1], (nameCounts.get(m[1]) || 0) + 1);
    }
  }
  const knownNames = [...nameCounts].filter(([, count]) => count >= 8)
    .sort((a, b) => b[0].length - a[0].length || b[1] - a[1]).slice(0, 60).map(([name]) => name);

  for (const row of stages) {
    if (!row.text.trim()) continue;
    const widthFree = stripInlineWatermarkFromLine(row.text, knownNames);
    if (widthFree.changed) {
      stats.inlineWatermarkLines++;
      row.reasons.push('行内水印');
      row.text = widthFree.cleaned;
    }
    for (const [bad, good] of SAFE_PINYIN_FIXES) {
      if (!row.text.includes(bad)) continue;
      const parts = row.text.split(bad);
      stats.pinyinFixes += parts.length - 1;
      row.text = parts.join(good);
      row.reasons.push(`拼音还原 ${bad}`);
    }
  }

  const sourceLines = stages.map(row => row.text);
  const doubts = [];
  const selected = new Map(parseChapters(sourceLines, doubts)
    .filter(chapter => chapter.kind !== 'virtual').map(chapter => [chapter.startLine, chapter]));
  const out = [];
  const suspicious = [];
  const changes = [...discarded];
  const lineMap = [];
  const blank = () => {
    if (out.length && out.at(-1) !== '') out.push('');
  };
  let inFrontMatter = true;
  const firstReadable = stages.find(row => row.text.trim())?.text.trim();
  const titleInInput = cleanBookTitle && firstReadable &&
    (firstReadable === cleanBookTitle || firstReadable === cleanBookTitle.slice(1, -1));
  if (cleanBookTitle && !titleInInput) {
    out.push(cleanBookTitle);
    blank();
    changes.push({ rawLine: null, outputLine: 1, before: '', after: cleanBookTitle, reasons: ['补入书名，原首句保留'] });
  }

  for (const [i, row] of stages.entries()) {
    const trimmed = row.text.trim();
    if (!trimmed) {
      if (row.reasons.length && row.before.trim()) changes.push({
        rawLine: row.rawLine, outputLine: null, before: row.before, after: '', reasons: row.reasons,
      });
      continue;
    }
    const chapter = selected.get(i + 1);
    let formatted;
    if (chapter || isVolumeOnlyHeader(trimmed)) {
      inFrontMatter = false;
      blank();
      formatted = chapter ? normalizeChapterHeader(trimmed) : trimmed;
      if (formatted !== trimmed) row.reasons.push('章名格式');
      if (chapter) stats.chaptersFormatted++;
    } else if (inFrontMatter && i < 90 && (trimmed === firstReadable && titleInInput || /^(作者|简介|簡介)[:：]/u.test(trimmed))) {
      formatted = trimmed === firstReadable && titleInInput ? cleanBookTitle : trimmed.replace(/^作者[:：]\s*/u, '作者：');
      if (formatted !== trimmed) row.reasons.push('书首格式');
    } else {
      formatted = '　　' + trimmed;
    }
    out.push(formatted);
    const outputLine = out.length;
    lineMap.push([row.rawLine, outputLine]);
    if (row.reasons.length || row.before.trim() !== formatted.trim()) {
      changes.push({ rawLine: row.rawLine, outputLine, before: row.before, after: formatted, reasons: row.reasons });
    }
    if (/月[\s!@#$%^&*+=_·・\/\-]*漪|阅[\s!@#$%^&*+=_·・\/\-]*漪|(?:[陾侕栮弍鸸紦俬罒镹氿箘厁鏾飼玐帬峮宭鳓]{2,})|�/u.test(trimmed)) {
      suspicious.push({ rawLine: row.rawLine, outputLine, text: trimmed });
    }
    blank();
  }
  if (out.at(-1) === '') out.pop();
  const content = '\uFEFF' + out.join('\r\n') + '\r\n';
  const cleanLines = splitLines(content.slice(1));
  const finalChapters = parseChapters(cleanLines).filter(chapter => chapter.kind !== 'virtual');
  // 上下篇标记来自作者行，单独核对坐标，避免清洗前后共用分章误差。
  const indexed = new Set(finalChapters.map(chapter => chapter.startLine));
  const unindexedParts = lineMap.filter(([raw, line]) => !indexed.has(line)
    && /^\s*[1-9]\d{0,3}\s*[·・]\s*[上中下][\s：:]\s*\S/u.test(rawLines[raw - 1]));
  if (unindexedParts.length) {
    throw new Error('原稿分篇章头未索引，请复核原稿第 ' + unindexedParts.slice(0, 6).map(([raw]) => raw).join('、') + ' 行。');
  }
  const outputByRaw = new Map(lineMap);
  const rawLineOf = stageLine => stages[stageLine - 1]?.rawLine;
  const chapterBoundaries = [...selected.keys()].map(line => {
    const rawLine = rawLineOf(line);
    return { rawLine, outputLine: outputByRaw.get(rawLine) };
  });
  const chapterDoubts = doubts.map(({ line, reason, previous, next }) => ({
    rawLine: rawLineOf(line), outputLine: outputByRaw.get(rawLineOf(line)), reason,
    previousRawLine: rawLineOf(previous), nextRawLine: rawLineOf(next), text: rawLines[rawLineOf(line) - 1].trim(),
  }));
  if (finalChapters.length !== chapterBoundaries.length
    || finalChapters.some((chapter, index) => chapter.startLine !== chapterBoundaries[index].outputLine)) {
    throw new Error('排版前后识别的章节位置不一致，请回查章头后再重试，原稿与现有成品仍可复核。');
  }

  // 时间行是独立于章名格式的原稿证据。只有重复使用时才逐处验证章头及时间行的对应。
  const updated = chapterUpdateMarkers(sourceLines);
  if (updated.size >= 3) {
    const deliveredUpdates = chapterUpdateMarkers(cleanLines);
    const missing = [...updated].find(([heading, marker]) => {
      const newHeading = outputByRaw.get(rawLineOf(heading));
      return !indexed.has(newHeading) || deliveredUpdates.get(newHeading) !== outputByRaw.get(rawLineOf(marker));
    });
    if (missing) {
      throw new Error('原稿第 ' + rawLineOf(missing[1]) + ' 行的章节更新时间未对应到章头，请核对原稿第 ' + rawLineOf(missing[0]) + ' 行。');
    }
  }
  return {
    content, stats, lineMap, changes: changes.sort((a, b) => (a.rawLine || 0) - (b.rawLine || 0)),
    chapterBoundaries, chapterDoubts, suspicious, origPureChars: rawDecoded.replace(/\s+/g, '').length,
    cleanPureChars: content.replace(/\s+/g, '').length, rawHash,
    outLineCount: out.length, chapterCount: finalChapters.length,
  };
}

function cleanAndFormatNovel(inputTxtPath, outputTxtPath, logMdPath = null, cleanBookTitleStr = null) {
  const original = fs.readFileSync(inputTxtPath);
  const decoded = decodeText(original);
  const proof = prepareNovel(decoded.text, decoded.encoding, cleanBookTitleStr, checksum(original));
  if (path.resolve(inputTxtPath) === path.resolve(outputTxtPath) ||
      (fs.existsSync(outputTxtPath) && fs.realpathSync(inputTxtPath) === fs.realpathSync(outputTxtPath))) {
    throw new Error('精校成品路径需要与输入原稿不同。');
  }
  if (logMdPath) {
    const bookFolder = path.dirname(path.dirname(logMdPath));
    const shown = (file) => path.relative(bookFolder, file).split(path.sep).join('/');
    const changePath = path.join(path.dirname(logMdPath), '精校删改记录.json');
    const log = [
      '# 文本精校排版与残留复核', '',
      '- **原始底稿文件**: `' + shown(inputTxtPath) + '`',
      '- **精校成品文件**: `' + shown(outputTxtPath) + '`',
      '- 路径相对于本书目录。原稿行号从原始 TXT 第一行计数。',
      '- 编码 ' + decoded.encoding + ' → UTF-8 with BOM',
      '- 全文章节 ' + proof.chapterCount + '。未识别章号时按分段查阅。',
      '- 去空白字数 ' + proof.origPureChars + ' → ' + proof.cleanPureChars,
      '- 整行广告 ' + proof.stats.adLinesRemoved + '。占位行 ' + proof.stats.imgOrFillerRemoved
        + '。行内处理 ' + proof.stats.inlineWatermarkLines + ' 行。拼音还原 ' + proof.stats.pinyinFixes + ' 处。',
      '- 全量对应和删改记录见 `精校删改记录.json`。',
      '', '## 原稿与成品对照抽样', '',
    ];
    for (const change of proof.changes.filter(c => c.reasons.includes('行内水印')).slice(0, 25)) {
      log.push('- **[原行 ' + change.rawLine + ']** → ' + (change.outputLine ? '精校行 ' + change.outputLine : '整行剥离'));
      log.push('  - 清洗前: `' + change.before.trim().slice(0, 140).replace(/`/g, '｀') + '`');
      log.push('  - 清洗后: `' + change.after.trim().slice(0, 140).replace(/`/g, '｀') + '`');
    }
    log.push('', '## 疑似残留需按上下文复核', '', '共标记 ' + proof.suspicious.length + ' 行。');
    for (const row of proof.suspicious.slice(0, 20)) {
      log.push('- 原稿第 ' + row.rawLine + ' 行／精校第 ' + row.outputLine + ' 行 `' + row.text.slice(0, 140).replace(/`/g, '｀') + '`');
    }
    if (proof.chapterDoubts.length) {
      log.push('', '## 章界疑点', '', '已按正文排版，共 ' + proof.chapterDoubts.length + ' 处。核对相邻章头与原文。');
      for (const row of proof.chapterDoubts.slice(0, 20)) {
        const neighbors = [row.previousRawLine, row.nextRawLine].filter(Boolean).join('、');
        log.push('- 原稿第 ' + row.rawLine + ' 行／精校第 ' + row.outputLine + ' 行。' + row.reason
          + (neighbors ? '。相邻章头在原稿第 ' + neighbors + ' 行' : '') + '。' + row.text.slice(0, 140));
      }
    }
    atomicWrite(changePath, JSON.stringify({
      rawHash: proof.rawHash, cleanHash: checksum(proof.content), original: shown(inputTxtPath), output: shown(outputTxtPath),
      lineMap: proof.lineMap, chapterBoundaries: proof.chapterBoundaries, chapterDoubts: proof.chapterDoubts,
      changes: proof.changes, suspicious: proof.suspicious,
    }, null, 2));
    atomicWrite(logMdPath, log.join('\n') + '\n');
  }
  atomicWrite(outputTxtPath, proof.content);
  return {
    outputTxtPath, origEncoding: decoded.encoding, origPureChars: proof.origPureChars, cleanPureChars: proof.cleanPureChars,
    outLineCount: proof.outLineCount, ...proof.stats, suspiciousCount: proof.suspicious.length,
  };
}

if (require.main === module) {
  const [, , input, output, log, title] = process.argv;
  if (!input || !output) throw new Error('用法：node clean_novel.js <输入TXT> <精校TXT> [日志路径] [书名]');
  const result = cleanAndFormatNovel(input, output, log, title);
  console.log(`精校完成 ${result.outputTxtPath}。疑似残留 ${result.suspiciousCount} 行。`);
}

module.exports = { cleanAndFormatNovel, prepareNovel };
