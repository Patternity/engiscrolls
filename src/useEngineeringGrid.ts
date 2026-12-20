import { useEffect, useRef } from 'react';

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
    let pointer: { x: number; y: number } | undefined;

    function animate(time: number) {
      frame = 0;
      const elapsed = previousTime ? Math.min(time - previousTime, 50) : 16;
      const followTime = 180;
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
      element.style.setProperty('--grid-x', (gridX + x) + 'px');
      element.style.setProperty('--grid-y', (gridY + y) + 'px');
      const active = moving || drifting || Math.hypot(driftX, driftY) > .0001;
      previousTime = active ? time : 0;
      if (active) frame = requestAnimationFrame(animate);
    }

    function aim(event: PointerEvent) {
      if (!motion.matches || event.pointerType !== 'mouse') return;
      if (pointer) {
        const dx = event.clientX - pointer.x;
        const dy = event.clientY - pointer.y;
        const distance = Math.hypot(dx, dy);
        if (distance >= 2) {
          directionX = dx / distance;
          directionY = dy / distance;
        }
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
      driftX += followX;
      driftY += followY;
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
      element.style.removeProperty('--grid-x');
      element.style.removeProperty('--grid-y');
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
