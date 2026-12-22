import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

function createMockContext() {
  const elements = new Map();

  function createElement(id = "") {
    return {
      id,
      value: "",
      textContent: "",
      dataset: {},
      style: {},
      classList: {
        add() {},
        remove() {},
        toggle() {},
      },
      appendChild() {},
      addEventListener() {},
      setAttribute() {},
      removeAttribute() {},
    };
  }

  function createCanvas() {
    const canvas = createElement("canvas");
    canvas.width = 900;
    canvas.height = 1125;
    canvas.getContext = () => ({
      arcTo() {},
      roundRect() {},
      beginPath() {},
      clearRect() {},
      clip() {},
      closePath() {},
      drawImage() {},
      fillRect() {},
      fillText() {},
      lineTo() {},
      measureText(text) {
        return { width: String(text).length * 24 };
      },
      moveTo() {},
      restore() {},
      save() {},
      scale() {},
      stroke() {},
    });
    canvas.toBlob = () => {};
    canvas.toDataURL = () => "data:image/png;base64,";
    return canvas;
  }

  const ids = [
    "contentInput",
    "linkInput",
    "templateSelect",
    "themeSelect",
    "fontSelect",
    "ratioSelect",
    "sampleButton",
    "clearButton",
    "downloadButton",
    "batchCanvas",
    "cardCanvas",
    "qrCanvas",
    "statusText",
    "dimensionLabel",
    "qriousScript",
  ];

  for (const id of ids) {
    elements.set(id, id.includes("Canvas") ? createCanvas() : createElement(id));
  }

  return {
    console,
    Blob,
    URL,
    document: {
      __elements: elements,
      createElement(tagName) {
        if (tagName === "canvas") return createCanvas();
        return createElement(tagName);
      },
      fonts: {
        load: () => Promise.resolve(),
      },
      getElementById(id) {
        if (!elements.has(id)) {
          elements.set(id, createElement(id));
        }
        return elements.get(id);
      },
    },
    window: {
      clearTimeout() {},
      devicePixelRatio: 1,
      localStorage: {
        getItem: () => null,
        setItem() {},
      },
      setTimeout(callback) {
        return callback();
      },
    },
  };
}

function loadApp() {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)];
  const inlineScript = scripts.map((match) => match[1]).find((body) => body.includes("const sampleText"));
  assert.ok(inlineScript, "inline application script should exist");

  const context = createMockContext();
  vm.createContext(context);
  vm.runInContext(
    `${inlineScript}
globalThis.__app = {
  parseContent,
  layoutPages, wrapText, paint, themes, createCanvas: () => document.createElement("canvas"),
  templates,
  currentTemplate,
};`,
    context
  );
  return context.__app;
}

test("parseContent preserves intentional blank lines for manual layout control", () => {
  const { parseContent } = loadApp();

  const result = parseContent("第一行\n\n第二行\n\n-- 歌名");

  assert.deepEqual([...result.lines], ["第一行", "", "第二行", "", "-- 歌名"]);
  assert.deepEqual([...result.paragraphs], ["第一行", "", "第二行", "", "-- 歌名"]);
  assert.equal(result.normalized, "第一行\n\n第二行\n\n-- 歌名");
});

test("只提供长文、短句和歌词，默认长文", () => {
  const { currentTemplate, templates } = loadApp();
  assert.equal(currentTemplate, "quote");
  assert.deepEqual(Object.values(templates).map(t => t.label), ["长文", "短句", "歌词"]);
});

test("三种模板共享可选署名，左右对齐并为二维码留出空间", () => {
  const { layoutPages, parseContent } = loadApp();
  for (const template of ["quote", "summary", "lyrics"]) {
    const opts = { ...parseContent("正文"), selectedFont:{family:"serif"}, width:900,
      maxCardHeight:900, ratioKey:"1:1", hasQr:true };
    const [plain] = layoutPages(template, opts);
    assert.equal(plain.signature, null);
    for (const align of ["left", "right"]) {
      const [page] = layoutPages(template, {...opts, signature:"作者", signatureAlign:align});
      assert.equal(page.signature.text, "作者");
      assert.equal(page.signature.x, page.contentX + (align === "left" ? 0 : page.contentWidth));
      assert.ok(page.signature.y > page.contentY + page.usedHeight);
      const divider = template === "summary" ? page.footerY - 24
        : page.frameY + page.frameHeight - page.contentPadBot - page.footerHeight;
      assert.ok(page.signature.y + 12 < divider);
    }
  }
});

