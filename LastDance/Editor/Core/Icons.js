/**
 * Icons：编辑器轻量级内联 SVG 图标集（统一 16x16 viewBox，使用 currentColor 自动适配主题与 hover/active）。
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** @type {Record<string, string>} */
const ICON_PATHS = {
  // NavMesh：多边形导航网格 + 节点路径图标
  nav: '<path d="M2.5 12.5L5.5 3.5L13.5 5.5L11.5 13.5L2.5 12.5Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M5.5 3.5L11.5 13.5M2.5 12.5L13.5 5.5" fill="none" stroke="currentColor" stroke-width="1.1" opacity="0.65"/><circle cx="5.5" cy="3.5" r="1.2" fill="currentColor"/><circle cx="13.5" cy="5.5" r="1.2" fill="currentColor"/><circle cx="11.5" cy="13.5" r="1.2" fill="currentColor"/><circle cx="2.5" cy="12.5" r="1.2" fill="currentColor"/>',
  // Object：立方体对象图标
  object: '<path d="M8 2L13.5 5V11L8 14L2.5 11V5L8 2Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M8 8V14M8 8L13.5 5M8 8L2.5 5" fill="none" stroke="currentColor" stroke-width="1.2"/>',
  // Scene：地球/场景设置图标
  scene: '<circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M2.5 8H13.5M8 2.5C9.8 4.2 9.8 11.8 8 13.5C6.2 11.8 6.2 4.2 8 2.5Z" fill="none" stroke="currentColor" stroke-width="1.15"/>',
  // Lighting：太阳灯光图标（预留）
  lighting: '<circle cx="8" cy="8" r="2.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 1.8V3.5M8 12.5V14.2M1.8 8H3.5M12.5 8H14.2M3.6 3.6L4.8 4.8M11.2 11.2L12.4 12.4M12.4 3.6L11.2 4.8M4.8 11.2L3.6 12.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
  // Physics：碰撞/物理图标（预留）
  physics: '<rect x="3" y="3" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-dasharray="2.5 1.8"/><circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.3"/>',
  // Clips：动画图标（弹跳轨迹残影 + 关键帧球体，体现运动与时间轴）
  clips: '<path d="M2 13.3H14" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" opacity="0.4"/><path d="M2.4 11.4Q5.72 1.37 9.97 5.65" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-dasharray="1.5 1.5" opacity="0.58"/><circle cx="3.67" cy="8.12" r="0.95" fill="currentColor" opacity="0.38"/><circle cx="6.63" cy="4.55" r="1.35" fill="currentColor" opacity="0.68"/><circle cx="11.5" cy="7.6" r="2.45" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.3"/>',
  // Skeleton：骨骼图标（45° 对角双髁骨节轮廓，呼应动画编辑器行业通用造型）
  skeleton: '<g transform="rotate(-45 8 8)"><path d="M4.76 6.95A1.6 1.6 0 1 0 2.62 7.75Q2.9 8 2.62 8.25A1.6 1.6 0 1 0 4.76 9.05L11.24 9.05A1.6 1.6 0 1 0 13.38 8.25Q13.1 8 13.38 7.75A1.6 1.6 0 1 0 11.24 6.95Z" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/></g>',
  // Mesh：三角网格立方体图标（分面填充 + 三角剖分对角线，区分于普通 Object 立方体）
  mesh: '<path d="M8 2L13.2 5L8 8L2.8 5Z" fill="currentColor" fill-opacity="0.22"/><path d="M2.8 5L8 8V14L2.8 11Z" fill="currentColor" fill-opacity="0.1"/><path d="M8 2L13.2 5V11L8 14L2.8 11V5Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M8 8V14M8 8L13.2 5M8 8L2.8 5" fill="none" stroke="currentColor" stroke-width="1.05" stroke-linejoin="round"/><path d="M2.8 5H13.2M2.8 11L8 8L13.2 11" fill="none" stroke="currentColor" stroke-width="0.85" stroke-linecap="round" opacity="0.58"/>',
};

/**
 * 创建内联 SVG 图标元素。
 * @param {string} name
 * @param {number} [size=15]
 * @returns {SVGSVGElement}
 */
export function createIcon(name, size = 15) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ed-icon');
  svg.innerHTML = ICON_PATHS[name] || '';
  return svg;
}
