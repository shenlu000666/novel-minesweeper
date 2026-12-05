#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { cleanAndFormatNovel, prepareNovel } = require('./clean_novel');
const { atomicWrite, CHAPTER_INDEX_VERSION, checksum, findChapterByLine, insideDirectory, readNovelText, splitLines } = require('./novel_text');
const { CACHE, DETOX_PLAN, REVIEW, DRAFT, findCleanDefects, loadDocument, makeReviewDraft, priorConfirmedRoles, priorScanReview,
  readState, relativeToBook, stageReport, validateDetoxPlan, writeState } = require('./workflow_review');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const INBOX_DIR = path.join(WORKSPACE_ROOT, '00_待扫雷小说放入区');
const ARCHIVE_DIR = path.join(WORKSPACE_ROOT, '03_已扫雷小说归档');
const DETOX_DIR = path.join(WORKSPACE_ROOT, '04_去毒化小说归档');
const SCAN_WORK_DIR = path.join(WORKSPACE_ROOT, '.扫雷在办', '扫雷');
const DETOX_WORK_DIR = path.join(WORKSPACE_ROOT, '.扫雷在办', '去毒');
const BOOK_ID = /^稿-[0-9a-f]{16}$/u;

// 清理小说书名（去除【月漪】、字数后缀⊙84.64w、作者后缀、精校版/已修改后缀等，生成纯净《书名》）
function cleanBookTitle(rawName) {
  let name = path.basename(rawName, path.extname(rawName));
  name = name.replace(/^【[^】]+】\s*/g, '');
  name = name.replace(/[⊙☉].*$/g, '');
  name = name.replace(/(?:》|\s+)作者[:：].*$/g, '');
  name = name.replace(/(?:_|-|\s)*(?:全女主初处精修版|处女百合净化版|精修纯洁分章版.*|方案一初处精修版|全初处去百合修改版|初处全洁无百合精校版|初处精修版|去毒精修版|去毒修改版|去毒版|精校排版版|精校版)$/, '');
  name = name.replace(/(?:（已修改）|\(已修改\)|（精校版）|\(精校版\)|（精校排版版）|\(精校排版版\))+$/g, '');
  name = name.replace(/\s+-\s+[^\\/:*?"<>|]+$/g, '');
  name = name.replace(/:/g, '：').replace(/\?/g, '？').replace(/\//g, '·').replace(/[*<>|"\\]/g, '').replace(/\.+$/g, '');
  name = name.replace(/^《|》$/g, '').trim();
  return `《${name}》`;
}

// 归一化字符串（忽略标点符号、书名号、空格差异，防止全半角逗号/冒号导致寻书失败）
function normalizeForMatch(s) {
  return s.toLowerCase().replace(/[《》〈〉【】\[\]()（）:：,，.。!！?？;；、~～·\s_-]+/g, '');
}

// 获取指定归档目录（03 或 04）下一个顺延编号（如当前最大为 16，则返回 "17"；空目录返回 "01"）
function getNextSeqInDir(dirPath) {
  if (!fs.existsSync(dirPath)) return '01';
  let maxSeq = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const m = entry.name.match(/^(\d+)_/);
      if (m) {
        const num = parseInt(m[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    }
  }
  return String(maxSeq + 1).padStart(2, '0');
}

const RULE_CLUSTERS = [
  {
    id: 'T01_T02_前史初处初吻与亲密越界',
    file: '01_T01_T02_初处初吻与亲密接触初筛.md',
    patterns: [
      { label: 'T01-处女与初夜/隐写同房证据', re: /处女|守宫砂|落红|初夜|第一次给|元阴|纯洁之身|未经人事|黄花大闺女|破身|失身|从未让任何男人|没有碰过任何男人|坦诚相见|鱼水之欢|巫山云雨|一夜荒唐|翻云覆雨/g },
      { label: 'T01-初恋/前任/婚约/开局绿(B16)', re: /初恋|前男友|前任|前女友|前夫|前妻|前未婚夫|白月光|旧情人|亡夫|寡妇|人妻|已婚|未婚夫|未婚妻|婚约|指腹为婚|退婚|同居过|怀过|劈腿|富二代|奸夫|出轨|绿帽|戴绿/g },
      { label: 'T01/T02-初吻/口唇接触/吻手礼', re: /初吻|接吻|亲吻|强吻|吻住|吻了|唇瓣|嘴唇相贴|双唇|舌尖|撬开牙关|人工呼吸|口对口|渡气|吻手礼|亲了.*额头|亲了.*脸颊|吻了.*手背/g },
      { label: 'T02-百合/越界肢体/男医/触手魔物', re: /百合|女同|磨镜|侍寝|通感|公主抱|摸了摸.*头|搂住.*腰|擦眼泪|坐.*腿上|男医|诊脉|搜身|推拿|触手|魔物|史莱姆|哥布林|催情|发情|春药|淫纹|母猪/g },
    ],
  },
  {
    id: 'T03_T04_侵犯风险与A16衣着暴露',
    file: '02_T03_T04_侵犯风险与衣着暴露M1M2M3初筛.md',
    patterns: [
      { label: 'T03-性侵/下药/被俘/潜规则/炉鼎', re: /强奸|强暴|轮奸|凌辱|玷污|糟蹋|下药|迷药|蒙汗药|合欢散|灌醉|潜规则|陪酒|开房|绑架|囚禁|俘虏|押入大牢|女奴|调教|项圈|母狗|赌注|筹码|炉鼎|采补|逼婚/g },
      { label: 'T03-猥亵/骚扰/意淫/隔夜仇', re: /猥亵|咸猪手|袭胸|摸胸|摸臀|摸大腿|非礼|调戏|黄腔|意淫|淫邪|贪婪的目光|色眯眯|胯下|玩物|饶你一命|改日再算|逃走/g },
      { label: 'T04-裸体走光与偷窥(A10/A11)', re: /全裸|赤裸|一丝不挂|胴体|春光乍泄|走光|露点|洗澡|沐浴|温泉|更衣|换衣服|偷窥|偷拍|针孔|摄像头|监控/g },
      { label: 'T04-A16暴露着装与传播(M1-M3/P0-P3)', re: /泳装|泳衣|比基尼|死库水|深V|低胸|抹胸|露背|露脐|超短裙|迷你裙|热裤|高开叉|旗袍|黑丝|白丝|肉丝|丝袜|吊带袜|蕾丝内衣|胸罩|文胸|丁字裤|胖次|内裤|透视装|紧身衣|兔女郎|女仆装|魅魔装|私房照|漫展|返图|直播间/g },
    ],
  },
  {
    id: 'T05_T08_送女同人背叛死女与系统魂穿',
    file: '03_T05_T08_送女背叛死女与系统魂穿初筛.md',
    patterns: [
      { label: 'T05-送女/撮合/败犬/同人原著切入点', re: /送女|让给|撮合|做媒|联姻|嫁给别人|大婚|成亲|婚礼|败犬|发好人卡|当妹妹|原著|原作|剧情惯性|虫池|间桐|破鞋/g },
      { label: 'T06-背叛/屑女/替外男求情/男闺蜜', re: /背叛|出卖|叛变|卧底|内奸|陷害|为了你好|扇了.*一巴掌|耳光|替他求情|饶他一命|放过他|不要杀他|为他流泪|挡刀|男闺蜜|义兄|好哥哥|扶弟魔/g },
      { label: 'T06-身份伦理(母女/姐妹/师徒)', re: /母女|丈母娘|养母|姐妹花|双胞胎|小姨子|姐夫|姑姑|小姑|师尊|师娘|冲师逆徒|义妹|养女/g },
      { label: 'T07-死女/失忆/离别/生儿子/虐女配种', re: /香消玉殒|惨死|战死|自爆|自尽|殉情|尸体|墓碑|葬礼|失忆|忘了他|封印|沉睡|生了个儿子|男孩|男婴|争宠|配种|充公|生育指标/g },
      { label: 'T08-魂穿/分身/系统控制/回档模拟', re: /魂穿|夺舍|原主|前身|分身|化身|老爷爷|残魂|器灵|抹杀|系统惩罚|强制任务|好感度修改|洗脑|催眠|奴役契约|潜意识|模拟器|平行世界|回档|轮回/g },
    ],
  },
  {
    id: 'T09_T10_虐主憋屈女尊防线与叙事毒点',
    file: '04_T09_T10_虐主憋屈与叙事毒点初筛.md',
    patterns: [
      { label: 'T09-虐主/下跪/舔狗/圣母/情敌洗白', re: /下跪|跪下|胯下之辱|奇耻大辱|忍气吞声|从长计议|隐藏实力|舔狗|备胎|柳下惠|装傻|圣母|以德报怨|化敌为友|握手言和/g },
      { label: 'T09-女尊男主防线与男主嫖娼炮友', re: /女尊|男宠|面首|入赘|赘婿|强抢民男|青楼|勾栏|春风一度|露水情缘|替身/g },
      { label: 'T10-绿帽擦边/误会/删改痕迹', re: /捉奸|偷情|误会|不听解释|精修|删减/g },
    ],
  },
];

// 剔除 100% 属于日常固定成语/套话的伪命中噪音（绝不删减底层词根，保证 100% 召回率）
const IDIOM_NOISE_RE = /不知死活|笑死|气死|吓死|累死|急死|困死|饿死|愁死|烦死|死死|死寂|死灰|死路|死穴|死胡同|生死|九死一生|出生入死|找死|该死|要死|拼死|死战|死守|死撑|死心|死党|死对头|死板|死命令|摸索|摸清|摸不着|摸透|摸鱼|摸黑|摸出|摸了摸下巴|摸了摸鼻子|摸了摸脑袋|摸了摸后脑勺|摸了摸胡须|摸口袋|摸出一|捉摸|估摸|顺藤摸瓜|抿了抿唇|抿唇|咬了咬唇|咬唇|嘴唇微动|唇角|唇枪舌剑|唇亡齿寒|挺起胸膛|胸有成竹|胸口发闷|胸膛|心胸|胸怀|成竹在胸|拔腿|迈腿|二郎腿|大腿一拍|狗腿|跑腿|后腿|盘腿|双腿盘坐|第一次来|第一次见|第一次听|第一次看|第一次用|第一次进|第一次去|第一次遇到|第一次接触这|人生第一次|喜欢吃|喜欢喝|喜欢看|喜欢听|不喜欢热闹/g;

function stripIdiomNoise(str) {
  return str.replace(IDIOM_NOISE_RE, ' ');
}

// 自动统计全书高频角色及高颜值/女性特征角色出场跨度（服务三层女角全景盘点：已收女主 + 重要待收/暧昧女角 + 漏女/弃收预警）
function extractCharacterSpans(lines, chapters) {
  const stopWords = new Set([
    '自己', '他们', '她们', '我们', '你们', '众人', '大家', '什么', '怎么', '为什么', '不知道', '之所以',
    '两个人', '少女', '女子', '女人', '男人', '少年', '青年', '老者', '先生', '小姐', '陛下', '殿下',
    '师姐', '师妹', '师尊', '师父', '老师', '妈妈', '母亲', '父亲', '姐姐', '妹妹', '哥哥', '弟弟',
    '夫人', '娘子', '公主', '女王', '圣女', '仙子', '宗主', '长老', '弟子', '家伙', '东西', '时候',
    '地方', '事情', '目光', '声音', '脸色', '眼神', '身躯', '身体', '心里', '心中', '嘴角', '眉头',
    '摇头', '点头', '微笑', '苦笑', '冷笑', '叹息', '开口', '回答', '问道', '说道', '笑道', '看着',
    '不禁', '不由', '随后', '接着', '然后', '同时', '原本', '其实', '果然', '显然', '自然', '当然',
    '抬头', '低头', '转身', '伸手', '迈步', '起身', '坐下', '上前', '后退', '凝视', '打量', '犹豫',
    '双手', '双眼', '双眸', '双臂', '双腿', '双肩', '双唇', '美眸', '俏脸', '玉手', '臻首', '娇躯',
    '继续', '开始', '准备', '决定', '打算', '试图', '干脆', '索性', '终于', '渐渐', '逐渐', '重新',
    '同学', '学姐', '学妹', '前辈', '后辈', '美少女', '大小姐', '美妇', '少妇', '未亡人', '女孩', '女生',
  ]);
  const adverbRe = /(?:小声|轻声|大声|低声|冷声|柔声|高声|沉声|齐声|闷声|娇声|厉声|失声|放声|同声|瞬间|片刻|顿时|缓缓|慢慢|轻轻|微微|淡淡|静静|默默|暗暗|深深|紧紧|愣愣|呆呆|傻傻|苦苦|冷冷|眯眯|哈哈|呵呵|嘿嘿|嘻嘻|啧啧|喃喃|自语|心里|心中|暗道|心想|脸色|表情|神色|眼神|目光|语气|声音|嘴角|眉头|脑袋|身子|身体|脚步|手腕|手臂|手指|手掌)/;
  const skipPrefixRe = /^(?:如果|因为|所以|虽然|但是|而且|或者|不仅|已经|正在|忽然|突然|连忙|立刻|刚才|现在|只见|听见|看见|觉得|感到|发现|知道|明白|清楚|记得|希望|以为|不过|只是|甚至|哪怕|就算|无论|不管|随着|伴随|除了|莫非|难道)/;

  const nameActionRe = /(?:^|[，。！？；：“”‘’（）\s])([\u4e00-\u9fa5]{2,5}?)(?:看着|望着|盯着|挽着|抱住|握住|拉住|扑进|依偎|咬了咬|红了脸|俏脸|美眸|娇躯|白了.{1,4}一眼|羞恼|羞涩|嗔道|轻哼|微微一笑|嫣然一笑|摇了摇头|点了点头|叹了口气|轻声道|柔声道|低声道|冷声道|笑道|说道|问道|喊道|开口道|回答道|小声道|嘟囔道)/g;
  const beautyIntroRe = /(?:绝美|美貌|漂亮|可爱|美丽|迷人|高挑|丰满|白皙|优雅|高冷|清冷|温柔|娇俏|妩媚|性感|校花|女神|美人|美女|美少女|大小姐|圣女|仙子|女王|公主|学姐|学妹|青梅竹马)(?:的)?(?:少女|女子|女人|女孩|女生|身影|妇人|太太|老师|学生)?[，：:\s]*(?:名叫|叫做|正是|便是|乃是|名为|赫然是)?([\u4e00-\u9fa5]{2,5}?)(?=[，。！？；：“”\s]|$)/g;
  const femaleBeautyContextRe = /她|少女|女子|女人|女孩|美貌|绝美|俏脸|美眸|娇躯|身材|曲线|白皙|修长|丰满|胸|腿|丝袜|裙|漂亮|可爱|美丽|动人|女神|美人|校花|学姐|学妹|大小姐|公主|圣女|仙子|太太|未亡人|人妻|羞|脸红|芳心|心动|喜欢|爱慕|亲吻|怀里/;

  const candidateCounts = new Map();
  const addCand = (cand, weight) => {
    if (!cand || stopWords.has(cand)) return;
    if (adverbRe.test(cand) || skipPrefixRe.test(cand)) return;
    candidateCounts.set(cand, (candidateCounts.get(cand) || 0) + weight);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.length > 320) continue;
    nameActionRe.lastIndex = 0;
    let m;
    while ((m = nameActionRe.exec(line)) !== null) addCand(m[1], 1);
    beautyIntroRe.lastIndex = 0;
    while ((m = beautyIntroRe.exec(line)) !== null) addCand(m[1], 2);
  }

  const topCandidates = Array.from(candidateCounts.entries())
    .filter(([, c]) => c >= 3)
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => ({ name, mentions: 0, femaleBeautyHits: 0, firstLine: null, lastLine: null }));

  if (topCandidates.length === 0) return [];

  const candidatesByFirst = new Map();
  for (const candidate of topCandidates) {
    const key = candidate.name[0];
    if (!candidatesByFirst.has(key)) candidatesByFirst.set(key, []);
    candidatesByFirst.get(key).push(candidate);
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const foundOnLine = new Set();
    for (let column = 0; column < line.length; column++) {
      for (const candidate of candidatesByFirst.get(line[column]) || []) {
        if (line.startsWith(candidate.name, column)) foundOnLine.add(candidate);
      }
    }
    let ctxStr = null;
    for (const item of foundOnLine) {
      item.mentions++;
      if (item.firstLine === null) item.firstLine = i + 1;
      item.lastLine = i + 1;
      if (ctxStr === null) ctxStr = `${lines[i - 1] || ''} ${line} ${lines[i + 1] || ''}`;
      if (femaleBeautyContextRe.test(ctxStr)) item.femaleBeautyHits++;
    }
  }

  return topCandidates
    .filter((it) => it.mentions >= 12 || (it.mentions >= 6 && it.femaleBeautyHits >= 3))
    .sort((a, b) => {
      const aFem = a.femaleBeautyHits >= 3 ? 1 : 0;
      const bFem = b.femaleBeautyHits >= 3 ? 1 : 0;
      if (aFem !== bFem) return bFem - aFem;
      return b.mentions - a.mentions;
    })
    .map((it) => {
      const firstCh = findChapterByLine(chapters, it.firstLine);
      const lastCh = findChapterByLine(chapters, it.lastLine);
      const disappearEarly = chapters.length >= 20 && lastCh.seq < Math.floor(chapters.length * 0.75);
      const femRatio = it.mentions > 0 ? it.femaleBeautyHits / it.mentions : 0;
      const genderTraitTag = (it.femaleBeautyHits >= 4 && femRatio >= 0.25)
        ? `♀高颜值/女角特征(${it.femaleBeautyHits}处)`
        : (it.femaleBeautyHits >= 2 ? `重点核查性别(${it.femaleBeautyHits}处)` : '相关性待核');
      let spanNote = '贯穿至后期/结局（核查归入已收女主或待收候补）';
      if (disappearEarly) {
        spanNote = femRatio >= 0.25
          ? '⚠️ 中后期断档（重点核查是否漏女/弃收/神隐！）'
          : '中后期退场配角';
      } else if (firstCh.seq > Math.floor(chapters.length * 0.65) && femRatio >= 0.25) {
        spanNote = '🆕 中后期新登场女角（核查是否待收候补或未收完结漏女！）';
      }
      return {
        name: it.name,
        mentions: it.mentions,
        genderTraitTag,
        firstChap: firstCh.seq,
        lastChap: lastCh.seq,
        note: spanNote,
      };
    });
}

// 执行全书初筛并输出分类切片包
function runFullPreScan(bookTitle, txtPath, targetFolder, cleanSummary = null) {
  const cacheDir = path.join(targetFolder, '_扫雷工作缓存');
  fs.mkdirSync(cacheDir, { recursive: true });

  const { lines, encoding, chapters, hash } = loadDocument(txtPath, targetFolder);
  const totalChars = lines.reduce((count, line) => count + line.replace(/\s+/g, '').length, 0);

  atomicWrite(path.join(cacheDir, '_chapters.json'), JSON.stringify(chapters, null, 2));

  // 1. 生成 00_书籍元信息与章节目录.md (含精校状态 + 全书高频/高颜值女角跨度全景表 + 首尾预览)
  const overview = [];
  overview.push(`# 📊 《${bookTitle.replace(/^《|》$/g, '')}》全书结构概览与首尾取样\n`);
  overview.push(`- **当前审读文本**: \`${relativeToBook(targetFolder, txtPath)}\``);
  overview.push(`- **稿件校验值** ${hash}。路径相对于本书目录。`);
  overview.push(`- **文本编码**: \`${encoding}\``);
  if (cleanSummary) {
    overview.push(`- **自动精校排版概况**: 原编码 \`${cleanSummary.origEncoding}\` → \`UTF-8 with BOM\`｜清除整行广告 \`${cleanSummary.adLinesRemoved}\` 行｜剥离行内防盗水印 \`${cleanSummary.inlineWatermarkLines}\` 处｜拼音修复 \`${cleanSummary.pinyinFixes}\` 处（详见 \`06_精校排版日志与残留疑点.md\`）`);
  }
  overview.push(`- **总行数**: \`${lines.length}\` 行`);
  overview.push(`- **去空白总字数**: 约 \`${(totalChars / 10000).toFixed(2)}\` 万字 (${totalChars} 字)`);
  overview.push(`- **识别章节总数**: \`${chapters.length}\` 章`);
  overview.push(`- **首章**: 第 1 章 \`${chapters[0]?.title || ''}\` (行 ${chapters[0]?.startLine || 1})`);
  overview.push(`- **末章**: 第 ${chapters.length} 章 \`${chapters[chapters.length - 1]?.title || ''}\` (行 ${chapters[chapters.length - 1]?.startLine || 1}-${lines.length})\n`);

  const charSpans = extractCharacterSpans(lines, chapters);
  if (charSpans.length > 0) {
    overview.push(`## 零、 全书高频与高颜值女性角色候选索引（请结合各卷、前后文、别名和结束去向复核）\n`);
    overview.push(`| 角色名候选 | 全书提及行数 | 女性/颜值特征共现 | 最早提及章 | 最晚提及章 | 三层归类与防漏女核查提示 |`);
    overview.push(`| :--- | :---: | :---: | :---: | :---: | :--- |`);
    for (const cs of charSpans) {
      overview.push(`| **${cs.name}** | ${cs.mentions} | ${cs.genderTraitTag} | 第 ${cs.firstChap} 章 | 第 ${cs.lastChap} 章 | ${cs.note} |`);
    }
    overview.push(`\n> 提示：请结合本表与正文阅读，将所有重要有名有姓女性角色完整归入报告第二板块的**三层结构**（①已确认女主 / ②重要待收与高人气暧昧女角 / ③漏女·弃收·败犬预警名单），绝不可只写结局已收女主而漏掉未收高颜值/高人气女角！若同一角色有“本名+代号”，执行 \`heroine\` 时可用 \`"代号=本名"\` 合并反查。\n`);
  }

  overview.push(`## 一、 开篇前 120 行预览（核查背景、简介与男主初始设定）\n\`\`\`text`);
  overview.push(lines.slice(0, Math.min(120, lines.length)).join('\n'));
  overview.push(`\`\`\`\n`);

  const tailStart = Math.max(0, lines.length - 250);
  overview.push(`## 二、 结局末尾 250 行预览（用于阶段 8 结局倒查全女主名单与完结状态）\n\`\`\`text`);
  overview.push(lines.slice(tailStart).map((l, idx) => `[行${tailStart + idx + 1}] ${l}`).join('\n'));
  overview.push(`\`\`\`\n`);

  overview.push(`## 三、 全书章节目录索引（共 ${chapters.length} 章）`);
  for (const ch of chapters) {
    overview.push(`- **第 ${ch.seq} 章**｜\`${ch.title}\` (行 ${ch.startLine}–${ch.endLine})`);
  }
  atomicWrite(path.join(cacheDir, '00_书籍元信息与章节目录.md'), overview.join('\n'));

  // 2. 扫描四大规则簇（采用负向固定成语降噪 + 完整自然段 ±5行上下文 + 复合高危全量保底展开）
  const summaryStats = [];
  for (const cluster of RULE_CLUSTERS) {
    const outLines = [`# 🔍 ${cluster.id} 全书高召回初筛切片\n`];
    outLines.push(`> 说明：以下为脚本对全书逐行扫描命中的高危词及前后完整自然段上下文（已自动滤除“不知死活/摸不着头脑”等纯固定成语噪音）。AI 必须阅读上下文并结合『read-chap / read-line / heroine』精审，严禁将反派/路人/未遂/传闻直接当作实锤定性。\n`);

    let clusterHitCount = 0;
    for (const pat of cluster.patterns) {
      const hits = [];
      for (let i = 0; i < lines.length; i++) {
        const rawLine = lines[i];
        if (!rawLine.trim()) continue;
        const cleanedLine = stripIdiomNoise(rawLine);
        pat.re.lastIndex = 0;
        const matchedWords = new Set();
        let m;
        while ((m = pat.re.exec(cleanedLine)) !== null) {
          matchedWords.add(m[0]);
          if (m.index === pat.re.lastIndex) pat.re.lastIndex++;
        }
        if (matchedWords.size > 0) {
          const ch = findChapterByLine(chapters, i + 1);
          // 合并同一章内相邻 4 行的命中
          if (hits.length > 0 && hits[hits.length - 1].chapSeq === ch.seq && (i + 1) - hits[hits.length - 1].endLine <= 4) {
            hits[hits.length - 1].endLine = i + 1;
            matchedWords.forEach((w) => hits[hits.length - 1].words.add(w));
          } else {
            hits.push({
              chapSeq: ch.seq,
              chapTitle: ch.title,
              startLine: i + 1,
              endLine: i + 1,
              words: matchedWords,
            });
          }
        }
      }

      clusterHitCount += hits.length;
      outLines.push(`## 【${pat.label}】（共命中 ${hits.length} 处段落）\n`);
      const maxOutputPerPat = 300;
      // 若超出上限，优先 100% 保底展开所有复合多词命中(words.size >= 2)，并在全书前中后期均匀采样，绝不遗漏中后期高危项
      const selectedIndices = new Set();
      if (hits.length <= maxOutputPerPat) {
        for (let idx = 0; idx < hits.length; idx++) selectedIndices.add(idx);
      } else {
        for (let idx = 0; idx < hits.length; idx++) {
          if (hits[idx].words.size >= 2) selectedIndices.add(idx);
        }
        const remainingQuota = Math.max(0, maxOutputPerPat - selectedIndices.size);
        if (remainingQuota > 0) {
          const step = hits.length / remainingQuota;
          for (let k = 0; k < remainingQuota; k++) {
            selectedIndices.add(Math.min(hits.length - 1, Math.floor(k * step)));
          }
        }
      }

      const foldedHits = [];
      for (let idx = 0; idx < hits.length; idx++) {
        const h = hits[idx];
        if (!selectedIndices.has(idx)) {
          foldedHits.push(h);
          continue;
        }
        // 提供前后各 4~5 行完整自然段上下文，消除主语代词“他/她”不明问题
        const ctxStart = Math.max(0, h.startLine - 5);
        const ctxEnd = Math.min(lines.length, h.endLine + 4);
        const snippet = [];
        for (let ln = ctxStart; ln < ctxEnd; ln++) {
          const t = lines[ln].trim();
          if (t) snippet.push(`  [行${ln + 1}] ${t.slice(0, 260)}`);
        }
        const priorityTag = h.words.size >= 2 ? ' 🔥[复合高危]' : '';
        outLines.push(`- **第${h.chapSeq}章《${h.chapTitle}》** (行${h.startLine}${h.endLine > h.startLine ? '-' + h.endLine : ''})${priorityTag} 命中词: \`${Array.from(h.words).join(' / ')}\``);
        outLines.push(snippet.join('\n'));
      }
      if (foldedHits.length > 0) {
        outLines.push(`\n> ⚠️ 该项单字/单向高频命中较多（已 100% 展开全部复合高危项并均匀展开全书 ${selectedIndices.size} 处上下文），其余 ${foldedHits.length} 处普通单向命中章节与行号索引如下：`);
        const restIndex = foldedHits.map((h) => `第${h.chapSeq}章(行${h.startLine})[${Array.from(h.words).join('/')}]`).join('、');
        outLines.push(`> ${restIndex}\n`);
      }
      outLines.push('');
    }
    atomicWrite(path.join(cacheDir, cluster.file), outLines.join('\n'));
    summaryStats.push(`- \`${cluster.file}\`: 共 ${clusterHitCount} 组上下文切片`);
  }

  const snapshots = ['_chapters.json', ...RULE_CLUSTERS.map(cluster => cluster.file)];
  writeState(targetFolder, {
    版本: FLOW_VERSION, 章界版本: CHAPTER_INDEX_VERSION, 稿件校验值: hash,
    切片: Object.fromEntries(snapshots.map(name => [name, checksum(fs.readFileSync(path.join(cacheDir, name)))])),
  }, '初筛清单.json');
  return {
    bookTitle,
    txtPath,
    targetFolder,
    cacheDir,
    encoding,
    totalLines: lines.length,
    totalChars,
    totalChapters: chapters.length,
    summaryStats,
  };
}

// 逐名女主专项反查
function runHeroineAudit(txtPath, cacheDir, heroineNames) {
  const { lines, chapters, hash } = loadDocument(txtPath, path.dirname(cacheDir));

  const keyEventsRe = /初恋|处女|第一次|初夜|落红|元阴|初吻|接吻|亲吻|唇|前男友|前任|未婚夫|婚约|丈夫|人妻|喜欢|爱上|表白|心动|羞涩|怀里|拥抱|摸|胸|臀|腿|丝袜|泳装|比基尼|深V|低胸|短裙|裸|洗澡|沐浴|换衣|走光|偷窥|拍照|镜头|绑架|被俘|下药|灌醉|强暴|猥亵|调戏|背叛|求情|死|失忆|怀孕|生下|女儿|儿子/;

  const report = [`# 👩‍🦰 逐名女主专项反查档案（初恋/处女/初吻/外男边界/A16暴露/结局全追踪）\n`];
  report.push(`> 说明：已自动滤除日常固定成语噪音，并提供前后自然段上下文。支持 \`"本名=代号/别名"\` 合并查询语法。\n`);

  report.push(`> 稿件校验值 ${hash}。提及、出场、角色身份和关系均需整章核查。`);

  // 针对单字女主名（如 年/夕/令/空/黑/九）与纯字母代号（如 W/CC）做精确边界与常见合成词过滤，防止把“少年/天空/黑色/命令”误当人名
  const singleCharNoiseMap = {
    '星': /星穹铁道|星穹列车|星球|星神|星核|星际|星光|星空|星舰|星系|行星|恒星|星海|星辰|星轨|星铁/g,
    '年': /少年|青年|中年|老年|当年|今年|明年|去年|往年|多年|万年|千年|百年|十年|几年|常年|连年|全年|半年|年纪|年龄|年幼|年轻|年月|年代|年初|年底|年末|过年|新年|年头|年间|周年|成年|幼年|晚年/g,
    '空': /天空|半空|高空|虚空|星空|夜空|空间|空气|空白|空地|空闲|空旷|空洞|清空|抽空|腾空|凭空|落空|扑空|空前|空手|空虚|架空|防空|时空|空隙|空缺/g,
    '黑': /黑色|黑暗|黑夜|黑衣|黑发|黑丝|黑影|黑雾|黑气|漆黑|黝黑|抹黑|腹黑|黑白|黑道|黑帮|黑市|黑马|黑锅|黑手|黑洞|眼黑|天黑/g,
    '令': /命令|下令|指令|口令|号令|军令|法令|禁令|密令|通缉令|令牌|令箭|令人|令得|令她|令他|令其|夏令|时令/g,
    '夕': /夕阳|朝夕|前夕|除夕|旦夕|七夕/g,
    '九': /[零一二三四五六七八十百千万两第]九|九[零一二三四五六七八九十百千万成层重天州]|九死一生/g,
  };

  const buildAliasMatcher = (al) => {
    const escaped = al.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (/^[A-Za-z0-9.]+$/.test(al)) {
      const asciiRe = new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`);
      return (line) => asciiRe.test(line);
    }
    if (al.length === 1) {
      const noiseRe = singleCharNoiseMap[al];
      return (line) => {
        if (!line.includes(al)) return false;
        const stripped = noiseRe ? line.replace(noiseRe, ' ') : line;
        return stripped.includes(al);
      };
    }
    return (line) => line.includes(al);
  };

  // 根据女主总数自适应调整单人展开上限与上下文行数，防止几十位女主的超长篇撑爆单文件，同时对常规小说(<=12女主)保持充裕完整段落
  const totalCount = heroineNames.length;
  const maxShow = totalCount > 30 ? 35 : (totalCount > 12 ? 65 : 110);
  const ctxRadius = totalCount > 15 ? 2 : 3;
  const tier1CoreRe = /初恋|处女|初夜|落红|元阴|初吻|前男友|前任|未婚夫|婚约|丈夫|人妻|丝袜|泳装|比基尼|深V|低胸|短裙|走光|偷窥|绑架|被俘|下药|灌醉|背叛|求情|失忆|怀孕|生下/;

  for (const rawName of heroineNames) {
    const aliases = rawName.split(/[=/｜|]/).map((s) => s.trim()).filter(Boolean);
    if (aliases.length === 0) continue;
    const primaryName = aliases[0];
    const displayLabel = aliases.length > 1 ? `${primaryName}（含别名：${aliases.slice(1).join(' / ')}）` : primaryName;
    const matchers = aliases.map(buildAliasMatcher);

    let totalMentions = 0;
    let firstLine = null;
    let lastLine = null;
    const keyHits = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i + 1 < chapters[0].startLine || /^\s*(?:(?:书友|读者)群|新书推荐|推书[:：]|作者的话)/u.test(line) || !matchers.some((fn) => fn(line))) continue;
      totalMentions++;
      if (firstLine === null) firstLine = i + 1;
      lastLine = i + 1;

      // 检查当前行及前后1行（剔除固定成语噪音后）是否包含关键场景词
      const windowRaw = [lines[i - 1] || '', line, lines[i + 1] || ''].join(' ');
      const windowCleaned = stripIdiomNoise(windowRaw);
      const m = windowCleaned.match(new RegExp(keyEventsRe.source, 'g'));
      if (m) {
        const ch = findChapterByLine(chapters, i + 1);
        if (keyHits.length > 0 && keyHits[keyHits.length - 1].chapSeq === ch.seq && (i + 1) - keyHits[keyHits.length - 1].line <= 4) {
          m.forEach((w) => keyHits[keyHits.length - 1].kws.add(w));
          keyHits[keyHits.length - 1].endLine = i + 1;
        } else {
          const ctxLines = [];
          for (let ln = Math.max(0, i - ctxRadius); ln <= Math.min(lines.length - 1, i + ctxRadius); ln++) {
            const t = lines[ln].trim();
            if (t) ctxLines.push(`  [行${ln + 1}] ${t.slice(0, 240)}`);
          }
          keyHits.push({
            chapSeq: ch.seq,
            chapTitle: ch.title,
            line: i + 1,
            endLine: i + 1,
            kws: new Set(m),
            snippet: ctxLines.join('\n'),
          });
        }
      }
    }

    const firstCh = firstLine ? findChapterByLine(chapters, firstLine) : null;
    const lastCh = lastLine ? findChapterByLine(chapters, lastLine) : null;

    report.push(`## 👤 角色：【${displayLabel}】`);
    report.push(`- **全书提及总行数**: \`${totalMentions}\` 处`);
    if (firstLine) {
      report.push(`- **正文最早词形命中（待确认实际出场）**: 第 ${firstCh.seq} 章《${firstCh.title}》(第 ${firstLine} 行)`);
      report.push(`  > 最早命中原文: \`${lines[firstLine - 1].trim().slice(0, 220)}\``);
      report.push(`- **正文最晚词形命中（待确认实际出场）**: 第 ${lastCh.seq} 章《${lastCh.title}》(第 ${lastLine} 行)`);
      report.push(`  > 最晚命中原文: \`${lines[lastLine - 1].trim().slice(0, 220)}\``);
    } else {
      report.push(`- ⚠️ **未在全书中找到该角色名，请核查是否有别名或错别字！**`);
    }
    report.push(`- **命中初处/亲密/前史/暴露/风险关键场景数**: \`${keyHits.length}\` 处\n`);

    const selectedIdx = new Set();
    if (keyHits.length <= maxShow) {
      for (let k = 0; k < keyHits.length; k++) selectedIdx.add(k);
    } else {
      // 第 1 优先级：初恋/处女/初吻/前史/暴露/风险核心词必优先入选
      const tier1 = [];
      const tier2 = [];
      const tier3 = [];
      for (let k = 0; k < keyHits.length; k++) {
        const kwJoin = Array.from(keyHits[k].kws).join('/');
        if (tier1CoreRe.test(kwJoin)) tier1.push(k);
        else if (keyHits[k].kws.size >= 2) tier2.push(k);
        else tier3.push(k);
      }
      const addUniformSample = (arr, quota) => {
        if (quota <= 0 || arr.length === 0) return;
        if (arr.length <= quota) {
          arr.forEach((idx) => selectedIdx.add(idx));
        } else {
          const step = arr.length / quota;
          for (let s = 0; s < quota; s++) {
            selectedIdx.add(arr[Math.min(arr.length - 1, Math.floor(s * step))]);
          }
        }
      };
      addUniformSample(tier1, maxShow);
      addUniformSample(tier2, maxShow - selectedIdx.size);
      addUniformSample(tier3, maxShow - selectedIdx.size);
    }

    const folded = [];
    for (let k = 0; k < keyHits.length; k++) {
      const h = keyHits[k];
      if (!selectedIdx.has(k)) {
        folded.push(h);
        continue;
      }
      const pTag = h.kws.size >= 2 ? ' 🔥[复合重点]' : '';
      report.push(`- **第${h.chapSeq}章《${h.chapTitle}》**(行${h.line})${pTag} 触发词: \`${Array.from(h.kws).join('/')}\`\n${h.snippet}`);
    }
    if (folded.length > 0) {
      report.push(`\n> 其余 ${folded.length} 处普通单向命中章节索引: ` + folded.map((h) => `第${h.chapSeq}章(行${h.line})[${Array.from(h.kws).join('/')}]`).join('、'));
    }
    report.push('\n---\n');
  }

  const outFile = path.join(cacheDir, '05_逐女主专项反查档案.md');
  atomicWrite(outFile, report.join('\n'));
  return outFile;
}


const ARCHIVE_LOCK = '.归档操作锁';
const FLOW_VERSION = 3;

function titleFromFolder(folder) {
  const name = path.basename(folder).replace(/^(?:\d+|稿-[0-9a-f]{16})_/u, '').replace(/（已修改）$/u, '');
  return name.startsWith('《') && name.endsWith('》') ? name : cleanBookTitle(name);
}

function existingFile(file) {
  return fs.existsSync(file) && fs.statSync(file).isFile();
}

function bookFolders(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !/^[._]/u.test(entry.name))
    .map(entry => path.join(root, entry.name));
}

function newBookId() {
  return '稿-' + crypto.randomBytes(8).toString('hex');
}

function printVersion(state) {
  if (state?.稿件标识) console.log('接续标识 @' + state.稿件标识 + '。编号重排后继续按此标识选定原书稿。');
}

function checkRealPath(folder, file) {
  if (!insideDirectory(fs.realpathSync(folder), fs.realpathSync(file))) {
    throw new Error('归档操作的文件必须位于选定的本书目录内。');
  }
}

function withArchiveLock(action) {
  const lock = path.join(WORKSPACE_ROOT, ARCHIVE_LOCK);
  let handle;
  try {
    handle = fs.openSync(lock, 'wx');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const seen = fs.statSync(lock, { throwIfNoEntry: false });
    if (!seen) return withArchiveLock(action);
    const value = fs.readFileSync(lock, 'utf8');
    const owner = Number(value);
    if (!Number.isSafeInteger(owner) || owner < 1) {
      if (Date.now() - seen.mtimeMs < 5000) throw new Error('另一个归档操作正在初始化，请稍后重试。');
    } else {
      try {
        process.kill(owner, 0);
        throw new Error(`另一个归档操作正在运行（进程 ${owner}），请在其完成后重试。`);
      } catch (lookup) {
        if (lookup.code !== 'ESRCH') throw lookup;
      }
    }
    const unchanged = fs.statSync(lock, { throwIfNoEntry: false });
    if (!unchanged) return withArchiveLock(action);
    if (unchanged.ino !== seen.ino || unchanged.mtimeMs !== seen.mtimeMs || fs.readFileSync(lock, 'utf8') !== value) {
      throw new Error('归档锁已由另一项操作接手，请稍后重试。');
    }
    try {
      fs.unlinkSync(lock);
    } catch (removed) {
      if (removed.code !== 'ENOENT') throw removed;
    }
    return withArchiveLock(action);
  }
  try {
    fs.writeFileSync(handle, String(process.pid));
    for (const root of [ARCHIVE_DIR, DETOX_DIR]) {
      if (existingFile(path.join(root, '.重排记录.json'))) resequenceArchiveDir(root);
    }
    return action();
  } finally {
    fs.closeSync(handle);
    fs.unlinkSync(lock);
  }
}

function rewriteCacheReferences(book, oldBook, movedFiles = new Map()) {
  const cache = path.join(book, CACHE);
  const commonLogs = ['00_书籍元信息与章节目录.md', '06_精校排版日志与残留疑点.md'];
  for (const name of commonLogs) {
    const target = path.join(cache, name);
    if (!existingFile(target)) continue;
    const current = fs.readFileSync(target, 'utf8');
    const updated = current.replace(/^(- \*\*(?:当前审读文本|原始底稿文件|精校成品文件)\*\*\s*:\s*)`([^`]+)`/gmu, (whole, label, referenced) => {
      const rel = path.isAbsolute(referenced)
        ? (insideDirectory(oldBook, referenced) ? relativeToBook(oldBook, referenced) : null)
        : referenced.replace(/\\/g, '/');
      if (rel === null) return whole;
      const normalized = movedFiles.get(rel) || rel;
      return existingFile(path.join(book, normalized)) ? label + '`' + normalized + '`' : whole;
    });
    if (updated !== current) atomicWrite(target, updated);
  }
  const changePath = path.join(cache, '精校删改记录.json');
  if (movedFiles.size && existingFile(changePath)) {
    const edits = JSON.parse(fs.readFileSync(changePath, 'utf8'));
    if (movedFiles.has(edits.output)) {
      edits.output = movedFiles.get(edits.output);
      atomicWrite(changePath, JSON.stringify(edits, null, 2) + '\n');
    }
  }
}

function resequenceArchiveDir(root) {
  if (!fs.existsSync(root)) return 0;
  const journal = path.join(root, '.重排记录.json');
  const books = fs.readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory() && /^\d+_/u.test(entry.name));
  let state = existingFile(journal) ? JSON.parse(fs.readFileSync(journal, 'utf8')) : null;
  if (!state) {
    const current = books.map(entry => ({ name: entry.name, number: Number(entry.name.split('_', 1)[0]) }))
      .sort((a, b) => a.number - b.number || a.name.localeCompare(b.name));
    const items = current.map((entry, index) => ({
      from: entry.name,
      to: `${String(index + 1).padStart(2, '0')}_${entry.name.replace(/^\d+_/u, '')}`,
      temporary: `.待重排-${crypto.randomUUID()}`,
    })).filter(item => item.from !== item.to);
    if (!items.length) return books.length;
    state = { phase: 'temporary', items, count: books.length };
    atomicWrite(journal, JSON.stringify(state));
  }
  const valid = value => typeof value === 'string' && value === path.basename(value) && value !== '.' && value !== '..';
  if (!Array.isArray(state.items) || !state.items.every(item => [item.from, item.to, item.temporary].every(valid))) {
    throw new Error('重排记录中的路径无效。');
  }
  if (state.phase === 'temporary') {
    for (const item of state.items) {
      const old = path.join(root, item.from);
      const tmp = path.join(root, item.temporary);
      if (!fs.existsSync(tmp)) {
        checkRealPath(root, old);
        fs.renameSync(old, tmp);
      }
    }
    state.phase = 'publish';
    atomicWrite(journal, JSON.stringify(state));
  }
  if (state.phase !== 'publish') throw new Error('无法识别重排记录的阶段。');
  for (const item of state.items) {
    const tmp = path.join(root, item.temporary);
    const destination = path.join(root, item.to);
    if (fs.existsSync(tmp)) {
      checkRealPath(root, tmp);
      if (fs.existsSync(destination)) throw new Error(`编号目标已存在 ${destination}`);
      fs.renameSync(tmp, destination);
    }
    rewriteCacheReferences(destination, path.join(root, item.from));
  }
  fs.unlinkSync(journal);
  return state.count;
}

function locateNovel(keyword, mode = 'read') {
  keyword = keyword.trim().replace(/^"(.*)"$/u, '$1');
  const archiveOnly = ['archive-detox', 'complete-scan', 'prepare-review', 'prepare-detox', 'approve-detox'].includes(mode);
  const roots = [
    [ARCHIVE_DIR, 'archive'], [DETOX_DIR, 'detox'], [SCAN_WORK_DIR, 'staged'],
    ...(mode === 'read' ? [[DETOX_WORK_DIR, 'detox-work']] : []),
    ...(!archiveOnly ? [[INBOX_DIR, 'inbox'], [WORKSPACE_ROOT, 'root']] : []),
  ];
  const cleanedKey = keyword.trim().replace(/^《|》$/gu, '');
  const nameKey = normalizeForMatch(cleanedKey);
  const index = cleanedKey.match(/^(?:(03|04|detox)[:：])?(\d+)$/iu);
  const identity = cleanedKey.replace(/^@/u, '');
  const byIdentity = BOOK_ID.test(identity);
  const isBook = type => ['archive', 'detox', 'staged', 'detox-work'].includes(type);
  const titleKey = title => normalizeForMatch(title.match(/^《([^》]+)》/u)?.[1] || title);
  const definiteFile = path.resolve(keyword);
  if (existingFile(definiteFile) && /\.txt$/iu.test(definiteFile)) {
    const parent = roots.find(([where]) => insideDirectory(where, definiteFile));
    if (!parent) throw new Error('指定的 TXT 不在该命令支持的工作区位置。');
    const [root, sourceType] = parent;
    const rootRelative = path.relative(root, definiteFile).split(path.sep);
    const folderPath = isBook(sourceType) ? path.join(root, rootRelative[0]) : path.dirname(definiteFile);
    if ((archiveOnly || isBook(sourceType)) && rootRelative.length < 2) {
      throw new Error('请指定本书工作目录或归档目录内的 TXT。');
    }
    const state = isBook(sourceType) ? readState(folderPath) : null;
    return { txtPath: definiteFile, folderPath, sourceType, state, title: isBook(sourceType)
      ? state?.书名 || titleFromFolder(folderPath) : cleanBookTitle(definiteFile) };
  }
  if (path.isAbsolute(keyword) || /[\\/]/u.test(keyword)) throw new Error(`未找到明确指定的 TXT ${keyword}`);

  const candidates = [];
  for (const [root, sourceType] of roots) {
    if (!fs.existsSync(root)) continue;
    const archived = isBook(sourceType);
    if (sourceType === 'detox-work' || (byIdentity && !archived)) continue;
    if (index && (!['archive', 'detox'].includes(sourceType) || ((index[1] === '04' || index[1]?.toLowerCase() === 'detox') !== (sourceType === 'detox')))) continue;
    const entries = fs.readdirSync(root, { withFileTypes: true });
    const directories = entries.filter(entry => entry.isDirectory() && !/^[._]/u.test(entry.name)
      && (sourceType !== 'root' || !/^0[0-4]_/u.test(entry.name)));
    const groups = directories.map(entry => path.join(root, entry.name));
    if (!archived) groups.unshift(root);
    for (const folderPath of groups) {
      if (index && Number(path.basename(folderPath).split('_', 1)[0]) !== Number(index[2])) continue;
      const children = fs.readdirSync(folderPath, { withFileTypes: true });
      const files = children.filter(entry => entry.isFile() && /\.txt$/iu.test(entry.name)).map(entry => path.join(folderPath, entry.name));
      const state = archived ? readState(folderPath) : null;
      if (byIdentity && state?.稿件标识 !== identity) continue;
      if (state?.精校稿) {
        const staged = path.resolve(folderPath, state.精校稿);
        if (insideDirectory(folderPath, staged) && existingFile(staged) && !files.includes(staged)) files.push(staged);
      }
      if (!files.length && state?.原稿) {
        const stored = path.resolve(folderPath, state.原稿);
        if (insideDirectory(folderPath, stored) && existingFile(stored)) files.push(stored);
      }
      const publishedTitle = archived ? state?.书名 || titleFromFolder(folderPath) : null;
      for (const txtPath of files) {
        const title = publishedTitle || cleanBookTitle(txtPath);
        const key = normalizeForMatch(title);
        const name = path.basename(txtPath).toLowerCase();
        const exact = key === nameKey || name === cleanedKey.toLowerCase();
        if (!index && !byIdentity && (!nameKey || !(exact || key.includes(nameKey) || normalizeForMatch(name).includes(nameKey)))) continue;
        let rank = 0;
        if (archived) {
          if (name.endsWith('（已修改）.txt') && mode === 'read') rank = 3;
          else if (state?.精校稿 === relativeToBook(folderPath, txtPath)) rank = 2;
          else if (name.endsWith('（精校版）.txt')) rank = 1;
        }
        candidates.push({ txtPath, folderPath, sourceType, title, exact, rank, state });
      }
    }
  }
  let remaining = candidates.filter(item => item.exact || titleKey(item.title) === nameKey);
  if (!remaining.length) remaining = candidates;
  if (!remaining.length) throw new Error(`没有找到 ${keyword} 的可用 TXT。`);
  if (mode === 'init') {
    remaining = remaining.filter(item => item.sourceType !== 'detox');
    if (!remaining.length) throw new Error('这本书只在已修改归档中，扫雷建档需要明确的原稿或 03 底稿。');
    const sourcePaths = new Set(remaining.filter(item => !isBook(item.sourceType)).map(item => path.resolve(item.txtPath)));
    remaining = remaining.filter(item => item.sourceType !== 'staged' || !sourcePaths.has(item.state?.来源文件));
  }
  const groups = new Map();
  for (const item of remaining) {
    const key = isBook(item.sourceType) ? item.folderPath : item.txtPath;
    const prior = groups.get(key);
    if (!prior || item.rank > prior.rank) groups.set(key, item);
  }
  if (groups.size !== 1) {
    throw new Error(`匹配到 ${groups.size} 份可审读稿，请用完整 TXT 路径或 03／04 的归档编号选定。\n`
      + [...groups.values()].map(match => {
        const indexPath = path.join(match.folderPath, CACHE, '_chapters.json');
        const chapters = existingFile(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8').replace(/^\uFEFF/u, '')) : [];
        return `- ${match.txtPath}${chapters.length ? '（索引 ' + chapters.length + ' 单元，末章 ' + chapters.at(-1).title + '）' : ''}`;
      }).join('\n'));
  }
  return [...groups.values()][0];
}

function readyScanCache(book, current, cleanSummary) {
  const cache = path.join(book, CACHE);
  const manifest = readState(book, '初筛清单.json');
  const expected = ['_chapters.json', ...RULE_CLUSTERS.map(cluster => cluster.file)];
  const overview = path.join(cache, '00_书籍元信息与章节目录.md');
  if (manifest?.版本 === FLOW_VERSION && manifest.章界版本 === CHAPTER_INDEX_VERSION && manifest.稿件校验值 === current.hash
    && existingFile(overview) && fs.readFileSync(overview, 'utf8').includes('**稿件校验值** ' + current.hash)
    && expected.every(name => {
      const file = path.join(cache, name);
      return existingFile(file) && manifest.切片?.[name] === checksum(fs.readFileSync(file));
    })) return;
  runFullPreScan(titleFromFolder(book), current.file, book, cleanSummary);
}

function verifySupplement(book, state, current, title) {
  const frozen = path.join(book, CACHE, '首轮自动精校.txt');
  const original = state.原稿 && path.resolve(book, state.原稿);
  if (!original || !existingFile(original)) throw new Error('补校缺可核对的原稿备份。');
  verifyOriginalBackup(book, state);
  const raw = readNovelText(original);
  const sourceLines = splitLines(raw.text);
  const ledger = readState(book, '精校删改记录.json');
  let baseline;
  let map;
  if (existingFile(frozen)) {
    const first = loadDocument(frozen);
    if (first.hash !== state.首轮自动精校校验值) throw new Error('首轮精校备份已变化，不能据此重新锁稿。');
    baseline = first.lines;
    map = ledger?.cleanHash === first.hash ? ledger.lineMap : [];
  } else {
    const first = prepareNovel(raw.text, raw.encoding, title, state.原稿校验值);
    baseline = splitLines(first.content.slice(1));
    map = first.lineMap;
  }
  const compact = lines => lines.map(line => line.trim()).filter(Boolean).join('\n');
  if (compact(baseline) === compact(current.lines)) return;

  const edits = readState(book, '补校对照.json') || [];
  if (!Array.isArray(edits)) throw new Error('补校对照.json 应为数组。');
  const originals = new Map((map || []).map(([rawLine, outputLine]) => [outputLine, rawLine]));
  for (const edit of edits) {
    const line = edit?.行;
    const from = edit?.改前;
    const to = edit?.改后;
    const previous = baseline[line - 1];
    if (!Number.isSafeInteger(line) || line < 1 || typeof previous !== 'string'
      || typeof from !== 'string' || !from || typeof to !== 'string' || !previous.includes(from)
      || previous.indexOf(from) !== previous.lastIndexOf(from)) {
      throw new Error('补校第 ' + line + ' 行缺唯一匹配的前后文字。');
    }
    const revised = previous.replace(from, () => to);
    const rawLine = sourceLines[originals.get(line) - 1];
    const restoredOriginal = edit.原因 === '恢复原稿' && typeof rawLine === 'string'
      && compact([rawLine]) === compact([revised]);
    const clearPinyin = edit.原因 === '拼音还原'
      && typeof rawLine === 'string' && rawLine.includes(from)
      && /^[\p{Script=Han}a-z]{1,12}$/u.test(from) && /[a-z]/u.test(from)
      && /^[\p{Script=Han}]{1,8}$/u.test(to);
    if (!restoredOriginal && !clearPinyin) throw new Error('补校第 ' + line + ' 行超出原稿还原或拼音补校范围。');
    baseline[line - 1] = revised;
  }
  if (compact(baseline) !== compact(current.lines)) {
    const first = current.lines.findIndex((line, i) => compact([line]) !== compact([baseline[i] || ''])) + 1;
    throw new Error('精校稿有未核实的正文变化，先回查第 ' + (first || current.lines.length) + ' 行。剧情修改需另走去毒。');
  }
}

function prepareScan(found) {
  if (found.sourceType === 'detox') throw new Error('扫雷建档需要原稿或 03 精校底稿。');
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  if (existingFile(path.join(ARCHIVE_DIR, '.重排记录.json'))) resequenceArchiveDir(ARCHIVE_DIR);
  const novelTitle = found.title;
  const known = ['archive', 'staged'].includes(found.sourceType);
  const pickedHash = known ? null : checksum(fs.readFileSync(found.txtPath));
  const resumed = known ? null : [...bookFolders(SCAN_WORK_DIR), ...bookFolders(ARCHIVE_DIR)].find(folder => {
      const enrolled = readState(folder);
      return ['准备中', '待审读', '发布中', '已交付'].includes(enrolled?.阶段) && enrolled.来源文件 === path.resolve(found.txtPath)
        && enrolled.原稿校验值 === pickedHash;
    });
  const id = found.state?.稿件标识 || (resumed && readState(resumed)?.稿件标识) || newBookId();
  const book = known ? found.folderPath : (resumed || path.join(SCAN_WORK_DIR, `${id}_${novelTitle}`));
  const cache = path.join(book, CACHE);
  const backup = path.join(cache, '原版备份');
  const pending = path.join(cache, '待验收', `${novelTitle}（精校版）.txt`);
  const delivered = path.join(book, `${novelTitle}（精校版）.txt`);
  const already = readState(book);
  const log = path.join(cache, '06_精校排版日志与残留疑点.md');
  const firstClean = path.join(cache, '首轮自动精校.txt');
  if (existingFile(delivered) && (!already || already.阶段 === '已交付')) {
    console.log(`当前扫雷成果 ${delivered}`);
    console.log('重扫可直接使用这个 TXT，先通过 prepare-review 建立本次审读记录。');
    printVersion(already);
    return;
  }

  if (['待审读', '发布中'].includes(already?.阶段) && existingFile(pending)) {
    const current = loadDocument(pending, book);
    if (current.hash !== already.精校稿校验值) throw new Error('当前稿已补校，请运行 prepare-review 重新确认稿件。');
    if (!existingFile(log) || !existingFile(path.join(cache, '精校删改记录.json'))) {
      verifyOriginalBackup(book, already);
      cleanAndFormatNovel(path.resolve(book, already.原稿), firstClean, log, novelTitle);
    }
    readyScanCache(book, current);
    makeReviewDraft(book, pending, '扫雷');
    console.log(`继续审读 ${pending}（${current.hash}）`);
    printVersion(already);
    return;
  }

  const original = already?.原稿 ? path.resolve(book, already.原稿) : path.join(backup, path.basename(found.txtPath));
  const source = existingFile(original) ? original : found.txtPath;
  const rawHash = pickedHash || checksum(fs.readFileSync(source));
  if (already?.原稿校验值 && rawHash !== already.原稿校验值) throw new Error('原稿与上一次建档记录不一致。请明确指定版本。');
  const bookState = {
    流程版本: FLOW_VERSION, 稿件标识: id, 书名: novelTitle, 阶段: '准备中',
    来源文件: already?.来源文件 || path.resolve(found.txtPath), 原稿: relativeToBook(book, original),
    原稿校验值: rawHash,
    精校稿: relativeToBook(book, pending),
  };
  writeState(book, bookState);
  if (!existingFile(original)) {
    fs.mkdirSync(backup, { recursive: true });
    fs.copyFileSync(found.txtPath, original, fs.constants.COPYFILE_EXCL);
    if (checksum(fs.readFileSync(original)) !== rawHash) throw new Error('原稿备份字节校验未通过。');
  }
  const report = cleanAndFormatNovel(original, pending, log, novelTitle);
  const current = loadDocument(pending, book);
  const defects = findCleanDefects(current);
  if (defects.length) throw new Error(defects.slice(0, 20).join('\n'));
  atomicWrite(firstClean, current.bytes);
  readyScanCache(book, current, report);
  makeReviewDraft(book, pending, '扫雷');
  writeState(book, { ...bookState, 阶段: '待审读', 精校稿校验值: current.hash, 首轮自动精校校验值: current.hash });
  console.log(`待审读 TXT ${pending}`);
  console.log(`已锁定书稿 ${current.hash}。已索引 ${current.chapters.length} 章或分段。`);
  printVersion(bookState);
  console.log(`请在 ${cache} 填写 ${REVIEW} 和 ${DRAFT.扫雷}，再执行 complete-scan。`);
}

function choosePreparedText(book, argument) {
  if (!argument) throw new Error('需要明确提供本书《书名》（已修改）.txt 的路径。');
  const file = path.isAbsolute(argument) ? path.resolve(argument) : path.resolve(book, argument);
  if (!existingFile(file)) throw new Error(`找不到明确指定的已修改稿 ${file}`);
  checkRealPath(book, file);
  if (path.basename(file) !== `${titleFromFolder(book)}（已修改）.txt`) {
    throw new Error('修改稿应使用本书的规范文件名《书名》（已修改）.txt。');
  }
  return file;
}

function beforeDetox(book) {
  const name = `${titleFromFolder(book)}（精校版）.txt`;
  const record = readState(book);
  const registered = record?.精校稿 ? path.resolve(book, record.精校稿) : null;
  const options = [registered, path.join(book, name), path.join(book, CACHE, '原版备份', name)];
  for (const file of [...new Set(options)].filter(candidate => candidate && existingFile(candidate))) {
    checkRealPath(book, file);
    const document = loadDocument(file, book);
    if (!record?.精校稿校验值 || document.hash === record.精校稿校验值) return document;
  }
  if (record?.阶段 === '迁档中' && record.精校稿校验值) {
    const backup = path.join(book, CACHE, '原版备份');
    for (const name of fs.readdirSync(backup).filter(name => /\.txt$/iu.test(name))) {
      const file = path.join(backup, name);
      checkRealPath(book, file);
      if (checksum(fs.readFileSync(file)) === record.精校稿校验值) return loadDocument(file);
    }
  }
  throw new Error('去毒复检缺少与记录版本一致的改前精校底稿。');
}

function detoxPaths(found, state) {
  const id = state?.稿件标识;
  if (!id || !BOOK_ID.test(id)) throw new Error('请先用 prepare-detox 锁定本书改前稿和方案。');
  const folder = path.join(DETOX_WORK_DIR, id + '_' + found.title);
  return {
    folder,
    before: path.join(folder, CACHE, '改前精校底稿.txt'),
    draft: path.join(folder, CACHE, found.title + '（已修改）.txt'),
    plan: path.join(folder, CACHE, DETOX_PLAN),
    approved: path.join(folder, CACHE, '已批准去毒方案.json'),
  };
}

function prepareDetox(found) {
  if (!['archive', 'detox'].includes(found.sourceType)) throw new Error('请从本次扫雷交付的书稿接续去毒。');
  const book = found.folderPath;
  const old = readState(book);
  if (old && !['已交付', '已迁档', '既有成品已补校'].includes(old.阶段)) {
    throw new Error('本书仍在建档或交付，请先完成该阶段。');
  }
  verifyOriginalBackup(book, old);
  const before = beforeDetox(book);
  const state = { ...old, 稿件标识: old?.稿件标识 || newBookId(), 书名: found.title,
    精校稿: relativeToBook(book, before.file), 精校稿校验值: before.hash,
  };
  if (!old?.稿件标识) writeState(book, { ...state, 阶段: old?.阶段 || (found.sourceType === 'archive' ? '已交付' : '已迁档') });
  const job = detoxPaths(found, state);
  if (!existingFile(job.before)) atomicWrite(job.before, before.bytes);
  if (loadDocument(job.before).hash !== before.hash) throw new Error('原归档底稿已更新，请按明确的新版重新制定去毒方案。');
  if (!existingFile(job.plan)) {
    const roles = priorConfirmedRoles(book, before.hash);
    writeState(job.folder, {
      稿件标识: state.稿件标识, 改前稿校验值: before.hash, 用户批准: '',
      改前名单依据: roles ? '同一底稿的扫雷核验记录' : '',
      保留女主: [...(roles || [])].map(([姓名, 阶段]) => ({ 姓名, 阶段 })),
      目标: [],
    }, DETOX_PLAN);
  }
  console.log('改前精校底稿 ' + job.before + '\n去毒方案 ' + job.plan);
  printVersion(state);
}

function approveDetox(found) {
  const state = readState(found.folderPath);
  const job = detoxPaths(found, state);
  if (!existingFile(job.plan) || !existingFile(job.before)) throw new Error('请先用 prepare-detox 生成方案。');
  const before = loadDocument(job.before);
  if (before.hash !== beforeDetox(found.folderPath).hash) throw new Error('原归档底稿变化，请回查版本。');
  const plan = readState(job.folder, DETOX_PLAN);
  if (plan?.稿件标识 !== state.稿件标识) throw new Error('去毒方案与接续标识不一致。');
  validateDetoxPlan(plan, before, priorConfirmedRoles(found.folderPath, before.hash));
  if (!existingFile(job.approved) && existingFile(job.draft) && loadDocument(job.draft).hash !== before.hash) {
    throw new Error('首轮批准前的工作稿已经改动，请核对并用原底稿重新开始。');
  }
  const bytes = fs.readFileSync(job.plan);
  if (existingFile(job.approved) && !fs.readFileSync(job.approved).equals(bytes)) {
    preserveFile(job.approved, path.join(job.folder, CACHE, '历次批准'));
  }
  atomicWrite(job.approved, bytes);
  if (!existingFile(job.draft)) atomicWrite(job.draft, before.bytes);
  console.log('获批方案已锁定。修改稿 ' + job.draft);
  printVersion(state);
}

function loadDetoxJob(found, explicitTxt) {
  if (!explicitTxt) throw new Error('需要明确提供本书《书名》（已修改）.txt 的路径。');
  const state = readState(found.folderPath);
  const job = detoxPaths(found, state);
  if (!existingFile(job.approved) || !existingFile(job.plan)
    || !fs.readFileSync(job.approved).equals(fs.readFileSync(job.plan))) {
    throw new Error('缺已批准且锁定的去毒方案。已有变更请按用户批准再次确认。');
  }
  const before = loadDocument(job.before);
  const knownRoles = priorConfirmedRoles(found.folderPath, before.hash);
  const plan = readState(job.folder, '已批准去毒方案.json');
  const authoritative = beforeDetox(found.folderPath);
  if (plan?.稿件标识 !== state.稿件标识 || before.hash !== authoritative.hash) {
    throw new Error('去毒工作稿与当前归档底稿版本不一致。');
  }
  validateDetoxPlan(plan, before, knownRoles);
  const explicit = path.resolve(explicitTxt);
  const relative = path.resolve(job.folder, explicitTxt);
  const specification = existingFile(explicit) ? explicit : relative;
  const file = choosePreparedText(insideDirectory(job.folder, specification) ? job.folder : found.folderPath, specification);
  return { ...job, file, document: before, authoritative, plan, knownRoles };
}

function preserveFile(from, folder) {
  if (!existingFile(from)) return null;
  checkRealPath(path.dirname(from), from);
  const name = path.basename(from);
  let destination = path.join(folder, name);
  if (path.resolve(from) === path.resolve(destination)) return destination;
  if (existingFile(destination)) {
    if (checksum(fs.readFileSync(from)) === checksum(fs.readFileSync(destination))) {
      fs.unlinkSync(from);
      return destination;
    }
    const ext = path.extname(name);
    destination = path.join(folder, `${path.basename(name, ext)}_${crypto.randomUUID()}${ext}`);
  }
  fs.mkdirSync(folder, { recursive: true });
  fs.renameSync(from, destination);
  return destination;
}

function verifyOriginalBackup(book, state) {
  const backup = path.join(book, CACHE, '原版备份');
  if (state?.原稿 && state.原稿校验值) {
    const original = path.resolve(book, state.原稿);
    if (!existingFile(original) || !fs.existsSync(backup)) throw new Error('找不到已登记的原稿备份。');
    checkRealPath(backup, original);
    if (checksum(fs.readFileSync(original)) !== state.原稿校验值) throw new Error('原稿备份与登记的字节校验值不一致。');
    return;
  }
  if (!fs.existsSync(backup) || !fs.readdirSync(backup).some(name => /\.txt$/iu.test(name) && !/（(?:精校版|已修改)）\.txt$/u.test(name))) {
    throw new Error('找不到本书独立的原稿备份。');
  }
}

function finalizeScan(found) {
  if (!['archive', 'staged'].includes(found.sourceType)) throw new Error('扫雷交付需要本书工作目录或 03 底稿。');
  const book = found.folderPath;
  const state = readState(book);
  const current = loadDocument(found.txtPath, book);
  if (found.sourceType === 'staged' && !['待审读', '发布中'].includes(state?.阶段)) {
    throw new Error('当前书稿的建档或索引尚未完成，请先用 init 恢复。');
  }
  if (state?.精校稿校验值 && state.精校稿校验值 !== current.hash) {
    throw new Error('精校稿在建档后已经改变，请通过 prepare-review 核对并重新锁定。');
  }
  verifyOriginalBackup(book, state);
  readyScanCache(book, current);
  const result = stageReport(book, current, '扫雷');
  const title = found.title;
  const finalTxt = path.join(book, `${title}（精校版）.txt`);
  const finalMD = path.join(book, `${title}_扫雷报告.md`);
  const finalWord = path.join(book, `${title}_扫雷报告.docx`);
  const historical = path.join(book, CACHE, '原版备份');
  const final = [finalTxt, finalMD, finalWord];
  if (state?.阶段 !== '发布中') {
    const snapshot = path.join(book, CACHE, '历次审读', '发布前-' + Date.now());
    for (const file of final.filter(existingFile)) {
      fs.mkdirSync(snapshot, { recursive: true });
      fs.copyFileSync(file, path.join(snapshot, path.basename(file)), fs.constants.COPYFILE_EXCL);
    }
  }
  const id = state?.稿件标识 || newBookId();
  writeState(book, { ...state, 稿件标识: id, 阶段: '发布中', 精校稿: relativeToBook(book, current.file), 精校稿校验值: current.hash });
  for (const entry of fs.readdirSync(book, { withFileTypes: true })) {
    const file = path.join(book, entry.name);
    if (entry.isFile() && /\.(?:txt|md|docx|pdf|html)$/iu.test(entry.name) && !final.includes(file)) preserveFile(file, historical);
  }
  atomicWrite(finalTxt, current.bytes);
  atomicWrite(finalMD, result.markdown);
  atomicWrite(finalWord, result.word);
  const changes = new Map([[relativeToBook(book, found.txtPath), relativeToBook(book, finalTxt)]]);
  rewriteCacheReferences(book, book, changes);
  let published = book;
  if (found.sourceType === 'staged') {
    fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
    checkRealPath(SCAN_WORK_DIR, book);
    checkRealPath(WORKSPACE_ROOT, ARCHIVE_DIR);
    published = path.join(ARCHIVE_DIR, `${getNextSeqInDir(ARCHIVE_DIR)}_${title}`);
    fs.renameSync(book, published);
  }
  const finalState = {
    ...state, 流程版本: FLOW_VERSION, 稿件标识: id, 书名: title, 阶段: '已交付', 精校稿: path.basename(finalTxt),
    精校稿校验值: current.hash, 审读覆盖: result.completeness,
  };
  writeState(published, finalState);
  const originalSource = state?.来源文件;
  if (originalSource && existingFile(originalSource) && !insideDirectory(published, originalSource)
    && (insideDirectory(INBOX_DIR, originalSource) || path.dirname(originalSource) === WORKSPACE_ROOT)
    && checksum(fs.readFileSync(originalSource)) === state.原稿校验值) {
    checkRealPath(WORKSPACE_ROOT, originalSource);
    fs.unlinkSync(originalSource);
  }
  console.log(`扫雷已交付（${result.completeness}）\n${final.map(file => path.join(published, path.basename(file))).join('\n')}`);
  printVersion(finalState);
}

function archiveDetox(found, explicitTxt) {
  if (!['archive', 'detox'].includes(found.sourceType)) throw new Error('去毒归档需要本书的 03 或 04 目录。');
  const book = found.folderPath;
  const root = found.sourceType === 'archive' ? ARCHIVE_DIR : DETOX_DIR;
  checkRealPath(root, book);
  if (existingFile(path.join(root, '.重排记录.json'))) throw new Error('检测到未完成的重排，请先用 reseq 恢复再按新路径归档。');
  const title = found.title;
  const job = loadDetoxJob(found, explicitTxt);
  const before = job.authoritative;
  const state = readState(book);
  verifyOriginalBackup(book, state);
  const current = loadDocument(job.file);
  const staged = stageReport(job.folder, current, '去毒', before, job.plan, job.knownRoles);
  const modifiedName = `${title}（已修改）`;
  const finalTxt = path.join(book, `${modifiedName}.txt`);
  const finalMd = path.join(book, `${modifiedName}_去毒修改与洁度报告.md`);
  const finalWord = path.join(book, `${modifiedName}_去毒修改与洁度报告.docx`);
  const target = found.sourceType === 'detox' ? book : path.join(DETOX_DIR, `${getNextSeqInDir(DETOX_DIR)}_${modifiedName}`);
  if (target !== book && fs.existsSync(target)) throw new Error(`去毒归档目录已存在 ${target}`);

  const final = [finalTxt, finalMd, finalWord];
  const moved = new Map();
  const backup = path.join(book, CACHE, '原版备份');
  const cache = path.join(book, CACHE);
  const history = state?.迁档前备份
    ? path.resolve(book, state.迁档前备份)
    : path.join(cache, '历次审读', '迁档前-' + Date.now());
  if (!insideDirectory(path.join(cache, '历次审读'), history)) throw new Error('迁档前备份路径无效。');
  fs.mkdirSync(history, { recursive: true });
  if (found.sourceType === 'detox' && state?.阶段 !== '迁档中') {
    for (const file of final.filter(existingFile)) {
      const saved = path.join(history, path.basename(file));
      fs.copyFileSync(file, saved, fs.constants.COPYFILE_EXCL);
      moved.set(path.basename(file), relativeToBook(book, saved));
    }
  }
  writeState(book, {
    ...state, 流程版本: FLOW_VERSION, 阶段: '迁档中', 已修改稿校验值: current.hash,
    迁档前备份: relativeToBook(book, history),
  });
  for (const entry of fs.readdirSync(book, { withFileTypes: true })) {
    const file = path.join(book, entry.name);
    if (entry.isFile() && /\.(?:txt|md|docx|pdf|html)$/iu.test(entry.name) && !final.includes(file)) {
      const destination = preserveFile(file, backup);
      moved.set(entry.name, relativeToBook(book, destination));
    }
  }
  const beforePath = relativeToBook(book, before.file);
  const savedBefore = moved.get(beforePath) || beforePath;
  rewriteCacheReferences(book, book, moved);
  const oldReview = readState(book, REVIEW);
  if (oldReview?.流程 === '扫雷') {
    const previous = path.join(cache, '历次审读', before.hash.slice(0, 12) + '-' + Date.now());
    for (const name of [REVIEW, DRAFT.扫雷]) {
      const file = path.join(cache, name);
      if (existingFile(file)) atomicWrite(path.join(previous, name), fs.readFileSync(file));
    }
  }
  for (const name of [REVIEW, DRAFT.去毒, DETOX_PLAN, '已批准去毒方案.json', '验收报告.md', '验收报告.docx']) {
    const file = path.join(job.folder, CACHE, name);
    if (existingFile(file)) atomicWrite(path.join(cache, name), fs.readFileSync(file));
  }
  for (const name of fs.readdirSync(cache)) {
    if (name !== '_chapters.json' && !/^0[0-5]_.*\.md$/u.test(name)) continue;
    const saved = path.join(history, name);
    if (!existingFile(saved)) fs.copyFileSync(path.join(cache, name), saved, fs.constants.COPYFILE_EXCL);
  }
  atomicWrite(finalTxt, current.bytes);
  atomicWrite(finalMd, staged.markdown);
  atomicWrite(finalWord, staged.word);
  runFullPreScan(title, finalTxt, book);
  runHeroineAudit(finalTxt, cache, staged.heroineNames);
  if (target !== book) {
    fs.mkdirSync(DETOX_DIR, { recursive: true });
    checkRealPath(ARCHIVE_DIR, book);
    checkRealPath(WORKSPACE_ROOT, DETOX_DIR);
    fs.renameSync(book, target);
  }
  writeState(target, {
    ...state, 流程版本: FLOW_VERSION, 阶段: '已迁档', 精校稿: savedBefore, 迁档前备份: null,
    已修改稿: path.basename(finalTxt), 已修改稿校验值: current.hash, 当前稿校验值: current.hash, 审读覆盖: staged.completeness,
  });
  resequenceArchiveDir(ARCHIVE_DIR);
  const taskHistory = path.join(target, CACHE, '历次审读', '去毒作业-' + Date.now());
  fs.mkdirSync(path.dirname(taskHistory), { recursive: true });
  checkRealPath(DETOX_WORK_DIR, job.folder);
  checkRealPath(target, path.dirname(taskHistory));
  fs.renameSync(job.folder, taskHistory);
  console.log(`去毒已归档（${staged.completeness}）\n${target}`);
  printVersion(state);
}

function announce(file, doc) {
  console.log(`审读 TXT ${file}（${doc.hash}）`);
}

function main() {
  const [, , cmd, arg1, arg2, arg3] = process.argv;
  if (!cmd || (cmd !== 'reseq' && !arg1)) {
    console.log('用法：auto_scan.js <init|prepare-detox|approve-detox|prepare-review|complete-scan|archive-detox|heroine|search|read-chap|read-line|reseq> <书名、TXT路径或接续标识> [参数]');
    process.exitCode = 1;
    return;
  }

  if (cmd === 'reseq') {
    withArchiveLock(() => {
      console.log(`03 共 ${resequenceArchiveDir(ARCHIVE_DIR)} 本，04 共 ${resequenceArchiveDir(DETOX_DIR)} 本。`);
    });
    return;
  }

  if (cmd === 'init') return withArchiveLock(() => prepareScan(locateNovel(arg1, cmd)));
  if (cmd === 'complete-scan') return withArchiveLock(() => finalizeScan(locateNovel(arg1, cmd)));
  if (cmd === 'prepare-detox') return withArchiveLock(() => prepareDetox(locateNovel(arg1, cmd)));
  if (cmd === 'approve-detox') return withArchiveLock(() => approveDetox(locateNovel(arg1, cmd)));
  if (cmd === 'archive-detox') return withArchiveLock(() => archiveDetox(locateNovel(arg1, cmd), arg2));
  const found = locateNovel(arg1, cmd === 'prepare-review' ? cmd : 'read');
  if (cmd === 'prepare-review') {
    if (arg2) {
      const job = loadDetoxJob(found, arg2);
      const current = loadDocument(job.file);
      const record = makeReviewDraft(job.folder, current.file, '去毒', job.document.file, job.plan,
        priorScanReview(found.folderPath, job.document.hash));
      console.log('请在 ' + path.join(job.folder, CACHE) + ' 完成 ' + REVIEW + ' 和 ' + DRAFT.去毒 + '。');
      console.log('当前记录已附 ' + record.女角.length + ' 位女角。优先复核受影响条目，沿用可核实的原有记录。');
      announce(current.file, current);
      return;
    }
    const book = found.folderPath;
    if (found.sourceType === 'detox') throw new Error('请明确指定要复检的已修改 TXT。');
    const current = loadDocument(found.txtPath, book);
    const state = readState(book) || {};
    if (state.精校稿校验值 && state.精校稿校验值 !== current.hash) {
      verifySupplement(book, state, current, found.title);
      const defects = findCleanDefects(current);
      if (defects.length) throw new Error(defects.slice(0, 6).join('\n'));
    }
    const record = makeReviewDraft(book, current.file, '扫雷');
    if (state.精校稿校验值 !== current.hash) {
      readyScanCache(book, current);
      writeState(book, { ...state, 阶段: '待审读', 精校稿: relativeToBook(book, current.file), 精校稿校验值: current.hash });
    }
    console.log(`请在 ${path.join(book, CACHE)} 完成 ${REVIEW} 和 ${DRAFT[record.流程]}。`);
    announce(current.file, current);
    return;
  }
  const doc = loadDocument(found.txtPath, found.folderPath);
  announce(found.txtPath, doc);
  const { lines, chapters } = doc;
  if (cmd === 'heroine') {
    if (!arg2) throw new Error('请提供逗号分隔的角色及别名列表。');
    const cache = path.join(found.folderPath, CACHE);
    fs.mkdirSync(cache, { recursive: true });
    const names = arg2.split(/[,，、;；]+/u).map(x => x.trim()).filter(Boolean);
    const out = runHeroineAudit(found.txtPath, cache, names);
    console.log(`专项反查已写入 ${out}`);
  } else if (cmd === 'search') {
    if (!arg2) throw new Error('请提供检索式。');
    const limit = Number(arg3 || '80');
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('最大条数应为正整数。');
    const re = new RegExp(arg2, 'u');
    let count = 0;
    for (let i = 0; i < lines.length; i++) {
      if (!re.test(lines[i])) continue;
      count++;
      if (count <= limit) {
        const chapter = findChapterByLine(chapters, i + 1);
        console.log(`--- ${chapter.title}（第 ${i + 1} 行）---`);
        for (let j = Math.max(0, i - 3); j <= Math.min(lines.length - 1, i + 3); j++) {
          if (lines[j].trim()) console.log(`  [行${j + 1}] ${lines[j].trim().slice(0, 260)}`);
        }
      }
    }
    console.log(`共匹配 ${count} 行，显示前 ${Math.min(count, limit)} 条。`);
  } else if (cmd === 'read-chap') {
    const first = Number(arg2 ?? '1');
    const last = Number(arg3 ?? first);
    if (!(Number.isSafeInteger(first) && Number.isSafeInteger(last) && first >= 0 && last >= first && last <= chapters.length)) {
      throw new Error(`章节范围无效。当前索引为 1–${chapters.length}，0 表示书首。`);
    }
    const units = first === 0 ? [findChapterByLine(chapters, 0), ...chapters] : chapters;
    for (const c of units.filter(c => c.seq >= first && c.seq <= last)) {
      console.log(`\n工具序号 ${c.seq} ${c.title}（第 ${c.startLine}–${c.endLine} 行）`);
      for (let i = c.startLine - 1; i < c.endLine; i++) {
        if (lines[i]?.trim()) console.log(`[行${i + 1}] ${lines[i]}`);
      }
    }
  } else if (cmd === 'read-line') {
    const first = Number(arg2 ?? '1');
    const last = Math.min(lines.length, Number(arg3 ?? (first + 80)));
    if (!(Number.isSafeInteger(first) && Number.isSafeInteger(last) && first >= 1 && last >= first)) {
      throw new Error(`行号范围无效。当前稿最多可读 ${lines.length} 行。`);
    }
    console.log(findChapterByLine(chapters, first).title);
    for (let i = first - 1; i < last; i++) console.log(`[行${i + 1}] ${lines[i]}`);
  } else {
    throw new Error(`未知命令 ${cmd}`);
  }
}

if (require.main === module) {
  try { main(); } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { locateNovel, rewriteCacheReferences, runFullPreScan, runHeroineAudit, titleFromFolder };