test("三种模板按实际高度分页，保留全部正文，短句字号更大", () => {
  const { layoutPages, parseContent } = loadApp();
  for (const template of ["quote", "summary", "lyrics"]) {
    const pages = text => layoutPages(template, {
      ...parseContent(text), selectedFont: {family:"system-ui"}, width:900,
      maxCardHeight:900, ratioKey:"1:1", hasQr:true, signature:"歌名", signatureAlign:"right"
    });
    const text = "春风又绿江南岸。".repeat(100);
    const result = pages(text);
    assert.ok(result.length > 1);
    assert.ok(pages("春风")[0].bodySize > result[0].bodySize);
    assert.equal(result.flatMap(p => p.lines || p.bodyBlocks.flatMap(b => b.lines)).join(""), text);
    for (const page of result) {
      assert.equal(page.calculatedHeight, 900);
      assert.ok(page.contentY + page.usedHeight <= page.contentBottomLimit + 0.01);
    }
  }
});

test("短句优先在标点后断行，不拆开组合表情", () => {
  const { wrapText } = loadApp();
  const context = { measureText: value => ({ width: Array.from(value).length }) };
  assert.deepEqual([...wrapText(context, "山有木兮木有枝，心悦君兮君不知。", 12)],
    ["山有木兮木有枝，", "心悦君兮君不知。"]);
  assert.ok(wrapText(context, "你好呀👩‍💻你好", 4).some(line => line.includes("👩‍💻")));
});

test("短句保留换行，长文首段与正文同字号同字重", () => {
  const { layoutPages, parseContent } = loadApp();
  const opts = { ...parseContent("月亮\n\n落在水里"), width:900, maxCardHeight:1600,
    ratioKey:"9:16", selectedFont:{ family:"serif" }, signature:"月光", signatureAlign:"right" };
  const [summary] = layoutPages("summary", opts);
  assert.deepEqual([...summary.lines], ["月亮", "", "落在水里"]);
  assert.equal(summary.contentX * 2 + summary.contentWidth, 900);
  const [quote] = layoutPages("quote", opts);
  assert.deepEqual(quote.bodyBlocks.map(b => b.size), quote.bodyBlocks.map(() => quote.bodySize));
  assert.ok(quote.bodyBlocks.every(b => b.weight === 400));
  assert.ok(quote.bodyBlocks[1].lineHeight < quote.bodyBlocks[0].lineHeight);
});

test("原版构图：长文随内容收高，短句有链接时靠上，歌词保留底部署名", () => {
  const { layoutPages, parseContent } = loadApp();
  const opts = {...parseContent("人群散去以后\n灯还亮着"), width:900, maxCardHeight:1125,
    ratioKey:"4:5", selectedFont:{family:"system-ui"}, signature:"下一阵风", signatureAlign:"right"};
  const [quote] = layoutPages("quote", opts);
  const [lyrics] = layoutPages("lyrics", opts);
  const [plain] = layoutPages("summary", opts);
  const [qr] = layoutPages("summary", {...opts, hasQr:true});
  assert.ok(quote.calculatedHeight < 1125 && quote.signature.y < quote.calculatedHeight);
  assert.ok(lyrics.frameMargin > quote.frameMargin && lyrics.contentX > quote.contentX);
  assert.ok(lyrics.signature.y > 900);
  assert.ok(qr.contentY < plain.contentY);
  assert.equal(plain.textAlign, "left");
});

test("短句断行尽量保留完整词组", () => {
  const { wrapText } = loadApp();
  const lines = wrapText({measureText: s => ({width:s.length})}, "把零散文字收成一句清楚的话，再安静地分享出去。", 8);
  assert.ok(lines.some(line => line.includes("一句")));
  assert.ok(lines.some(line => line.includes("安静")));
});

