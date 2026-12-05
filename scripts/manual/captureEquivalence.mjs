import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { sourceFileHash } from '../release/desktopFileInventory.mjs';

const ARCHIVE = 'docs/release-evidence/manual-capture-equivalence/w21.json.gz';
// This is the digest of the public extract, not of the private source records it cites.
const PUBLIC_JSON_SHA256 = '5dd1938f762829938147d37cafdf776c4175bf8978f1934ddcbf51240df8a3e6';
const SHA = /^[a-f0-9]{64}$/u;
const time = value => Date.parse(value);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const utf8 = new globalThis.TextDecoder('utf-8', { fatal: true });

function validateRow(row, proof) {
  const { old, current, comparison, failure, fixtureComparison } = row;
  const digestFields = [old.rawRecordSha256, current.rawRecordSha256, old.fullScreenSha256, current.fullScreenSha256,
    old.selectedPngSha256, row.scriptSha256, row.specSha256, old.fixtureSha256, current.fixtureSha256,
    failure.startSha256, failure.terminalSha256, failure.runnerSha256, failure.markerSha256];
  const screenMatches = old.fullScreenSha256 === current.fullScreenSha256;
  return digestFields.every(value => SHA.test(value))
    && /^(?:[a-z][a-z0-9-]*)-(?:detail|screen)\.png$/u.test(row.image)
    && /^(?:e2e\/tests\/)[a-zA-Z0-9_./-]+\.ts$/u.test(row.spec) && !row.spec.split('/').includes('..')
    && /^operation-\d+$/u.test(row.operation) && row.sourceTest.length > 0
    && SHA.test(old.applicationBuildId) && old.applicationBuildId !== current.applicationBuildId
    && current.applicationBuildId === proof.applicationBuildId && old.selectedPngSha256 === current.selectedPngSha256
    && (comparison === 'full-and-detail' ? screenMatches
      : comparison === 'detail-and-crop' && row.part === 'detail' && !screenMatches && row.dialogBounds !== null)
    && (fixtureComparison === 'identical' ? old.fixtureSha256 === current.fixtureSha256
      : fixtureComparison === 'one-to-one-issued-part-id' && old.fixtureSha256 !== current.fixtureSha256)
    && time(old.capturedAt) < time(proof.authorities.historical.at)
    && time(proof.authorities.historical.at) < time(proof.authorities.photography.at)
    && time(proof.authorities.photography.at) < time(current.capturedAt)
    && failure.status === 'failed' && time(current.capturedAt) < time(failure.at);
}

/** Read the public, independently fixed extract and its real selected PNGs. */
export async function readCaptureEquivalence(root, { ordinary }) {
  const archive = join(root, ARCHIVE), found = new Map();
  const info = await lstat(archive).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (info === null) return found;
  if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error('Invalid capture equivalence archive');
  const bytes = gunzipSync(await readFile(archive), { maxOutputLength: 24 * 1024 * 1024 });
  if (hash(bytes) !== PUBLIC_JSON_SHA256) throw new Error('The public capture equivalence evidence differs from its fixed extract');
  const proof = JSON.parse(utf8.decode(bytes)), seen = new Set();
  if (proof.format !== 'pointercad-capture-equivalence-public/1' || !SHA.test(proof.applicationBuildId)
    || proof.authorities.historical.kind !== 'retain-original-if-identical'
    || proof.authorities.photography.kind !== 'one-capture-per-eligible-operation') throw new Error('Invalid capture equivalence authority');
  for (const row of proof.images) {
    const png = Buffer.from(row.currentPng, 'base64');
    if (seen.has(row.image) || !validateRow(row, proof) || hash(png) !== row.current.selectedPngSha256) {
      throw new Error(`Invalid public capture equivalence evidence for ${row.image}`);
    }
    seen.add(row.image);
    const record = await ordinary(row, png);
    if (record === null) continue; // A later normal capture can replace this original without an equivalence record.
    const spec = await readFile(join(root, row.spec)).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (spec !== null && sourceFileHash(spec) === row.specSha256) {
      found.set(row.image, { ...record, applicationBuildId: proof.applicationBuildId });
    }
  }
  return found;
}
