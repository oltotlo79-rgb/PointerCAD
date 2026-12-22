import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

interface ListedSuite {
  suites?: ListedSuite[];
  specs?: { file: string; line: number; column: number; title: string; tests: { projectName: string }[] }[];
}

/** --list --reporter=json の最上位。config.workers は、その実行で設定が決めた worker の本数。 */
interface ListedReport extends ListedSuite { config?: { workers?: unknown } }

/** 1 回の列挙: 検査ごとの project と、その実行の worker の本数。 */
interface Listing { readonly cases: Map<string, string>; readonly workers: number }

const root = new URL('../../../', import.meta.url);
const prerequisiteProjects = new Set(['viewport-performance', 'startup-firefox', 'startup-electron']);
const RESPONSE_PROJECT = 'response-performance';
const execFileAsync = promisify(execFile);
const LIST_TIMEOUT_MS = 45_000;
// 画面検査の組の数(この検査の中の唯一の値。2026-11-12 に3から6へ)。ci.yml の matrix.shard と check.ps1 へ渡す '/N'、
// scripts/check.ps1 の $ciE2EShardTotal、scripts/lib/ci_stage_evidence.py の SHARD_TOTAL と同じにする。ci.yml との一致は
// 下の検査が実物から読み取って確かめ、3か所の一致は ci_stage_evidence.py の自己試験が確かめる。
const SHARD_TOTAL = 6;
const shardNumbers = Array.from({ length: SHARD_TOTAL }, (_, index) => index + 1);

/** ci.yml の画面検査の組の数を、matrix.shard の並びと check.ps1 へ渡す '/N' の両方から読み取る(改行は LF・CRLF のどちらでもよい)。 */
function workflowShardDeclarations(workflow: string): { matrices: number[][]; totals: number[]; shardArguments: number } {
  const matrices = [...workflow.matchAll(/^ +shard: \[([0-9, ]*)\][ \t]*\r?$/gmu)]
    .map(match => (match[1] ?? '').split(',').map(part => Number(part.trim())));
  const totals = [...workflow.matchAll(/-E2EShard '\$\{\{ matrix\.shard \}\}\/([0-9]+)'/gu)].map(match => Number(match[1]));
  return { matrices, totals, shardArguments: workflow.split('-E2EShard').length - 1 };
}

/** 終了コードが失敗のときも、Playwright は JSON reporter の errors を標準出力へ返す。 */
function reporterErrors(stdout: unknown): { readonly count: number; readonly messages: readonly string[] } | undefined {
  if (typeof stdout !== 'string' || stdout.length === 0) return undefined;
  try {
    const report: unknown = JSON.parse(stdout);
    if (typeof report !== 'object' || report === null || !('errors' in report) || !Array.isArray(report.errors)) return undefined;
    const errors: readonly unknown[] = report.errors;
    const messages = errors.slice(0, 6).flatMap(reporterErrorMessage);
    return { count: errors.length, messages };
  } catch {
    return undefined;
  }
}

function reporterErrorMessage(entry: unknown): string[] {
  if (typeof entry !== 'object' || entry === null) return [];
  if ('message' in entry && typeof entry.message === 'string') return [entry.message.slice(0, 1_000)];
  return 'value' in entry && typeof entry.value === 'string' ? [entry.value.slice(0, 1_000)] : [];
}

function listFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = 'code' in error ? error.code : null;
  const signal = 'signal' in error ? error.signal : null;
  const killed = 'killed' in error ? error.killed : null;
  const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
  const stdout = 'stdout' in error ? error.stdout : null;
  return JSON.stringify({ message: error.message,
    code: typeof code === 'number' || typeof code === 'string' ? code : null,
    signal: typeof signal === 'string' ? signal : null,
    killed: typeof killed === 'boolean' ? killed : null,
    stderr: stderr.slice(0, 4_000), stderrLength: stderr.length,
    stdoutLength: typeof stdout === 'string' || stdout instanceof Uint8Array ? stdout.length : null,
    reporterErrors: reporterErrors(stdout) });
}