test("解析带反斜杠的分享内容，保留标签、空行和英文标题", () => {
  const { parseContent } = loadApp();
  const title = "The first big social media ban isn't working";
  const url = "https://www.platformer.news/australia-teen-social-media-ban-report/";
  const escaped = ["\\#随便看看\\", "\\", "[" + title + "]\\(https\\://www\\.platformer.news/australia-teen-social-media-ban-report/)"].join("\r\n");
  for (const text of [escaped, "#随便看看\n\n[" + title + "](" + url + ")"]) {
    const parsed = parseContent(text);
    assert.deepEqual([...parsed.lines], ["#随便看看", "", title]);
    assert.equal(parsed.link, url);
  }
});

test("只转换单个独立的 HTTP 链接，保留路径括号和参数", () => {
  const { parseContent } = loadApp();
  const url = "https://example.org/a_(b)?x=1&y=2#end";
  assert.equal(parseContent("[标题](" + url + ")").link, url);
  for (const raw of ["[标题](javascript:alert(1))", "[标题](https://)", "[标题](https://a.com/a b)",
    "[甲](https://a.com)\n[乙](https://b.com)", "![图](https://example.org)", "[标题](https://a.org/foo(bar)"]) {
    const result = parseContent(raw);
    assert.equal(result.link, "");
    assert.equal(result.normalized, raw);
  }
});

test("英文标题在单词间均衡断行", () => {
  const {wrapText} = loadApp();
  const title = "The first big social media ban isn't working";
  const lines = wrapText({measureText: s => ({width:s.length})}, title, 36);
  assert.equal(lines.join(""), title);
  assert.equal(lines.length, 2);
  assert.ok(lines.every(line => line.trim().split(" ").length >= 3));
});

test("画布裁剪外圆角，内框与外轮廓四角同心", () => {
  const { layoutPages, paint, themes, createCanvas } = loadApp();
  for (const variant of ["quote", "lyrics", "summary"]) {
    const options = { width:900, maxCardHeight:1125, ratioKey:"4:5", paragraphs:["正文"],
      selectedFont:{family:"system-ui"}, selectedTheme:themes.light };
    const [layout] = layoutPages(variant, options);
    const canvas = createCanvas();
    const ctx = canvas.getContext("2d");
    canvas.getContext = () => ctx;
    const paths = [];
    ctx.roundRect = (...args) => paths.push(args);
    ctx.clip = () => paths.push("clip");
    paint(canvas, layout, options);
    const radius = variant === "lyrics" ? 60 : 32;
    assert.deepEqual(paths[0], [0, 0, 900, layout.calculatedHeight, radius]);
    assert.equal(paths[1], "clip");
    if (variant === "summary") assert.equal(paths.length, 2);
    else {
      const inset = radius - 10;
      assert.deepEqual(paths[2], [inset, inset, 900 - 2 * inset, layout.calculatedHeight - 2 * inset, 10]);
    }
  }
});

test("带推荐语的分享识别标签、段落和末尾链接，保留原始正文供回退", () => {
  const {parseContent} = loadApp();
  const raw = ["\\#地心引力 #人工智能\\", "\\", "我也写了一篇，PA这个概念。\\", "\\", "第二段。\\", "\\",
    "[Personal Agent 可能是个伪概念，但的确是个好概念]\\(https\\://walnut.hedwig.pub/i/post)"].join("\r\n");
  const parsed = parseContent(raw);
  assert.deepEqual([...parsed.recommendation.tags], ["#地心引力", "#人工智能"]);
  assert.deepEqual([...parsed.recommendation.paragraphs], ["我也写了一篇，PA 这个概念。", "", "第二段。"]);
  assert.equal(parsed.recommendation.title, "Personal Agent 可能是个伪概念，但的确是个好概念");
  assert.equal(parsed.lines.at(-1), parsed.recommendation.title);
  assert.equal(parseContent("[原文](https://a.org)").recommendation, null);
  assert.equal(parseContent("[原文](https://a.org)\n\n说明").recommendation, null);
});

