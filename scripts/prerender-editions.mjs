/**
 * 발행호 정적 HTML 생성 (scripts/prerender-editions.mjs)
 * dist/api/editions/*.json 의 발행호를 읽어, 스크립트 실행이나 추가 요청 없이
 * 목차와 모든 기사를 읽을 수 있는 dist/weekly/<호ID>/index.html 을 만든다.
 * 기사 마크업은 public/js/home.js 의 독자 화면과 같은 클래스를 쓴다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = v => /^https?:\/\//.test(v || '') || /^\/(?!\/)/.test(v || '') ? esc(v) : '#';
const inline = v => esc(v).replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
const day = v => Number.isFinite(Date.parse(v))
  ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(v))
  : '발행일 미표기';
const imageLabels = { photo: '보도 사진', 'video-still': '방송 스틸', thumbnail: '원방송 썸네일', 'generated-illustration': 'AI 생성 삽화', diagram: '자료' };
const anchor = id => 'article-' + String(id).replace(/[^A-Za-z0-9_-]/g, '-');

function figure(v, eager = false) {
  if (!v?.url) return '';
  return `<figure class="editorial-figure${v.kind === 'diagram' ? ' data-figure' : ''}"><img src="${safeUrl(v.url)}" alt="${esc(v.alt)}" width="${Number(v.width) || 1000}" height="${Number(v.height) || 680}" loading="${eager ? 'eager' : 'lazy'}"><figcaption><span class="visual-label">${esc(imageLabels[v.kind] || '자료 이미지')}</span> ${esc(v.caption)} · ${esc(v.credit)}${v.licenseUrl ? ` <a href="${safeUrl(v.licenseUrl)}" target="_blank" rel="noopener noreferrer">이용 조건 ↗</a> · ${esc(v.transformation || '크기 축소·JPEG 변환')}` : ''}${v.sourceUrl ? ` <a href="${safeUrl(v.sourceUrl)}" target="_blank" rel="noopener noreferrer">원출처 ↗</a>` : ''}</figcaption></figure>`;
}

function article(a, issue) {
  const ai = a.writer?.kind === 'ai-journalist';
  const byline = esc(ai ? a.writer.name + ' 기자' : a.author) + (ai ? '<span class="ai-reporter-label"> · AI 기자</span>' : '');
  const paragraphs = a.bodyParagraphs || [];
  const reading = Math.max(1, Math.ceil(((a.lead || '') + paragraphs.join('')).length / 500));
  const body = paragraphs.map((p, i) => (p.startsWith('## ') ? `<h2>${esc(p.slice(3))}</h2>` : `<p>${inline(p)}</p>`)
    + (a.supportingVisuals || []).filter(v => v.afterParagraph === i).map(v => figure(v)).join('')).join('');
  const sources = (a.sources || []).map(s => `<a href="${safeUrl(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`).join('');
  return `<article class="static-article" id="${anchor(a.id)}"><span class="eyebrow">${esc(a.category)}${a.genre ? ' · ' + esc(a.genre) : ''}</span><h1>${esc(a.title)}</h1><p class="subtitle">${esc(a.subtitle)}</p><p class="byline">${byline}<br>입력 ${day(a.publishedAt || issue.publishedAt)} · 읽는 데 약 ${reading}분</p><div class="article-prose"><p class="article-lead">${inline(a.lead)}</p>${figure(a.visual, true)}${body}</div>${sources ? `<aside class="source-box"><strong>방송·참고 자료</strong>${sources}</aside>` : ''}<p class="static-top"><a href="#contents">↑ 목차로</a></p></article>`;
}

const STYLE = `body{background:#fff}.static-issue{max-width:820px;margin:0 auto;padding:24px 20px 80px}.static-issue .article-prose{font-size:19px;line-height:1.85}.static-masthead{display:flex;justify-content:space-between;align-items:baseline;border-bottom:3px solid #13294b;padding-bottom:12px;margin-bottom:28px}.static-masthead a{font-weight:800;font-size:1.5rem;color:#13294b;text-decoration:none}.static-masthead a span{color:#c8102e}.static-cover{max-width:300px;width:100%;height:auto;box-shadow:0 4px 18px rgba(0,0,0,.18)}.static-toc{padding-left:1.4em;line-height:1.9}.static-toc small{color:#666}.static-article{border-top:1px solid #d5d9e0;margin-top:64px;padding-top:40px}.static-top{margin-top:32px;font-size:.9rem}.static-intro p{line-height:1.85}`;

function page({ title, description, canonical, image, body }) {
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(description)}">${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : ''}<meta property="og:type" content="article"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">${image ? `<meta property="og:image" content="${esc(image)}">` : ''}<link rel="stylesheet" href="/css/home.css"><link rel="stylesheet" href="/css/home-editorial.css"><style>${STYLE}</style></head>
<body><main class="static-issue"><header class="static-masthead"><a href="/">위클리 <span>스픽스</span></a><nav><a href="/weekly/" style="font-size:1rem;font-weight:600">발행호 목록</a></nav></header>${body}</main></body></html>
`;
}

function issuePage(issue, siteUrl) {
  const items = issue.articleSnapshots;
  const cover = `/images/editions/${encodeURIComponent(issue.id)}-cover.jpg`;
  const intro = [].concat(issue.introduction || []).map(p => `<p>${inline(p)}</p>`).join('');
  const body = `<section class="static-intro"><span class="eyebrow">위클리 스픽스 · ${esc(issue.period)}</span><h1>${esc(issue.title)}</h1><p class="byline">발행 ${day(issue.publishedAt)} · ${items.length}개 기사${issue.pdfUrl ? ` · <a href="${safeUrl(issue.pdfUrl)}">PDF 보기 ↓</a>` : ''}</p><p><img class="static-cover" src="${cover}" alt="위클리 스픽스 ${esc(issue.period)} 발행호 표지" width="595" height="842"></p>${intro}</section><nav id="contents" aria-label="목차"><h2>이번 호에 실린 기사</h2><ol class="static-toc">${items.map(a => `<li><a href="#${anchor(a.id)}">${esc(a.title)}</a> <small>${esc(a.category)}</small></li>`).join('')}</ol></nav>${items.map(a => article(a, issue)).join('')}`;
  return page({
    title: `${issue.title} | 위클리 스픽스 ${issue.period}`,
    description: items[0]?.subtitle || issue.title,
    canonical: siteUrl ? `${siteUrl}/weekly/${encodeURIComponent(issue.id)}/` : '',
    image: siteUrl ? siteUrl + cover : '',
    body
  });
}

export function prerenderEditions(distDir, { siteUrl = '' } = {}) {
  const apiDir = path.join(distDir, 'api', 'editions');
  const outDir = path.join(distDir, 'weekly');
  fs.rmSync(outDir, { recursive: true, force: true });
  const issues = fs.readdirSync(apiDir).filter(n => n.endsWith('.json'))
    .map(n => JSON.parse(fs.readFileSync(path.join(apiDir, n), 'utf8')))
    .filter(i => i.status === 'published' && Array.isArray(i.articleSnapshots) && /^[A-Za-z0-9_-]{1,100}$/.test(i.id))
    .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
  for (const issue of issues) {
    const dir = path.join(outDir, issue.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), issuePage(issue, siteUrl));
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), page({
    title: '발행호 목록 | 위클리 스픽스',
    description: '위클리 스픽스 발행호를 한 페이지로 읽습니다.',
    canonical: siteUrl ? siteUrl + '/weekly/' : '',
    body: `<h1>발행호 목록</h1><ul class="static-toc">${issues.map(i => `<li><a href="/weekly/${encodeURIComponent(i.id)}/">${esc(i.title)}</a> <small>${esc(i.period)} · 발행 ${day(i.publishedAt)} · ${i.articleSnapshots.length}개 기사${i.supersededBy ? ' · 이전 판' : ''}</small></li>`).join('')}</ul>`
  }));
  return issues.map(i => i.id);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
  const ids = prerenderEditions(dist, { siteUrl: (process.env.SITE_URL || '').replace(/\/$/, '') });
  if (!ids.length) throw Error('정적 HTML로 만들 발행호가 없습니다.');
  console.log(`정적 HTML 생성: ${ids.length}개 호 (${ids.join(', ')})`);
}