async function listCases(shard?: number, isolatedCache?: string): Promise<Listing> {
  const cli = createRequire(new URL('package.json', root)).resolve('@playwright/test/cli');
  const { stdout, stderr } = await execFileAsync(process.execPath, [cli, 'test', '--config=e2e/playwright.config.ts',
    '--list', '--reporter=json', ...(shard === undefined ? [] : [`--shard=${shard}/${SHARD_TOTAL}`])], {
    cwd: fileURLToPath(root), encoding: 'utf8', windowsHide: true, timeout: LIST_TIMEOUT_MS, maxBuffer: 8_000_000,
    env: isolatedCache === undefined ? process.env : { ...process.env, PWTEST_CACHE_DIR: isolatedCache },
  });
  if (stderr.trim() !== '') throw new Error(`Playwright列挙 stderr (${shard ?? 'whole'}): ${stderr}`);
  const report = JSON.parse(stdout) as ListedReport;
  const workers = report.config?.workers;
  if (typeof workers !== 'number') throw new Error(`Playwright列挙に workers がありません (${shard ?? 'whole'})`);
  const cases = new Map<string, string>();
  function collect(suite: ListedSuite): void {
    for (const spec of suite.specs ?? []) for (const test of spec.tests) {
      const key = JSON.stringify([test.projectName, spec.file, spec.line, spec.column, spec.title]);
      if (cases.has(key)) throw new Error(`検査が二重に登録されています: ${key}`);
      cases.set(key, test.projectName);
    }
    for (const child of suite.suites ?? []) collect(child);
  }
  collect(report);
  return { cases, workers };
}

let listingsOnce: Promise<PromiseSettledResult<Listing>[]> | undefined;

function directChildDirectory(parent: string, name: string): string {
  const directory = join(parent, name);
  mkdirSync(directory, { recursive: true });
  if (realpathSync(directory) !== directory) throw new Error(`列挙キャッシュの一時保存先が別の場所を指しています: ${directory}`);
  return directory;
}

function isolatedListingParent(): string {
  const project = realpathSync(fileURLToPath(root));
  const scratchpad = directChildDirectory(project, 'scratchpad');
  // 先行の子孫の終了を証明できない時は、同じ木で隔離先を増やさず、既存の先にも触れない。
  const directory = join(directChildDirectory(scratchpad, 'temp'), 'ci-list-incomplete');
  mkdirSync(directory);
  return directory;
}

/** 全体と各組の列挙。下の 2 つの検査で共有し、Playwright の列挙は 1 回の実行で 1 度だけ流す。 */
function listWholeAndShards(): Promise<PromiseSettledResult<Listing>[]> {
  listingsOnce ??= (async () => {
    // Playwrightは変換した検査ファイルと行の対応表(.map)を共有の変換キャッシュへ書き、書く前に同じファイルの
    // 控えを消す。キャッシュが空のまま2つの列挙を同時に流すと、片方が消して書き直す間の .map を他方が読めず、
    // そのファイルの全検査が変換後の行で列挙される(CI run 37260692577 の Linux)。全体の列挙を単独で流して
    // キャッシュを満たし、各組はキャッシュを読むだけの状態で同時に流す(組ごとの列挙の上限 LIST_TIMEOUT_MS は2波目でも1回分)。
    const firstWaveStartedAt = Date.now();
    const firstWave = await Promise.allSettled([listCases()]);
    console.log('[CI分割] 列挙wave1', { elapsedMs: Date.now() - firstWaveStartedAt });
    const secondWaveStartedAt = Date.now();
    // 全体が失敗した時も各組を捕捉する。完成した変換キャッシュが無いので、組ごとに書込み先を分ける。
    const [whole] = firstWave;
    let isolated: string | undefined;
    if (whole.status === 'rejected') {
      try {
        isolated = isolatedListingParent();
      } catch (error) {
        throw new AggregateError([whole.reason, error],
          `全体列挙が失敗し分割用の書込み先を作れません: ${listFailure(whole.reason)}`, { cause: error });
      }
    }
    const secondWave = await Promise.allSettled(shardNumbers.map(number => listCases(number,
      isolated === undefined ? undefined : join(isolated, String(number)))));
    console.log('[CI分割] 列挙wave2', { elapsedMs: Date.now() - secondWaveStartedAt });
    return [...firstWave, ...secondWave];
  })();
  return listingsOnce;
}

/** 列挙の全部が成功した事を確かめ(失敗はどの列挙かと理由を並べて落とす)、全体と各組に分ける。 */
function wholeAndShards(listed: readonly PromiseSettledResult<Listing>[]): { whole: Listing; shards: Listing[] } {
  const labels = ['whole', ...shardNumbers.map(number => `shard${number}`)];
  const failures = listed.flatMap((result, index) => result.status === 'rejected'
    ? [`${labels[index] ?? index}: ${listFailure(result.reason)}`] : []);
  expect(failures).toEqual([]);
  const [whole, ...shards] = listed.map(result => {
    if (result.status !== 'fulfilled') throw new Error(`Playwright列挙に失敗: ${listFailure(result.reason)}`);
    return result.value;
  });
  if (whole === undefined || shards.length !== SHARD_TOTAL) throw new Error(`全体と${SHARD_TOTAL}分割の列挙が揃いません`);
  return { whole, shards };
}

