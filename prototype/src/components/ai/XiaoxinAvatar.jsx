// 小芯 V2 公共头像。9 个状态白名单、hero 用 PNG、普通态用 SVG。
// 只做展示：不读接口、不发请求。样式见 xiaoxin.css，容器一律 .xx-shell。
import './xiaoxin.css';

export const XIAOXIN_FACES = Object.freeze([
  'idle', 'listening', 'thinking', 'checking', 'searching', 'attention', 'success', 'sleep', 'error',
]);

const faces = new Set(XIAOXIN_FACES);
export const XIAOXIN_FALLBACK = '/ai/study-mascot.webp';
export const XIAOXIN_HERO_SRC = '/ai/xiaoxin-v2/xiaoxin.png';

/** 9 态白名单：非法值安静回落到 idle（不抛错、不显示第三张图）。 */
export function normalizeFace(state) {
  return faces.has(state) ? state : 'idle';
}

/** @returns {string} `xiaoxin.png` 或 `<face>.svg` */
export function faceSrc(state = 'idle', hero = false) {
  return hero ? XIAOXIN_HERO_SRC : `/ai/xiaoxin-v2/${normalizeFace(state)}.svg`;
}

/** 96:84 是素材原始比例；高度向下取整避免半像素抖动。 */
export function faceHeight(size, hero = false) {
  const width = Number.isFinite(size) && size > 0 ? size : 42;
  return hero ? Math.round(width) : Math.round(width * 84 / 96);
}

export function XiaoxinAvatar({ state = 'idle', hero = false, size = 42, alt = '', className = '', ...rest }) {
  const name = normalizeFace(state);
  const height = faceHeight(size, hero);
  const classes = ['xx-avatar', ...className.split(/\s+/).filter(Boolean)].join(' ');
  return <img
    {...rest}
    className={classes}
    src={faceSrc(name, hero)}
    alt={alt}
    title={rest.title}
    width={size}
    height={height}
    data-face={hero ? 'hero' : name}
    draggable={false}
    loading="lazy"
    decoding="async"
    onError={event => {
      const img = event.currentTarget;
      if (img.dataset.xxFallback === '1') return;
      img.dataset.xxFallback = '1';
      img.src = XIAOXIN_FALLBACK;
    }}
  />;
}

export default XiaoxinAvatar;