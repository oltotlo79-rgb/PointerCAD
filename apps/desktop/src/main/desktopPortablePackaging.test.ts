import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Arch } from 'electron-builder';
import { describe, expect, it, vi } from 'vitest';
import { windowsPortableBuilderHooks, type DesktopNsisOptions } from '../../../../scripts/release/windowsPortableBuilder.mjs';

const requireBuilder = createRequire(createRequire(import.meta.url).resolve('electron-builder'));
const requireAppBuilder = createRequire(requireBuilder.resolve('app-builder-lib/package.json'));
const builderFolder = dirname(requireBuilder.resolve('app-builder-lib/package.json'));
const projectDir = fileURLToPath(new URL('../../', import.meta.url));

function objectValue(value: unknown): object {
  if (typeof value !== 'object' || value === null) throw new Error('Expected a builder object');
  return value;
}

function member(value: unknown, name: string): unknown {
  return Reflect.get(objectValue(value), name);
}

function invoke(receiver: unknown, name: string, args: readonly unknown[]): unknown {
  const method = member(receiver, name);
  if (typeof method !== 'function') throw new Error(`Missing builder method: ${name}`);
  return Reflect.apply(method, receiver, args);
}

function builderCompression(config: object, platformSpecificBuildOptions: object): unknown {
  const packagerClass = member(requireAppBuilder('./out/platformPackager.js'), 'PlatformPackager');
  if (typeof packagerClass !== 'function') throw new Error('Missing PlatformPackager');
  const prototype: unknown = Reflect.get(packagerClass, 'prototype');
  return Reflect.get(objectValue(prototype), 'compression', { config, platformSpecificBuildOptions });
}

/** Exercise the pinned builder up to its effectiveOptionComputed hook, before compilation or app execution. */
function packagingFixture(targetName: 'nsis' | 'portable', measuredStore = false) {
  const config = objectValue(invoke(requireAppBuilder('js-yaml'), 'load', [readFileSync(join(projectDir, 'electron-builder.yml'), 'utf8')]));
  const win = objectValue(member(config, 'win'));
  const platformSpecificBuildOptions = measuredStore ? { ...win, compression: 'store' } : win;
  const packArch = vi.fn(() => Promise.resolve({
    fileInfo: { path: join(projectDir, 'cached-setup.nsis.zip'), sha512: 'AA==' }, unpackedSize: 123,
  }));
  const releaseHook = windowsPortableBuilderHooks('win32').effectiveOptionComputed;
  if (releaseHook === undefined) throw new Error('Missing Windows NSIS options hook');
  const effectiveOptionComputed = vi.fn(async (options: DesktopNsisOptions) => {
    expect(options).toHaveLength(2);
    if (!measuredStore) expect(await releaseHook(options)).toBe(false);
    return true;
  });
  const packager = {
    config, projectDir, platformSpecificBuildOptions, compression: builderCompression(config, platformSpecificBuildOptions),
    info: { metadata: {}, buildResourcesDir: join(projectDir, 'packaging'), cancellationToken: { cancelled: false },
      emitArtifactBuildStarted: () => Promise.resolve() },
    packagerOptions: { effectiveOptionComputed },
    appInfo: {
      id: 'org.pointercad.desktop', name: 'pointercad', sanitizedName: 'pointercad', productName: 'PointerCAD',
      productFilename: 'PointerCAD', sanitizedProductName: 'PointerCAD', version: '1.0.0', buildVersion: '1.0.0',
      copyright: '', description: 'PointerCAD',
      updaterCacheDirName: 'pointercad-updater', getVersionInWeirdWindowsForm: () => '1.0.0.0',
    },
    expandArtifactNamePattern: () => targetName + '.exe', getIconPath: () => Promise.resolve(null),
    getResource: () => Promise.resolve(null), expandMacro: (pattern: string) => pattern,
  };
  const targetConstructor = member(requireAppBuilder('./out/targets/nsis/NsisTarget.js'), 'NsisTarget');
  if (typeof targetConstructor !== 'function') throw new Error('Missing NsisTarget');
  const target: unknown = Reflect.construct(targetConstructor, [packager, projectDir, targetName, { refCount: 0, packArch }]);
  return { target, packArch, effectiveOptionComputed, config };
}

