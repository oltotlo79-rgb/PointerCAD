export function windowsPortableBuilderHooks(platform) {
  if (platform !== 'win32') return {};
  return {
    effectiveOptionComputed([defines, commands]) {
      // In app-builder-lib 26.15.3 only portable sets REQUEST_EXECUTION_LEVEL in this hook.
      if (Object.hasOwn(defines, 'REQUEST_EXECUTION_LEVEL')) {
        if (!Object.hasOwn(defines, 'APP_DIR_64') || Object.hasOwn(defines, 'APP_64')) {
          throw new Error('Windows portable must embed the x64 application directory directly');
        }
        // Match the measured store branch in NsisTarget.buildInstaller. executeMakensis
        // passes the resulting commands as -X arguments before reading portable.nsi.
        delete defines.COMPRESS;
        delete commands.SetCompressor;
        commands.SetCompress = 'off';
      }
      return Promise.resolve(false); // Let the builder compile the target with these options.
    },
  };
}
