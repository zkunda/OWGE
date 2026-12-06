/**
 * NetClientFramework：权威联机运行框架（独享 NetClient 与实体同步系统）。
 * - 生命周期跨场景常驻：init() 建立 NetClient 长连接，切场景仅调用 detachScene() -> attachScene(loaded)，不断网；
 * - attachScene() 自动登记 SceneSerializer 透传的 netSyncNodes（零二次封装、零重建开销）；
 * - 当前基于 Milestone 1 隧道运行，Milestone 2/3/4 的 NavMesh 预测重放、远端插值与动画同步直接在此框架内演进。
 */

import { StandaloneFramework } from './StandaloneFramework.js';
import { NetClient } from '../net/NetClient.js';
import { ClientType } from '../../../shared/protocol/Codec.js';

export class NetClientFramework extends StandaloneFramework {
  /**
   * @param {{
   *   canvas?: HTMLCanvasElement | null,
   *   serverUrl?: string,
   *   clientType?: number,
   *   onStatusChange?: (text: string) => void,
   *   spawnPos?: number[],
   * }} [options]
   */
  constructor(options = {}) {
    super(options);
    this.mode = 'net_client';

    /** @type {Map<string | number, { nodeId: number, config?: any }>} */
    this.entityMap = new Map();

    this.netClient = new NetClient({
      url: options.serverUrl,
      clientType: options.clientType ?? ClientType.WEB,
      onStatusChange: () => this.onStatusChange?.(this.getStatusText()),
    });
  }

  async init() {
    await super.init();
    this.netClient.connect();
  }

  /**
   * 挂载新场景并登记纯数据 netSyncNodes（不中断既有 WebSocket 长连接）。
   * @param {any} loaded
   */
  async attachScene(loaded) {
    await super.attachScene(loaded);
    this.entityMap.clear();
    if (Array.isArray(loaded?.netSyncNodes)) {
      for (const item of loaded.netSyncNodes) {
        this.entityMap.set(item.id, { nodeId: item.nodeId, config: item.config });
      }
    }
    this.onStatusChange?.(this.getStatusText());
  }

  /**
   * 卸载当前场景的实体映射与调试线框，但保留 NetClient 连接跨场景存活。
   */
  detachScene() {
    this.entityMap.clear();
    super.detachScene();
  }

  getStatusText() {
    return `NetClient | ${this.netClient.getStatusText()}`;
  }

  dispose() {
    this.netClient.dispose();
    super.dispose();
  }
}
