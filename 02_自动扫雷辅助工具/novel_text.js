'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function decodeText(buffer) {
  const bom = [
    [[0xef, 0xbb, 0xbf], 'utf-8', 'UTF-8-BOM'],
    [[0xff, 0xfe], 'utf-16le', 'UTF-16LE'],
    [[0xfe, 0xff], 'utf-16be', 'UTF-16BE'],
  ].find(([bytes]) => bytes.every((byte, index) => buffer[index] === byte));
  if (bom) {
    const [bytes, codec, encoding] = bom;
    return { text: new TextDecoder(codec, { fatal: true }).decode(buffer.subarray(bytes.length)), encoding };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'UTF-8' };
  } catch {
    return { text: new TextDecoder('gb18030', { fatal: true }).decode(buffer), encoding: 'GB18030' };
  }
}

function splitLines(text) {
  return text.split(/\r\n|\n|\r/);
}

function readNovelText(file) {
  return decodeText(fs.readFileSync(file));
}

function checksum(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function atomicWrite(file, data) {
  const temporary = path.join(path.dirname(file), `.写入-${crypto.randomUUID()}.tmp`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(temporary, data, { flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function insideDirectory(directory, file) {
  const relative = path.relative(directory, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

const CHAPTER_INDEX_VERSION = 2;
const CHAPTER_UPDATE = /^章节更新时间[：:]\s*\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?$/u;

function chapterUpdateMarkers(lines) {
  const markers = new Map();
  let previous = 0;
  for (const [index, line] of lines.entries()) {
    const text = line.trim();
    if (!text) continue;
    if (previous && CHAPTER_UPDATE.test(text)) markers.set(previous, index + 1);
    previous = index + 1;
  }
  return markers;
}

const CN_NUMBERS = '零〇一二三四五六七八九十百千万两';
const EXPLICIT_CHAPTER = new RegExp(
  '^(?:(正文|作品相关|.{1,27}?[：:】])\\s*)?(?:第\\s*([0-9' + CN_NUMBERS
  + ']+)\\s*([章节回幕篇集])|Chapter\\s*(\\d+))', 'iu',
);
const SPECIAL_CHAPTER = /^(?:正文[：: ]*)?(序章|序言|序幕|楔子|引子|尾声|终章|完结感言|后记|番外)(?=$|[\s：:、，。—\-（(【\p{Script=Han}\d])/u;
const VOLUME = new RegExp('^(?:正文\\s*)?第\\s*[0-9' + CN_NUMBERS + ']+\\s*卷(?=$|[：:\\s])', 'u');
const LEADING_MARKS = /^(?:(?:\p{Extended_Pictographic}[\uFE0F]?|[☆★◆◇])\s*)+/u;
const NUMBERED_TITLE = /^(?:【(\d{1,4})】\s*(\S.*)|(\d{1,4})(?!\d)(?:[、.．]+\s*(?:[\p{Letter}“「『【（(《]).*|\s+(?:[\p{Letter}\p{Number}“「『【（(《]).*))$/u;
const JOINED_TITLE = /^(\d{1,4})(?!\d)((?:[\p{Letter}“「『【（《：:]).*)$/u;
const SPLIT_TITLE = /^(\d{1,4})\s*[·・]\s*([上中下])(?:\s+|[：:．.])\s*(\S.*)$/u;
const NUMBER_MEASURE = /^(?:个|名|只|头|条|枚|位|份|颗|滴|张|双|场|人[。。，、]|辆|艘|栋|层|站|月[份日票]|年[月以后前间]|岁|毫[米秒升]|厘米|公里|米[长高深远内外左右]|秒|分钟|小时|万[人字元]|亿[人字元]|元[。！，]|推荐票|月票|刀片)/u;

function chapterCandidate(line, dated) {
  const text = line.trim().replace(LEADING_MARKS, '');
  if (!text || (text.length > 100 && !dated) || /^[“"「『‘']/u.test(text) || /^【(?:月漪|灵梦)/u.test(text)) return null;
  const title = text;
  const explicit = title.match(EXPLICIT_CHAPTER);
  if (explicit) {
    const tail = title.slice(explicit[0].length);
    const delimiter = /^[\s：:、.．—-]/u.test(tail);
    const excerpt = /^\s*(?:摘[选录]|节选)\s*[：:]?\s*[“"「『]/u.test(tail);
    const indented = /^[\u3000 \t]{2}/u.test(line);
    const sentence = (indented && /[。；】]$/u.test(title)) || (/[^。；][。；]$/u.test(tail)
      && (!delimiter || tail.trim().length >= 36 && /[，。；]/u.test(tail.slice(0, -1))));
    return {
      title, printedNumber: explicit[2] || explicit[4], volumePrefix: explicit[1] || '', kind: 'explicit',
      unit: explicit[3] || 'Chapter', doubt: excerpt ? '疑似章内摘录' : (sentence ? '疑似连续正文' : ''),
    };
  }
  if (SPECIAL_CHAPTER.test(title) && !/[。；]$/u.test(title)) {
    return { title, printedNumber: null, volumePrefix: '', kind: 'special' };
  }
  const volumeNumber = title.match(/^(第[0-9一二三四五六七八九十百零两]+卷)[：:\s]+\s*(\d{1,4})(?!\d)/u);
  if (volumeNumber && !/[。；]$/u.test(title)) {
    return { title, printedNumber: volumeNumber[2], volumePrefix: volumeNumber[1], kind: 'explicit' };
  }
  if (VOLUME.test(text)) return null;
  const split = title.match(SPLIT_TITLE);
  if (split && Number(split[1]) > 0) {
    return { title, printedNumber: split[1], part: split[2], volumePrefix: '', kind: 'split' };
  }
  const numeric = title.match(NUMBERED_TITLE);
  if (numeric && Number(numeric[1] || numeric[3]) > 0 && (!/^[\u3000 \t]{2}/u.test(line) || !/[。；]$/u.test(title))) {
    return { title, printedNumber: numeric[1] || numeric[3], volumePrefix: '', kind: 'numbered' };
  }
  if (/^[1-9]\d{1,3}$/u.test(title) && !/^[\u3000 \t]{2}/u.test(line)) {
    return { title, printedNumber: title, volumePrefix: '', kind: 'bare' };
  }
  const joined = title.match(JOINED_TITLE);
  if (joined && Number(joined[1]) > 0 && (!NUMBER_MEASURE.test(joined[2]) || /^(?:头晕|只是|只要|条件|只有)/u.test(joined[2]))
    && (!/^[\u3000 \t]{2}/u.test(line) || !/[。；]$/u.test(title))) {
    return { title, printedNumber: joined[1], volumePrefix: '', kind: 'joined' };
  }
  return null;
}

function isVolumeOnlyHeader(line) {
  return /^(?:正文\s*)?第\s*[0-9零一二三四五六七八九十百两]+\s*卷(?:[：: ]+\s*[\p{Letter}\p{Number}，、—\- ]{1,30})?$/u.test(line.trim())
    && !EXPLICIT_CHAPTER.test(line.trim())
    && !/^第\s*[0-9零〇一二三四五六七八九十百两]+\s*卷[：:\s]+\s*\d{1,4}(?!\d)(?=$|\s|\p{Letter})/u.test(line.trim());
}

function ordinal(number) {
  if (number === null) return null;
  if (/^\d+$/u.test(number)) return Number(number);
  const digits = '零一二三四五六七八九';
  const units = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
  let total = 0;
  let digit = 0;
  for (const char of number.replaceAll('〇', '零').replaceAll('两', '二')) {
    const value = digits.indexOf(char);
    if (value >= 0) digit = value;
    else if (units[char]) {
      total += (digit || 1) * units[char];
      digit = 0;
    } else return null;
  }
  return total + digit;
}

// 混用格式时，数字章头须与前后的明确编号衔接，免把章节内的列表补进目录。
function mixedNumericHeadings(known, numbers) {
  const anchors = known.filter(chapter => chapter.kind === 'explicit' || chapter.kind === 'split');
  const spans = new Map();
  let cursor = 0;
  for (const candidate of numbers) {
    while (cursor < anchors.length && anchors[cursor].startLine < candidate.startLine) cursor++;
    if (!candidate.unindented || candidate.kind === 'bare') continue;
    const previous = anchors[cursor - 1];
    const next = anchors[cursor];
    const lower = previous?.volume === candidate.volume ? ordinal(previous.printedNumber) : null;
    const upper = next?.volume === candidate.volume ? ordinal(next.printedNumber) : null;
    if ((lower !== null && candidate.number <= lower) || (upper !== null && candidate.number >= upper)) continue;
    const spanKey = cursor + '\u0000' + candidate.volume;
    if (!spans.has(spanKey)) spans.set(spanKey, { lower, upper, runs: [] });
    const { runs } = spans.get(spanKey);
    const run = runs.at(-1);
    if (run?.at(-1).number + 1 === candidate.number && run.at(-1).volume === candidate.volume) run.push(candidate);
    else runs.push([candidate]);
  }
  const accepted = [];
  for (const { lower, upper, runs } of spans.values()) {
    for (const run of runs) {
      const startsInOrder = lower !== null && run[0].number === lower + 1;
      const endsInOrder = upper !== null && run.at(-1).number === upper - 1;
      if ((startsInOrder && endsInOrder) || (run.length >= 2 && (startsInOrder || endsInOrder))) {
        accepted.push(...run);
      }
    }
  }
  return accepted;
}

// 行内引用与正文句式即使符合编号格式，也需有原稿版式或邻章支持。
function findHeadingLines(lines, doubts) {
  const known = [];
  const numbers = [];
  const explicit = [];
  const updates = chapterUpdateMarkers(lines);
  let volume = '';
  let block = 0;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (isVolumeOnlyHeader(line)) {
      volume = trimmed;
      block++;
      continue;
    }
    const dated = updates.has(index + 1);
    const candidate = chapterCandidate(line, dated);
    if (!candidate) continue;
    const { unit, doubt, ...candidateHeading } = candidate;
    const heading = { ...candidateHeading, startLine: index + 1, volume: candidate.volumePrefix || volume };
    if (unit) {
      explicit.push({ heading, unit, doubt, dated });
    } else if (candidate.kind === 'explicit' || candidate.kind === 'special' || candidate.kind === 'split') {
      if (!/^[\u3000 \t]{2}/u.test(line) || candidate.kind !== 'special' || /^(序章|楔子|尾声|终章|后记|番外)/u.test(candidate.title)) {
        known.push(heading);
      }
    } else {
      const unindented = !/^[\u3000 \t]{2}/u.test(line);
      const separated = !lines[index - 1]?.trim() && !lines[index + 1]?.trim();
      if (unindented || separated || candidate.kind === 'joined') numbers.push({ ...heading, number: Number(candidate.printedNumber), unindented, separated, block });
    }
  }

  const anchors = explicit.filter(entry => !entry.doubt || entry.dated);
  let anchor = 0;
  for (const { heading, unit, doubt, dated } of explicit) {
    while (anchors[anchor]?.heading.startLine < heading.startLine) anchor++;
    if (!doubt || dated) {
      known.push(heading);
      continue;
    }
    const previous = anchors[anchor - 1];
    const next = anchors[anchor];
    const number = ordinal(heading.printedNumber);
    const fitsBetween = number !== null && previous?.unit === unit && next?.unit === unit
      && previous.heading.volume === heading.volume && next.heading.volume === heading.volume
      && ordinal(previous.heading.printedNumber) === number - 1 && ordinal(next.heading.printedNumber) === number + 1;
    if (fitsBetween && !(previous.dated && next.dated) && doubt !== '疑似章内摘录') {
      known.push(heading);
    } else if (doubts) {
      doubts.push({ line: heading.startLine, reason: doubt,
        previous: previous?.heading.startLine, next: next?.heading.startLine });
    }
  }
  known.sort((a, b) => a.startLine - b.startLine);

  const numeric = [];
  const ordered = () => known.concat(numeric.map(({ number, unindented, separated, block: section, ...heading }) => heading))
    .sort((left, right) => left.startLine - right.startLine);
  if (known.filter(chapter => chapter.kind === 'explicit').length >= 3) {
    numeric.push(...mixedNumericHeadings(known, numbers));
    return ordered();
  }
  const blocks = new Map();
  for (const heading of numbers) {
    if (!blocks.has(heading.block)) blocks.set(heading.block, []);
    blocks.get(heading.block).push(heading);
  }
  for (const group of blocks.values()) {
    const byLayout = group.filter(heading => heading.unindented);
    const neighbors = new Map();
    for (let i = 0; i < byLayout.length; i++) {
      const heading = byLayout[i];
      const previous = byLayout[i - 1];
      const next = byLayout[i + 1];
      if (heading.kind === 'numbered'
        || (previous && heading.number === previous.number + 1)
        || (next && next.number === heading.number + 1)
        || (previous && next && next.number === previous.number + 2)) neighbors.set(heading.startLine, heading);
    }
    const strong = [...neighbors.values()];
    let weakLast = null;
    let cursor = 0;
    for (const [position, heading] of group.entries()) {
      while (cursor < strong.length && strong[cursor].startLine < heading.startLine) cursor++;
      if (neighbors.has(heading.startLine)) {
        numeric.push(heading);
        weakLast = heading.number;
        continue;
      }
      if (strong.length < 4) {
        const seq = heading.number;
        if ((heading.unindented || heading.separated)
          && (group[position - 1]?.number === seq - 1 || group[position + 1]?.number === seq + 1)) numeric.push(heading);
        continue;
      }
      const prior = strong[cursor - 1];
      const upcoming = strong[cursor];
      const fittedBetweenHeadings = prior?.number === heading.number - 1 && upcoming?.number === heading.number + 1;
      if (heading.kind !== 'bare' && (heading.unindented || heading.separated || fittedBetweenHeadings)
        && upcoming && (!prior || upcoming.number > prior.number)
        && heading.number < upcoming.number && heading.number > (prior?.number || weakLast || 0)) {
        numeric.push(heading);
        weakLast = heading.number;
      }
    }
  }
  return ordered();
}

function parseChapters(lines, doubts = null) {
  const chapters = [];
  for (const heading of findHeadingLines(lines, doubts)) {
    const previous = chapters.at(-1);
    // 只合并相邻的相同标题，或同一编号的无标题重复行。
    const sameSection = previous && previous.volume === heading.volume && previous.printedNumber === heading.printedNumber;
    const bare = /^(?:第\s*[\d零〇一二三四五六七八九十百千万两]+\s*[章节回]|\d+)$/u;
    if (sameSection && heading.startLine - previous.startLine <= 2
      && (heading.title === previous.title || (heading.printedNumber && bare.test(heading.title)))) continue;
    chapters.push({ seq: chapters.length + 1, ...heading });
  }
  if (chapters.length === 0) {
    for (let index = 0; index < Math.max(1, lines.length); index += 300) {
      const endLine = Math.min(index + 300, lines.length);
      chapters.push({
        seq: chapters.length + 1,
        title: `无章号分段（行 ${index + 1}–${endLine}）`,
        printedNumber: null, volume: '', kind: 'virtual', startLine: index + 1,
      });
    }
  }
  for (let i = 0; i < chapters.length; i++) {
    chapters[i].endLine = chapters[i + 1] ? chapters[i + 1].startLine - 1 : lines.length;
  }
  return chapters;
}

function findChapterByLine(chapters, line) {
  if (!chapters.length || line < chapters[0].startLine) {
    return { seq: 0, title: '书首／简介', printedNumber: null, volume: '', kind: 'front', startLine: 1, endLine: (chapters[0]?.startLine || line + 1) - 1 };
  }
  let low = 0;
  let high = chapters.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (chapters[mid].startLine <= line) low = mid;
    else high = mid - 1;
  }
  return chapters[low];
}

function chapterSignature(chapters) {
  return chapters.filter(chapter => chapter.kind !== 'virtual')
    .map(({ title, printedNumber, volume }) => [title, printedNumber, volume]);
}

module.exports = {
  atomicWrite, CHAPTER_INDEX_VERSION, chapterSignature, chapterUpdateMarkers, decodeText, findChapterByLine, insideDirectory, isVolumeOnlyHeader,
  parseChapters, readNovelText, checksum, splitLines,
};
