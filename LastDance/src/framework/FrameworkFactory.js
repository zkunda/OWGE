/**
 * FrameworkFactory：按用户或宿主显式选择的运行模式，懒加载并实例化对应 Framework。
 * - .scene.json 不记录 framework 模式；
 * - Standalone 模式下动态跳过 NetClientFramework，严格保证零网络模块加载。
 */

export const FrameworkMode = Object.freeze({
  STANDALONE: 'standalone',
  NET_CLIENT: 'net_client',
});

/**
 * 按模式动态加载并创建 Framework 实例。
 * @param {'standalone' | 'net_client'} mode
 * @param {object} [options]
 */
export async function createFramework(mode, options = {}) {
  if (mode === FrameworkMode.NET_CLIENT) {
    const { NetClientFramework } = await import('./NetClientFramework.js');
    return new NetClientFramework(options);
  }
  const { StandaloneFramework } = await import('./StandaloneFramework.js');
  return new StandaloneFramework(options);
}