describe('ポータブル版に導入版のZIPを7zとして埋め込まない', () => {
  it('実ビルダーがportable専用の設定を選び、導入版の設定と独自includeを保つ', () => {
    const portableOptions = member(packagingFixture('portable').target, 'options');
    const installerOptions = member(packagingFixture('nsis').target, 'options');
    expect(member(portableOptions, 'useZip')).toBe(true);
    expect(member(portableOptions, 'include')).toBeUndefined();
    expect(member(portableOptions, 'requestExecutionLevel')).toBe('user');
    expect(member(portableOptions, 'unpackDirName')).toBe(true);
    expect(member(installerOptions, 'include')).toBe('installer.nsh');
    expect(member(installerOptions, 'useZip')).toBe(true);
    expect(member(installerOptions, 'differentialPackage')).toBe(false);
    expect(member(installerOptions, 'deleteAppDataOnUninstall')).toBe(false);
  });

  it('展開する量を減らすため、Windowsの配布物から日本語と英語(US)以外の言語のファイルを外す', () => {
    const { config } = packagingFixture('portable');
    expect(member(member(config, 'win'), 'electronLanguages')).toEqual(['ja', 'en-US']);
  });

  it('展開済みx64フォルダーを直接同梱し、計測した storelang と同じNSIS設定を渡す', async () => {
    const { target, packArch, effectiveOptionComputed } = packagingFixture('portable');
    const measured = packagingFixture('portable', true);
    const appFolder = join(projectDir, 'win-unpacked');
    const archs = new Map([[Arch.x64, appFolder]]);
    await invoke(target, 'buildInstaller', [archs]);
    await invoke(measured.target, 'buildInstaller', [archs]);
    expect(effectiveOptionComputed).toHaveBeenCalledOnce();
    const definitions = effectiveOptionComputed.mock.calls[0]?.[0][0];
    const commands = effectiveOptionComputed.mock.calls[0]?.[0][1];
    expect(effectiveOptionComputed.mock.calls).toEqual(measured.effectiveOptionComputed.mock.calls);
    expect(member(definitions, 'APP_DIR_64')).toBe(appFolder);
    expect(member(definitions, 'APP_64')).toBeUndefined();
    expect(member(definitions, 'REQUEST_EXECUTION_LEVEL')).toBe('user');
    // The shutdown cleanup checks the environment value emitted by portable.nsi, not productName.
    expect(member(definitions, 'APP_FILENAME')).toBe('pointercad');
    expect(member(definitions, 'UNPACK_DIR_NAME')).toBeUndefined();
    expect(member(definitions, 'SPLASH_IMAGE')).toBeUndefined();
    expect(member(definitions, 'COMPRESS')).toBeUndefined();
    expect(member(commands, 'SetCompressor')).toBeUndefined();
    expect(member(commands, 'SetCompress')).toBe('off');
    expect(packArch).not.toHaveBeenCalled();
    const template = readFileSync(join(builderFolder, 'templates/nsis/portable.nsi'), 'utf8');
    expect(template).toContain('File /r "${APP_DIR_64}\\*.*"');
    expect(template).toContain('StrCpy $INSTDIR "$PLUGINSDIR\\app"');
    expect(template).toContain('SetErrorLevel $0');
  });

  it('導入版はZIPと元のNSIS圧縮を使い、Linuxの通常設定にWindows用フックを渡さない', async () => {
    const { target, packArch, effectiveOptionComputed, config } = packagingFixture('nsis');
    expect(builderCompression(config, objectValue(member(config, 'win')))).toBe('normal');
    expect(builderCompression(config, objectValue(member(config, 'linux')))).toBe('normal');
    expect(windowsPortableBuilderHooks('linux')).toEqual({});
    await invoke(target, 'buildInstaller', [new Map([[Arch.x64, join(projectDir, 'win-unpacked')]])]);
    expect(packArch).toHaveBeenCalledOnce();
    expect(effectiveOptionComputed).toHaveBeenCalledOnce();
    const definitions = effectiveOptionComputed.mock.calls[0]?.[0][0];
    const commands = effectiveOptionComputed.mock.calls[0]?.[0][1];
    expect(member(definitions, 'APP_DIR_64')).toBeUndefined();
    expect(member(definitions, 'APP_64')).toBe(join(projectDir, 'cached-setup.nsis.zip'));
    expect(member(definitions, 'COMPRESSION_METHOD')).toBe('zip');
    expect(member(definitions, 'COMPRESS')).toBe('auto');
    expect(member(commands, 'SetCompressor')).toBe('zlib');
    expect(member(commands, 'SetCompress')).toBeUndefined();
  });
});
