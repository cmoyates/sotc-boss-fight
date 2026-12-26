/**
 * What is on screen while the valley loads: one thin curved line, a closed eyelid, drawing itself from the middle outwards.
 * It carries no text. When the world is ready it fades and the picture comes up from black.
 */
const EXPECTED_BYTES = 95e6;

export interface Loading { finish(): void }

export function showLoading(): Loading {
  const holder = document.createElement('div');
  holder.setAttribute('role', 'progressbar'); holder.setAttribute('aria-label', 'Loading');
  holder.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;background:#000;transition:opacity 1.4s ease;z-index:5;pointer-events:none';
  holder.innerHTML = '<svg width="220" height="60" viewBox="0 0 220 60" fill="none" aria-hidden="true"><path d="M10 18 Q110 58 210 18" stroke="#cfc8b8" stroke-width="1.5" stroke-linecap="round" pathLength="1"/></svg>';
  const line = holder.querySelector('path')!; document.body.append(holder);
  let shown = 0, frame = 0, bytes = 0;
  const observer = new PerformanceObserver((list) => { for (const entry of list.getEntries() as PerformanceResourceTiming[]) bytes += entry.encodedBodySize || 0; });
  observer.observe({ type: 'resource', buffered: true });
  const draw = () => {
    shown += (Math.min(0.97, bytes / EXPECTED_BYTES) - shown) * 0.06;
    line.style.strokeDasharray = `${shown} 2`; line.style.strokeDashoffset = `${-(1 - shown) / 2}`; line.style.opacity = `${0.35 + 0.65 * shown}`;
    frame = requestAnimationFrame(draw);
  };
  draw();
  return {
    finish() {
      cancelAnimationFrame(frame); observer.disconnect();
      line.style.transition = 'all 0.5s ease'; line.style.strokeDasharray = '1 2'; line.style.strokeDashoffset = '0';
      holder.style.opacity = '0'; setTimeout(() => holder.remove(), 1500);
    },
  };
}
