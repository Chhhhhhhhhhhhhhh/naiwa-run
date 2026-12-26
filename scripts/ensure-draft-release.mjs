import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const REPO = 'Chhhhhhhhhhhhhhh/naiwa-run';

export function gh(args, { allowFail = false, input } = {}) {
  const r = spawnSync('gh', args, {
    encoding: 'utf8',
    input,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GH_TOKEN: process.env.GH_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN },
  });
  if (r.status !== 0 && !allowFail) {
    throw new Error(`gh ${args.slice(0, 3).join(' ')} 失败(${r.status}): ${(r.stderr || r.stdout || '').slice(0, 600)}`);
  }
  return { status: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' };
}

export function findReleaseByTag(tag) {
  // 注意：GitHub 的 /releases/tags/{tag} 对草稿返回 404，必须从列表里按 tag_name 找
  const r = gh(['api', `repos/${REPO}/releases?per_page=50`]);
  const list = JSON.parse(r.stdout || '[]');
  return Array.isArray(list) ? (list.find(x => x.tag_name === tag) || null) : null;
}

export function ensureDraftRelease(tag, { notesFile } = {}) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`tag 格式非法: ${tag}`);
  const rel = findReleaseByTag(tag);
  if (rel) {
    if (!rel.draft) throw new Error(`Release ${tag} 已是公开正式版，拒绝覆盖（请使用新的 patch 版本）`);
    return { id: rel.id, created: false, draft: true };
  }
  const fallbackNotes = path.resolve('.tmp', `${tag}-draft-notes.md`);
  const nf = notesFile && fs.existsSync(notesFile) ? notesFile : fallbackNotes;
  if (!fs.existsSync(nf)) {
    fs.mkdirSync(path.dirname(nf), { recursive: true });
    fs.writeFileSync(nf, `## 🎬 奶娃快跑 ${tag}\n\n- 导演狂欢全新玩法：6 种街道异变、祝福三选一与组合进化、3 种主动梗技能与最佳影子竞速。\n- 支持 Windows 安装包与 Android APK 自动更新。\n- 在线试玩：https://chhhhhhhhhhhhhhh.github.io/naiwa-run/\n`, 'utf8');
  }
  gh(['release', 'create', tag, '--draft', '--title', `奶娃快跑 ${tag} · 导演狂欢与双端安装包`, '--notes-file', nf, '--repo', REPO]);
  const after = findReleaseByTag(tag);
  if (!after) throw new Error(`创建草稿后未能查到 ${tag} 的 Release`);
  return { id: after.id, created: true, draft: after.draft };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const i = process.argv.indexOf('--tag');
  const ni = process.argv.indexOf('--notes-file');
  try {
    const r = ensureDraftRelease(i >= 0 ? process.argv[i + 1] : '', { notesFile: ni >= 0 ? process.argv[ni + 1] : undefined });
    console.log('Draft release ready:', JSON.stringify(r));
  } catch (e) { console.error(e.message); process.exit(1); }
}
