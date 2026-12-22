import { useEffect, useRef, useState } from 'react';

const desktop = '(min-width: 761px)';
const short = '(min-width: 761px) and (max-height: 580px)';

export function useCatalogHero(restoredOffset: number) {
  const results = useRef<HTMLElement>(null);
  const [stage, setStage] = useState<0 | 1 | 2>(() => matchMedia(short).matches || (matchMedia(desktop).matches && restoredOffset > 0) ? 1 : 0);
  const currentStage = useRef(stage);
  useEffect(() => {
    const pane = results.current;
    if (!pane) return;
    const wide = matchMedia(desktop);
    const small = matchMedia(short);
    let distance = 0;
    let last = 0;
    let wheelDirection = 0;
    let wheelTime = -Infinity;
    let wheelStepped = false;
    let dragTop: number | undefined;
    function transition(next: 0 | 1 | 2) {
      currentStage.current = next;
      setStage(next);
    }
    function reset() {
      distance = 0;
      wheelStepped = false;
      transition(small.matches ? 1 : 0);
    }
    function step(direction: number) {
      const previous = currentStage.current;
      transition(direction > 0 ? (previous === 0 ? 1 : 2) : (previous === 2 ? 1 : 0));
    }
    function intent(delta: number, fromWheel = false) {
      if (!wide.matches || !delta) return;
      const now = performance.now();
      if (now - last > 220 || Math.sign(distance) !== Math.sign(delta)) distance = 0;
      last = now;
      const revealingSearch = delta < 0 && currentStage.current === 2;
      if (delta < 0 && !revealingSearch && pane!.scrollTop > 1) {
        distance = 0;
        return;
      }
      distance += delta;
      if (Math.abs(distance) >= (revealingSearch && fromWheel ? 48 : 32)) {
        if (fromWheel) wheelStepped = true;
        step(distance);
        distance = 0;
      }
    }
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const now = performance.now();
      const direction = Math.sign(event.deltaY);
      if (now - wheelTime > 220 || direction !== wheelDirection) {
        wheelStepped = false;
        distance = 0;
      }
      wheelTime = now;
      wheelDirection = direction;
      if (!wheelStepped) intent(event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pane!.clientHeight : 1), true);
    }
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === ' ' && event.target !== pane) return;
      if (['ArrowDown', 'PageDown', 'End'].includes(event.key) || (event.key === ' ' && !event.shiftKey)) intent(40);
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) intent(-40);
    }
    function down(event: PointerEvent) {
      if (event.target === pane && event.clientX >= pane!.getBoundingClientRect().left + pane!.clientWidth)
        dragTop = pane!.scrollTop;
    }
    function scroll() {
      if (dragTop !== undefined && pane!.scrollTop - dragTop >= 32) {
        dragTop = undefined;
        step(1);
      }
    }
    function up() { dragTop = undefined; }
    wide.addEventListener('change', reset);
    small.addEventListener('change', reset);
    pane.addEventListener('wheel', wheel, { passive: true });
    pane.addEventListener('keydown', key);
    pane.addEventListener('pointerdown', down);
    pane.addEventListener('scroll', scroll);
    window.addEventListener('pointerup', up);
    window.addEventListener('blur', up);
    return () => {
      wide.removeEventListener('change', reset);
      small.removeEventListener('change', reset);
      pane.removeEventListener('wheel', wheel);
      pane.removeEventListener('keydown', key);
      pane.removeEventListener('pointerdown', down);
      pane.removeEventListener('scroll', scroll);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('blur', up);
    };
  }, []);
  return { compact: stage > 0, hidden: stage === 2, results };
}
