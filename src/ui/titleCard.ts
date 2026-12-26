/**
 * The only word in the game, shown in the dark once it is over. The O is the eye: open if you walked away, a closed lid
 * if you stayed to ring. It belongs to the same family of thin lines as the loading mark.
 */
export interface TitleCard { hide(): void }

const LETTERS = {
  T: 'M20 20 H84 M52 20 V100',
  O: 'M168 20 A40 40 0 1 0 168.1 20',
  L1: 'M252 20 V100 H298',
  L2: 'M342 20 V100 H388',
};
const OPEN = 'M130 60 Q168 30 206 60 Q168 90 130 60 M168 51 A9 9 0 1 0 168.1 51', CLOSED = 'M131 55 Q168 82 205 55';

export function showTitleCard(eyeOpen: boolean): TitleCard {
  const holder = document.createElement('div');
  holder.setAttribute('role', 'img'); holder.setAttribute('aria-label', 'Toll');
  holder.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;z-index:6;pointer-events:none;opacity:0;transition:opacity 5s ease';
  const line = (path: string, delay: number) => `<path d="${path}" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="1" style="transition:stroke-dashoffset 4.5s cubic-bezier(.3,0,.2,1) ${delay}s"/>`;
  holder.innerHTML = `<svg width="min(46vw, 560px)" viewBox="0 0 408 120" fill="none" stroke="#cfc8b8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${
    [[LETTERS.T, 0], [LETTERS.O, 0.5], [LETTERS.L1, 1], [LETTERS.L2, 1.5], [eyeOpen ? OPEN : CLOSED, 3.6]].map(([path, delay]) => line(path as string, delay as number)).join('')}</svg>`;
  document.body.append(holder);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    holder.style.opacity = '1';
    for (const path of holder.querySelectorAll('path')) path.style.strokeDashoffset = '0';
  }));
  return { hide() { holder.style.transition = 'opacity 3s ease'; holder.style.opacity = '0'; setTimeout(() => holder.remove(), 3100); } };
}