describe(`CIの${SHARD_TOTAL}分割は全操作を保って別の実行機へ配る`, () => {
  it(`実際のPlaywrightが選ぶ${SHARD_TOTAL}組の和集合は全検査と一致し、通常操作を重複させない`, async () => {
    const { whole, shards } = wholeAndShards(await listWholeAndShards());
    expect(whole.cases.size).toBeGreaterThan(300);
    const counts = new Map<string, number>();
    for (const [index, selected] of shards.entries()) {
      if (selected === undefined) throw new Error(`shard${index + 1}の列挙がありません`);
      expect(selected.cases.size).toBeGreaterThan(0);
      for (const [key, project] of selected.cases) {
        expect(whole.cases.get(key), key).toBe(project);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    expect([...counts.keys()].sort()).toEqual([...whole.cases.keys()].sort());
    for (const [key, project] of whole.cases) {
      if (!prerequisiteProjects.has(project)) expect(counts.get(key), key).toBe(1);
    }
    console.log('[CI分割] 全操作の選択と前提検査を照合', { total: whole.cases.size, partitions: SHARD_TOTAL });
  }, LIST_TIMEOUT_MS * 2 + 10_000);

  it('応答の検査(response-performance)は全部1組目に入り、1組目だけ1本のworkerで流れて、ほかの検査と同時に走らない', async () => {
    // 利用者の決定(2026-11-19「設定だけで直す」): project の workers: 1 だけでは、もう1本の worker で functional が同時に走り、
    // 応答の検査のキーの往復が遅れた。e2e/playwright.config.ts は --shard=1/N の時だけ全体を1本にし(FIRST_SHARD_ALONE)、応答の
    // 検査は依存でない project の先頭なので、Playwright の組分け(件数で前から切る)で1組目に入る。件数が増えて2組目へはみ出す・
    // project の並びが変わる・--shard の読み方が変わると、ここで落ちる。応答の検査の件数は responsePerformanceProject.test.ts が決める。
    const { whole, shards } = wholeAndShards(await listWholeAndShards());
    const responseKeys = (listing: Listing): string[] =>
      [...listing.cases].filter(([, project]) => project === RESPONSE_PROJECT).map(([key]) => key).sort();
    const expected = responseKeys(whole);
    expect(expected.length).toBeGreaterThan(0);
    expect(shards.map(listing => responseKeys(listing))).toEqual(shardNumbers.map(number => number === 1 ? expected : []));
    expect({ whole: whole.workers, shards: shards.map(listing => listing.workers) })
      .toEqual({ whole: 2, shards: shardNumbers.map(number => number === 1 ? 1 : 2) });
  }, LIST_TIMEOUT_MS * 2 + 10_000);

  it(`両OSの前段・単体の先行分・画面検査${SHARD_TOTAL}組を同時に流し、欠落・中止・失敗を既存の合格名へ変えない`, () => {
    const workflow = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
    const section = (name: string, next: string): string =>
      workflow.slice(workflow.indexOf(`\n  ${name}:`), workflow.indexOf(`\n  ${next}:`));
    const front = section('front', 'unit-lead');
    const unitLead = section('unit-lead', 'e2e');
    const e2e = section('e2e', 'checks');
    const evidence = " -StageEvidence '${{ runner.temp }}/pointercad-ci-stage'";
    for (const stage of [front, unitLead, e2e]) {
      expect(stage).toContain('os: [windows-latest, ubuntu-latest]');
      expect(stage).toContain('fail-fast: false');
      expect(stage).toContain('if-no-files-found: error');
      // 各段は他の段を待たずに同時に流れる(画面検査は前段の成果物を使わない)。
      expect(stage).not.toContain('needs:');
      expect(stage).not.toContain('--no-deps');
    }
    expect(front).toContain('./scripts/check.ps1 -Install -CIStage Front' + evidence);
    expect(unitLead).toContain('./scripts/check.ps1 -Install -CIStage UnitLead' + evidence);
    expect(e2e).toContain(`shard: [${shardNumbers.join(', ')}]`);
    expect(e2e).toContain("./scripts/check.ps1 -Install -CIStage E2E -E2EShard '${{ matrix.shard }}/" + String(SHARD_TOTAL) + "'" + evidence);
    const combined = workflow.slice(workflow.indexOf('\n  checks:'));
    expect(combined).toContain('os: [windows-latest, ubuntu-latest]');
    expect(combined).toContain('if: always()');
    expect(combined).toContain('needs: [front, unit-lead, e2e]');
    for (const job of ['front', 'unit-lead', 'e2e']) expect(combined).toContain('${{ needs.' + job + '.result }}');
    expect(combined).toContain("-ne 'success'");
    expect(combined).toContain('pattern: ci-stage-*');
    expect(combined).toContain('./scripts/check.ps1 -CIStage Verify' + evidence);
  });

  it(`組の数の定数${SHARD_TOTAL}はci.ymlのmatrixと'/N'から読み取った値と一致し、3組の古い形を残さない`, () => {
    // 読み取りの補助が CRLF・古い3組・二重の matrix を見分けること(実物の照合が空振りで通らないように)。
    const sample = (numbers: string, total: number, lineEnding = '\n'): string => '        shard: [' + numbers + ']' + lineEnding
      + "        run: ./scripts/check.ps1 -E2EShard '${{ matrix.shard }}/" + String(total) + "'" + lineEnding;
    expect(workflowShardDeclarations(sample('1, 2, 3, 4, 5, 6', 6, '\r\n')))
      .toEqual({ matrices: [[1, 2, 3, 4, 5, 6]], totals: [6], shardArguments: 1 });
    expect(workflowShardDeclarations(sample('1, 2, 3', 3))).toEqual({ matrices: [[1, 2, 3]], totals: [3], shardArguments: 1 });
    expect(workflowShardDeclarations(sample('1, 2, 3, 4, 5, 6', 6).repeat(2)).matrices).toHaveLength(2);
    const workflow = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
    const declared = workflowShardDeclarations(workflow);
    // matrix.shard はちょうど1つで 1〜SHARD_TOTAL の並び、-E2EShard はちょうど1か所で '/SHARD_TOTAL' を渡す。
    expect(declared.matrices).toEqual([shardNumbers]);
    expect(declared.shardArguments).toBe(1);
    expect(declared.totals).toEqual([SHARD_TOTAL]);
    // 3組の時の古い形(組の数を変えた時に古い行が残ると、実行機の組と check.ps1 へ渡す '/N' がずれる)。
    for (const retired of ['shard: [1, 2, 3]', "${{ matrix.shard }}/3'"]) expect(workflow).not.toContain(retired);
  });

  it.each(['\n', '\r\n'])('単体の先行分は両OSで対応するPythonからNumPy固定の仮想環境を用意する（改行 %j）', lineEnding => {
    const checkedOut = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8')
      .replace(/\r\n/gu, '\n').replace(/\n/gu, lineEnding);
    // Git may check this same workflow out with LF or CRLF; preserve all content and order.
    const workflow = checkedOut.replace(/\r\n/gu, '\n');
    const unitLead = workflow.slice(workflow.indexOf('\n  unit-lead:'), workflow.indexOf('\n  e2e:'));
    expect(unitLead).toContain('os: [windows-latest, ubuntu-latest]');
    expect(unitLead).toContain('runs-on: ${{ matrix.os }}');
    const setup = `      - name: Set up Python for native FEM tests
        uses: actions/setup-python@a26af69be951a213d495a4c3e4e4022e16d87065 # v5.6.0
        with:
          python-version: '3.13'`;
    const prepare = `      - name: Prepare Python for native FEM tests
        shell: pwsh
        run: |
          python -c "import sys; assert (3,10) <= sys.version_info[:2] <= (3,13), sys.version"
          if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
          $venv = Join-Path $env:RUNNER_TEMP pointercad-python
          python -m venv $venv
          if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
          $bin = if ($IsWindows) { Join-Path $venv Scripts } else { Join-Path $venv bin }
          $python = Join-Path $bin python
          & $python -m pip install numpy==2.2.5
          if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
          & $python -c "import numpy; assert numpy.__version__ == '2.2.5'"
          if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
          $bin | Out-File -FilePath $env:GITHUB_PATH -Encoding utf8 -Append`;
    expect(unitLead).toContain(setup);
    expect(unitLead).toContain(prepare);
    expect(unitLead.indexOf(setup)).toBeLessThan(unitLead.indexOf(prepare));
    expect(unitLead.indexOf(prepare)).toBeLessThan(unitLead.indexOf('単体の先行分 (scripts/check.ps1)'));
  });
});
