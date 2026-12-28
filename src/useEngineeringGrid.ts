import { useEffect, useRef } from 'react';

const FOLLOW_MS = 60;
// Slower at first, so the grid does not jump to a mouse that has just come in.
const ENTER_MS = 200;
const ENTER_FADE_MS = 160;
// The fastest glide after the mouse has left, in pixels a millisecond.
const MAX_GLIDE = .04;
// The grid repeats every 128px.
const CELL = 128;

const wrap = (value: number) => ((value % CELL) + CELL) % CELL;
const limit = (value: number) => Math.min(Math.max(value, -MAX_GLIDE), MAX_GLIDE);

export function useEngineeringGrid() {
  const surface = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!surface.current) return;
    const element = surface.current;
    const motion = window.matchMedia('(prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine)');
    let frame = 0;
    let previousTime = 0;
    let x = 0;
    let y = 0;
    let targetX = 0;
    let targetY = 0;
    let gridX = 0;
    let gridY = 0;
    let directionX = 0;
    let directionY = 0;
    let driftX = 0;
    let driftY = 0;
    let followX = 0;
    let followY = 0;
    let drifting = false;
    let inside = 0;
    // The moving grid is a layer of its own: a transform repaints nothing, a background position
    // repaints the whole block on every frame. The style sheet draws the still grid without it.
    let layer: HTMLElement | undefined;
    let lines: HTMLElement | undefined;
    let pointer: { x: number; y: number } | undefined;

    function raise() {
      if (layer) return;
      layer = document.createElement('span');
      layer.className = 'grid-layer';
      layer.setAttribute('aria-hidden', 'true');
      lines = document.createElement('i');
      layer.append(lines);
      element.append(layer);
      element.dataset.gridLayer = '';
    }

    function animate(time: number) {
      frame = 0;
      const elapsed = previousTime ? Math.min(time - previousTime, 50) : 16;
      inside += elapsed;
      const followTime = FOLLOW_MS + ENTER_MS * Math.exp(-inside / ENTER_FADE_MS);
      const driftTime = 480;
      const easing = 1 - Math.exp(-elapsed / followTime);
      const driftEasing = 1 - Math.exp(-elapsed / driftTime);
      const cruiseX = drifting ? directionX * .006 : 0;
      const cruiseY = drifting ? directionY * .006 : 0;
      // Integrate the easing curve so the first drift frame starts at the exit velocity.
      const distanceX = cruiseX * elapsed + (driftX - cruiseX) * driftTime * driftEasing;
      const distanceY = cruiseY * elapsed + (driftY - cruiseY) * driftTime * driftEasing;
      // The grid repeats every 128px, so wrapping is visually continuous.
      gridX = (gridX + distanceX) % 128;
      gridY = (gridY + distanceY) % 128;
      driftX += (cruiseX - driftX) * driftEasing;
      driftY += (cruiseY - driftY) * driftEasing;
      x += (targetX - x) * easing;
      y += (targetY - y) * easing;
      const moving = Math.abs(targetX - x) > .05 || Math.abs(targetY - y) > .05;
      if (!moving) {
        x = targetX;
        y = targetY;
      }
      followX = (targetX - x) / followTime;
      followY = (targetY - y) / followTime;
      element.style.setProperty('--hero-x', x + 'px');
      element.style.setProperty('--hero-y', y + 'px');
      if (lines) lines.style.transform = `translate3d(${wrap(gridX + x)}px, ${wrap(gridY + y)}px, 0)`;
      const active = moving || drifting || Math.hypot(driftX, driftY) > .0001;
      previousTime = active ? time : 0;
      if (active) frame = requestAnimationFrame(animate);
    }

    function aim(event: PointerEvent) {
      if (!motion.matches || event.pointerType !== 'mouse') return;
      raise();
      if (pointer) {
        const dx = event.clientX - pointer.x;
        const dy = event.clientY - pointer.y;
        const distance = Math.hypot(dx, dy);
        if (distance >= 2) {
          directionX = dx / distance;
          directionY = dy / distance;
        }
      } else {
        inside = 0;
      }
      pointer = { x: event.clientX, y: event.clientY };
      drifting = false;
      const bounds = element.getBoundingClientRect();
      targetX = ((event.clientX - bounds.left) / bounds.width - .5) * 36;
      targetY = ((event.clientY - bounds.top) / bounds.height - .5) * 24;
      if (!frame) frame = requestAnimationFrame(animate);
    }

    function release() {
      if (!motion.matches) return;
      pointer = undefined;
      driftX = limit(driftX + followX);
      driftY = limit(driftY + followY);
      followX = followY = 0;
      drifting = directionX !== 0 || directionY !== 0;
      targetX = x;
      targetY = y;
      if (!frame && (drifting || driftX || driftY)) frame = requestAnimationFrame(animate);
    }

    function reset() {
      cancelAnimationFrame(frame);
      frame = previousTime = x = y = targetX = targetY = 0;
      gridX = gridY = directionX = directionY = driftX = driftY = followX = followY = 0;
      drifting = false;
      pointer = undefined;
      layer?.remove();
      layer = lines = undefined;
      delete element.dataset.gridLayer;
      element.style.removeProperty('--hero-x');
      element.style.removeProperty('--hero-y');
    }

    element.addEventListener('pointermove', aim, { passive: true });
    element.addEventListener('pointerleave', release);
    motion.addEventListener('change', reset);
    return () => {
      element.removeEventListener('pointermove', aim);
      element.removeEventListener('pointerleave', release);
      motion.removeEventListener('change', reset);
      reset();
    };
  }, []);

  return surface;
}