test("三种模板的推荐语可分页，标题和域名独立于正文且避开署名", () => {
  const {parseContent,layoutPages} = loadApp();
  const text = "我推荐这篇文章。".repeat(80);
  const opts = {...parseContent(text + "\n\n[原文标题](https://example.org/post)"), selectedFont:{family:"serif"},
    width:900,maxCardHeight:900,ratioKey:"1:1",signature:"作者",hasQr:true};
  for (const kind of ["quote","summary","lyrics"]) {
    const pages = layoutPages(kind,opts);
    assert.equal(pages.flatMap(p => p.lines || p.bodyBlocks.flatMap(b => b.lines)).join(""),text);
    for (const p of pages) {
      assert.equal(p.recommendation.domain,"example.org");
      assert.equal(p.recommendation.titleLines.join(""),"原文标题");
      assert.ok(p.signature.y + 10 < p.calculatedHeight - p.recommendation.footerHeight);
    }
    assert.ok(!layoutPages(kind,{...opts,link:"https://other.org"})[0].recommendation);
  }
});

test("中英混排的文章标题优先在中文逗号处断行，标签保持原样", () => {
  const {wrapText,parseContent} = loadApp();
  const lines = wrapText({measureText: s => ({width:s.length})}, "Personal Agent 可能是个伪概念，但的确是个好概念", 24);
  assert.deepEqual([...lines], ["Personal Agent 可能是个伪概念，", "但的确是个好概念"]);
  assert.deepEqual([...parseContent("#AI工具 #地心引力\n推荐\n[标题](https://example.org)").recommendation.tags], ["#AI工具","#地心引力"]);
});

test("只有标签和链接时，三种模板共用推荐卡标签，标题只出现在正文", () => {
  const {parseContent,layoutPages} = loadApp();
  const tags = "#随便看看 #AI工具";
  const title = "The first big social media ban isn't working";
  const link = "[" + title + "](https://www.platformer.news/article)";
  const opts = {selectedFont:{family:"system-ui"},width:900,maxCardHeight:1125,ratioKey:"4:5",hasQr:true};
  for (const template of ["quote","summary","lyrics"]) {
    const [plain] = layoutPages(template,{...opts,...parseContent(tags + "\n\n" + link)});
    const [comment] = layoutPages(template,{...opts,...parseContent(tags + "\n\n推荐语\n\n" + link)});
    assert.deepEqual(plain.recommendation.tagLines,comment.recommendation.tagLines);
    assert.equal(plain.recommendation.tagY,comment.recommendation.tagY);
    assert.equal(plain.recommendation.titleLines.length,0);
    assert.equal(plain.recommendation.domain,"platformer.news");
    assert.equal((plain.lines || plain.bodyBlocks.flatMap(b => b.lines)).join(""),title);
  }
});

test("长文模板的链接标题用 42px、1.35 倍行高，正文与推荐语保持原排版", () => {
  const {parseContent,layoutPages} = loadApp();
  const opts = {width:900,maxCardHeight:1125,selectedFont:{family:"system-ui"},hasQr:true};
  const layout = text => layoutPages("quote",{...opts,...parseContent(text)})[0];
  const link = "[示例标题](https://example.org/post)";
  for (const text of [link, "#分享\n\n" + link]) {
    const page = layout(text);
    assert.equal(page.bodySize,42);
    assert.equal(page.bodyBlocks[0].lineHeight,42 * 1.35);
  }
  for (const text of ["普通正文", "推荐语\n\n" + link]) {
    const page = layout(text);
    assert.equal(page.bodySize,46);
    assert.equal(page.bodyBlocks[0].lineHeight,46 * 1.64);
  }
});

test("网址越长，三种模板给二维码预留的区域随之增大", () => {
  const {parseContent,layoutPages} = loadApp();
  for (const template of ["quote","summary","lyrics"]) {
    const layout = url => layoutPages(template, {...parseContent("#分享\n[标题](" + url + ")"),
      width:900,maxCardHeight:900,selectedFont:{family:"system-ui"},hasQr:true})[0];
    const small = layout("https://example.org/");
    const large = layout("https://example.org/" + "a".repeat(100));
    assert.ok(small.recommendation.qrSize >= 180);
    assert.ok(large.recommendation.qrSize > small.recommendation.qrSize);
    assert.ok(large.recommendation.footerHeight > small.recommendation.footerHeight);
  }
});
