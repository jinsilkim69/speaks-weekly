import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { collectAllNewPosts } from './collector.mjs';
import { analyzePoliticalPost } from './analyzer.mjs';
import { sendTelegramNotification } from './notifier.mjs';
import { archivePoliticalPosts } from './archiver.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const statePath = path.join(dir, 'state.json');
const config = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
state.seenPostIds ||= {};
state.pending ||= [];
const token = process.env.TELEGRAM_BOT_TOKEN;
const subs = (config.subscribers || []).filter(s => s.active && s.chatId);
if (process.env.TELEGRAM_CHAT_ID && !subs.some(s => String(s.chatId) === process.env.TELEGRAM_CHAT_ID)) {
  subs.push({ name: '환경변수 수신자', chatId: process.env.TELEGRAM_CHAT_ID, active: true });
}
if (!token || !subs.length) throw new Error('TELEGRAM_BOT_TOKEN과 활성 수신자 설정이 필요합니다.');
const save = () => {
  const temp = statePath + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(temp, statePath);
};
const recipientKey = s => createHash('sha256').update(String(s.chatId)).digest('hex');

// 외부에서 더 자주 호출해도 실제 수집은 이 간격에 한 번만 한다.
const minIntervalMinutes = Number(process.env.RADAR_MIN_INTERVAL_MINUTES ?? 50);
const forced = process.env.RADAR_FORCE === 'true';

async function main() {
  const sinceLast = (Date.now() - Date.parse(state.lastCheckedAt || 0)) / 60000;
  if (!forced && sinceLast >= 0 && sinceLast < minIntervalMinutes) {
    console.log(`마지막 수집 후 ${Math.floor(sinceLast)}분 경과: ${minIntervalMinutes}분 간격 미만이라 이번 실행은 건너뜁니다.`);
    return;
  }
  let posts = [];
  let failed = false;
  let collectErrors = 0;
  const activeTargets = config.targets.filter(t => t.active).length;
  try { posts = await collectAllNewPosts(config, state, error => {
    collectErrors++;
    // 일부 대상의 일시적 수집 실패는 다음 실행에서 다시 수집하므로 경고로만 남긴다.
    console.error("::warning::" + error.message);
  }); }
  catch (err) { failed = true; console.error(err.message); }
  if (activeTargets && collectErrors === activeTargets) {
    failed = true;
    console.error('::error::모든 대상의 수집에 실패했습니다.');
  }
  const queued = new Set(state.pending.map(item => item.post.id));
  for (const post of posts) {
    if (!queued.has(post.id)) {
      state.pending.push({ post, delivered: [], archived: false });
      queued.add(post.id);
    }
  }
  save();
  for (const item of state.pending.slice(0, 3)) {
    const analyzed = await analyzePoliticalPost(item.post, process.env.GEMINI_API_KEY || null);
    for (const sub of subs) {
      const key = recipientKey(sub);
      if (item.delivered.includes(key)) continue;
      const sent = await sendTelegramNotification(token, [sub], analyzed);
      if (sent === 1) {
        item.delivered.push(key);
        if (sub.name?.startsWith('관리자(')) {
          state.lastAdminNewsDelivery = {
            postId: item.post.id, title: item.post.title, bot: 'jongsuk_pol_bot',
            runId: process.env.GITHUB_RUN_ID, sentAt: new Date().toISOString()
          };
        }
        save();
      }
      else { failed = true; console.error('발송 실패: 다음 실행에서 재시도합니다.'); }
    }
    if (subs.every(sub => item.delivered.includes(recipientKey(sub)))) {
      if (!item.archived) { await archivePoliticalPosts([analyzed]); item.archived = true; }
      state.seenPostIds[item.post.id] = { seenAt: new Date().toISOString(), title: item.post.title, targetName: item.post.targetName };
      state.pending = state.pending.filter(entry => entry.post.id !== item.post.id);
      save();
    } else {
      // 실패한 알림 세 건이 이후의 모든 발송을 가로막지 않도록 순서를 돌린다.
      state.pending.splice(state.pending.indexOf(item), 1);
      state.pending.push(item);
      save();
    }
  }
  console.log(`처리 후 대기 후보 ${state.pending.length}건`);
  if (failed) process.exitCode = 1;
}
main().catch(err => { console.error(err.message); process.exitCode = 1; });
