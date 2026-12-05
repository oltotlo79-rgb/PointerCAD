import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repository = 'oltotlo79-rgb/PointerCAD';
const workflow = '.github/workflows/release.yml';
const checkedCandidates = new WeakMap();
const requiredSteps = new Map([
  ['desktop (windows-latest)', [
    '配布物を起動して確かめる(Windowsはwin-unpacked)',
    'ポータブル版の単一exeを起動し終了後の片付けまで確かめる',
    'Desktop候補をartifactへ保存',
  ]],
  ['desktop (ubuntu-latest)', [
    '配布物を起動して確かめる(LinuxはAppImageを展開してxvfbで)',
    'Desktop候補をartifactへ保存',
  ]],
  ['web', ['Web配布候補の接続・切断と実操作を確認', 'Web候補をartifactへ保存']],
  ['combine', [
    '通常CI(ci.yml)の成功を確認(最大120分待機)',
    'release-manifestを組み立てる',
    'release-manifestとSBOMをartifactへ保存',
  ]],
]);

const succeeded = row => row?.status === 'completed' && row.conclusion === 'success';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function matchesVerifiedRelease(proof, commit, releaseManifest, sbom) {
  const identity = checkedCandidates.get(proof);
  return identity !== undefined && identity.commit === commit && releaseManifest != null && sbom != null
    && identity.releaseManifest === digest(releaseManifest) && identity.sbom === digest(sbom);
}

function actualSteps(jobs) {
  const proven = [];
  for (const [name, expected] of requiredSteps) {
    const matching = jobs.filter(job => job.name === name);
    if (matching.length !== 1 || !succeeded(matching[0])) throw new Error(`配布 CI の job が未確認または失敗: ${name}`);
    let previous = 0;
    for (const step of expected) {
      const matchingSteps = matching[0].steps.filter(row => row.name === step);
      const outcome = matchingSteps[0];
      if (matchingSteps.length !== 1 || !succeeded(outcome) || !(outcome.number > previous)) {
        throw new Error(`配布 CI の対象手順が未実行または失敗: ${name} / ${step}`);
      }
      previous = outcome.number;
      proven.push(`${name} / ${step}`);
    }
  }
  return proven;
}

/** Read the official run and its existing combine artifact. User-provided files cannot supply this result. */
export async function verifyReleaseWorkflow(root, runId, commit, releaseManifest, sbom) {
  if (!/^[1-9][0-9]*$/u.test(runId) || !/^[a-f0-9]{40}$/u.test(commit) || !releaseManifest || !sbom) {
    throw new Error('配布 CI を照合するには対象 commit・run ID・公開一覧・SBOM が必要');
  }
  const gh = args => execFileSync('gh', args, { cwd: root, encoding: 'utf8', windowsHide: true,
    timeout: 120_000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const api = suffix => JSON.parse(gh(['api', '--hostname', 'github.com', `repos/${repository}/actions/runs/${runId}${suffix}`]));
  const run = api('');
  if (String(run.id) !== runId || run.event !== 'workflow_dispatch' || run.path !== workflow || run.head_sha !== commit
    || !succeeded(run) || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) {
    throw new Error('対象 commit で起動した公式配布 CI の完了・成功を確認できない');
  }
  // A failed-job rerun may keep successful jobs from the preceding attempt.
  const { jobs, total_count: total } = api('/jobs?filter=latest&per_page=100');
  if (!Array.isArray(jobs) || jobs.length !== total
    || jobs.some(job => String(job.run_id) !== runId || job.head_sha !== commit)) {
    throw new Error('配布 CI の有効な job 一覧が不足または別候補を含む');
  }
  const checkedSteps = actualSteps(jobs);

  const temp = await mkdtemp(join(tmpdir(), 'pointercad-release-evidence-'));
  try {
    gh(['run', 'download', runId, '--repo', `github.com/${repository}`, '--name', `pointercad-release-manifest-${commit}`, '--dir', temp]);
    const [officialManifest, officialSbom] = await Promise.all([
      readFile(join(temp, 'release-output', 'release-manifest.json')),
      readFile(join(temp, 'sbom-output', 'sbom.json')),
    ]);
    if (!officialManifest.equals(releaseManifest) || !officialSbom.equals(sbom)) {
      throw new Error('公開一覧または SBOM の実ファイルが公式配布 CI の combine 出力と違う');
    }
    const latest = api('');
    if (latest.run_attempt !== run.run_attempt || !succeeded(latest)) throw new Error('照合中に配布 CI の attempt が変わった');
    const proof = Object.freeze({ runId, attempt: run.run_attempt, checkedSteps: Object.freeze(checkedSteps) });
    checkedCandidates.set(proof, { commit, releaseManifest: digest(officialManifest), sbom: digest(officialSbom) });
    return proof;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
